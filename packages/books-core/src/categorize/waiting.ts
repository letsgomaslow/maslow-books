// Which posted bank rows are still waiting in Uncategorized for the app to categorize (spec §5.2), grouped by payee
// key and direction the way the import review and the "Needs you" list group them.
import { sql } from "drizzle-orm";
import { unmatchedDeposits } from "../invoices/suggest.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { groupKey } from "../rules/suggest.ts";

export type Direction = "in" | "out";

export interface WaitingGroup {
  /** `${groupKey} (${direction})`, e.g. "GOOGLE WORKSPACE (out)". */
  key: string;
  groupKey: string;
  direction: Direction;
  count: number;
  /** Signed bank total. */
  totalCents: Cents;
  entryIds: string[];
}

/** One waiting entry: its payee key, direction and bank line amount (signed, positive is money in). */
export interface WaitingEntry {
  entryId: string;
  groupKey: string;
  direction: Direction;
  bankCents: Cents;
}

/** Ledger aliased `lg` is anything but Uncategorized Cash Inflow or Outflow (a null purpose included). */
export const CATEGORIZED_LEDGER_SQL = sql`coalesce(lg.required_purpose, '') not in ('uncatInflow', 'uncatOutflow')`;

/** `in` for money in (a positive bank amount), else `out`. */
export const directionOf = (bankCents: Cents): Direction => (bankCents > 0n ? "in" : "out");

/** The group key the AI and the list see: `GOOGLE WORKSPACE (out)`. */
export const groupLabel = (key: string, direction: Direction): string => `${key} (${direction})`;

interface WaitingRaw extends Record<string, unknown> {
  entry_id: string;
  description: string;
  cents: string;
}

/**
 * Posted entries of a working (not mirror, not demo) business, after the close date, still `unreviewed`, not the
 * owner's pick (`user`, `ai`), with one bank line and every other line (at least one) on an Uncategorized ledger.
 */
async function uncategorizedBankEntries(db: DbOrTx, companyId: string): Promise<WaitingRaw[]> {
  const res = await db.execute<WaitingRaw>(sql`
    select e.id as entry_id, coalesce(bt.description, e.description, '') as description, bl.amount_cents::text as cents
    from journal_entries e
    join companies c on c.id = e.company_id
    join journal_lines bl on bl.journal_entry_id = e.id and bl.bank_transaction_id is not null
    join bank_transactions bt on bt.id = bl.bank_transaction_id
    where e.company_id = ${companyId} and c.kind = 'working' and not c.is_demo
      and e.review_status = 'unreviewed'
      and coalesce(e.categorization_method, '') not in ('user', 'ai')
      and (c.close_date is null or e.entry_date > c.close_date)
      and not exists (select 1 from journal_lines ob
        where ob.journal_entry_id = e.id and ob.bank_transaction_id is not null and ob.id <> bl.id)
      and exists (select 1 from journal_lines o where o.journal_entry_id = e.id and o.bank_transaction_id is null)
      and not exists (select 1 from journal_lines o join ledgers lg on lg.id = o.ledger_id
        where o.journal_entry_id = e.id and o.bank_transaction_id is null and ${CATEGORIZED_LEDGER_SQL})
    order by e.entry_date, e.id`);
  return res.rows;
}

/**
 * The waiting entries, less any deposit with an open invoice-match proposal (it stays in Uncategorized Cash Inflow so
 * the matcher can still find it).
 */
export async function waitingEntries(db: DbOrTx, companyId: string): Promise<WaitingEntry[]> {
  const rows = await uncategorizedBankEntries(db, companyId);
  if (rows.length === 0) return [];
  const proposed = new Set(
    (await unmatchedDeposits(db, companyId, {})).filter((d) => d.bestInvoice !== null).map((d) => d.entryId),
  );
  return rows
    .filter((r) => !proposed.has(r.entry_id))
    .map((r) => {
      const bankCents = BigInt(r.cents);
      return { entryId: r.entry_id, groupKey: groupKey(r.description), direction: directionOf(bankCents), bankCents };
    });
}

/** The entries grouped by payee key and direction, sorted by `key`. */
export function groupWaiting(entries: readonly WaitingEntry[]): WaitingGroup[] {
  const groups = new Map<string, WaitingGroup>();
  for (const e of entries) {
    const key = groupLabel(e.groupKey, e.direction);
    const g = groups.get(key) ?? {
      key,
      groupKey: e.groupKey,
      direction: e.direction,
      count: 0,
      totalCents: 0n,
      entryIds: [],
    };
    g.count += 1;
    g.totalCents += e.bankCents;
    g.entryIds.push(e.entryId);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * The bank rows waiting in Uncategorized for the app to categorize, by payee key and direction (spec §5.2). Never a
 * row in a locked month, an approved row, the owner's own pick, or a deposit waiting for an invoice match.
 */
export async function waitingUncategorized(db: DbOrTx, companyId: string, _today: string): Promise<WaitingGroup[]> {
  return groupWaiting(await waitingEntries(db, companyId));
}
