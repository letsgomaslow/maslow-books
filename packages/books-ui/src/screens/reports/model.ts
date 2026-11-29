import type {
  BalanceSheet,
  CashBalanceRow,
  CashFlow,
  CashFlowLedgerRow,
  CentsString,
  IsoDate,
  ProfitAndLoss,
  ReportColumn,
  ReportRow,
} from "../../api/types";
import { addMonths, formatDate, lastDay, monthOf, parseIsoDate } from "../../format/date";
import { sumCents, toBigCents } from "../../format/money";

/**
 * How a ledger cell drills down, so the drawer's running balance ends at the cell:
 * `balanceEnd` / `balanceStart` — cumulative balance at the column's end / just before its start;
 * `activity` — natural-side activity within the column; `cash` — inflow-positive cash moved within it.
 */
export type DrillMode = "balanceEnd" | "balanceStart" | "activity" | "cash";

export interface ModelColumn {
  key: string;
  label: string;
  /** Shown under a partial column's label, e.g. `Nov 1 – Nov 22`. */
  sublabel?: string;
  startDate: IsoDate;
  endDate: IsoDate;
}

export interface ModelRow {
  /** Unique path in the tree (expand/collapse state). */
  key: string;
  name: string;
  /** What the screen shows in place of `name` (the downloads keep `name`). */
  heading?: string;
  /** Glossary id of a word in `heading`: the screen puts a ? beside it. */
  help?: string;
  /** The accounting name the screen sets small under `heading` (spec §9). */
  term?: string;
  /** The P&L's last line, what the business kept: drawn in mint. */
  kept?: boolean;
  kind: "summary" | "ledger" | "computed";
  ledgerId?: string;
  /** Names its cells for assistive tech when `name` alone is ambiguous; defaults to `name`. */
  label?: string;
  /** Hover note, e.g. how a computed line is derived. */
  note?: string;
  /** One per column, on the row's natural side (inflow-positive for cash movement). */
  values: CentsString[];
  /** Null: not drillable (summaries, computed lines). */
  drill: DrillMode | null;
  children: ModelRow[];
}

/** A report as rendered (and exported): columns, a row tree, and an optional footer line. */
export interface ReportModel {
  columns: ModelColumn[];
  rows: ModelRow[];
  footer?: ModelRow;
}

/** One exported line of a report: its row and how deep it sits in the tree (the footer starts at depth 0). */
export interface ReportLine {
  row: ModelRow;
  depth: number;
}

/** Every row depth-first (each parent before its children), then the footer (and any children) last: the order both exports print. */
export function reportLines(model: ReportModel): ReportLine[] {
  const walk = (rows: ModelRow[], depth: number): ReportLine[] =>
    rows.flatMap((row) => [{ row, depth }, ...walk(row.children, depth + 1)]);
  return [...walk(model.rows, 0), ...walk(model.footer ? [model.footer] : [], 0)];
}

/** A line's name indented two spaces per level, as the CSV and XLSX exports print it. */
export const indentedName = (line: ReportLine): string => `${"  ".repeat(line.depth)}${line.row.name}`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** API label → display: `2026-01` → `Jan 2026`, `2026-Q1` → `Q1 2026`; `2026` and `Total` unchanged. */
export function columnLabel(label: string): string {
  const month = /^(\d{4})-(\d{2})$/.exec(label);
  if (month) return `${MONTHS[Number(month[2]) - 1]} ${month[1]}`;
  const quarter = /^(\d{4})-(Q[1-4])$/.exec(label);
  return quarter ? `${quarter[2]} ${quarter[1]}` : label;
}

/** `Nov 22`. */
const shortDate = (iso: IsoDate): string => formatDate(iso, "long").replace(/, \d{4}$/, "");

function toColumn(c: ReportColumn): ModelColumn {
  return {
    key: c.label,
    label: columnLabel(c.label),
    ...(c.isPartial ? { sublabel: `${shortDate(c.startDate)} – ${shortDate(c.endDate)}` } : {}),
    startDate: c.startDate,
    endDate: c.endDate,
  };
}

function totalColumn(columns: ReportColumn[]): ModelColumn[] {
  const first = columns[0];
  const last = columns.at(-1);
  if (!first || !last) return [];
  return [{ key: "Total", label: "Total", startDate: first.startDate, endDate: last.endDate }];
}

const sum = (values: CentsString[]): CentsString => sumCents(values).toString();
const addAll = (lists: CentsString[][], width: number): CentsString[] =>
  Array.from({ length: width }, (_, i) => sum(lists.map((l) => l[i] ?? "0")));

// ---------- Balance sheet ----------

const EARNINGS_NOTE: Record<string, string> = {
  retainedEarnings: "Computed: net income before this year",
  currentYearEarnings: "Computed: net income from Jan 1 to the column end",
};

/** The plain word for each balance-sheet section, with its CPA word in brackets (spec §5.3); the ? goes where the word is new. */
const SECTION_HEADINGS: Record<string, { heading: string; help?: string }> = {
  asset: { heading: "What you own (assets)" },
  liability: { heading: "Money you owe (liabilities)", help: "money-you-owe" },
  equity: { heading: "Owner money (equity)", help: "owner-money" },
};

/**
 * Balance sheet rows as given (Asset → Liability → Equity), each showing its total. The retained- and
 * current-year-earnings ledgers carry computed net income (never posted as lines), so they show as
 * computed lines and do not drill. `earningsLedgers` maps those ledger ids to their required purpose.
 */
export function balanceSheetModel(bs: BalanceSheet, earningsLedgers: ReadonlyMap<string, string>): ReportModel {
  const toRow = (r: ReportRow, parent: string): ModelRow => {
    const key = `${parent}/${r.ledgerId ?? r.name}`;
    const purpose = r.ledgerId ? earningsLedgers.get(r.ledgerId) : undefined;
    const kind = purpose ? "computed" : r.rowKind;
    const section = parent === "" ? SECTION_HEADINGS[r.type ?? ""] : undefined;
    return {
      key,
      name: r.name,
      ...(section ?? {}),
      kind,
      ...(r.ledgerId ? { ledgerId: r.ledgerId } : {}),
      ...(purpose ? { note: EARNINGS_NOTE[purpose] } : {}),
      values: r.totalAmounts,
      drill: kind === "ledger" ? "balanceEnd" : null,
      children: r.children.map((c) => toRow(c, key)),
    };
  };
  return { columns: bs.columns.map(toColumn), rows: bs.rows.map((r) => toRow(r, "")), footer: checkRow(bs) };
}

/** The balance check's row: downloads always carry it; the screen shows it only when a column is off (B8). */
export const CHECK_ROW_KEY = "/check";

/** `Assets − (Liabilities + Equity)` per column (each on its natural side): 0.00 when the sheet balances. */
function checkRow(bs: BalanceSheet): ModelRow {
  const of = (type: string, i: number): bigint =>
    toBigCents(bs.rows.find((r) => r.type === type)?.totalAmounts[i] ?? "0");
  const values = bs.columns.map((_, i) => (of("asset", i) - (of("liability", i) + of("equity", i))).toString());
  return {
    key: CHECK_ROW_KEY,
    name: "Check: Assets − (Liabilities + Equity)",
    kind: "computed",
    values,
    drill: null,
    children: [],
  };
}

// ---------- Profit & loss ----------

/** The P&L's bottom line on screen: "Kept" first, with the report's own name for it under it (Home's Kept tile). */
const keptRow = (row: ModelRow): ModelRow => ({ ...row, heading: "Kept", term: row.name, kept: true });

/** P&L rows as given (Mercury's section order) with their totals; `withTotal` adds a summed Total column. */
export function profitAndLossModel(pl: ProfitAndLoss, opts: { withTotal: boolean }): ReportModel {
  const toRow = (r: ReportRow, parent: string): ModelRow => {
    const key = `${parent}/${r.ledgerId ?? r.name}`;
    return {
      key,
      name: r.name,
      kind: r.rowKind,
      ...(r.ledgerId ? { ledgerId: r.ledgerId } : {}),
      values: opts.withTotal ? [...r.totalAmounts, sum(r.totalAmounts)] : r.totalAmounts,
      drill: r.rowKind === "ledger" ? "activity" : null,
      children: r.children.map((c) => toRow(c, key)),
    };
  };
  const columns = pl.columns.map(toColumn);
  const rows = pl.rows.map((r) => toRow(r, ""));
  return {
    columns: opts.withTotal ? [...columns, ...totalColumn(pl.columns)] : columns,
    rows: rows.map((r, i) => (i === rows.length - 1 && r.kind === "computed" ? keptRow(r) : r)),
  };
}

// ---------- Cash flow ----------

type TotalOf = "first" | "last" | "sum";
/** Appends the Total column's value (when there is one): the first, the last, or the sum of `values`. */
type WithTotal = (values: CentsString[], of: TotalOf) => CentsString[];

const totalAppender =
  (withTotal: boolean): WithTotal =>
  (values, of) => {
    if (!withTotal) return values;
    const total = of === "sum" ? sum(values) : ((of === "first" ? values[0] : values.at(-1)) ?? "0");
    return [...values, total];
  };

/** "Starting balance" / "Ending balance": the cash ledgers' balances at each column's start / end. */
function balanceSection(name: string, rows: CashBalanceRow[], of: "first" | "last", width: number, total: WithTotal) {
  const drill: DrillMode = of === "first" ? "balanceStart" : "balanceEnd";
  const label = name.toLowerCase();
  const toRow = (r: CashBalanceRow, parent: string): ModelRow => {
    const key = `${parent}/${r.ledgerId}`;
    const children = r.children.map((c) => toRow(c, key));
    const values = total(r.totalBalances, of);
    return {
      key,
      name: r.name,
      label: `${r.name} ${label}`,
      kind: "ledger",
      ledgerId: r.ledgerId,
      values,
      drill,
      children,
    };
  };
  const key = `/${name}`;
  const sums = addAll(
    rows.map((r) => r.totalBalances),
    width,
  );
  const children = rows.map((r) => toRow(r, key));
  return { key, name, kind: "summary", values: total(sums, of), drill: null, children } satisfies ModelRow;
}

/** "Movement": inflow-positive cash moved against each counter-ledger. */
function movementSection(ledgers: CashFlowLedgerRow[], width: number, total: WithTotal): ModelRow {
  const toRow = (r: CashFlowLedgerRow, parent: string): ModelRow => {
    const key = `${parent}/${r.ledgerId}`;
    const children = r.children.map((c) => toRow(c, key));
    const values = total(r.totalNetCashFlows, "sum");
    return { key, name: r.name, kind: "ledger", ledgerId: r.ledgerId, values, drill: "cash", children };
  };
  const sums = addAll(
    ledgers.map((r) => r.totalNetCashFlows),
    width,
  );
  const children = ledgers.map((r) => toRow(r, "/Movement"));
  return { key: "/Movement", name: "Movement", kind: "summary", values: total(sums, "sum"), drill: null, children };
}

/**
 * Mercury's cash flow analysis: Starting balance (per cash ledger) → Movement by counter-ledger → Ending
 * balance. In the Total column a balance is the first column's start / the last column's end; movement sums.
 */
export function cashFlowModel(cf: CashFlow, opts: { withTotal: boolean }): ReportModel {
  const width = cf.columns.length;
  const total = totalAppender(opts.withTotal);
  const columns = cf.columns.map(toColumn);
  return {
    columns: opts.withTotal ? [...columns, ...totalColumn(cf.columns)] : columns,
    rows: [
      balanceSection("Starting balance", cf.startingBalances, "first", width, total),
      movementSection(cf.ledgers, width, total),
      balanceSection("Ending balance", cf.endingBalances, "last", width, total),
    ],
  };
}

// ---------- Drill ranges ----------

/** The day before `iso`, by string arithmetic. */
export function previousDay(iso: IsoDate): IsoDate {
  const { day } = parseIsoDate(iso);
  if (day === 1) return lastDay(addMonths(monthOf(iso), -1));
  return `${iso.slice(0, 8)}${String(day - 1).padStart(2, "0")}`;
}

/**
 * Lines to list for a drilled cell. Balances list from books start (earlier lines arrive as the API's
 * opening balance), so the running balance ends at the cell; flows list the column's own dates.
 */
export function drillRange(
  mode: DrillMode,
  column: ModelColumn,
  booksStartDate: IsoDate,
): { from: IsoDate; to: IsoDate } {
  if (mode === "activity" || mode === "cash") return { from: column.startDate, to: column.endDate };
  const to = mode === "balanceStart" ? previousDay(column.startDate) : column.endDate;
  return { from: booksStartDate < to ? booksStartDate : to, to };
}
