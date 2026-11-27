// The bank rows waiting for the owner's OK on the "Needs you" list (spec §5.3 items 5 and 6): those the app
// categorized ("Check and approve") and those still in Uncategorized ("Needs a category"), grouped by payee.
import { sql } from "drizzle-orm";
import { CATEGORIZED_LEDGER_SQL, type Direction, directionOf, NOT_CORRECTED_SQL } from "../categorize/waiting.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { lockedSql } from "../queries/shared.ts";
import { groupKey } from "../rules/suggest.ts";

/** Who chose the category, in the order the list shows them (decision 7: less-sure rows first). */
export const APPROVE_SOURCES = ["aiUnsure", "ai", "sameAsLast", "rule", "matched", "imported"] as const;
export type ApproveSource = (typeof APPROVE_SOURCES)[number];

/** Rows of one payee and direction, all in a locked month or all not. `date` only for a group of one. */
export interface RowGroup {
  key: string;
  /** The payee as the import review groups it (`groupKey`). */
  label: string;
  direction: Direction;
  count: number;
  /** Signed bank total. */
  totalCents: Cents;
  entryIds: string[];
  date: string | null;
  locked: boolean;
}

export interface ApproveGroup extends RowGroup {
  source: ApproveSource;
  ledgerId: string;
  ledgerName: string;
  /** The invoice the rows pay (a `matched` group matched to an invoice); null otherwise, a transfer match included. */
  invoiceId: string | null;
  invoiceNumber: string | null;
}

/** One unreviewed bank entry: its bank line, its main category line, and how it was categorized. */
export interface WaitingRow {
  entryId: string;
  date: string;
  payee: string;
  bankCents: Cents;
  source: ApproveSource;
  ledgerId: string;
  ledgerName: string;
  locked: boolean;
  uncategorized: boolean;
  /** The invoice a payment application on the bank line pays, and its number. */
  invoiceId: string | null;
  invoiceNumber: string | null;
}

const SOURCE_OF: Record<string, ApproveSource> = {
  "auto-ai-unsure": "aiUnsure",
  "auto-ai": "ai",
  payee: "sameAsLast",
  rule: "rule",
  matched: "matched",
};

interface RowRaw extends Record<string, unknown> {
  entry_id: string;
  date: string;
  description: string;
  cents: string;
  method: string | null;
  ledger_id: string;
  ledger_name: string;
  locked: boolean;
  uncategorized: boolean;
  invoice_id: string | null;
  invoice_number: string | null;
}

/**
 * Every unreviewed bank entry from the books start (the close checklist's "Transactions to review", locked months
 * included), less corrections, reversals and the entries they point at, as `WAITING_ENTRY_SQL` leaves them out. One
 * row per entry: its first bank
 * line, and its largest other line (a category line first) as the category. Uncategorized when any category line is
 * on Uncategorized Cash Inflow or Outflow, as the transactions grid's badge says. One query.
 */
export async function waitingRows(db: DbOrTx, companyId: string): Promise<WaitingRow[]> {
  const res = await db.execute<RowRaw>(sql`
    select distinct on (e.id) e.id as entry_id, e.entry_date::text as date,
      coalesce(bt.description, e.description, '') as description, bl.amount_cents::text as cents,
      case when e.creation_source = 'paymentApplication' then 'matched' else e.categorization_method end as method,
      cat.ledger_id, cat.name as ledger_name, ${lockedSql} as locked,
      exists (select 1 from journal_lines o join ledgers lg on lg.id = o.ledger_id
        where o.journal_entry_id = e.id and o.bank_transaction_id is null and not ${CATEGORIZED_LEDGER_SQL})
        as uncategorized,
      pa.invoice_id, inv.reference_number as invoice_number
    from journal_entries e
    join companies c on c.id = e.company_id
    join journal_lines bl on bl.journal_entry_id = e.id and bl.bank_transaction_id is not null
    join bank_transactions bt on bt.id = bl.bank_transaction_id
    cross join lateral (
      select o.ledger_id, lg.name from journal_lines o join ledgers lg on lg.id = o.ledger_id
      where o.journal_entry_id = e.id and o.id <> bl.id
      order by (o.bank_transaction_id is null) desc, abs(o.amount_cents) desc, o.id
      limit 1) cat
    left join lateral (
      select a.invoice_id from payment_applications a where a.journal_line_id = bl.id
      order by a.created_at desc, a.id limit 1) pa on true
    left join invoices inv on inv.id = pa.invoice_id
    where e.company_id = ${companyId} and e.review_status = 'unreviewed'
      and e.entry_date >= c.books_start_date
      and e.corrects_entry_id is null and e.creation_source <> 'correction' and ${NOT_CORRECTED_SQL}
    order by e.id, bl.id`);
  return res.rows.map((r) => ({
    entryId: r.entry_id,
    date: r.date,
    payee: groupKey(r.description),
    bankCents: BigInt(r.cents),
    source: SOURCE_OF[r.method ?? ""] ?? "imported",
    ledgerId: r.ledger_id,
    ledgerName: r.ledger_name,
    locked: r.locked,
    uncategorized: r.uncategorized,
    invoiceId: r.invoice_id,
    invoiceNumber: r.invoice_number,
  }));
}

const abs = (v: Cents): Cents => (v < 0n ? -v : v);

/** Larger |total| first, then by key, so the order never depends on the query's. */
const bySize = (a: RowGroup, b: RowGroup): number => {
  const d = abs(b.totalCents) - abs(a.totalCents);
  if (d !== 0n) return d > 0n ? 1 : -1;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
};

/** Groups rows by `keyOf` (which always includes the payee, direction and locked), dating a group of one. */
function groupRows<G extends RowGroup>(
  rows: readonly WaitingRow[],
  keyOf: (r: WaitingRow) => string,
  make: (r: WaitingRow, key: string) => G,
): G[] {
  const groups = new Map<string, G>();
  const dates = new Map<string, string>();
  for (const r of rows) {
    const key = keyOf(r);
    const g = groups.get(key) ?? make(r, key);
    g.count += 1;
    g.totalCents += r.bankCents;
    g.entryIds.push(r.entryId);
    groups.set(key, g);
    dates.set(key, r.date);
  }
  return [...groups.values()].map((g) => ({ ...g, date: g.count === 1 ? (dates.get(g.key) ?? null) : null }));
}

const baseKey = (r: WaitingRow): string => `${r.payee} (${directionOf(r.bankCents)})${r.locked ? " locked" : ""}`;

const blank = (r: WaitingRow, key: string): RowGroup => ({
  key,
  label: r.payee,
  direction: directionOf(r.bankCents),
  count: 0,
  totalCents: 0n,
  entryIds: [],
  date: null,
  locked: r.locked,
});

/**
 * "Check and approve": categorized rows by payee, direction, source, category and invoice, less `skip` (deposits an
 * invoice may pay: they are a "Match a payment" item, #37); by source, then size.
 */
export function approveGroups(rows: readonly WaitingRow[], skip: ReadonlySet<string>): ApproveGroup[] {
  const groups = groupRows(
    rows.filter((r) => !r.uncategorized && !skip.has(r.entryId)),
    (r) => `${r.source}:${r.ledgerId}:${r.invoiceId ?? ""}:${baseKey(r)}`,
    (r, key) => ({
      ...blank(r, key),
      source: r.source,
      ledgerId: r.ledgerId,
      ledgerName: r.ledgerName,
      invoiceId: r.invoiceId,
      invoiceNumber: r.invoiceNumber,
    }),
  );
  const rank = (g: ApproveGroup) => APPROVE_SOURCES.indexOf(g.source);
  return groups.sort((a, b) => rank(a) - rank(b) || bySize(a, b));
}

/** "Needs a category": uncategorized rows by payee and direction, less `skip` (deposits an invoice may pay); by size. */
export function categoryGroups(rows: readonly WaitingRow[], skip: ReadonlySet<string>): RowGroup[] {
  const open = rows.filter((r) => r.uncategorized && !skip.has(r.entryId));
  return groupRows(open, baseKey, blank).sort(bySize);
}
