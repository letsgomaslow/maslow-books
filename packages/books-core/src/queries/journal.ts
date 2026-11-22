import { type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import type { Cents } from "../money.ts";
import { clampLimit, clampOffset, inList, isoSql, lockedSql, toCents } from "./shared.ts";

export interface JournalFilter {
  creationSources?: string[];
  /** Entries with any line on a ledger of this type. */
  ledgerType?: "asset" | "liability" | "equity" | "revenue" | "expense";
  from?: string;
  to?: string;
  /** Default 100, max 500. */
  limit?: number;
  offset?: number;
}

export interface JournalRow {
  entryId: string;
  date: string;
  /** The entry's original timestamp, or midnight UTC of its date when it has none. */
  createdAt: string;
  description: string;
  debitLedgerNames: string[];
  creditLedgerNames: string[];
  /** Σ debits. */
  amountCents: Cents;
  creationSource: string;
  locked: boolean;
  priorPeriodCorrection: boolean;
}

function conditions(companyId: string, f: JournalFilter): SQL {
  const w: SQL[] = [sql`e.company_id = ${companyId}`];
  if (f.creationSources && f.creationSources.length > 0) {
    w.push(sql`e.creation_source in ${inList(f.creationSources)}`);
  }
  if (f.from) w.push(sql`e.entry_date >= ${f.from}::date`);
  if (f.to) w.push(sql`e.entry_date <= ${f.to}::date`);
  if (f.ledgerType) {
    w.push(sql`exists (select 1 from journal_lines tl join ledgers tg on tg.id = tl.ledger_id
      where tl.journal_entry_id = e.id and tg.type = ${f.ledgerType})`);
  }
  return sql.join(w, sql` and `);
}

type RawRow = {
  entry_id: string;
  date: string;
  created_at: string;
  description: string | null;
  debit_names: string;
  credit_names: string;
  amount_cents: string;
  creation_source: string;
  locked: boolean;
  prior_period_correction: boolean;
};

/** Ledger names on one side of the entry, in line order, without repeats. */
const sideNames = (op: SQL): SQL => sql`(select coalesce(json_agg(n.name order by n.first), '[]') from (
    select lg.name, min(l.sort_order) as first
    from journal_lines l join ledgers lg on lg.id = l.ledger_id
    where l.journal_entry_id = e.id and l.amount_cents ${op} 0 group by lg.name) n)::text`;

export async function listJournalEntries(
  db: BooksDb,
  companyId: string,
  filter: JournalFilter,
): Promise<{ rows: JournalRow[]; total: number }> {
  const where = conditions(companyId, filter);
  const limit = clampLimit(filter.limit, 100, 500);
  const offset = clampOffset(filter.offset);
  const page = await db.execute<RawRow>(sql`
    select e.id as entry_id, e.entry_date::text as date,
      ${isoSql(sql`coalesce(e.entry_at, e.entry_date::timestamptz)`)} as created_at,
      e.description, ${sideNames(sql`>`)} as debit_names, ${sideNames(sql`<`)} as credit_names,
      (select coalesce(sum(l.amount_cents) filter (where l.amount_cents > 0), 0)
        from journal_lines l where l.journal_entry_id = e.id)::text as amount_cents,
      e.creation_source, ${lockedSql} as locked, e.prior_period_correction
    from journal_entries e join companies c on c.id = e.company_id
    where ${where}
    order by e.entry_date desc, e.entry_at desc nulls last, e.id desc
    limit ${limit} offset ${offset}`);
  const count = await db.execute<{ n: string }>(sql`
    select count(*)::text as n from journal_entries e where ${where}`);
  return {
    rows: page.rows.map((r) => ({
      entryId: r.entry_id,
      date: r.date,
      createdAt: r.created_at,
      description: r.description ?? "",
      debitLedgerNames: JSON.parse(r.debit_names) as string[],
      creditLedgerNames: JSON.parse(r.credit_names) as string[],
      amountCents: toCents(r.amount_cents),
      creationSource: r.creation_source,
      locked: r.locked,
      priorPeriodCorrection: r.prior_period_correction,
    })),
    total: Number(count.rows[0]?.n ?? 0),
  };
}
