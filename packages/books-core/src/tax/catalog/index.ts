import { TaxError } from "../errors.ts";
import { F1065_2025 } from "./f1065-2025.ts";
import { F1120_2025 } from "./f1120-2025.ts";
import { F1120S_2025 } from "./f1120s-2025.ts";
import { SCHEDULE_C_2025 } from "./schedule-c-2025.ts";
import { SCHEDULE_C_2026 } from "./schedule-c-2026.ts";
import type { FormCatalog, TaxForm, TaxLine } from "./types.ts";

export {
  BALANCE_SHEET_KEY,
  EXPENSE_CATEGORIES,
  type FormCatalog,
  type LineSection,
  NON_DEDUCTIBLE_KEY,
  NOT_ON_FORM_LINES,
  OWNER_EQUITY_KEY,
  REVIEW_KEY,
  type Suggestion,
  TAX_DISCLAIMER,
  TAX_FORMS,
  type TaxForm,
  type TaxLine,
  type TaxRule,
} from "./types.ts";

/** Every shipped catalog (spec decision 16: 2025 for all four forms, 2026 for Schedule C). */
export const TAX_CATALOGS: readonly FormCatalog[] = [
  SCHEDULE_C_2025,
  SCHEDULE_C_2026,
  F1065_2025,
  F1120S_2025,
  F1120_2025,
];

export interface CatalogChoice {
  catalog: FormCatalog;
  /** The year of the catalog used: `taxYear` itself when `exact`, else the latest earlier year. */
  basedOnYear: number;
  exact: boolean;
}

/**
 * The form's catalog for `taxYear`: that year's when shipped, else the latest earlier year (`exact: false`, shown as
 * "Based on the <year> form"). A year before the earliest catalog is `TAX_YEAR_UNSUPPORTED`.
 */
export function catalogFor(form: TaxForm, taxYear: number): CatalogChoice {
  const earlier = TAX_CATALOGS.filter((c) => c.form === form && c.taxYear <= taxYear).sort(
    (a, b) => b.taxYear - a.taxYear,
  );
  const catalog = earlier[0];
  if (!catalog) throw new TaxError("TAX_YEAR_UNSUPPORTED", `No ${form} line catalog for tax year ${taxYear}`);
  return { catalog, basedOnYear: catalog.taxYear, exact: catalog.taxYear === taxYear };
}

/** "Based on the 2025 form; confirm against the final" for a fallback year (`exact` false); null for the year's own. */
export function fallbackCaveat(basedOnYear: number, exact: boolean): string | null {
  return exact ? null : `Based on the ${basedOnYear} form; confirm against the final`;
}

/** The form's latest catalog: what an "every year" mapping is checked against. */
export function latestCatalog(form: TaxForm): FormCatalog {
  return catalogFor(form, Number.MAX_SAFE_INTEGER).catalog;
}

/** The line with `key` in `catalog`, if it has one. */
export function lineOf(catalog: FormCatalog, key: string): TaxLine | undefined {
  return catalog.lines.find((l) => l.key === key);
}
