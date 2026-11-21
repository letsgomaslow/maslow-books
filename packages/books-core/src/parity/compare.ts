import type { BooksDb } from "../db/client.ts";
import { type Cents, toCents } from "../money.ts";
import { loadLedgers } from "../reports/activity.ts";
import { balanceSheet } from "../reports/balance-sheet.ts";
import { cashFlowAnalysis } from "../reports/cash-flow.ts";
import { incomeStatement } from "../reports/income-statement.ts";
import type { CashBalanceRow, CashFlowLedgerRow, ReportColumn, ReportOptions, ReportRow } from "../reports/types.ts";
import {
  type MercuryCashBalanceRow,
  type MercuryCashFlowLedgerRow,
  type MercuryColumn,
  type MercuryReport,
  type MercuryRow,
  readMercuryReports,
} from "./mercury-reports.ts";

export type ParityReport = "balanceSheet" | "profitAndLoss" | "cashFlow";
export type ParityField = "amounts" | "totalAmounts" | "netCashFlows" | "balances" | "retainedEarnings";

export interface ParityMismatch {
  report: string;
  /** Mercury's column label, e.g. `2026-02`. */
  column: string;
  /** Row path from the top of the report, e.g. `Operating Expenses / Meals`. */
  row: string;
  ledgerExtId?: string;
  field: ParityField;
  mercury: Cents;
  ours: Cents;
}

export interface ParityResult {
  /** Cells compared (one per row, field and column). */
  checked: number;
  mismatches: ParityMismatch[];
  byReport: Record<ParityReport, { checked: number; mismatched: number }>;
}

/**
 * Our report options for Mercury's columns: monthly from the first column's start to the last column's end.
 * A partial last column (e.g. `2026-11-01..2026-11-21`) therefore ends on Mercury's end date, not the month end.
 */
export function reportOptionsFor(columns: MercuryColumn[]): ReportOptions {
  const first = columns[0];
  const last = columns.at(-1);
  if (!first || !last) throw new Error("Mercury report has no columns");
  return { startDate: first.startDate, endDate: last.endDate, period: "monthly" };
}

/** Cents per column, side by side; a row missing on one side compares as zeros. */
interface Cells {
  mercury?: Cents[] | undefined;
  ours?: Cents[] | undefined;
}

/** Accumulates checked cells and mismatches for one report file. */
class Tally {
  checked = 0;
  readonly mismatches: ParityMismatch[] = [];
  readonly report: ParityReport;
  readonly labels: string[];
  constructor(report: ParityReport, labels: string[]) {
    this.report = report;
    this.labels = labels;
  }

  compare(row: string, field: ParityField, cells: Cells, ledgerExtId?: string): void {
    this.labels.forEach((column, i) => {
      const mercury = cells.mercury?.[i] ?? 0n;
      const ours = cells.ours?.[i] ?? 0n;
      this.checked += 1;
      if (mercury === ours) return;
      const ext = ledgerExtId ? { ledgerExtId } : {};
      this.mismatches.push({ report: this.report, column, row, ...ext, field, mercury, ours });
    });
  }
}

/** Compare every Mercury report in `exportDir/reports` against our reports for `companyId`, to the cent. */
export async function compareWithMercury(db: BooksDb, companyId: string, exportDir: string): Promise<ParityResult> {
  const [reports, ledgers] = await Promise.all([readMercuryReports(exportDir), loadLedgers(db, companyId)]);
  const extIds = new Map(ledgers.map((l) => [l.id, l.extBooksId ?? `ours:${l.id}`]));
  const result: ParityResult = {
    checked: 0,
    mismatches: [],
    byReport: {
      balanceSheet: { checked: 0, mismatched: 0 },
      profitAndLoss: { checked: 0, mismatched: 0 },
      cashFlow: { checked: 0, mismatched: 0 },
    },
  };
  for (const report of reports) {
    const tally = await compareReport(db, companyId, report, extIds);
    result.checked += tally.checked;
    result.mismatches.push(...tally.mismatches);
    result.byReport[tally.report].checked += tally.checked;
    result.byReport[tally.report].mismatched += tally.mismatches.length;
  }
  return result;
}

async function compareReport(
  db: BooksDb,
  companyId: string,
  report: MercuryReport,
  extIds: Map<string, string>,
): Promise<Tally> {
  const { columns } = report.data;
  const opts = reportOptionsFor(columns);
  const tally = new Tally(report.kind, columns.map((c) => c.label));
  const cents = (values: (number | string)[], what: string): Cents[] => {
    if (values.length === columns.length) return values.map(toCents);
    throw new Error(`${report.file}: ${what} has ${values.length} values for ${columns.length} columns`);
  };
  if (report.kind === "cashFlow") {
    const ours = await cashFlowAnalysis(db, companyId, opts);
    assertSameColumns(report.file, columns, ours.columns);
    compareCashFlow(tally, report.data, ours, extIds, cents);
    return tally;
  }
  if (report.kind === "profitAndLoss") {
    const ours = await incomeStatement(db, companyId, opts);
    assertSameColumns(report.file, columns, ours.columns);
    compareRows(tally, "", toNodes(report.data.rows, cents), fromReportRows(ours.rows, extIds));
    return tally;
  }
  const ours = await balanceSheet(db, companyId, opts);
  assertSameColumns(report.file, columns, ours.columns);
  compareRows(tally, "", toNodes(report.data.rows, cents), fromReportRows(ours.rows, extIds));
  const theirs = report.data.retainedEarnings;
  for (const key of ["calculatedRetainedEarnings", "calculatedCurrentYearEarnings"] as const) {
    tally.compare(key, "retainedEarnings", { mercury: cents(theirs[key], key), ours: ours.retainedEarnings[key] });
  }
  return tally;
}

function assertSameColumns(file: string, theirs: MercuryColumn[], ours: ReportColumn[]): void {
  const show = (c: { startDate: string; endDate: string }) => `${c.startDate}..${c.endDate}`;
  const a = theirs.map(show).join(", ");
  const b = ours.map(show).join(", ");
  if (a !== b) throw new Error(`${file}: our columns [${b}] do not line up with Mercury's [${a}]`);
}

/** A P&L / balance-sheet row from either side, keyed for sibling matching. */
interface Node {
  key: string;
  name: string;
  ledgerExtId?: string | undefined;
  amounts: Cents[];
  totalAmounts: Cents[];
  children: Node[];
}

/** Ledger rows match by Mercury ledger id; summary and computed rows by kind, type and name. */
const keyOf = (rowKind: string, name: string, type?: string | null, extId?: string): string =>
  rowKind === "ledger" ? `ledger:${extId}` : `${rowKind}:${type ?? ""}:${name}`;

function toNodes(rows: MercuryRow[], cents: (v: (number | string)[], what: string) => Cents[]): Node[] {
  return rows.map((r) => ({
    key: keyOf(r.rowKind, r.name, r.type, r.ledgerId ?? undefined),
    name: r.name,
    ledgerExtId: r.ledgerId ?? undefined,
    amounts: cents(r.amounts, `${r.name} amounts`),
    totalAmounts: cents(r.totalAmounts, `${r.name} totalAmounts`),
    children: toNodes(r.children ?? [], cents),
  }));
}

function fromReportRows(rows: ReportRow[], extIds: Map<string, string>): Node[] {
  return rows.map((r) => {
    const extId = r.ledgerId ? extIds.get(r.ledgerId) : undefined;
    return {
      key: keyOf(r.rowKind, r.name, r.type, extId),
      name: r.name,
      ledgerExtId: extId,
      amounts: r.amounts,
      totalAmounts: r.totalAmounts,
      children: fromReportRows(r.children, extIds),
    };
  });
}

function byKey<T extends { key: string }>(nodes: T[], where: string): Map<string, T> {
  const map = new Map<string, T>();
  for (const node of nodes) {
    if (map.has(node.key)) throw new Error(`Duplicate row ${node.key} under "${where || "top level"}"`);
    map.set(node.key, node);
  }
  return map;
}

/**
 * Walk both trees together: siblings match by key, Mercury's order first, then rows only we have.
 * A row present on one side only is compared against zeros, so Mercury omitting an all-zero row is
 * accepted while any non-zero row missing from either side is a mismatch.
 */
function compareRows(tally: Tally, path: string, theirs: Node[], ours: Node[]): void {
  const mine = byKey(ours, path);
  const seen = byKey(theirs, path);
  const keys = [...seen.keys(), ...[...mine.keys()].filter((k) => !seen.has(k))];
  for (const key of keys) {
    const m = seen.get(key);
    const o = mine.get(key);
    const node = m ?? o;
    if (!node) continue;
    const rowPath = path ? `${path} / ${node.name}` : node.name;
    tally.compare(rowPath, "amounts", { mercury: m?.amounts, ours: o?.amounts }, node.ledgerExtId);
    tally.compare(rowPath, "totalAmounts", { mercury: m?.totalAmounts, ours: o?.totalAmounts }, node.ledgerExtId);
    compareRows(tally, rowPath, m?.children ?? [], o?.children ?? []);
  }
}

interface TreeRow<T> {
  ledgerId: string;
  name: string;
  children?: T[] | null | undefined;
}

/** Flatten a ledger tree to `ext id -> { name, values }`. */
function flatten<T extends TreeRow<T>>(
  rows: T[],
  values: (row: T) => Cents[],
  extId: (id: string) => string,
  out = new Map<string, { name: string; values: Cents[] }>(),
): Map<string, { name: string; values: Cents[] }> {
  for (const row of rows) {
    out.set(extId(row.ledgerId), { name: row.name, values: values(row) });
    flatten(row.children ?? [], values, extId, out);
  }
  return out;
}

/** Same ledger set on both sides by id; a ledger listed on one side only compares as zeros. */
function compareFlat(
  tally: Tally,
  section: string,
  field: ParityField,
  theirs: Map<string, { name: string; values: Cents[] }>,
  ours: Map<string, { name: string; values: Cents[] }>,
): void {
  const ids = [...theirs.keys(), ...[...ours.keys()].filter((k) => !theirs.has(k))];
  for (const id of ids) {
    const m = theirs.get(id);
    const o = ours.get(id);
    tally.compare(`${section} / ${(m ?? o)?.name ?? id}`, field, { mercury: m?.values, ours: o?.values }, id);
  }
}

interface CashFlowSides<Balance, Flow> {
  startingBalances: Balance[];
  endingBalances: Balance[];
  ledgers: Flow[];
}

function compareCashFlow(
  tally: Tally,
  theirs: CashFlowSides<MercuryCashBalanceRow, MercuryCashFlowLedgerRow>,
  ours: CashFlowSides<CashBalanceRow, CashFlowLedgerRow>,
  extIds: Map<string, string>,
  cents: (v: (number | string)[], what: string) => Cents[],
): void {
  const same = (id: string) => id;
  const ext = (id: string) => extIds.get(id) ?? `ours:${id}`;
  for (const section of ["startingBalances", "endingBalances"] as const) {
    const m = flatten(theirs[section], (r) => cents(r.balances, `${section} ${r.name}`), same);
    const o = flatten(ours[section], (r) => r.balances, ext);
    compareFlat(tally, section, "balances", m, o);
  }
  const m = flatten(theirs.ledgers, (r) => cents(r.netCashFlows, `ledgers ${r.name}`), same);
  const o = flatten(ours.ledgers, (r) => r.netCashFlows, ext);
  compareFlat(tally, "ledgers", "netCashFlows", m, o);
}
