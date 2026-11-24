import { type Cents, formatCents } from "../money.ts";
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

const csvLine = (fields: string[]): string => `${fields.map(csvField).join(",")}\r\n`;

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
