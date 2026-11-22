import { type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import type { Cents } from "../money.ts";
import { type ColumnRange, collect, columnValues, type LedgerRecord, ledgerActivity, loadLedgers } from "./activity.ts";
import { addDays, buildPeriods } from "./periods.ts";
import { buildForest, type LedgerNode, onSide } from "./rows.ts";
import type { CashBalanceRow, CashFlowLedgerRow, ReportColumn, ReportOptions } from "./types.ts";

/**
 * Cash flow analysis over the `report_cash_flow` ledgers: their balances at each column's start and end,
 * and, per counter-ledger, the inflow-positive cash it moved (`-amountCents` of each non-cash line in an
 * entry that touches a cash ledger). Opening-balance entries set balances but are not cash flows (as in
 * Mercury), so they count in the balances and not in `ledgers`.
 */
export async function cashFlowAnalysis(
  db: BooksDb,
  companyId: string,
  opts: ReportOptions,
): Promise<{
  columns: ReportColumn[];
  startingBalances: CashBalanceRow[];
  endingBalances: CashBalanceRow[];
  ledgers: CashFlowLedgerRow[];
}> {
  const columns = buildPeriods(opts.startDate, opts.endDate, opts.period, opts.asOf);
  const width = columns.length;
  const starts = columns.map((c) => addDays(c.startDate, -1)).map((d) => ({ startDate: d, endDate: d }));
  const [all, balances, flows] = await Promise.all([
    loadLedgers(db, companyId),
    ledgerActivity(db, companyId, [...starts, ...columns], "balance"),
    counterLedgerFlows(db, companyId, columns),
  ]);
  const cash = all.filter((l) => l.reportCashFlow);
  const slice = (from: number) => new Map([...balances].map(([id, v]) => [id, v.slice(from, from + width)]));
  return {
    columns,
    startingBalances: buildForest(cash, slice(0), width).map(balanceRow),
    endingBalances: buildForest(cash, slice(width), width).map(balanceRow),
    ledgers: flowRows(
      all.filter((l) => !l.reportCashFlow),
      flows,
      width,
    ),
  };
}

/**
 * The journal entry aliased `entry` is cash movement in the cash flow analysis: not an opening-balance
 * entry, and at least one of its lines is on a `report_cash_flow` ledger. The one definition, shared by the
 * report and by `listLineEntries({ cashMovement })`, so a drill lists exactly the lines the report counted.
 */
export function cashMovementEntrySql(entry: string): SQL {
  const e = sql.identifier(entry);
  return sql`(not ${e}.is_opening_balance and exists (
    select 1 from journal_lines x join ledgers lx on lx.id = x.ledger_id
    where x.journal_entry_id = ${e}.id and lx.report_cash_flow))`;
}

/** One query: inflow-positive sums of non-cash lines in non-opening-balance entries that touch a cash ledger. */
export async function counterLedgerFlows(
  db: BooksDb,
  companyId: string,
  columns: ColumnRange[],
): Promise<Map<string, Cents[]>> {
  if (columns.length === 0) return new Map();
  const result = await db.execute<{ ledger_id: string; idx: number; cents: string }>(sql`
    select l.ledger_id, c.idx, (-sum(l.amount_cents))::text as cents
    from journal_lines l
    join ledgers ll on ll.id = l.ledger_id and not ll.report_cash_flow
    join journal_entries e on e.id = l.journal_entry_id
    join ${columnValues(columns)} on e.entry_date between c.start_date and c.end_date
    where l.company_id = ${companyId} and e.company_id = ${companyId} and ${cashMovementEntrySql("e")}
    group by l.ledger_id, c.idx`);
  return collect(result.rows, columns.length);
}

function balanceRow(node: LedgerNode): CashBalanceRow {
  const { ledger } = node;
  return {
    ledgerId: ledger.id,
    name: ledger.name,
    sortCode: ledger.sortCode,
    balances: onSide(ledger.normalSide, node.own),
    totalBalances: onSide(ledger.normalSide, node.total),
    children: node.children.map(balanceRow),
  };
}

/**
 * Counter-ledgers that moved cash, nested by parent. As in Mercury, a ledger with no cash flow of its own
 * is left out and its children take its place; `totalNetCashFlows` still includes every descendant.
 */
function flowRows(list: LedgerRecord[], flows: Map<string, Cents[]>, width: number): CashFlowLedgerRow[] {
  const toRows = (node: LedgerNode): CashFlowLedgerRow[] => {
    const children = node.children.flatMap(toRows);
    if (!flows.has(node.ledger.id)) return children;
    const { ledger } = node;
    return [
      {
        ledgerId: ledger.id,
        name: ledger.name,
        sortCode: ledger.sortCode,
        netCashFlows: node.own,
        totalNetCashFlows: node.total,
        children,
      },
    ];
  };
  return buildForest(list, flows, width).flatMap(toRows);
}
