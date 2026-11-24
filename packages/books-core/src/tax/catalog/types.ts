import type { TaxCategory } from "../../chart/tax-categories.ts";
import type { TaxClassification } from "../../profile/fields.ts";

/** A tax return a business files: the profile's `TaxClassification` minus `unknown`. */
export type TaxForm = Exclude<TaxClassification, "unknown">;
export const TAX_FORMS = [
  "schedule_c",
  "partnership_1065",
  "s_corp_1120s",
  "c_corp_1120",
] as const satisfies readonly TaxForm[];

/** Where a line sits: page 1 (income, COGS, deductions), a schedule, or nowhere on the form. */
export type LineSection = "income" | "cogs" | "deductions" | "scheduleK" | "scheduleM1" | "notOnForm";

/** A rule the IRS states, quoted from the source and section it was read in. */
export interface TaxRule {
  text: string;
  /** The URL the text was read from (fetched on the catalog's verification date). */
  source: string;
  /** The heading it sits under, e.g. `Line 24b — Amount of deduction`. */
  section: string;
}

/** One line of a form, for one tax year (its catalog's `taxYear`). */
export interface TaxLine {
  /** Stable across years and named by meaning (ruling F2): `sc.interestOther` is 16b in 2025 and 16c in 2026. */
  key: string;
  /** As printed: `24b`, `K16d`, `M-1 5c`; null for a `notOnForm` line. */
  line: string | null;
  label: string;
  section: LineSection;
  /** The share of the book amount that is deductible (50 for meals); null when the whole amount is. */
  deductiblePct: number | null;
  /** Where the non-deductible remainder goes (entity-form meals → K16c / K18c / M-1 5c), when it goes anywhere. */
  remainderLineKey: string | null;
  /** The form PDF the line was read from; null for a `notOnForm` line (not an IRS line). */
  source: string | null;
  rule: TaxRule | null;
  note: string | null;
}

/** What a tax category suggests on a form: a line, with an optional note and the rule behind the choice. */
export interface Suggestion {
  lineKey: string;
  note: string | null;
  rule: TaxRule | null;
}

export interface FormCatalog {
  form: TaxForm;
  taxYear: number;
  formName: string;
  /** The form PDF the lines were read from. */
  source: string;
  /** The instructions the rules were read from. */
  instructions: string;
  lines: TaxLine[];
  /** Total over every tax category (ruling F3). */
  suggest: Record<TaxCategory, Suggestion>;
}

/** The categories a form's "other deductions" catch-all may take (ruling F3: deductible expenses only). */
export const EXPENSE_CATEGORIES = [
  "advertising",
  "carTruck",
  "commissions",
  "contractLabor",
  "depreciation",
  "employeeBenefits",
  "insurance",
  "interestMortgage",
  "interestOther",
  "legalProfessional",
  "officeExpense",
  "retirementPlans",
  "rentEquipment",
  "rentProperty",
  "repairs",
  "supplies",
  "taxesLicenses",
  "travel",
  "meals",
  "utilities",
  "wages",
  "badDebts",
  "otherExpenses",
] as const satisfies readonly TaxCategory[];

type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
type OtherCategory = Exclude<TaxCategory, ExpenseCategory>;

/** Every non-expense category named, any expense category named or else sent to the catch-all line. */
export type SuggestTable = Record<OtherCategory, Suggestion> & Partial<Record<ExpenseCategory, Suggestion>>;

/** A suggestion of `lineKey`, with an optional note and rule. */
export const to = (lineKey: string, note: string | null = null, rule: TaxRule | null = null): Suggestion => ({
  lineKey,
  note,
  rule,
});

/** The full suggestion table: the named entries, then the catch-all for the expense categories not named. */
export function suggestions(named: SuggestTable, catchAll: string): Record<TaxCategory, Suggestion> {
  const rest = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, to(catchAll)])) as Record<
    ExpenseCategory,
    Suggestion
  >;
  return { ...rest, ...named };
}

/** A page-1 or schedule line read from `source`. */
export function line(
  source: string,
  key: string,
  printed: string,
  label: string,
  section: Exclude<LineSection, "notOnForm">,
  extra: Partial<Pick<TaxLine, "deductiblePct" | "remainderLineKey" | "rule" | "note">> = {},
): TaxLine {
  return {
    key,
    line: printed,
    label,
    section,
    deductiblePct: null,
    remainderLineKey: null,
    source,
    rule: null,
    note: null,
    ...extra,
  };
}

const notOnForm = (key: string, label: string): TaxLine => ({
  key,
  line: null,
  label,
  section: "notOnForm",
  deductiblePct: null,
  remainderLineKey: null,
  source: null,
  rule: null,
  note: null,
});

/** The line every unmapped ledger shows (`review`). */
export const REVIEW_KEY = "review";
export const BALANCE_SHEET_KEY = "balanceSheet";
export const OWNER_EQUITY_KEY = "ownerEquity";
export const NON_DEDUCTIBLE_KEY = "nonDeductible";

/** The lines every form has that aren't on it. */
export const NOT_ON_FORM_LINES: readonly TaxLine[] = [
  notOnForm(BALANCE_SHEET_KEY, "Balance sheet — not on the income statement"),
  notOnForm(OWNER_EQUITY_KEY, "Owner contributions and draws — not a deduction"),
  notOnForm(NON_DEDUCTIBLE_KEY, "Not deductible"),
  notOnForm(REVIEW_KEY, "Not mapped — review"),
];

/** The disclaimer shown verbatim wherever tax lines appear (plan 4). */
export const TAX_DISCLAIMER = "Suggested mapping, not tax advice. Review it with your tax professional.";
