import { type Cents, formatCents } from "../money.ts";
import type { TrialBalanceRow } from "../reports/trial-balance.ts";
import type { ReportColumn, ReportRow } from "../reports/types.ts";
import type { LineSection } from "./catalog/index.ts";
import type { TaxSummary, TaxSummaryLedger, TaxSummaryLine } from "./summary.ts";

// The quoting, decimals and CRLF lines are books-ui's `screens/reports/csv.ts`, repeated here because books-core
// can't import books-ui (ruling F17); `apps/books-local` tests that the two agree byte for byte.

/** `-123450n` → `-1234.50`: exact, no thousands separators. */
export const centsToDecimal = (cents: Cents): string => formatCents(cents).replaceAll(",", "");

/** One RFC 4180 field: quoted (with `"` doubled) when it holds a comma, quote or line break. */
export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/**
 * A text cell a spreadsheet won't run: one starting with `=`, `+`, `-`, `@`, a TAB or a CR gets a leading `'`. Text
 * columns only; amounts and dates are written as they are (`-300.00` stays a number).
 */
export const formulaSafe = (value: string): string => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

/** One CSV line: the fields quoted as needed, joined by commas, ending CRLF. */
export const csvLine = (fields: string[]): string => `${fields.map(csvField).join(",")}\r\n`;

const HEADER = [
  "Form",
  "Tax year",
  "Line",
  "Label",
  "Amount",
  "Deductible amount",
  "Deductible %",
  "Rule",
  "Rule source",
  "Ledgers",
];

/** `55500 Meals: 400.00`, or `55500 Meals (non-deductible part): 200.00` for a remainder row. */
const ledgerText = (l: TaxSummaryLedger): string =>
  `${l.code} ${l.name}${l.remainderOf === null ? "" : " (non-deductible part)"}: ${centsToDecimal(l.amountCents)}`;

/** The deductible column is for deductions; elsewhere the form amount is the amount, so the cell is blank. */
const deductibleField = (l: TaxSummaryLine, section: LineSection): string =>
  section === "deductions" && l.deductibleCents !== null ? centsToDecimal(l.deductibleCents) : "";

function lineFields(s: TaxSummary, section: LineSection, l: TaxSummaryLine): string[] {
  return [
    s.form,
    String(s.taxYear),
    l.line ?? "",
    l.label,
    centsToDecimal(l.amountCents),
    deductibleField(l, section),
    l.deductiblePct === null ? "" : String(l.deductiblePct),
    l.rule?.text ?? "",
    l.rule?.source ?? "",
    l.ledgers.map(ledgerText).join("; "),
  ];
}

/** The totals (ruling F7) as rows with no line number: income − deductions − other = net income. */
function totalRows(s: TaxSummary): string[][] {
  const { incomeCents, deductionsCents, deductibleDeductionsCents, otherNetCents } = s.totals;
  const row = (label: string, amount: Cents, deductible: Cents | null = null) => [
    s.form,
    String(s.taxYear),
    "",
    label,
    centsToDecimal(amount),
    deductible === null ? "" : centsToDecimal(deductible),
    "",
    "",
    "",
    "",
  ];
  return [
    row("Total income", incomeCents),
    row("Total deductions", deductionsCents, deductibleDeductionsCents),
    row("Other activity not on page 1 (net expense)", otherNetCents),
    row("Net income (books)", incomeCents - deductionsCents - otherNetCents),
  ];
}

/**
 * The tax summary as CSV (ruling F8): the disclaimer row, the "Based on the <year> form" row when the year's own
 * catalog isn't shipped, the header, a row per line (sections in form order), then the totals. CRLF lines.
 */
export function taxSummaryCsv(s: TaxSummary): string {
  const lines = s.sections.flatMap((section) => section.lines.map((l) => lineFields(s, section.section, l)));
  return [[s.disclaimer], ...(s.caveat === null ? [] : [[s.caveat]]), HEADER, ...lines, ...totalRows(s)]
    .map(csvLine)
    .join("");
}

// ---------- Reports (twins of books-ui's `reportCsv` over its report models, and `trialBalanceCsv`) ----------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A report column's label as books-ui shows it: `2026-01` → `Jan 2026`, `2026-Q1` → `Q1 2026`, others as given. */
export function columnLabel(label: string): string {
  const month = /^(\d{4})-(\d{2})$/.exec(label);
  if (month) return `${MONTHS[Number(month[2]) - 1]} ${month[1]}`;
  const quarter = /^(\d{4})-(Q[1-4])$/.exec(label);
  return quarter ? `${quarter[2]} ${quarter[1]}` : label;
}

const sum = (values: Cents[]): Cents => values.reduce((a, b) => a + b, 0n);

/** Every row depth-first, its name indented two spaces per level, then `values(row)` as decimals. */
function rowLines(rows: ReportRow[], depth: number, values: (r: ReportRow) => Cents[]): string[] {
  return rows.flatMap((r) => [
    csvLine([`${"  ".repeat(depth)}${r.name}`, ...values(r).map(centsToDecimal)]),
    ...rowLines(r.children, depth + 1, values),
  ]);
}

/**
 * A profit & loss as books-ui exports it with a Total column (any period but `total`): `Account`, the column labels
 * and `Total`, then every row with its totals and their sum.
 */
export function profitAndLossCsv(pl: { columns: ReportColumn[]; rows: ReportRow[] }): string {
  const header = csvLine(["Account", ...pl.columns.map((c) => columnLabel(c.label)), "Total"]);
  return [header, ...rowLines(pl.rows, 0, (r) => [...r.totalAmounts, sum(r.totalAmounts)])].join("");
}

/** A balance sheet as books-ui exports it: its rows' totals, then the check row (0.00 when it balances). */
export function balanceSheetCsv(bs: { columns: ReportColumn[]; rows: ReportRow[] }): string {
  const header = csvLine(["Account", ...bs.columns.map((c) => columnLabel(c.label))]);
  const of = (type: string, i: number): Cents => bs.rows.find((r) => r.type === type)?.totalAmounts[i] ?? 0n;
  const check = bs.columns.map((_, i) => of("asset", i) - (of("liability", i) + of("equity", i)));
  const footer = csvLine(["Check: Assets − (Liabilities + Equity)", ...check.map(centsToDecimal)]);
  return [header, ...rowLines(bs.rows, 0, (r) => r.totalAmounts), footer].join("");
}

/** A trial balance as books-ui exports it: Code, Account, Debit, Credit, then the totals. */
export function trialBalanceCsv(tb: { rows: TrialBalanceRow[]; totalDebits: Cents; totalCredits: Cents }): string {
  const rows = tb.rows.map((r) =>
    csvLine([r.sortCode, r.name, centsToDecimal(r.debitCents), centsToDecimal(r.creditCents)]),
  );
  const total = csvLine(["", "Total", centsToDecimal(tb.totalDebits), centsToDecimal(tb.totalCredits)]);
  return [csvLine(["Code", "Account", "Debit", "Credit"]), ...rows, total].join("");
}
