import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, ledgers } from "../src/db/schema.ts";
import {
  createCompany,
  createSourceAccount,
  getTaxMoneySettings,
  homeTaxYear,
  postEntry,
  setCloseDate,
  type TaxClassification,
  TaxMoneyFieldError,
  type TaxMoneyInput,
  taxMoney,
  updateBusinessProfile,
  updateSourceAccount,
  updateTaxMoneySettings,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

let db: BooksDb;
let companyId: string;
let byCode: Map<string, string>;
let savings: { id: string; ledgerId: string };
let checking: { id: string; ledgerId: string };

function ledger(code: string): string {
  const id = byCode.get(code);
  if (!id) throw new Error(`No ledger ${code}`);
  return id;
}

async function account(name: string, kind: "savings" | "checking" | "creditCard", last4?: string) {
  const a = await createSourceAccount(db, companyId, { name, kind, last4 }, "test");
  if (!a.ledgerId) throw new Error("no ledger");
  return { id: a.id, ledgerId: a.ledgerId };
}

/** A manual entry: `cents` debited to `debit`, credited to `credit`. */
async function post(date: string, debit: string, credit: string, cents: bigint): Promise<void> {
  await postEntry(
    db,
    companyId,
    {
      date,
      description: "test",
      creationSource: "manual",
      lines: [
        { ledgerId: debit, amountCents: cents },
        { ledgerId: credit, amountCents: -cents },
      ],
    },
    "test",
  );
}

async function classify(c: TaxClassification): Promise<void> {
  await updateBusinessProfile(db, companyId, { taxClassification: c }, "test");
}

/** Runs `fn` with the local calendar day pinned to `day` (only `Date` is faked; PGlite's timers stay real). */
async function on<T>(day: string, fn: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${day}T12:00:00`));
  try {
    return await fn();
  } finally {
    vi.useRealTimers();
  }
}

const audits = () =>
  db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, "tax_money.update")));

const save = (input: TaxMoneyInput) => updateTaxMoneySettings(db, companyId, input, "test");
const money = (today: string, taxYear = 2026) => taxMoney(db, companyId, { taxYear, today });

beforeEach(async () => {
  db = await newTestDb();
  ({ id: companyId } = await createCompany(
    db,
    { name: "Acme", booksStartDate: "2025-01-01", chart: "starter" },
    "test",
  ));
  const rows = await db
    .select({ id: ledgers.id, code: ledgers.sortCode })
    .from(ledgers)
    .where(eq(ledgers.companyId, companyId));
  byCode = new Map(rows.map((r) => [r.code, r.id]));
  await classify("s_corp_1120s");
  savings = await account("Mercury Savings", "savings", "4410");
  checking = await account("Checking", "checking");
});

afterEach(async () => {
  vi.useRealTimers();
  await closeDatabase(db);
});

describe("tax money settings", () => {
  it("settings save, audit once and stamp the day", async () => {
    const input: TaxMoneyInput = {
      taxYear: 2026,
      taxAccountId: savings.id,
      rateBasisPoints: 2500,
      amounts: [{ installment: 4, amountCents: 420_000n }],
    };
    const saved = await on("2026-02-12", () => save(input));
    expect(saved).toEqual({
      taxYear: 2026,
      taxAccountId: savings.id,
      rate: { basisPoints: 2500, enteredOn: "2026-02-12" },
      amounts: [{ installment: 4, amountCents: 420_000n, enteredOn: "2026-02-12" }],
    });
    expect(await getTaxMoneySettings(db, companyId, 2026)).toEqual(saved);
    // Amounts belong to their tax year.
    expect((await getTaxMoneySettings(db, companyId, 2027)).amounts).toEqual([]);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entityType: "company", entityId: companyId, actor: "test" });
    expect(Object.keys(rows[0]?.after as object).sort()).toEqual(["amounts", "rateBasisPoints", "taxAccountId"]);
    expect(rows[0]?.after).toMatchObject({
      taxAccountId: savings.id,
      rateBasisPoints: 2500,
      amounts: [{ taxYear: 2026, installment: 4, amountCents: "420000" }],
    });

    // The same input again changes nothing and writes nothing.
    await on("2026-03-01", () => save(input));
    expect(await audits()).toHaveLength(1);
    expect((await getTaxMoneySettings(db, companyId, 2026)).rate?.enteredOn).toBe("2026-02-12");

    // Only what changed is audited and re-stamped; null clears.
    await on("2026-04-01", () => save({ taxYear: 2026, rateBasisPoints: null }));
    const last = (await audits())[1];
    expect([last?.before, last?.after]).toEqual([{ rateBasisPoints: 2500 }, { rateBasisPoints: null }]);
    const cleared = await getTaxMoneySettings(db, companyId, 2026);
    expect(cleared.rate).toBeNull();
    expect(cleared.amounts[0]?.enteredOn).toBe("2026-02-12");
  });

  it("the tax account must be a live bank account", async () => {
    const card = await account("Card", "creditCard");
    const old = await account("Old Savings", "savings");
    await updateSourceAccount(db, companyId, old.id, { archived: true }, "test");
    const other = await createCompany(db, { name: "Other", booksStartDate: "2025-01-01" }, "test");
    const theirs = await createSourceAccount(db, other.id, { name: "Theirs", kind: "savings" }, "test");
    for (const id of [card.id, old.id, theirs.id, "nope"]) {
      await expect(save({ taxYear: 2026, taxAccountId: id })).rejects.toMatchObject({ field: "taxAccountId" });
    }
    for (const bp of [0, 10001, 2500.5]) {
      await expect(save({ taxYear: 2026, rateBasisPoints: bp })).rejects.toMatchObject({ field: "rateBasisPoints" });
    }
    const zero = save({ taxYear: 2026, amounts: [{ installment: 1, amountCents: 0n }] });
    await expect(zero).rejects.toBeInstanceOf(TaxMoneyFieldError);
    await expect(zero).rejects.toMatchObject({ field: "amounts" });
    const twice = [
      { installment: 2 as const, amountCents: 100n },
      { installment: 2 as const, amountCents: 200n },
    ];
    await expect(save({ taxYear: 2026, amounts: twice })).rejects.toMatchObject({ field: "amounts" });
    expect(await audits()).toHaveLength(0);
  });

  it("mirror is read-only; closed years stay editable", async () => {
    const mirror = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    await expect(
      updateTaxMoneySettings(db, mirror.id, { taxYear: 2026, rateBasisPoints: 2500 }, "t"),
    ).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    await setCloseDate(db, companyId, "2026-12-31", "test");
    const saved = await save({ taxYear: 2026, amounts: [{ installment: 1, amountCents: 50_000n }] });
    expect(saved.amounts.map((a) => a.amountCents)).toEqual([50_000n]);
    expect(await audits()).toHaveLength(1);
  });
});

describe("tax money on Home", () => {
  /** Mercury Savings holds 3,100.00; its last entry is dated Nov 20, 2026. */
  async function fundSavings(): Promise<void> {
    await post("2026-01-05", savings.ledgerId, checking.ledgerId, 200_000n);
    await post("2026-11-20", savings.ledgerId, checking.ledgerId, 110_000n);
  }

  it("progress is the tax account's balance against the next amount", async () => {
    await fundSavings();
    await save({
      taxYear: 2026,
      taxAccountId: savings.id,
      amounts: [
        { installment: 3, amountCents: 300_000n },
        { installment: 4, amountCents: 420_000n },
      ],
    });
    const m = await money("2026-11-23");
    expect(m).toMatchObject({ taxYear: 2026, who: "owners", tracked: true });
    expect(m.account).toEqual({
      sourceAccountId: savings.id,
      name: "Mercury Savings",
      last4: "4410",
      balanceCents: 310_000n,
      dataThrough: "2026-11-20",
      archived: false,
    });
    expect(m.dates.map((d) => d.next)).toEqual([false, false, false, true]);
    expect(m.dates[3]).toMatchObject({
      installment: 4,
      period: "Sep 1–Dec 31",
      due: "2027-01-15",
      amountCents: 420_000n,
      progress: { setAsideCents: 310_000n, toGoCents: 110_000n, overCents: 0n },
    });
    expect(m.dates.slice(0, 3).map((d) => d.progress)).toEqual([null, null, null]);
    expect(m.dates[2]?.amountCents).toBe(300_000n);

    await save({ taxYear: 2026, amounts: [{ installment: 4, amountCents: 300_000n }] });
    expect((await money("2026-11-23")).dates[3]?.progress).toEqual({
      setAsideCents: 310_000n,
      toGoCents: 0n,
      overCents: 10_000n,
    });
  });

  it("Jan 1–15 belongs to the prior year's last installment", async () => {
    expect(homeTaxYear("2027-01-05", "s_corp_1120s")).toBe(2026);
    expect(homeTaxYear("2027-01-15", "s_corp_1120s")).toBe(2026);
    expect(homeTaxYear("2027-01-16", "s_corp_1120s")).toBe(2027);
    expect(homeTaxYear("2027-01-05", "c_corp_1120")).toBe(2027);
    expect(homeTaxYear("2026-12-20", "c_corp_1120")).toBe(2027);
    expect(homeTaxYear("2026-11-23", "unknown")).toBe(2026);
    // 2028's Jan 15 is a Saturday before MLK Day: the 2027 year runs through Jan 18, 2028.
    expect(homeTaxYear("2028-01-18", "schedule_c")).toBe(2027);
    const m = await money("2027-01-05", homeTaxYear("2027-01-05", "s_corp_1120s"));
    expect(m.dates.find((d) => d.next)?.due).toBe("2027-01-15");
  });

  it("no amount, no account, no number", async () => {
    await fundSavings();
    await save({ taxYear: 2026, taxAccountId: savings.id });
    const noAmount = await money("2026-11-23");
    expect(noAmount.account?.balanceCents).toBe(310_000n);
    expect(noAmount.dates[3]).toMatchObject({ next: true, amountCents: null, enteredOn: null, progress: null });

    await save({ taxYear: 2026, taxAccountId: null, amounts: [{ installment: 4, amountCents: 420_000n }] });
    const noAccount = await money("2026-11-23");
    expect(noAccount.account).toBeNull();
    expect(noAccount.dates[3]).toMatchObject({ amountCents: 420_000n, progress: null });
  });

  it("an archived tax account stops progress with a reason", async () => {
    await fundSavings();
    await save({ taxYear: 2026, taxAccountId: savings.id, amounts: [{ installment: 4, amountCents: 420_000n }] });
    await updateSourceAccount(db, companyId, savings.id, { archived: true }, "test");
    const m = await money("2026-11-23");
    expect(m.account).toMatchObject({ name: "Mercury Savings", archived: true });
    expect(m.dates[3]).toMatchObject({ next: true, amountCents: 420_000n, progress: null });
  });

  it("rate arithmetic truncates and skips uncategorized income", async () => {
    await save({ taxYear: 2026, rateBasisPoints: 2500 });
    await post("2026-10-01", checking.ledgerId, ledger("41200"), 1_100_000n);
    await post("2026-10-02", checking.ledgerId, ledger("43600"), 50_000n);
    // Before the window: the previous due date (Sep 15) and earlier.
    await post("2026-09-15", checking.ledgerId, ledger("41200"), 999_900n);
    const m = await money("2026-11-23");
    expect(m.rate).toEqual({
      basisPoints: 2500,
      enteredOn: expect.any(String),
      from: "2026-09-16",
      to: "2026-11-23",
      incomeCents: 1_100_000n,
      shareCents: 275_000n,
    });
    // A refund on a contra-revenue ledger lowers income.
    await post("2026-10-03", ledger("41250"), checking.ledgerId, 1_089_999n);
    await save({ taxYear: 2026, rateBasisPoints: 3333 });
    expect((await money("2026-11-23")).rate).toMatchObject({ incomeCents: 10_001n, shareCents: 3333n });
    // The first installment's window starts Jan 1; nothing earned is 0, never negative.
    await post("2026-02-01", ledger("41250"), checking.ledgerId, 5_000n);
    expect((await money("2026-03-01")).rate).toMatchObject({
      from: "2026-01-01",
      incomeCents: -5_000n,
      shareCents: 0n,
    });
  });

  it("uncategorized inflow is skipped on imported books too (43600 with no purpose or tax category)", async () => {
    // As Mercury's chart can arrive: the starter chart's code says what it is.
    await db
      .update(ledgers)
      .set({ requiredPurpose: null, taxCategory: null, isRequired: false })
      .where(eq(ledgers.id, ledger("43600")));
    await save({ taxYear: 2026, rateBasisPoints: 2500 });
    await post("2026-10-01", checking.ledgerId, ledger("41200"), 1_100_000n);
    await post("2026-10-02", checking.ledgerId, ledger("43600"), 50_000n);
    expect((await money("2026-11-23")).rate).toMatchObject({ incomeCents: 1_100_000n, shareCents: 275_000n });
  });

  it("a rate window that starts after today has no rate line (c_corp, Dec 16–31)", async () => {
    await classify("c_corp_1120");
    await save({ taxYear: 2027, rateBasisPoints: 2500 });
    await post("2026-12-01", checking.ledgerId, ledger("41200"), 100_000n);
    // Dec 20, 2026: Home shows 2027, whose first window starts Jan 1, 2027 — after today.
    expect(homeTaxYear("2026-12-20", "c_corp_1120")).toBe(2027);
    const before = await money("2026-12-20", 2027);
    expect(before.rate).toBeNull();
    expect(before.dates[0]).toMatchObject({ due: "2027-04-15", next: true });
    // From Jan 1, 2027 (the window's first day) the line is back.
    await post("2027-01-01", checking.ledgerId, ledger("41200"), 40_000n);
    expect((await money("2027-01-01", 2027)).rate).toMatchObject({
      from: "2027-01-01",
      to: "2027-01-01",
      incomeCents: 40_000n,
      shareCents: 10_000n,
    });
  });

  it("partnerships aren't tracked", async () => {
    await save({ taxYear: 2026, taxAccountId: savings.id, rateBasisPoints: 2500 });
    await save({ taxYear: 2026, amounts: [{ installment: 4, amountCents: 420_000n }] });
    await classify("partnership_1065");
    const m = await money("2026-11-23");
    expect(m).toMatchObject({ tracked: false, account: null, rate: null, who: "owners" });
    expect(m.dates.map((d) => [d.amountCents, d.progress])).toEqual([
      [null, null],
      [null, null],
      [null, null],
      [null, null],
    ]);
  });

  it("the personal note fits owner forms only", async () => {
    const note =
      "These Form 1040-ES dates are for your own estimated tax, not the business's. Paying it from the business is a question for your tax professional.";
    expect((await money("2026-11-23")).personalNote).toBe(note);
    await classify("partnership_1065");
    expect((await money("2026-11-23")).personalNote).toBe(note);
    await classify("c_corp_1120");
    const corp = await money("2026-11-23");
    expect([corp.personalNote, corp.who]).toEqual([null, "corporation"]);
    await classify("schedule_c");
    expect((await money("2026-11-23")).personalNote).toBeNull();
  });

  it("no classification yet reads as unknown, never an error", async () => {
    const { id } = await createCompany(db, { name: "New", booksStartDate: "2026-01-01" }, "test");
    const m = await taxMoney(db, id, { taxYear: 2026, today: "2026-11-23" });
    expect(m).toMatchObject({ who: "owners", tracked: true, personalNote: null, account: null, rate: null });
    expect(m.note).toBe("Set your tax classification in Settings for dates that fit your business.");
  });

  it("a past year has no next date, so no progress and no rate line", async () => {
    await fundSavings();
    await save({ taxYear: 2025, taxAccountId: savings.id, rateBasisPoints: 2500 });
    await save({ taxYear: 2025, amounts: [{ installment: 4, amountCents: 100n }] });
    const m = await money("2026-11-23", 2025);
    expect(m.dates.some((d) => d.next)).toBe(false);
    expect(m.dates.every((d) => d.progress === null)).toBe(true);
    expect(m.rate).toBeNull();
  });
});
