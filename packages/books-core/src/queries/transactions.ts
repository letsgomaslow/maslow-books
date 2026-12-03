import { type SQL, sql } from "drizzle-orm";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { badgeSql, clampLimit, clampOffset, inList, lockedSql, toCents } from "./shared.ts";

export type Badge = "auto" | "rule" | "manual" | "matched" | "uncategorized";

export interface TransactionFilter {
  tab?: "all" | "bank" | "card";
  review?: "reviewed" | "unreviewed";
  badges?: Badge[];
  from?: string;
  to?: string;
  ledgerId?: string;
  sourceAccountId?: string;
  /** Only the transactions one import batch posted ("View the imported transactions"). */
  batchId?: string;
  /** Rows with any of these tags on a non-bank line; empty means no filter. */
  tagIds?: string[];
  /** Case-insensitive over description and counterparty. */
  search?: string;
  /** Compared against the absolute amount. */
  minCents?: Cents;
  maxCents?: Cents;
  sort?: "dateDesc" | "dateAsc" | "amountDesc" | "amountAsc";
  /** Default 100, max 500. */
  limit?: number;
  offset?: number;
}

export interface TransactionCategory {
  ledgerId: string;
  ledgerName: string;
  ledgerCode: string;
  amountCents: Cents;
}

export interface TransactionRow {
  bankTransactionId: string;
  entryId: string;
  date: string;
  sourceAccountId: string;
  sourceAccountName: string;
  sourceKind: "bank" | "card";
  description: string;
  counterparty: string | null;
  /** The row's own bank line, debit-positive. */
  amountCents: Cents;
  categories: TransactionCategory[];
  badge: Badge;
  reviewStatus: "reviewed" | "unreviewed";
  locked: boolean;
  /**
   * The invoice this deposit pays (an application on one of the entry's lines), first by number; null when none. A
   * paying deposit can't be recategorized until it is unmatched (MATCHED_TO_INVOICE).
   */
  paidInvoice: { invoiceId: string; number: string | null } | null;
  /** The distinct tags on the entry's non-bank lines, by name. */
  tags: { id: string; name: string }[];
}

const ORDER: Record<NonNullable<TransactionFilter["sort"]>, SQL> = {
  dateDesc: sql`entry_date desc, entry_at desc nulls last, bank_transaction_id desc`,
  dateAsc: sql`entry_date asc, entry_at asc nulls last, bank_transaction_id asc`,
  amountDesc: sql`amount_cents desc, entry_date desc, bank_transaction_id desc`,
  amountAsc: sql`amount_cents asc, entry_date desc, bank_transaction_id desc`,
};

/** One row per bank transaction: its own bank line, the entry, and derived columns. */
function baseCte(companyId: string): SQL {
  return sql`
  base as (
    select bt.id as bank_transaction_id, e.id as entry_id, e.entry_date, e.entry_at,
      sa.id as source_account_id, sa.name as source_account_name, bt.import_batch_id,
      case when sg.financial_account_type = 'creditCard' then 'card' else 'bank' end as source_kind,
      coalesce(e.description, bt.description, '') as description, bt.counterparty,
      own.amount_cents, own.id as own_line_id, e.review_status, ${lockedSql} as locked, ${badgeSql} as badge
    from bank_transactions bt
    join journal_lines own on own.bank_transaction_id = bt.id and own.company_id = bt.company_id
    join journal_entries e on e.id = own.journal_entry_id
    join companies c on c.id = e.company_id
    join source_accounts sa on sa.id = bt.source_account_id
    left join ledgers sg on sg.id = sa.ledger_id
    where bt.company_id = ${companyId} and e.company_id = ${companyId}
  )`;
}

function conditions(f: TransactionFilter): SQL {
  const w: SQL[] = [];
  if (f.tab === "bank" || f.tab === "card") w.push(sql`source_kind = ${f.tab}`);
  if (f.review) w.push(sql`review_status = ${f.review}`);
  if (f.badges && f.badges.length > 0) w.push(sql`badge in ${inList(f.badges)}`);
  if (f.from) w.push(sql`entry_date >= ${f.from}::date`);
  if (f.to) w.push(sql`entry_date <= ${f.to}::date`);
  if (f.sourceAccountId) w.push(sql`source_account_id = ${f.sourceAccountId}`);
  if (f.batchId) w.push(sql`import_batch_id = ${f.batchId}`);
  if (f.ledgerId) {
    w.push(sql`exists (select 1 from journal_lines cl where cl.journal_entry_id = entry_id
      and cl.id <> own_line_id and cl.ledger_id = ${f.ledgerId})`);
  }
  if (f.tagIds && f.tagIds.length > 0) {
    w.push(sql`exists (select 1 from journal_lines tl join line_tags lt on lt.journal_line_id = tl.id
      where tl.journal_entry_id = entry_id and tl.bank_transaction_id is null and lt.tag_id in ${inList(f.tagIds)})`);
  }
  if (f.search) {
    w.push(sql`(position(lower(${f.search}) in lower(description)) > 0
      or position(lower(${f.search}) in lower(coalesce(counterparty, ''))) > 0)`);
  }
  if (f.minCents !== undefined) w.push(sql`abs(amount_cents) >= ${f.minCents.toString()}::bigint`);
  if (f.maxCents !== undefined) w.push(sql`abs(amount_cents) <= ${f.maxCents.toString()}::bigint`);
  return w.length === 0 ? sql`true` : sql.join(w, sql` and `);
}

type RawRow = {
  bank_transaction_id: string;
  entry_id: string;
  date: string;
  source_account_id: string;
  source_account_name: string;
  source_kind: "bank" | "card";
  description: string;
  counterparty: string | null;
  amount_cents: string;
  categories: string;
  badge: Badge;
  review_status: "reviewed" | "unreviewed";
  locked: boolean;
  paid_invoice: string | null;
  tags: string;
};

interface RawCategory {
  ledgerId: string;
  ledgerName: string;
  ledgerCode: string;
  amountCents: string;
}

function toRow(r: RawRow): TransactionRow {
  const categories = (JSON.parse(r.categories) as RawCategory[]).map((c) => ({
    ...c,
    amountCents: toCents(c.amountCents),
  }));
  return {
    bankTransactionId: r.bank_transaction_id,
    entryId: r.entry_id,
    date: r.date,
    sourceAccountId: r.source_account_id,
    sourceAccountName: r.source_account_name,
    sourceKind: r.source_kind,
    description: r.description,
    counterparty: r.counterparty,
    amountCents: toCents(r.amount_cents),
    categories,
    badge: r.badge,
    reviewStatus: r.review_status,
    locked: r.locked,
    paidInvoice: r.paid_invoice ? (JSON.parse(r.paid_invoice) as TransactionRow["paidInvoice"]) : null,
    tags: JSON.parse(r.tags) as TransactionRow["tags"],
  };
}

export async function listTransactions(
  db: DbOrTx,
  companyId: string,
  filter: TransactionFilter,
): Promise<{ rows: TransactionRow[]; total: number }> {
  const limit = clampLimit(filter.limit, 100, 500);
  const offset = clampOffset(filter.offset);
  const order = ORDER[filter.sort ?? "dateDesc"];
  const where = conditions(filter);
  const page = await db.execute<RawRow>(sql`
    with ${baseCte(companyId)}
    select b.bank_transaction_id, b.entry_id, b.entry_date::text as date, b.source_account_id,
      b.source_account_name, b.source_kind, b.description, b.counterparty, b.amount_cents::text as amount_cents,
      b.badge, b.review_status, b.locked,
      (select coalesce(json_agg(json_build_object('ledgerId', lg.id, 'ledgerName', lg.name,
          'ledgerCode', lg.sort_code, 'amountCents', l.amount_cents::text) order by l.sort_order, l.id), '[]')
        from journal_lines l join ledgers lg on lg.id = l.ledger_id
        where l.journal_entry_id = b.entry_id and l.id <> b.own_line_id)::text as categories,
      (select json_build_object('invoiceId', i.id, 'number', i.reference_number)
        from payment_applications pa join journal_lines pl on pl.id = pa.journal_line_id
        join invoices i on i.id = pa.invoice_id
        where pl.journal_entry_id = b.entry_id
        order by i.reference_number nulls last, i.id limit 1)::text as paid_invoice,
      (select coalesce(json_agg(json_build_object('id', d.id, 'name', d.name) order by d.name, d.id), '[]')
        from (select distinct t.id, t.name from journal_lines tl join line_tags lt on lt.journal_line_id = tl.id
          join tags t on t.id = lt.tag_id
          where tl.journal_entry_id = b.entry_id and tl.bank_transaction_id is null) d)::text as tags
    from (select * from base where ${where} order by ${order} limit ${limit} offset ${offset}) b
    order by ${sql.raw(orderOuter(filter.sort ?? "dateDesc"))}`);
  const count = await db.execute<{ n: string }>(sql`
    with ${baseCte(companyId)} select count(*)::text as n from base where ${where}`);
  return { rows: page.rows.map(toRow), total: Number(count.rows[0]?.n ?? 0) };
}

/** The outer select re-applies the page ordering (a subquery's order is not guaranteed). */
function orderOuter(sort: NonNullable<TransactionFilter["sort"]>): string {
  const outer: Record<typeof sort, string> = {
    dateDesc: "b.entry_date desc, b.entry_at desc nulls last, b.bank_transaction_id desc",
    dateAsc: "b.entry_date asc, b.entry_at asc nulls last, b.bank_transaction_id asc",
    amountDesc: "b.amount_cents desc, b.entry_date desc, b.bank_transaction_id desc",
    amountAsc: "b.amount_cents asc, b.entry_date desc, b.bank_transaction_id desc",
  };
  return outer[sort];
}
