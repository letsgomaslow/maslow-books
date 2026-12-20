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

/** Entry `e` is not itself a correction or reversal. */
export const NOT_A_CORRECTION_SQL = sql`e.corrects_entry_id is null and e.creation_source <> 'correction'`;

/** Entry `e` is not the original of a reversal or correction (`corrects_entry_id` points at it). */
export const NOT_CORRECTED_SQL = sql`not exists (select 1 from journal_entries r where r.corrects_entry_id = e.id)`;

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
 * Entry `e` (company `c`, bank line `bl`) waits for the app: a working (not mirror, not demo) business, after the close
 * date, still `unreviewed`, not the owner's pick (`user`, `ai`), not a correction or reversal nor an entry one points
 * at (#16: a reversal negates the original's lines as they are, so moving the original would leave a phantom), with
 * one bank line and every other line (at least one) on an Uncategorized ledger.
 */
/**
 * Which businesses' rows can wait for the app. The demo business is left out of the automatic sync step, but the
 * owner's own ask (adding a file, "Suggest categories") includes it, so the demo shows the same as real books.
 */
export interface WaitingScope {
  includeDemo?: boolean;
}

const waitingEntrySql = (
  scope: WaitingScope = {},
) => sql`c.kind = 'working' and ${scope.includeDemo ? sql`true` : sql`not c.is_demo`}
  and e.review_status = 'unreviewed'
  and coalesce(e.categorization_method, '') not in ('user', 'ai')
  and ${NOT_A_CORRECTION_SQL}
  and ${NOT_CORRECTED_SQL}
  and (c.close_date is null or e.entry_date > c.close_date)
  and not exists (select 1 from journal_lines ob
    where ob.journal_entry_id = e.id and ob.bank_transaction_id is not null and ob.id <> bl.id)
  and exists (select 1 from journal_lines o where o.journal_entry_id = e.id and o.bank_transaction_id is null)
  and not exists (select 1 from journal_lines o join ledgers lg on lg.id = o.ledger_id
    where o.journal_entry_id = e.id and o.bank_transaction_id is null and ${CATEGORIZED_LEDGER_SQL})`;

const WAITING_FROM_SQL = sql`journal_entries e
  join companies c on c.id = e.company_id
  join journal_lines bl on bl.journal_entry_id = e.id and bl.bank_transaction_id is not null`;

/** The company's entries that wait for the app (`waitingEntrySql`), with their bank description and amount. */
async function uncategorizedBankEntries(db: DbOrTx, companyId: string, scope: WaitingScope): Promise<WaitingRaw[]> {
  const res = await db.execute<WaitingRaw>(sql`
    select e.id as entry_id, coalesce(bt.description, e.description, '') as description, bl.amount_cents::text as cents
    from ${WAITING_FROM_SQL}
    join bank_transactions bt on bt.id = bl.bank_transaction_id
    where e.company_id = ${companyId} and ${waitingEntrySql(scope)}
    order by e.entry_date, e.id`);
  return res.rows;
}

/**
 * Whether the entry still waits for the app with the same bank amount, re-read (and locked) inside the write's
 * transaction: the owner may have picked a category, approved it or locked its month since it was selected.
 */
export async function stillWaiting(
  tx: DbOrTx,
  companyId: string,
  entryId: string,
  bankCents: Cents,
  scope: WaitingScope = {},
): Promise<boolean> {
  const res = await tx.execute(sql`
    select e.id from ${WAITING_FROM_SQL}
    where e.company_id = ${companyId} and e.id = ${entryId} and ${waitingEntrySql(scope)}
      and bl.amount_cents = ${bankCents.toString()}::bigint
    for update of e`);
  return res.rows.length > 0;
}

/** How many of `entryIds` still wait for the app (`waitingEntrySql`). */
export async function countStillWaiting(
  db: DbOrTx,
  companyId: string,
  entryIds: readonly string[],
  scope: WaitingScope = {},
): Promise<number> {
  if (entryIds.length === 0) return 0;
  const res = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ${WAITING_FROM_SQL}
    where e.company_id = ${companyId} and ${waitingEntrySql(scope)}
      and e.id in (${sql.join(
        entryIds.map((id) => sql`${id}`),
        sql`, `,
      )})`);
  return Number(res.rows[0]?.n ?? 0);
}

/**
 * The waiting entries, less any deposit with an open invoice-match proposal (it stays in Uncategorized Cash Inflow so
 * the matcher can still find it).
 */
export async function waitingEntries(db: DbOrTx, companyId: string, scope: WaitingScope = {}): Promise<WaitingEntry[]> {
  const rows = await uncategorizedBankEntries(db, companyId, scope);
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
