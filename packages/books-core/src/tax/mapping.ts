import { and, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import { STARTER_CHART } from "../chart/starter.ts";
import type { TaxCategory } from "../chart/tax-categories.ts";
import type { BooksDb } from "../db/client.ts";
import { ledgers, ledgerTaxLines } from "../db/schema.ts";
import { type DbOrTx, writeAudit } from "../ledger/audit.ts";
import { loadCompany, loadWritableCompany } from "../ledger/company-state.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { ledgerActivity } from "../reports/activity.ts";
import {
  catalogFor,
  type FormCatalog,
  fallbackCaveat,
  latestCatalog,
  lineOf,
  OWNER_EQUITY_KEY,
  REVIEW_KEY,
  TAX_DISCLAIMER,
  type TaxForm,
  type TaxLine,
  type TaxRule,
} from "./catalog/index.ts";
import { TaxError } from "./errors.ts";

/** `user`: the owner chose it; `suggested`: from the ledger's tax category; `default`: nothing suggests a line. */
export type MappingSource = "user" | "suggested" | "default";

export interface EffectiveLine {
  line: TaxLine;
  source: MappingSource;
  /** The suggestion's note and rule (null for the owner's own choice). */
  note: string | null;
  rule: TaxRule | null;
}

export type LedgerRow = Pick<
  typeof ledgers.$inferSelect,
  "id" | "sortCode" | "name" | "type" | "normalSide" | "parentId" | "requiredPurpose" | "taxCategory"
>;

const LEDGER_COLUMNS = {
  id: ledgers.id,
  sortCode: ledgers.sortCode,
  name: ledgers.name,
  type: ledgers.type,
  normalSide: ledgers.normalSide,
  parentId: ledgers.parentId,
  requiredPurpose: ledgers.requiredPurpose,
  taxCategory: ledgers.taxCategory,
};

const STARTER_BY_CODE = new Map(STARTER_CHART.map((l) => [l.sortCode, l]));

/**
 * Which uncategorized ledger this is (`uncatInflow` / `uncatOutflow`), by its system purpose (or, with no category,
 * the starter chart's for its code, as for Mercury's 59900); null for any other ledger.
 */
export function uncategorizedPurpose(l: LedgerRow): "uncatInflow" | "uncatOutflow" | null {
  const purpose =
    l.requiredPurpose ?? (l.taxCategory === null ? STARTER_BY_CODE.get(l.sortCode)?.requiredPurpose : undefined);
  return purpose === "uncatInflow" || purpose === "uncatOutflow" ? purpose : null;
}

/** An uncategorized in/out ledger (see `uncategorizedPurpose`). */
export function isUncategorized(l: LedgerRow): boolean {
  return uncategorizedPurpose(l) !== null;
}

/**
 * The ledger's tax category; when it has none (Mercury's ledgers), ruling F1: the starter chart's for the same code,
 * else the parent's (resolved the same way), else by type (balance sheet; equity), else null (a P&L ledger).
 */
function resolveCategory(l: LedgerRow, byId: Map<string, LedgerRow>, depth = 0): TaxCategory | null {
  if (l.taxCategory !== null) return l.taxCategory;
  const starter = STARTER_BY_CODE.get(l.sortCode)?.taxCategory;
  if (starter) return starter;
  const parent = l.parentId === null ? undefined : byId.get(l.parentId);
  const inherited = parent && depth < byId.size ? resolveCategory(parent, byId, depth + 1) : null;
  if (inherited) return inherited;
  if (l.type === "asset" || l.type === "liability") return "balanceSheet";
  return l.type === "equity" ? "ownerEquity" : null;
}

function mustLine(catalog: FormCatalog, key: string): TaxLine {
  const found = lineOf(catalog, key);
  if (!found) throw new Error(`Catalog ${catalog.form} ${catalog.taxYear} has no line ${key}`);
  return found;
}

/** What the ledger's category suggests (rulings F5, F1, F4, in that order), or `review`. */
function suggestedLine(catalog: FormCatalog, l: LedgerRow, byId: Map<string, LedgerRow>): EffectiveLine {
  const review = (source: MappingSource): EffectiveLine => ({
    line: mustLine(catalog, REVIEW_KEY),
    source,
    note: null,
    rule: null,
  });
  if (isUncategorized(l)) return review("suggested");
  const category = resolveCategory(l, byId);
  if (category === null) return review("default");
  if (category === "ownerEquity" && l.normalSide === "credit") {
    return { line: mustLine(catalog, OWNER_EQUITY_KEY), source: "suggested", note: null, rule: null };
  }
  const s = catalog.suggest[category];
  return { line: mustLine(catalog, s.lineKey), source: "suggested", note: s.note, rule: s.rule };
}

/** The owner's choice for the year, else for every year, used only when its key is in this year's catalog. */
function userLine(catalog: FormCatalog, forYear?: string, everyYear?: string): EffectiveLine | null {
  for (const key of [forYear, everyYear]) {
    const found = key === undefined ? undefined : lineOf(catalog, key);
    if (found) return { line: found, source: "user", note: null, rule: null };
  }
  return null;
}

export interface Resolved {
  rows: LedgerRow[];
  lines: Map<string, EffectiveLine>;
}

/** Every ledger of the company and its effective line on `form` for `taxYear`, in two queries. */
export async function resolveAll(db: DbOrTx, companyId: string, form: TaxForm, taxYear: number): Promise<Resolved> {
  const { catalog } = catalogFor(form, taxYear);
  await loadCompany(db, companyId);
  const rows = await db.select(LEDGER_COLUMNS).from(ledgers).where(eq(ledgers.companyId, companyId));
  const choices = await db
    .select({ ledgerId: ledgerTaxLines.ledgerId, taxYear: ledgerTaxLines.taxYear, lineKey: ledgerTaxLines.lineKey })
    .from(ledgerTaxLines)
    .where(
      and(
        eq(ledgerTaxLines.companyId, companyId),
        eq(ledgerTaxLines.form, form),
        or(eq(ledgerTaxLines.taxYear, taxYear), isNull(ledgerTaxLines.taxYear)),
      ),
    );
  const forYear = new Map(choices.filter((c) => c.taxYear !== null).map((c) => [c.ledgerId, c.lineKey]));
  const everyYear = new Map(choices.filter((c) => c.taxYear === null).map((c) => [c.ledgerId, c.lineKey]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const lines = new Map(
    rows.map((r) => [
      r.id,
      userLine(catalog, forYear.get(r.id), everyYear.get(r.id)) ?? suggestedLine(catalog, r, byId),
    ]),
  );
  return { rows, lines };
}

/**
 * Each ledger's line on `form` for `taxYear` (the year's catalog, or the latest earlier one): the owner's choice for
 * that year, else their every-year choice when its key exists in that catalog, else the suggestion from the tax
 * category, else `review`. `TAX_YEAR_UNSUPPORTED` before the form's earliest catalog.
 */
export async function effectiveLines(
  db: DbOrTx,
  companyId: string,
  form: TaxForm,
  taxYear: number,
): Promise<Map<string, EffectiveLine>> {
  return (await resolveAll(db, companyId, form, taxYear)).lines;
}

/** One ledger's line (see `effectiveLines`); NOT_FOUND for a ledger the company doesn't have. */
export async function effectiveLine(
  db: DbOrTx,
  companyId: string,
  ledgerId: string,
  form: TaxForm,
  taxYear: number,
): Promise<EffectiveLine> {
  const found = (await effectiveLines(db, companyId, form, taxYear)).get(ledgerId);
  if (!found) throw new NotFoundError(`Ledger ${ledgerId} not found`);
  return found;
}

/** The owner's choice of a ledger's line: for one tax year, or every year (`taxYear` null); `lineKey` null clears it. */
export interface TaxLineChoice {
  ledgerId: string;
  form: TaxForm;
  taxYear: number | null;
  lineKey: string | null;
}

/** The catalog a choice is checked against: its year's (or the latest earlier), or the form's latest for every year. */
function catalogForChoice(input: TaxLineChoice): FormCatalog {
  if (input.taxYear === null) return latestCatalog(input.form);
  if (!Number.isSafeInteger(input.taxYear)) {
    throw new TaxError("TAX_YEAR_UNSUPPORTED", `Tax year ${input.taxYear} is not a year`);
  }
  return catalogFor(input.form, input.taxYear).catalog;
}

function choiceWhere(companyId: string, input: TaxLineChoice): SQL | undefined {
  return and(
    eq(ledgerTaxLines.companyId, companyId),
    eq(ledgerTaxLines.ledgerId, input.ledgerId),
    eq(ledgerTaxLines.form, input.form),
    input.taxYear === null ? isNull(ledgerTaxLines.taxYear) : eq(ledgerTaxLines.taxYear, input.taxYear),
  );
}

/** Store the choice (upsert on company, ledger, form and year, NULLS NOT DISTINCT), or delete it when cleared. */
async function writeChoice(tx: DbOrTx, companyId: string, choice: TaxLineChoice): Promise<void> {
  const { ledgerId, form, taxYear, lineKey } = choice;
  if (lineKey === null) {
    await tx.delete(ledgerTaxLines).where(choiceWhere(companyId, choice));
    return;
  }
  await tx
    .insert(ledgerTaxLines)
    .values({ companyId, ledgerId, form, taxYear, lineKey, source: "user" })
    .onConflictDoUpdate({
      target: [ledgerTaxLines.companyId, ledgerTaxLines.ledgerId, ledgerTaxLines.form, ledgerTaxLines.taxYear],
      set: { lineKey, source: "user", updatedAt: sql`now()` },
    });
}

/**
 * A choice as sent. With an every-year choice (`taxYear` null), `clearYear` also clears that year's own choice in the
 * same transaction: a year's own choice wins over the every-year one, so without it the change wouldn't show there.
 */
export interface TaxLineChange extends TaxLineChoice {
  clearYear?: number;
}

/** The key is in the catalog the choice is checked against; `clearYear` only goes with an every-year choice. */
function checkChange(input: TaxLineChange): void {
  const catalog = catalogForChoice(input);
  if (input.lineKey !== null && !lineOf(catalog, input.lineKey)) {
    throw new TaxError("UNKNOWN_TAX_LINE", `${input.lineKey} is not a line of ${catalog.formName} ${catalog.taxYear}`);
  }
  if (input.clearYear !== undefined && (input.taxYear !== null || !Number.isSafeInteger(input.clearYear))) {
    throw new Error("clearYear goes only with an every-year choice (taxYear null) and must be a year");
  }
}

/** The stored key for the choice's ledger, form and year (null when there is none). */
async function storedKey(tx: DbOrTx, companyId: string, choice: TaxLineChoice): Promise<string | null> {
  const [row] = await tx
    .select({ lineKey: ledgerTaxLines.lineKey })
    .from(ledgerTaxLines)
    .where(choiceWhere(companyId, choice));
  return row?.lineKey ?? null;
}

async function mustOwnLedger(tx: DbOrTx, companyId: string, ledgerId: string): Promise<void> {
  const [owned] = await tx
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.id, ledgerId)));
  if (!owned) throw new NotFoundError(`Ledger ${ledgerId} not found`);
}

/**
 * Choose a ledger's line on a form, for one year or every year, or clear the choice (`lineKey` null: back to the
 * suggestion); an every-year choice may also clear one year's own choice (`clearYear`). `UNKNOWN_TAX_LINE` when the
 * key isn't in that year's catalog (for every year: the latest); `READ_ONLY_COMPANY` on the mirror; NOT_FOUND for
 * another company's ledger. Closed years stay editable (not journal data). One transaction and one `tax.map` audit
 * row (with `clearYear` and the year's `yearLineKey` when a year was cleared); a change that changes nothing writes
 * nothing.
 */
export async function setLedgerTaxLine(
  db: DbOrTx,
  companyId: string,
  input: TaxLineChange,
  actor: string,
): Promise<TaxLineChoice> {
  checkChange(input);
  const { ledgerId, form, taxYear, lineKey } = input;
  const choice: TaxLineChoice = { ledgerId, form, taxYear, lineKey };
  const clear = input.clearYear === undefined ? null : { ...choice, taxYear: input.clearYear, lineKey: null };
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    await mustOwnLedger(tx, companyId, ledgerId);
    const before = await storedKey(tx, companyId, choice);
    const yearBefore = clear ? await storedKey(tx, companyId, clear) : null;
    if (before === lineKey && yearBefore === null) return choice;
    await writeChoice(tx, companyId, choice);
    if (clear && yearBefore !== null) await writeChoice(tx, companyId, clear);
    const cleared = (yearLineKey: string | null) => (clear ? { clearYear: clear.taxYear, yearLineKey } : {});
    await writeAudit(tx, companyId, {
      actor,
      action: "tax.map",
      entityType: "ledger",
      entityId: ledgerId,
      before: { form, taxYear, lineKey: before, ...cleared(yearBefore) },
      after: { form, taxYear, lineKey, ...cleared(null) },
    });
    return choice;
  });
}

export interface TaxMappingRow {
  ledgerId: string;
  code: string;
  name: string;
  type: LedgerRow["type"];
  /** As stored (null for ledgers from Mercury: their line is then suggested by code, parent or type). */
  taxCategory: TaxCategory | null;
  line: TaxLine;
  source: MappingSource;
  note: string | null;
  rule: TaxRule | null;
  /** Activity dated in the tax year, on the ledger's normal side (positive = its usual direction). */
  activityCents: Cents;
}

export interface TaxMapping {
  form: TaxForm;
  taxYear: number;
  basedOnYear: number;
  exact: boolean;
  disclaimer: string;
  /** "Based on the <year> form; confirm against the final" when the year's own catalog isn't shipped; else null. */
  caveat: string | null;
  ledgers: TaxMappingRow[];
}

/** Debit-positive activity per ledger for the calendar year (the caller turns it to the ledger's natural side). */
export async function yearActivity(db: BooksDb, companyId: string, taxYear: number): Promise<Map<string, Cents>> {
  const column = { startDate: `${taxYear}-01-01`, endDate: `${taxYear}-12-31` };
  const activity = await ledgerActivity(db, companyId, [column], "activity");
  return new Map([...activity].map(([id, [cents]]) => [id, cents ?? 0n]));
}

/**
 * The mapping screen's rows, by sort code: every P&L ledger, plus balance-sheet and equity ledgers with activity in
 * the year; each with its effective line and the year's activity. `basedOnYear`/`exact` say which catalog was used.
 */
export async function listTaxMapping(
  db: BooksDb,
  companyId: string,
  opts: { form: TaxForm; taxYear: number },
): Promise<TaxMapping> {
  const { basedOnYear, exact } = catalogFor(opts.form, opts.taxYear);
  const { rows, lines } = await resolveAll(db, companyId, opts.form, opts.taxYear);
  const activity = await yearActivity(db, companyId, opts.taxYear);
  const list: TaxMappingRow[] = [];
  for (const r of [...rows].sort((a, b) => (a.sortCode < b.sortCode ? -1 : 1))) {
    const debit = activity.get(r.id) ?? 0n;
    if (r.type !== "revenue" && r.type !== "expense" && debit === 0n) continue;
    const effective = lines.get(r.id);
    if (!effective) continue;
    const { id: ledgerId, sortCode: code, name, type, taxCategory } = r;
    const activityCents = r.normalSide === "credit" ? -debit : debit;
    list.push({ ledgerId, code, name, type, taxCategory, ...effective, activityCents });
  }
  const caveat = fallbackCaveat(basedOnYear, exact);
  return { ...opts, basedOnYear, exact, disclaimer: TAX_DISCLAIMER, caveat, ledgers: list };
}
