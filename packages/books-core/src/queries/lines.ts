import { type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { cashMovementEntrySql } from "../reports/cash-flow.ts";
import { clampLimit, clampOffset, toCents } from "./shared.ts";

export interface LineFilter {
  from: string;
  to: string;
  ledgerId?: string;
  includeDescendants?: boolean;
  /** Only lines in entries the cash flow analysis counts as cash movement (same predicate as the report). */
  cashMovement?: boolean;
  /** Default 100, max 500. */
  limit?: number;
  offset?: number;
}

export interface LineRow {
  lineId: string;
  entryId: string;
  date: string;
  ledgerId: string;
  ledgerName: string;
  ledgerCode: string;
  contraLedgerNames: string[];
  memo: string | null;
  description: string;
  counterparty: string | null;
  debitCents: Cents;
  creditCents: Cents;
  /** Natural-side running balance; null when no ledger is selected. */
  runningBalanceCents: Cents | null;
}

/** Lines on `ledgerId`, or on it and everything beneath it. */
function ledgerScope(companyId: string, f: LineFilter): SQL {
  if (!f.ledgerId) return sql`true`;
  if (!f.includeDescendants) return sql`l.ledger_id = ${f.ledgerId}`;
  return sql`l.ledger_id in (
    with recursive scope(id) as (
      select id from ledgers where id = ${f.ledgerId} and company_id = ${companyId}
      union all select g.id from ledgers g join scope s on g.parent_id = s.id)
    select id from scope)`;
}

/** Line scope for entry alias `e`: the ledger filter and, with `cashMovement`, the report's cash predicate. */
function lineScope(companyId: string, f: LineFilter): SQL {
  return f.cashMovement
    ? sql`${ledgerScope(companyId, f)} and ${cashMovementEntrySql("e")}`
    : ledgerScope(companyId, f);
}

/** +1 when the selected ledger is debit-normal, -1 when credit-normal. */
const sideSign = (ledgerId: string): SQL =>
  sql`(select case when normal_side = 'credit' then -1 else 1 end from ledgers where id = ${ledgerId})`;

interface Summary {
  total: number;
  openingBalanceCents: Cents | null;
}

async function summarize(db: BooksDb, companyId: string, f: LineFilter): Promise<Summary> {
  const scope = lineScope(companyId, f);
  if (f.ledgerId) {
    const known = await db.execute(sql`select 1 from ledgers where id = ${f.ledgerId} and company_id = ${companyId}`);
    if (known.rows.length === 0) throw new NotFoundError(`Ledger ${f.ledgerId} not found`);
  }
  const res = await db.execute<{ total: string; opening: string }>(sql`
    select count(*) filter (where e.entry_date between ${f.from}::date and ${f.to}::date)::text as total,
      (coalesce(sum(l.amount_cents) filter (where e.entry_date < ${f.from}::date), 0)
        * ${f.ledgerId ? sideSign(f.ledgerId) : sql`1`})::text as opening
    from journal_lines l join journal_entries e on e.id = l.journal_entry_id
    where l.company_id = ${companyId} and e.company_id = ${companyId} and e.entry_date <= ${f.to}::date and ${scope}`);
  const r = res.rows[0];
  return { total: Number(r?.total ?? 0), openingBalanceCents: f.ledgerId ? toCents(r?.opening) : null };
}

type RawRow = {
  line_id: string;
  entry_id: string;
  date: string;
  ledger_id: string;
  ledger_name: string;
  ledger_code: string;
  contra: string;
  memo: string | null;
  description: string | null;
  counterparty: string | null;
  debit_cents: string;
  credit_cents: string;
  running: string | null;
};

export async function listLineEntries(
  db: BooksDb,
  companyId: string,
  filter: LineFilter,
): Promise<{ rows: LineRow[]; total: number; openingBalanceCents: Cents | null }> {
  const { total, openingBalanceCents } = await summarize(db, companyId, filter);
  const limit = clampLimit(filter.limit, 100, 500);
  const offset = clampOffset(filter.offset);
  const running = filter.ledgerId
    ? sql`((${openingBalanceCents?.toString() ?? "0"}::bigint
        + sum(l.amount_cents * ${sideSign(filter.ledgerId)}) over (order by e.entry_date, e.id, l.sort_order, l.id))::text)`
    : sql`null::text`;
  const res = await db.execute<RawRow>(sql`
    select * from (
      select l.id as line_id, e.id as entry_id, e.entry_date::text as date, lg.id as ledger_id, lg.name as ledger_name,
        lg.sort_code as ledger_code, e.entry_date as d, l.sort_order as so,
        (select coalesce(json_agg(n.name order by n.name), '[]') from (
          select distinct cg.name from journal_lines cl join ledgers cg on cg.id = cl.ledger_id
          where cl.journal_entry_id = e.id and cl.ledger_id <> l.ledger_id) n)::text as contra,
        l.memo, e.description,
        (select min(bt.counterparty) from bank_transactions bt
          where bt.id in (select bank_transaction_id from journal_lines where journal_entry_id = e.id)) as counterparty,
        greatest(l.amount_cents, 0)::text as debit_cents, greatest(-l.amount_cents, 0)::text as credit_cents,
        ${running} as running, e.id as eid, l.id as lid
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
        join ledgers lg on lg.id = l.ledger_id
      where l.company_id = ${companyId} and e.company_id = ${companyId}
        and e.entry_date between ${filter.from}::date and ${filter.to}::date and ${lineScope(companyId, filter)}
    ) q order by q.d, q.eid, q.so, q.lid limit ${limit} offset ${offset}`);
  return {
    total,
    openingBalanceCents,
    rows: res.rows.map((r) => ({
      lineId: r.line_id,
      entryId: r.entry_id,
      date: r.date,
      ledgerId: r.ledger_id,
      ledgerName: r.ledger_name,
      ledgerCode: r.ledger_code,
      contraLedgerNames: JSON.parse(r.contra) as string[],
      memo: r.memo,
      description: r.description ?? "",
      counterparty: r.counterparty,
      debitCents: toCents(r.debit_cents),
      creditCents: toCents(r.credit_cents),
      runningBalanceCents: r.running === null ? null : toCents(r.running),
    })),
  };
}
