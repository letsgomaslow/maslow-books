import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { ledgers } from "../src/db/schema.ts";
import {
  type BusinessProfileInput,
  createCompany,
  createLedger,
  createSourceAccount,
  ownerPayFacts,
  postEntry,
  savePayee,
  setCloseDate,
  setReviewStatus,
  setTypedStatementBalance,
  updateBusinessProfile,
  type YearEndChecklist,
  type YearEndItem,
  yearEndChecklist,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

let db: BooksDb;
let companyId: string;
let byCode: Map<string, string>;
let checking: { id: string; ledgerId: string };

function ledger(code: string): string {
  const id = byCode.get(code);
  if (!id) throw new Error(`No ledger ${code}`);
  return id;
}

/** A posted, unreviewed bank-feed entry: `cents` negative is money out of checking, to `code`. */
async function bank(date: string, text: string, cents: bigint, code: string): Promise<string> {
  const btId = crypto.randomUUID();
  await db.execute(sql`insert into bank_transactions (id, company_id, source_account_id, amount_cents, description)
    values (${btId}, ${companyId}, ${checking.id}, ${cents}, ${text})`);
  const { id } = await postEntry(
    db,
    companyId,
    {
      date,
      description: text,
      creationSource: "transaction",
      lines: [
        { ledgerId: checking.ledgerId, amountCents: cents, bankTransactionId: btId },
        { ledgerId: ledger(code), amountCents: -cents },
      ],
    },
    "test",
  );
  return id;
}

/** A manual entry (no bank line, so nothing to review). */
async function post(date: string, debit: string, credit: string, cents: bigint): Promise<void> {
  await postEntry(
    db,
    companyId,
    {
      date,
      description: `${debit} from ${credit}`,
      creationSource: "manual",
      lines: [
        { ledgerId: ledger(debit), amountCents: cents },
        { ledgerId: ledger(credit), amountCents: -cents },
      ],
    },
    "test",
  );
}

const COMPLETE: BusinessProfileInput = {
  legalName: "Acme Studio, Inc.",
  taxClassification: "s_corp_1120s",
  ein: "00-0000123",
  addressStreet: "1 Test Way",
  addressCity: "Sampletown",
  addressState: "OR",
  addressZip: "97000",
};

function item(c: YearEndChecklist, key: YearEndItem["key"]): YearEndItem {
  const found = c.items.find((i) => i.key === key);
  if (!found) throw new Error(`No item ${key}`);
  return found;
}

const check = () => yearEndChecklist(db, companyId, { taxYear: 2026 });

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
  const a = await createSourceAccount(db, companyId, { name: "Checking", kind: "checking" }, "test");
  if (!a.ledgerId) throw new Error("no ledger");
  checking = { id: a.id, ledgerId: a.ledgerId };
});

afterEach(async () => {
  await closeDatabase(db);
});

describe("year-end checklist", () => {
  it("lists the eight items in order, with labels and app links", async () => {
    const c = await check();
    expect(c.taxYear).toBe(2026);
    expect(c.items.map((i) => [i.key, i.label, i.link])).toEqual([
      ["reviewed", "All transactions reviewed", "/transactions?review=unreviewed&from=2026-01-01&to=2026-12-31"],
      // The year's General ledger: it shows journal-only lines too (the Transactions filter shows bank rows only).
      ["uncategorized", "No uncategorized balance", "/reports/general-ledger?from=2026-01-01&to=2026-12-31"],
      ["clearing", "Transfers clear to zero", "/cleanup-tasks"],
      ["bankMatch", "Bank accounts match statements through Dec 31", "/reconciliation?year=2026"],
      ["contractors", "1099 contractors complete", "/taxes/contractors?year=2026"],
      ["business", "Business details complete", "/settings#your-business"],
      ["closed", "Books locked through Dec 31", "/month-end/lock?date=2026-12-31"],
      // No tax classification yet: the item fails with the reason and points at Settings (no 409 for the list).
      ["mapped", "Every category with activity has a tax category", "/settings#your-business"],
    ]);
    expect(item(c, "mapped")).toMatchObject({ ok: false, count: null });
    expect(item(c, "contractors").look).toBe(false);
    expect(item(c, "mapped").detail).toBe("Choose the tax classification in Settings → Your business first");
    expect(c.ready).toBe(false);
  });

  it("unreviewed rows fail item 1 with the count; reviewing them passes it", async () => {
    const a = await bank("2026-03-02", "Northwind Cloud", -12_000n, "54020");
    const b = await bank("2026-12-31", "Sales deposit", 50_000n, "41000");
    await bank("2025-12-31", "Last year", -1_000n, "54020");
    await bank("2027-01-01", "Next year", -1_000n, "54020");
    expect(item(await check(), "reviewed")).toMatchObject({
      ok: false,
      count: 2,
      detail: "2 transactions dated in 2026 still to review",
    });
    await setReviewStatus(db, companyId, [a, b], "reviewed", "test");
    expect(item(await check(), "reviewed")).toMatchObject({
      ok: true,
      count: 0,
      detail: "Every bank transaction dated in 2026 is reviewed",
    });
  });

  it("closing through Dec 31 passes item 6; an earlier close does not", async () => {
    expect(item(await check(), "closed")).toMatchObject({ ok: false, detail: "No month is locked yet" });
    await setCloseDate(db, companyId, "2026-06-30", "test");
    expect(item(await check(), "closed")).toMatchObject({ ok: false, detail: "Locked through Jun 30, 2026" });
    await setCloseDate(db, companyId, "2026-12-31", "test");
    expect(item(await check(), "closed")).toMatchObject({ ok: true, detail: "Locked through Dec 31, 2026" });
  });

  it("a schedule_c profile without an EIN passes item 5; an s_corp_1120s one fails it, naming only the field", async () => {
    await updateBusinessProfile(db, companyId, { ...COMPLETE, taxClassification: "schedule_c", ein: null }, "test");
    expect(item(await check(), "business")).toMatchObject({ ok: true });
    await updateBusinessProfile(db, companyId, { taxClassification: "s_corp_1120s" }, "test");
    expect(item(await check(), "business")).toMatchObject({ ok: false, detail: "Missing: EIN" });
    await updateBusinessProfile(db, companyId, { ...COMPLETE, addressZip: null, legalName: null }, "test");
    const business = item(await check(), "business");
    expect(business.detail).toBe("Missing: legal name, address");
    expect(JSON.stringify(business)).not.toContain("0000123");
  });

  it("uncategorized activity fails item 2 and is never listed as needing a tax category in item 8", async () => {
    await updateBusinessProfile(db, companyId, COMPLETE, "test");
    await post("2026-06-07", "59900", "10000", 5_000n);
    // A refund back to the same ledger nets: the year's activity is what counts (as in the tax summary).
    await post("2026-07-01", "10000", "59900", 1_000n);
    const c = await check();
    expect(item(c, "uncategorized")).toMatchObject({
      ok: false,
      count: 1,
      amountCents: 4_000n,
      detail: "$40.00 still uncategorized in 2026: each category's net, shown as a positive amount",
      // Journal-only activity (no bank row): the link opens that one ledger's lines for the year.
      link: `/reports/general-ledger?from=2026-01-01&to=2026-12-31&ledger=${ledger("59900")}`,
    });
    // With two uncategorized ledgers active, the link is the year's whole General ledger.
    await post("2026-08-01", "10000", "43600", 2_500n);
    expect(item(await check(), "uncategorized")).toMatchObject({
      count: 2,
      link: "/reports/general-ledger?from=2026-01-01&to=2026-12-31",
    });
    // A10: uncategorized activity is the uncategorized item's to fix, never a category that needs a tax category.
    expect(item(c, "mapped")).toMatchObject({
      ok: true,
      count: 0,
      detail: "Every category with activity in 2026 has a tax category",
    });
  });

  it("A10: a category with no tax category is listed, and Uncategorized is left out of it", async () => {
    await updateBusinessProfile(db, companyId, COMPLETE, "test");
    const created = await createLedger(
      db,
      companyId,
      { sortCode: "58800", name: "Owner Pay", type: "expense", normalSide: "debit" },
      "test",
    );
    byCode.set("58800", created.id);
    await post("2026-06-07", "58800", "10000", 5_000n);
    await post("2026-06-08", "59900", "10000", 7_000n);
    expect(item(await check(), "mapped")).toMatchObject({
      ok: false,
      count: 1,
      detail: "1 category with activity in 2026 has no tax category: Owner Pay",
      link: "/taxes/mapping?year=2026",
    });
  });

  it("the owner's list of categories with no tax category shows names (the type when two share one, the code when they still clash); the README keeps codes", async () => {
    await updateBusinessProfile(db, companyId, COMPLETE, "test");
    for (const [sortCode, type, normalSide] of [
      ["58800", "expense", "debit"],
      ["58810", "expense", "debit"],
      ["58820", "revenue", "credit"],
    ] as const) {
      const created = await createLedger(db, companyId, { sortCode, name: "Owner Pay", type, normalSide }, "test");
      byCode.set(sortCode, created.id);
    }
    await post("2026-06-07", "58800", "10000", 5_000n);
    await post("2026-06-08", "58820", "10000", 7_000n);
    expect(item(await check(), "mapped").detail).toBe(
      "2 categories with activity in 2026 have no tax category: Owner Pay · Expenses · 58800, Owner Pay · Income",
    );
    const cpa = await yearEndChecklist(db, companyId, { taxYear: 2026, cpaWords: true });
    expect(item(cpa, "mapped").detail).toBe(
      "2 accounts with activity in 2026 have no tax line: 58800 Owner Pay, 58820 Owner Pay",
    );
  });

  it("the package README asks for the CPA's words: accounts, tax lines and closed books", async () => {
    await updateBusinessProfile(db, companyId, COMPLETE, "test");
    await post("2026-06-07", "59900", "10000", 5_000n);
    await post("2026-04-01", "19000", "10000", 25_000n);
    const c = await yearEndChecklist(db, companyId, { taxYear: 2026, cpaWords: true });
    expect(c.items.map((i) => i.label)).toContain("Books closed through Dec 31");
    expect(c.items.map((i) => i.label)).toContain("Every account with activity has a tax line");
    expect(item(c, "uncategorized").detail).toBe("$50.00 on 1 uncategorized account in 2026");
    expect(item(c, "clearing").detail).toBe("$250.00 left in 1 clearing account on Dec 31, 2026");
    expect(item(c, "closed").detail).toBe("The books aren't closed yet");
    expect(item(c, "mapped").detail).toBe("Every account with activity in 2026 has a tax line");
  });

  it("a transfer clearing balance at Dec 31 fails item 3", async () => {
    await post("2026-04-01", "19000", "10000", 25_000n);
    expect(item(await check(), "clearing")).toMatchObject({
      ok: false,
      count: 1,
      amountCents: 25_000n,
      detail: "$250.00 in transfers that don't match up on Dec 31, 2026",
    });
    await post("2026-04-02", "10000", "19000", 25_000n);
    expect(item(await check(), "clearing")).toMatchObject({ ok: true, count: 0, amountCents: 0n });
  });

  it("a contractor who needs a 1099 but misses details blocks item 4; an unchecked payee is named but never blocks", async () => {
    await bank("2026-02-09", "Ada Contracting ACH", -300_000n, "53180");
    await bank("2026-03-09", "Bob Builder ACH", -250_000n, "53180");
    let contractors = item(await check(), "contractors");
    // A5: nothing blocks, but unchecked payees mean it needs a look rather than counting as complete.
    expect(contractors).toMatchObject({ ok: true, count: 0, look: true });
    expect(contractors.detail).toBe(
      "Every contractor who needs a 1099 has its details. 2 payees paid $2,000.00 or more not checked yet",
    );
    await savePayee(db, companyId, { name: "Ada Contracting", is1099: true, aliasKeys: ["ADA CONTRACTING"] }, "test");
    contractors = item(await check(), "contractors");
    expect(contractors).toMatchObject({ ok: false, count: 1, look: false });
    expect(contractors.detail).toBe(
      "1 contractor who needs a 1099 is missing details: Ada Contracting. 1 payee paid $2,000.00 or more not checked yet",
    );
  });

  const typed = (endDate: string, cents: bigint) =>
    setTypedStatementBalance(db, companyId, { sourceAccountId: checking.id, endDate, endingCents: cents }, "test");

  it('the item sits after "Transfers clear to zero"', async () => {
    const keys = (await check()).items.map((i) => i.key);
    expect(keys.indexOf("bankMatch")).toBe(keys.indexOf("clearing") + 1);
  });

  it("the bank item fails naming the account and months", async () => {
    await bank("2026-03-05", "Deposit", 100_000n, "41000");
    await typed("2026-03-31", 95_000n);
    const c = await check();
    expect(item(c, "bankMatch")).toMatchObject({
      ok: false,
      count: 1,
      detail: "Doesn't match your bank: Checking (Mar 2026)",
      link: `/reconciliation?account=${checking.id}&year=2026`,
    });
    expect(c.ready).toBe(false);
  });

  it("two mismatched periods in one month name the month once and count it once", async () => {
    await bank("2026-03-05", "Deposit", 100_000n, "41000");
    await typed("2026-03-14", 95_000n);
    await typed("2026-03-31", 95_000n);
    const found = item(await check(), "bankMatch");
    expect(found.count).toBe(1);
    expect(found.detail).toBe("Doesn't match your bank: Checking (Mar 2026)");
  });

  it("the bank item passes with a no-statement note", async () => {
    await bank("2026-01-05", "Deposit", 1_000n, "41000");
    await bank("2026-02-05", "Deposit", 1_000n, "41000");
    await bank("2026-03-05", "Deposit", 1_000n, "41000");
    const c = await yearEndChecklist(db, companyId, { taxYear: 2026, today: "2026-03-15" });
    expect(item(c, "bankMatch")).toMatchObject({
      ok: true,
      count: 0,
      detail: "Every 2026 statement matches your bank · No statement yet for 2 months",
    });
  });

  it("accounts missing the same month count it once; a mid-month card cycle shares its month", async () => {
    const savings = await createSourceAccount(db, companyId, { name: "Savings", kind: "checking" }, "test");
    const card = await createSourceAccount(db, companyId, { name: "Card", kind: "creditCard" }, "test");
    if (!savings.ledgerId || !card.ledgerId) throw new Error("no ledger");
    const lines = (ledgerId: string) => [
      { ledgerId, amountCents: 1_000n },
      { ledgerId: ledger("41000"), amountCents: -1_000n },
    ];
    const entry = (date: string, ledgerId: string) =>
      postEntry(
        db,
        companyId,
        { date, description: "Activity", creationSource: "manual", lines: lines(ledgerId) },
        "test",
      );
    await bank("2026-01-05", "Deposit", 1_000n, "41000");
    await entry("2026-01-06", savings.ledgerId);
    const c = await yearEndChecklist(db, companyId, { taxYear: 2026, today: "2026-02-15" });
    expect(item(c, "bankMatch").detail).toBe("Every 2026 statement matches your bank · No statement yet for 1 month");
    await entry("2026-01-03", card.ledgerId);
    const again = await yearEndChecklist(db, companyId, { taxYear: 2026, today: "2026-02-15" });
    expect(item(again, "bankMatch").detail).toBe(
      "Every 2026 statement matches your bank · No statement yet for 1 month",
    );
  });

  it("the bank item passes plainly when nothing is missing", async () => {
    const found = item(await yearEndChecklist(db, companyId, { taxYear: 2026, today: "2026-03-15" }), "bankMatch");
    expect(found).toMatchObject({ ok: true, detail: "Every 2026 statement matches your bank" });
  });

  it("is ready when every item passes", async () => {
    await updateBusinessProfile(db, companyId, COMPLETE, "test");
    const id = await bank("2026-02-03", "Sales deposit", 1_000_000n, "41000");
    await post("2026-03-04", "54020", "10000", 30_000n);
    await setReviewStatus(db, companyId, [id], "reviewed", "test");
    await setCloseDate(db, companyId, "2026-12-31", "test");
    const c = await check();
    expect(c.items.filter((i) => !i.ok).map((i) => i.key)).toEqual([]);
    expect(c.ready).toBe(true);
  });

  it("reads only: works on the mirror and writes nothing", async () => {
    const { id: mirror } = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    const before = await db.execute<{ n: string }>(sql`select count(*) as n from audit_log`);
    const c = await yearEndChecklist(db, mirror, { taxYear: 2026 });
    expect(c.items).toHaveLength(8);
    const after = await db.execute<{ n: string }>(sql`select count(*) as n from audit_log`);
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
  });
});

describe("year-end owner-pay facts (Coach item 6)", () => {
  const TODAY = "2026-11-23";
  const SALARY_LINE = "Salary and distributions so far: $54,000.00 / $30,000.00.";
  const facts = async (taxYear = 2026, today = TODAY) => {
    const f = await ownerPayFacts(db, companyId, { taxYear, today });
    if (!f) throw new Error("no facts");
    return f;
  };

  /** The addendum's fixture: salary 54,000.00, distributions 20,000.00 and draws 10,000.00, contributions 5,000.00. */
  async function ownerPay(): Promise<void> {
    await post("2026-03-31", "53100", "10000", 5_400_000n);
    await post("2026-06-30", "37000", "10000", 2_000_000n);
    await post("2026-09-30", "32300", "10000", 1_000_000n);
    await post("2026-02-15", "10000", "32200", 500_000n);
  }

  /** A ledger of the owner's own (no tax category, no parent), known to `post` by its code. */
  async function addLedger(code: string, name: string, type: "expense" | "equity", side: "debit" | "credit") {
    const created = await createLedger(db, companyId, { sortCode: code, name, type, normalSide: side }, "test");
    byCode.set(code, created.id);
    return created;
  }

  beforeEach(async () => {
    await updateBusinessProfile(db, companyId, COMPLETE, "test");
  });

  it("owner pay facts come from the books", async () => {
    await ownerPay();
    const f = await facts();
    expect(f).toMatchObject({
      taxYear: 2026,
      from: "2026-01-01",
      through: "2026-11-23",
      officerSalaryCents: 5_400_000n,
      // Contributions (32200, credit-side owner equity) are never netted in.
      distributionsCents: 3_000_000n,
      uncategorizedOutCents: 0n,
      uncounted: [],
      title: "Year-end questions for your tax professional",
    });
    expect(f.ledgers.map((l) => [l.name, l.kind, l.amountCents])).toEqual([
      ["Owner, Partner, or Member Draws", "distribution", 1_000_000n],
      ["Dividends and Distributions Paid", "distribution", 2_000_000n],
      ["Officers' Salaries", "salary", 5_400_000n],
    ]);
    expect(f.lines).toEqual(["From your books, Jan 1 – Nov 23, 2026.", SALARY_LINE]);
    expect(f.questions).toEqual([
      "Is there anything you need from me about salary and distributions for 2026?",
      "What retirement contributions make sense for 2026?",
    ]);
    // An entry after today isn't in the facts yet.
    await post("2026-12-15", "53100", "10000", 100_000n);
    expect((await facts()).officerSalaryCents).toBe(5_400_000n);
  });

  it("ledgers with no tax category resolve through the F1 fallback and are counted (Mercury's books)", async () => {
    await ownerPay();
    // As the Mercury mirror imports them: no tax category on any ledger.
    await db.update(ledgers).set({ taxCategory: null }).where(eq(ledgers.companyId, companyId));
    // A debit-side equity ledger Mercury's chart has and the starter chart doesn't: owner equity by type (F1), K16d (F4).
    await addLedger("37100", "Shareholder Distributions", "equity", "debit");
    await post("2026-10-31", "37100", "10000", 250_000n);
    const f = await facts();
    expect([f.officerSalaryCents, f.distributionsCents]).toEqual([5_400_000n, 3_250_000n]);
    expect(f.ledgers.map((l) => l.name)).toContain("Shareholder Distributions");
  });

  it("a past year runs to Dec 31", async () => {
    await post("2025-05-01", "53100", "10000", 100_000n);
    const f = await facts(2025);
    expect(f.through).toBe("2025-12-31");
    expect(f.lines).toEqual([
      "From your books, Jan 1 – Dec 31, 2025.",
      "Salary and distributions in 2025: $1,000.00 / $0.00.",
    ]);
  });

  it("uncategorized money out is named with its if", async () => {
    await ownerPay();
    expect((await facts()).lines).toHaveLength(2);
    await post("2026-07-07", "59900", "10000", 50_000n);
    const f = await facts();
    expect(f.uncategorizedOutCents).toBe(50_000n);
    expect(f.lines[2]).toBe(
      "$500.00 of money out this year isn't categorized yet. If any of it is owner pay, these totals will change.",
    );
  });

  it("ledgers without a tax category are named, not counted", async () => {
    await ownerPay();
    const { id } = await addLedger("58800", "Owner Pay", "expense", "debit");
    await post("2026-08-01", "58800", "10000", 100_000n);
    const f = await facts();
    expect(f.officerSalaryCents).toBe(5_400_000n);
    expect(f.uncounted).toEqual([{ ledgerId: id, name: "Owner Pay" }]);
    expect(f.lines[2]).toBe("1 category with activity in 2026 has no tax category, so it isn't counted: Owner Pay.");
    await addLedger("58900", "Owner Perks", "expense", "debit");
    await post("2026-08-02", "58900", "10000", 100n);
    expect((await facts()).lines[2]).toBe(
      "2 categories with activity in 2026 have no tax category, so they aren't counted: Owner Pay, Owner Perks.",
    );
  });

  it("facts only for S corporations", async () => {
    await ownerPay();
    for (const taxClassification of ["schedule_c", "c_corp_1120"] as const) {
      await updateBusinessProfile(db, companyId, { taxClassification }, "test");
      expect(await ownerPayFacts(db, companyId, { taxYear: 2026, today: TODAY })).toBeNull();
      expect((await yearEndChecklist(db, companyId, { taxYear: 2026, today: TODAY })).ownerPay).toBeNull();
    }
  });

  it("no advice words in the facts", async () => {
    await ownerPay();
    await post("2026-07-07", "59900", "10000", 50_000n);
    await addLedger("58800", "Owner Pay", "expense", "debit");
    await post("2026-08-01", "58800", "10000", 100_000n);
    for (const f of [await facts(), await facts(2026, "2027-02-01")]) {
      expect(f.lines).toHaveLength(4);
      for (const text of [f.title, ...f.lines, ...f.questions]) {
        expect(text).not.toMatch(/reasonable|should|too (low|high)|%|ratio/i);
      }
    }
  });

  it("facts never change ready", async () => {
    const before = await yearEndChecklist(db, companyId, { taxYear: 2026, today: TODAY });
    await ownerPay();
    const after = await yearEndChecklist(db, companyId, { taxYear: 2026, today: TODAY });
    expect(after.ready).toBe(before.ready);
    expect(after.items).toEqual(before.items);
    expect(after.ownerPay?.lines[1]).toBe(SALARY_LINE);
  });
});
