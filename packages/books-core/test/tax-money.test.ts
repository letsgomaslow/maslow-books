import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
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
  setInstallmentPaid,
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
      accountantName: null,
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

  it("a next date marked paid has no progress: nothing left to set aside for it (ruling T24)", async () => {
    await fundSavings();
    await save({ taxYear: 2026, taxAccountId: savings.id, amounts: [{ installment: 4, amountCents: 420_000n }] });
    await setInstallmentPaid(db, companyId, 2026, 4, "2027-01-10", "test");
    const m = await money("2026-11-23");
    // Still the next date (first due on or after today), with its amount; only the arithmetic stops.
    expect(m.dates[3]).toMatchObject({ next: true, amountCents: 420_000n, paidOn: "2027-01-10", progress: null });
    await setInstallmentPaid(db, companyId, 2026, 4, null, "test");
    expect((await money("2026-11-23")).dates[3]?.progress).toEqual({
      setAsideCents: 310_000n,
      toGoCents: 110_000n,
      overCents: 0n,
    });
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

const paidAudits = () =>
  db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, "tax_money.paid")));

describe("the accountant's name", () => {
  it("the accountant's name is saved trimmed, cleared by empty, and audited", async () => {
    expect((await getTaxMoneySettings(db, companyId, 2026)).accountantName).toBeNull();
    const saved = await save({ taxYear: 2026, accountantName: "  Priya  " });
    expect(saved.accountantName).toBe("Priya");
    // The name belongs to the business, not the tax year.
    expect((await getTaxMoneySettings(db, companyId, 2027)).accountantName).toBe("Priya");
    expect((await money("2026-11-23")).accountantName).toBe("Priya");
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect([rows[0]?.before, rows[0]?.after]).toEqual([{ accountantName: null }, { accountantName: "Priya" }]);

    // The same name again (even padded) changes nothing and writes nothing.
    await save({ taxYear: 2026, accountantName: "Priya " });
    expect(await audits()).toHaveLength(1);

    for (const empty of ["", "   ", null]) {
      await save({ taxYear: 2026, accountantName: "Priya" });
      const cleared = await save({ taxYear: 2026, accountantName: empty });
      expect(cleared.accountantName).toBeNull();
    }
    const last = (await audits()).at(-1);
    expect([last?.before, last?.after]).toEqual([{ accountantName: "Priya" }, { accountantName: null }]);
  });

  it("partnerships still get the name", async () => {
    await save({ taxYear: 2026, accountantName: "Priya" });
    await classify("partnership_1065");
    expect(await money("2026-11-23")).toMatchObject({ tracked: false, accountantName: "Priya" });
  });

  it("a name over 60 characters is refused", async () => {
    const long = save({ taxYear: 2026, accountantName: "x".repeat(61) });
    await expect(long).rejects.toBeInstanceOf(TaxMoneyFieldError);
    await expect(long).rejects.toMatchObject({ field: "accountantName", message: "Enter up to 60 characters" });
    expect((await save({ taxYear: 2026, accountantName: "x".repeat(60) })).accountantName).toHaveLength(60);
    expect(await audits()).toHaveLength(1);
  });
});

describe("estimated tax paid marks", () => {
  const mark = (installment: 1 | 2 | 3 | 4, paidOn: string | null, year = 2026) =>
    setInstallmentPaid(db, companyId, year, installment, paidOn, "test");

  it("marking an installment paid shows on that date, and null clears it", async () => {
    expect((await money("2026-11-23")).dates.map((d) => d.paidOn)).toEqual([null, null, null, null]);
    await mark(2, "2026-06-14");
    expect((await money("2026-11-23")).dates.map((d) => d.paidOn)).toEqual([null, "2026-06-14", null, null]);
    // A paid mark belongs to its tax year, and needs no amount.
    expect((await money("2026-11-23", 2027)).dates.map((d) => d.paidOn)).toEqual([null, null, null, null]);

    await mark(2, "2026-06-15");
    await mark(2, null);
    expect((await money("2026-11-23")).dates.map((d) => d.paidOn)).toEqual([null, null, null, null]);

    const rows = await paidAudits();
    expect(rows.map((r) => [r.before, r.after])).toEqual([
      [
        { taxYear: 2026, installment: 2, paidOn: null },
        { taxYear: 2026, installment: 2, paidOn: "2026-06-14" },
      ],
      [
        { taxYear: 2026, installment: 2, paidOn: "2026-06-14" },
        { taxYear: 2026, installment: 2, paidOn: "2026-06-15" },
      ],
      [
        { taxYear: 2026, installment: 2, paidOn: "2026-06-15" },
        { taxYear: 2026, installment: 2, paidOn: null },
      ],
    ]);
    expect(rows[0]).toMatchObject({ entityType: "company", entityId: companyId, actor: "test" });
  });

  it("a mark that changes nothing writes nothing, and a bad date is refused", async () => {
    await mark(1, null);
    await mark(1, "2026-04-15");
    await mark(1, "2026-04-15");
    expect(await paidAudits()).toHaveLength(1);
    for (const bad of ["2026-02-30", "04/15/2026", "", "2026-4-15"]) {
      await expect(mark(1, bad)).rejects.toMatchObject({ field: "paidOn" });
    }
    await expect(mark(5 as 4, "2026-04-15")).rejects.toMatchObject({ field: "paidOn" });
    expect(await paidAudits()).toHaveLength(1);
  });

  it("paid marks are refused on the mirror, and allowed in closed years", async () => {
    const mirror = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    await expect(setInstallmentPaid(db, mirror.id, 2026, 1, "2026-04-15", "t")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
    await setCloseDate(db, companyId, "2026-12-31", "test");
    await mark(1, "2026-04-15");
    expect((await money("2026-11-23")).dates[0]?.paidOn).toBe("2026-04-15");
  });
});

describe("the migration", () => {
  const MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));
  const cleanup: string[] = [];
  afterEach(async () => {
    await Promise.all(cleanup.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  /** A migrations folder holding only the journal entries before `tag`. */
  async function folderBefore(tag: string): Promise<string> {
    const cut = await mkdtemp(join(tmpdir(), "books-mig-"));
    cleanup.push(cut);
    await cp(MIGRATIONS, cut, { recursive: true });
    const file = join(cut, "meta/_journal.json");
    const journal = JSON.parse(await readFile(file, "utf8")) as { entries: { tag: string }[] };
    const at = journal.entries.findIndex((e) => e.tag === tag);
    if (at < 0) throw new Error(`no migration ${tag}`);
    journal.entries = journal.entries.slice(0, at);
    await writeFile(file, JSON.stringify(journal));
    return cut;
  }

  it("the migration applies to a copy of an existing database", async () => {
    const client = new PGlite();
    const old = drizzle(client);
    await migrate(old, { migrationsFolder: await folderBefore("0032_tax_money_coach") });
    await client.query(
      "insert into companies (id, name, books_start_date, kind) values ('c1', 'Old books', '2025-01-01', 'working')",
    );
    await client.query("insert into tax_money_settings (company_id, rate_basis_points) values ('c1', 2500)");
    await client.query(
      "insert into estimated_tax_amounts (company_id, tax_year, installment, amount_cents, entered_on) values ('c1', 2026, 1, 50000, '2026-02-01')",
    );
    await migrate(old, { migrationsFolder: MIGRATIONS });

    const settings = await client.query<{ rate_basis_points: number; accountant_name: string | null }>(
      "select rate_basis_points, accountant_name from tax_money_settings",
    );
    expect(settings.rows).toEqual([{ rate_basis_points: 2500, accountant_name: null }]);
    const amounts = await client.query<{ c: number }>("select count(*)::int as c from estimated_tax_amounts");
    expect(amounts.rows[0]?.c).toBe(1);
    const paid = await client.query<{ c: number }>("select count(*)::int as c from estimated_tax_paid");
    expect(paid.rows[0]?.c).toBe(0);
    await client.query(
      "insert into estimated_tax_paid (company_id, tax_year, installment, paid_on) values ('c1', 2026, 4, '2027-01-15')",
    );
    await expect(
      client.query(
        "insert into estimated_tax_paid (company_id, tax_year, installment, paid_on) values ('c1', 2026, 5, '2027-01-15')",
      ),
    ).rejects.toThrow();
    await client.close();
  });
});
