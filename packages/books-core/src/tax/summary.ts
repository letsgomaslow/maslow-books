import type { BooksDb } from "../db/client.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { getBusinessProfile } from "../profile/business-profile.ts";
import {
  catalogFor,
  type FormCatalog,
  fallbackCaveat,
  type LineSection,
  lineOf,
  REVIEW_KEY,
  TAX_DISCLAIMER,
  type TaxForm,
  type TaxLine,
  type TaxRule,
} from "./catalog/index.ts";
import { TaxError } from "./errors.ts";
import { isUncategorized, type LedgerRow, resolveAll, yearActivity } from "./mapping.ts";

/** One ledger's part of a line: its year's activity, or (`remainderOf` set) the non-deductible part of another line. */
export interface TaxSummaryLedger {
  ledgerId: string;
  code: string;
  name: string;
  /** On the ledger's normal side; for a remainder row, the part of its amount not deductible on `remainderOf`. */
  amountCents: Cents;
  /** The line key whose non-deductible remainder this is (entity-form meals → K16c / K18c / M-1 5c); else null. */
  remainderOf: string | null;
}

export interface TaxSummaryLine {
  key: string;
  /** As printed (`20`, `K16c`); null for a line not on the form. */
  line: string | null;
  label: string;
  /** The book amount: the sum of its ledgers' amounts (remainder rows included). */
  amountCents: Cents;
  /** What goes on the form (ruling F6): the amount, limited by `deductiblePct`; null for a line not on the form. */
  deductibleCents: Cents | null;
  deductiblePct: number | null;
  rule: TaxRule | null;
  note: string | null;
  ledgers: TaxSummaryLedger[];
}

export interface TaxSummarySection {
  section: LineSection;
  lines: TaxSummaryLine[];
}

/**
 * P&L activity by where it lands (ruling F7): `incomeCents − deductionsCents − otherNetCents` is the P&L's net
 * income. Remainder rows split a deduction ledger and add nothing, so they are in no total.
 */
export interface TaxSummaryTotals {
  /** Page-1 income: income lines less returns and cost of goods sold (credit-positive). */
  incomeCents: Cents;
  /** Book amount on page-1 deduction lines. */
  deductionsCents: Cents;
  /** What the form deducts on those lines (meals at their percentage). */
  deductibleDeductionsCents: Cents;
  /** Every other P&L ledger (schedules, not on the form, review): expenses positive, income negative. */
  otherNetCents: Cents;
}

export interface TaxSummaryUnmapped {
  ledgerId: string;
  code: string;
  name: string;
  amountCents: Cents;
}

export interface TaxSummary {
  form: TaxForm;
  formName: string;
  taxYear: number;
  basedOnYear: number;
  exact: boolean;
  disclaimer: string;
  /** "Based on the <year> form; confirm against the final" when `exact` is false; else null. */
  caveat: string | null;
  period: { from: string; to: string };
  sections: TaxSummarySection[];
  totals: TaxSummaryTotals;
  /** Ledgers with activity whose line is `review`. */
  unmapped: TaxSummaryUnmapped[];
  /** Activity on the uncategorized in/out ledgers, each on its normal side. */
  uncategorizedCents: Cents;
}

const SECTION_ORDER: readonly LineSection[] = ["income", "cogs", "deductions", "scheduleK", "scheduleM1", "notOnForm"];

/** A ledger with activity in the year, on its effective line. */
interface Posted {
  row: LedgerRow;
  line: TaxLine;
  /** Debit-positive. */
  debit: Cents;
  /** On the ledger's normal side. */
  amount: Cents;
}

const isProfitAndLoss = (r: LedgerRow): boolean => r.type === "revenue" || r.type === "expense";

/** `amount × pct / 100`, truncated toward zero (bigint division); the whole amount when there is no percentage. */
const deductiblePart = (amount: Cents, pct: number | null): Cents =>
  pct === null ? amount : (amount * BigInt(pct)) / 100n;

/** The form the business profile names; `NO_TAX_CLASSIFICATION` when it names none (or `unknown`). */
async function profileForm(db: DbOrTx, companyId: string): Promise<TaxForm> {
  const { taxClassification } = await getBusinessProfile(db, companyId);
  if (taxClassification === null || taxClassification === "unknown") {
    throw new TaxError("NO_TAX_CLASSIFICATION", "Choose the business's tax classification in Settings first");
  }
  return taxClassification;
}

/** Ledgers with activity, by code. A balance-sheet or equity ledger shows only when it lands on a form line. */
function postedLedgers(rows: LedgerRow[], lines: Map<string, { line: TaxLine }>, debits: Map<string, Cents>): Posted[] {
  const out: Posted[] = [];
  for (const row of [...rows].sort((a, b) => (a.sortCode < b.sortCode ? -1 : 1))) {
    const debit = debits.get(row.id) ?? 0n;
    const line = lines.get(row.id)?.line;
    if (debit === 0n || !line) continue;
    if (!isProfitAndLoss(row) && line.section === "notOnForm") continue;
    out.push({ row, line, debit, amount: row.normalSide === "credit" ? -debit : debit });
  }
  return out;
}

const ledgerOf = (p: Posted, amountCents: Cents, remainderOf: string | null): TaxSummaryLedger => ({
  ledgerId: p.row.id,
  code: p.row.sortCode,
  name: p.row.name,
  amountCents,
  remainderOf,
});

function mustLine(catalog: FormCatalog, key: string): TaxLine {
  const found = lineOf(catalog, key);
  if (!found) throw new Error(`Catalog ${catalog.form} ${catalog.taxYear} has no line ${key}`);
  return found;
}

/** Each line's ledger rows, by line key: the ledgers on it, then the remainders other lines send it (ruling F6). */
function ledgersByLine(catalog: FormCatalog, posted: Posted[]): Map<string, TaxSummaryLedger[]> {
  const byLine = new Map<string, TaxSummaryLedger[]>();
  const add = (key: string, row: TaxSummaryLedger) => byLine.set(key, [...(byLine.get(key) ?? []), row]);
  for (const p of posted) add(p.line.key, ledgerOf(p, p.amount, null));
  for (const p of posted) {
    const { key, deductiblePct, remainderLineKey } = p.line;
    const remainder = p.amount - deductiblePart(p.amount, deductiblePct);
    if (remainderLineKey === null || remainder === 0n) continue;
    add(mustLine(catalog, remainderLineKey).key, ledgerOf(p, remainder, key));
  }
  return byLine;
}

/**
 * What goes on the form (ruling F6): a line with a percentage takes that part of each of its own ledgers (such a line
 * never receives remainders); any other line on the form takes its whole amount; a line not on the form, nothing.
 */
function formAmount(line: TaxLine, ledgers: TaxSummaryLedger[], amount: Cents): Cents | null {
  if (line.section === "notOnForm") return null;
  if (line.deductiblePct === null) return amount;
  return ledgers
    .filter((l) => l.remainderOf === null)
    .reduce((sum, l) => sum + deductiblePart(l.amountCents, line.deductiblePct), 0n);
}

function summaryLine(line: TaxLine, ledgers: TaxSummaryLedger[]): TaxSummaryLine {
  const amount = ledgers.reduce((sum, l) => sum + l.amountCents, 0n);
  return {
    key: line.key,
    line: line.line,
    label: line.label,
    amountCents: amount,
    deductibleCents: formAmount(line, ledgers, amount),
    deductiblePct: line.deductiblePct,
    rule: line.rule,
    note: line.note,
    ledgers,
  };
}

/** The lines with activity, by section in form order, each in catalog order. */
function sectionsOf(catalog: FormCatalog, posted: Posted[]): TaxSummarySection[] {
  const byLine = ledgersByLine(catalog, posted);
  return SECTION_ORDER.map((section) => ({
    section,
    lines: catalog.lines
      .filter((l) => l.section === section && byLine.has(l.key))
      .map((l) => summaryLine(l, byLine.get(l.key) ?? [])),
  })).filter((s) => s.lines.length > 0);
}

/** Totals from each P&L ledger's own activity, by its line's section (ruling F7). */
function totalsOf(posted: Posted[]): TaxSummaryTotals {
  const t: TaxSummaryTotals = {
    incomeCents: 0n,
    deductionsCents: 0n,
    deductibleDeductionsCents: 0n,
    otherNetCents: 0n,
  };
  for (const p of posted) {
    if (!isProfitAndLoss(p.row)) continue;
    const { section, deductiblePct } = p.line;
    if (section === "income" || section === "cogs") t.incomeCents -= p.debit;
    else if (section === "deductions") {
      t.deductionsCents += p.debit;
      const part = deductiblePart(p.amount, deductiblePct);
      t.deductibleDeductionsCents += p.row.normalSide === "credit" ? -part : part;
    } else t.otherNetCents += p.debit;
  }
  return t;
}

/**
 * The books by tax-form line for a calendar year (cash basis, the P&L's numbers): `form` defaults to the business
 * profile's tax classification (`NO_TAX_CLASSIFICATION` when it has none). Each line lists its ledgers; a line with a
 * deductible percentage shows its deductible amount, and on entity forms the rest appears on its remainder line.
 * Uses the year's catalog, or the latest earlier one (`exact` false, with the caveat).
 */
export async function taxSummary(
  db: BooksDb,
  companyId: string,
  opts: { taxYear: number; form?: TaxForm },
): Promise<TaxSummary> {
  const form = opts.form ?? (await profileForm(db, companyId));
  const { catalog, basedOnYear, exact } = catalogFor(form, opts.taxYear);
  const { rows, lines } = await resolveAll(db, companyId, form, opts.taxYear);
  const posted = postedLedgers(rows, lines, await yearActivity(db, companyId, opts.taxYear));
  const unmapped = posted
    .filter((p) => p.line.key === REVIEW_KEY)
    .map(({ row, amount }) => ({ ledgerId: row.id, code: row.sortCode, name: row.name, amountCents: amount }));
  return {
    form,
    formName: catalog.formName,
    taxYear: opts.taxYear,
    basedOnYear,
    exact,
    disclaimer: TAX_DISCLAIMER,
    caveat: fallbackCaveat(basedOnYear, exact),
    period: { from: `${opts.taxYear}-01-01`, to: `${opts.taxYear}-12-31` },
    sections: sectionsOf(catalog, posted),
    totals: totalsOf(posted),
    unmapped,
    uncategorizedCents: posted.filter((p) => isUncategorized(p.row)).reduce((sum, p) => sum + p.amount, 0n),
  };
}
