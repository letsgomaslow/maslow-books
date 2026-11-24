import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { ledgers } from "../src/db/schema.ts";
import {
  createCompany,
  createLedger,
  incomeStatement,
  postEntry,
  TAX_DISCLAIMER,
  type TaxClassification,
  type TaxForm,
  type TaxSummary,
  type TaxSummaryLine,
  taxSummary,
  taxSummaryCsv,
  updateBusinessProfile,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

let db: BooksDb;
let companyId: string;
let byCode: Map<string, string>;

function ledger(code: string): string {
  const id = byCode.get(code);
  if (!id) throw new Error(`No ledger ${code}`);
  return id;
}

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

async function classify(taxClassification: TaxClassification): Promise<void> {
  await updateBusinessProfile(db, companyId, { taxClassification }, "test");
}

/** Every line printed `printed`, wherever it sits (line 20 is two keys: other deductions and its meals sub-line). */
function printed(s: TaxSummary, line: string): TaxSummaryLine[] {
  return s.sections.flatMap((x) => x.lines).filter((l) => l.line === line);
}

function byKey(s: TaxSummary, key: string): TaxSummaryLine {
  const found = s.sections.flatMap((x) => x.lines).find((l) => l.key === key);
  if (!found) throw new Error(`No line ${key}`);
  return found;
}

const sum = (values: bigint[]): bigint => values.reduce((a, b) => a + b, 0n);
const ledgerCodes = (l: TaxSummaryLine) => l.ledgers.map((x) => [x.code, x.amountCents, x.remainderOf]);

/** The P&L's Net Profit for 2026, from the real report. */
async function netIncome2026(): Promise<bigint> {
  const pl = await incomeStatement(db, companyId, { startDate: "2026-01-01", endDate: "2026-12-31", period: "total" });
  const net = pl.rows.find((r) => r.name === "Net Profit")?.totalAmounts[0];
  if (net === undefined) throw new Error("No Net Profit row");
  return net;
}

afterEach(async () => {
  await closeDatabase(db);
});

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
  // The brief's fixture: 2026 sales, meals, contractors, software and an uncategorized outflow, all through cash.
  await post("2026-02-03", "10000", "41000", 1_000_000n);
  await post("2026-03-04", "55500", "10000", 40_000n);
  await post("2026-04-05", "53180", "10000", 250_000n);
  await post("2026-05-06", "54020", "10000", 30_000n);
  await post("2026-06-07", "59900", "10000", 5_000n);
  // Outside the year: never counted.
  await post("2025-12-31", "55500", "10000", 99_900n);
  await post("2027-01-01", "41000", "10000", 77_700n);
});

describe("taxSummary: Form 1120-S 2026 (based on the 2025 form)", () => {
  it("puts sales on 1a and meals, contractors and software on 20, with the meals half on K16c", async () => {
    await classify("s_corp_1120s");
    const s = await taxSummary(db, companyId, { taxYear: 2026 });
    expect(s).toMatchObject({
      form: "s_corp_1120s",
      formName: "Form 1120-S",
      taxYear: 2026,
      basedOnYear: 2025,
      exact: false,
      disclaimer: TAX_DISCLAIMER,
      caveat: "Based on the 2025 form; confirm against the final",
      period: { from: "2026-01-01", to: "2026-12-31" },
    });
    expect(printed(s, "1a").map((l) => l.amountCents)).toEqual([1_000_000n]);
    // Ruling F6: line 20 is book 3,200.00 and deductible 3,000.00 over its two keys.
    const line20 = printed(s, "20");
    expect(line20.map((l) => l.key)).toEqual(["s.otherDeductions", "s.otherDeductionsMeals"]);
    expect(sum(line20.map((l) => l.amountCents))).toBe(320_000n);
    expect(sum(line20.map((l) => l.deductibleCents ?? 0n))).toBe(300_000n);
    expect(ledgerCodes(byKey(s, "s.otherDeductions"))).toEqual([
      ["53180", 250_000n, null],
      ["54020", 30_000n, null],
    ]);
    const meals = byKey(s, "s.otherDeductionsMeals");
    expect(meals).toMatchObject({ amountCents: 40_000n, deductibleCents: 20_000n, deductiblePct: 50 });
    expect(meals.rule?.source).toBe("https://www.irs.gov/pub/irs-pdf/i1120s.pdf");
    const k16c = byKey(s, "s.nondeductibleExpenses");
    // F6: every line on the form carries its form amount; K16c reports the whole remainder.
    expect(k16c).toMatchObject({ line: "K16c", amountCents: 20_000n, deductibleCents: 20_000n });
    expect(ledgerCodes(k16c)).toEqual([["55500", 20_000n, "s.otherDeductionsMeals"]]);
    expect(k16c.rule?.text).toMatch(/nondeductible expenses/);
  });

  it("shows officer compensation on 7 and distributions on K16d when posted; totals leave K items out", async () => {
    await classify("s_corp_1120s");
    await post("2026-07-01", "53100", "10000", 500_000n);
    await post("2026-08-01", "37000", "10000", 100_000n);
    await post("2026-08-02", "10000", "32200", 70_000n);
    const s = await taxSummary(db, companyId, { taxYear: 2026 });
    expect(printed(s, "7").map((l) => l.amountCents)).toEqual([500_000n]);
    expect(ledgerCodes(byKey(s, "s.distributions"))).toEqual([["37000", 100_000n, null]]);
    // Contributions (credit-side equity) and the bank account are not on the form, so not listed.
    const codes = s.sections.flatMap((x) => x.lines.flatMap((l) => l.ledgers.map((g) => g.code)));
    expect(codes).not.toContain("32200");
    expect(codes).not.toContain("10000");
    expect(s.sections.map((x) => x.section)).toEqual(["income", "deductions", "scheduleK", "notOnForm"]);
    // Page-1 deductions: officers 5,000 + line 20's 3,200 (book) / 3,000 (deductible); the K16c half and the
    // K16d distributions are not deductions.
    expect(s.totals).toEqual({
      incomeCents: 1_000_000n,
      deductionsCents: 820_000n,
      deductibleDeductionsCents: 800_000n,
      otherNetCents: 5_000n,
    });
    expect(s.unmapped.map((u) => [u.code, u.amountCents])).toEqual([["59900", 5_000n]]);
  });
});

describe("taxSummary: Schedule C 2026", () => {
  it("shows 24b at full and deductible amounts with the rule, 11 and 27b, and the uncategorized review", async () => {
    await classify("schedule_c");
    const s = await taxSummary(db, companyId, { taxYear: 2026 });
    expect([s.formName, s.basedOnYear, s.exact, s.caveat]).toEqual(["Schedule C (Form 1040)", 2026, true, null]);
    expect(printed(s, "1").map((l) => l.amountCents)).toEqual([1_000_000n]);
    expect(printed(s, "24b")[0]).toMatchObject({
      label: "Deductible meals",
      amountCents: 40_000n,
      deductibleCents: 20_000n,
      deductiblePct: 50,
      rule: { source: "https://www.irs.gov/pub/irs-pdf/i1040sc.pdf" },
    });
    expect(printed(s, "11").map((l) => [l.amountCents, l.deductibleCents])).toEqual([[250_000n, 250_000n]]);
    expect(printed(s, "27b").map((l) => l.amountCents)).toEqual([30_000n]);
    // Schedule C has no remainder line: the other half of the meals goes nowhere.
    expect(s.sections.flatMap((x) => x.lines.flatMap((l) => l.ledgers)).some((g) => g.remainderOf)).toBe(false);
    expect(ledgerCodes(byKey(s, "review"))).toEqual([["59900", 5_000n, null]]);
    // F6: an income line's form amount is its amount; a line not on the form has none.
    expect(printed(s, "1")[0]?.deductibleCents).toBe(1_000_000n);
    expect(byKey(s, "review").deductibleCents).toBeNull();
    expect(s.unmapped).toEqual([
      { ledgerId: ledger("59900"), code: "59900", name: expect.any(String), amountCents: 5_000n },
    ]);
    expect(s.uncategorizedCents).toBe(5_000n);
  });

  it("can be asked for another form than the profile's", async () => {
    await classify("s_corp_1120s");
    const s = await taxSummary(db, companyId, { taxYear: 2026, form: "schedule_c" });
    expect(s.form).toBe("schedule_c");
  });
});

describe("taxSummary: Form 1065 2026 (based on the 2025 form)", () => {
  it("puts meals on 21 at 50% and the non-deductible half on K18c", async () => {
    await classify("partnership_1065");
    const s = await taxSummary(db, companyId, { taxYear: 2026 });
    expect([s.basedOnYear, s.exact]).toEqual([2025, false]);
    expect(byKey(s, "p.otherDeductionsMeals")).toMatchObject({
      line: "21",
      amountCents: 40_000n,
      deductibleCents: 20_000n,
    });
    expect(ledgerCodes(byKey(s, "p.nondeductibleExpenses"))).toEqual([["55500", 20_000n, "p.otherDeductionsMeals"]]);
    expect(byKey(s, "p.nondeductibleExpenses").line).toBe("K18c");
  });
});

describe("taxSummary: totals reconcile to the P&L (ruling F7)", () => {
  it.each<TaxForm>(["schedule_c", "s_corp_1120s", "partnership_1065", "c_corp_1120"])(
    "income − deductions − other = net income on %s",
    async (form) => {
      // Officer pay, a refund (contra-revenue), cost of goods, interest income, charity and a penalty: lines on every
      // part of the form, so each total is exercised.
      await post("2026-07-01", "53100", "10000", 500_000n);
      await post("2026-07-02", "41250", "10000", 12_300n);
      await post("2026-07-03", "51000", "10000", 45_600n);
      await post("2026-07-04", "10000", "43100", 7_800n);
      await post("2026-07-05", "55930", "10000", 9_900n);
      await post("2026-07-06", "56000", "10000", 3_300n);
      await post("2026-07-07", "37000", "10000", 100_000n);
      const { totals } = await taxSummary(db, companyId, { taxYear: 2026, form });
      expect(totals.incomeCents - totals.deductionsCents - totals.otherNetCents).toBe(await netIncome2026());
    },
  );

  it("an odd cent of meals stays with the remainder (the deductible half is truncated)", async () => {
    await post("2026-09-09", "55500", "10000", 1n);
    const s = await taxSummary(db, companyId, { taxYear: 2026, form: "s_corp_1120s" });
    expect(byKey(s, "s.otherDeductionsMeals").deductibleCents).toBe(20_000n);
    expect(byKey(s, "s.nondeductibleExpenses").amountCents).toBe(20_001n);
  });
});

describe("taxSummary: a ledger against its line's side lowers that line (review I2)", () => {
  /** A child ledger with no tax category: ruling F1 gives it the parent's line. */
  async function child(
    code: string,
    name: string,
    type: "revenue" | "expense",
    normalSide: "debit" | "credit",
    parent: string,
  ) {
    const { id } = await createLedger(
      db,
      companyId,
      { sortCode: code, name, type, normalSide, parentKey: parent },
      "test",
    );
    byCode.set(code, id);
  }
  const lines = (s: TaxSummary, section: string) => s.sections.find((x) => x.section === section)?.lines ?? [];

  it("a debit refunds child under 41300 lowers 1a by its amount; totals and net income are unchanged", async () => {
    const before = await taxSummary(db, companyId, { taxYear: 2026, form: "s_corp_1120s" });
    await child("41310", "Product Revenue: Refunds", "revenue", "debit", "41300");
    await post("2026-03-03", "41310", "10000", 12_300n);
    const s = await taxSummary(db, companyId, { taxYear: 2026, form: "s_corp_1120s" });
    const gross = byKey(s, "s.grossReceipts");
    expect([gross.amountCents, gross.deductibleCents]).toEqual([987_700n, 987_700n]);
    // The rows keep their own natural side, as the P&L shows them.
    expect(ledgerCodes(gross)).toEqual([
      ["41000", 1_000_000n, null],
      ["41310", 12_300n, null],
    ]);
    expect(s.totals.incomeCents).toBe(before.totals.incomeCents - 12_300n);
    expect(s.totals.incomeCents - s.totals.deductionsCents - s.totals.otherNetCents).toBe(await netIncome2026());
  });

  it("41250 Services Revenue: Refunds (debit) shows positive on 1b / line 2 and reduces income", async () => {
    await post("2026-03-03", "41250", "10000", 12_300n);
    const s = await taxSummary(db, companyId, { taxYear: 2026, form: "s_corp_1120s" });
    expect(byKey(s, "s.returnsAllowances")).toMatchObject({ line: "1b", amountCents: 12_300n });
    expect(s.totals.incomeCents).toBe(987_700n);
    const c = await taxSummary(db, companyId, { taxYear: 2026, form: "schedule_c" });
    expect(byKey(c, "sc.returnsAllowances")).toMatchObject({ line: "2", amountCents: 12_300n });
    expect(c.totals.incomeCents).toBe(987_700n);
  });

  it("a credit expense child lowers its deduction line; deduction lines add up to the totals", async () => {
    await child("54025", "Software refunds", "expense", "credit", "54020");
    await post("2026-04-04", "10000", "54025", 5_000n);
    const s = await taxSummary(db, companyId, { taxYear: 2026, form: "s_corp_1120s" });
    expect(byKey(s, "s.otherDeductions")).toMatchObject({ amountCents: 275_000n, deductibleCents: 275_000n });
    const deductions = lines(s, "deductions");
    expect(sum(deductions.map((l) => l.amountCents))).toBe(s.totals.deductionsCents);
    expect(sum(deductions.map((l) => l.deductibleCents ?? 0n))).toBe(s.totals.deductibleDeductionsCents);
    expect(s.totals.incomeCents - s.totals.deductionsCents - s.totals.otherNetCents).toBe(await netIncome2026());
  });
});

describe("taxSummary: refusals", () => {
  it("is NO_TAX_CLASSIFICATION without a classification, or with unknown", async () => {
    await expect(taxSummary(db, companyId, { taxYear: 2026 })).rejects.toMatchObject({
      code: "NO_TAX_CLASSIFICATION",
    });
    await classify("unknown");
    await expect(taxSummary(db, companyId, { taxYear: 2026 })).rejects.toMatchObject({
      code: "NO_TAX_CLASSIFICATION",
    });
  });

  it("is TAX_YEAR_UNSUPPORTED before the form's earliest catalog", async () => {
    await expect(taxSummary(db, companyId, { taxYear: 2019, form: "schedule_c" })).rejects.toMatchObject({
      code: "TAX_YEAR_UNSUPPORTED",
    });
  });
});

describe("taxSummaryCsv (ruling F8)", () => {
  it("starts with the disclaimer, then the header; rows lead with form and year", async () => {
    await classify("schedule_c");
    const csv = taxSummaryCsv(await taxSummary(db, companyId, { taxYear: 2026 }));
    const rows = csv.split("\r\n");
    // The disclaimer holds a comma, so it is quoted.
    expect(rows[0]).toBe('"Suggested mapping, not tax advice. Review it with your tax professional."');
    expect(rows[1]).toBe("Form,Tax year,Line,Label,Amount,Deductible amount,Deductible %,Rule,Rule source,Ledgers");
    const meals = rows.find((r) => r.startsWith("schedule_c,2026,24b,"));
    expect(meals).toMatch(/^schedule_c,2026,24b,Deductible meals,400\.00,200\.00,50,/);
    expect(meals).toContain(",https://www.irs.gov/pub/irs-pdf/i1040sc.pdf,55500 Meals: 400.00");
    expect(rows).toContain("schedule_c,2026,1,Gross receipts or sales,10000.00,,,,,41000 Sales Revenue: 10000.00");
    expect(rows).toContain("schedule_c,2026,,Net income (books),6750.00,,,,,");
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("adds the Based on row after the disclaimer when the year falls back, and names remainder rows", async () => {
    await classify("s_corp_1120s");
    const rows = taxSummaryCsv(await taxSummary(db, companyId, { taxYear: 2026 })).split("\r\n");
    expect(rows.slice(0, 3)).toEqual([
      '"Suggested mapping, not tax advice. Review it with your tax professional."',
      "Based on the 2025 form; confirm against the final",
      "Form,Tax year,Line,Label,Amount,Deductible amount,Deductible %,Rule,Rule source,Ledgers",
    ]);
    const k16c = rows.find((r) => r.startsWith("s_corp_1120s,2026,K16c,"));
    expect(k16c).toMatch(/,55500 Meals \(non-deductible part\): 200\.00$/);
  });
});
