// Internal to the sync: when a synced transaction needs the owner (Mercury differs from the books' copy), and when
// the owner's answer settles it.
import { and, eq, sql } from "drizzle-orm";
import { mercuryTransactions } from "../db/schema.ts";
import { bookedCentsSql } from "../import/booked-cents.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import type { TxnSnapshot } from "./snapshots.ts";
import { changesOf, type MercuryTxnState, type SyncChange } from "./transitions.ts";

/** What a `reviewNeeded` row keeps: what changed, in words, and where it settles once resolved. */
export interface ReviewNote {
  summary: string;
  changes?: SyncChange[];
  settled?: MercuryTxnState;
  booksCents?: string;
  postedDate?: string | null;
  reason?: string;
  /** When the change was raised: only the owner's answer after it settles it. */
  raisedAt?: string;
}

type Compared = Pick<TxnSnapshot, "booksCents" | "postedDate" | "status">;

export const reviewOf = (snap: Compared, changes: SyncChange[], settled: MercuryTxnState): ReviewNote => ({
  summary: changes.map((c) => `${c.field} ${c.from} → ${c.to}`).join("; "),
  changes,
  settled,
  booksCents: snap.booksCents.toString(),
  postedDate: snap.postedDate,
  raisedAt: new Date().toISOString(),
});

type Settling = {
  id: string;
  state: "posted" | "duplicate";
  cents: string;
  status: string | null;
  posted_date: string | null;
  sign: string | null;
  booked: string;
  entry_date: string | null;
};

/**
 * Review I4: a transaction the pipeline just settled as `posted` or `duplicate` is compared with the books' copy at
 * once (a lookback row whose amount differs from what the export booked asks, never edits). A duplicate's date isn't
 * compared (Mercury Books dates its entries its own way).
 */
export async function flagBookedDifferences(tx: Tx, companyId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const res = await tx.execute<Settling>(sql`
    select mt.mercury_id as id, mt.state, mt.amount_cents::text as cents, mt.status,
      (mt.posted_at at time zone 'UTC')::date::text as posted_date, ma.card_sign as sign,
      ${bookedCentsSql(sql.raw("bt"))}::text as booked,
      (select e.entry_date::text from journal_lines l join journal_entries e on e.id = l.journal_entry_id
        where l.bank_transaction_id = bt.id limit 1) as entry_date
    from mercury_transactions mt
    join bank_transactions bt on bt.id = mt.bank_transaction_id
    left join mercury_accounts ma on ma.company_id = mt.company_id
      and ma.mercury_account_id = coalesce(mt.card_id, mt.mercury_account_id)
    where mt.company_id = ${companyId} and mt.state in ('posted', 'duplicate')
      and mt.mercury_id in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})`);
  for (const r of res.rows) {
    const cents = BigInt(r.cents);
    const snap: Compared = {
      booksCents: r.sign === "flipped" ? -cents : cents,
      postedDate: r.posted_date,
      status: r.status ?? "sent",
    };
    const date = r.state === "duplicate" ? null : r.entry_date;
    const changes = changesOf({ amountCents: BigInt(r.booked), date }, snap);
    if (changes.length === 0) continue;
    await tx
      .update(mercuryTransactions)
      .set({ state: "reviewNeeded", review: reviewOf(snap, changes, r.state) })
      .where(and(eq(mercuryTransactions.companyId, companyId), eq(mercuryTransactions.mercuryId, r.id)));
  }
}

/**
 * Review I3: a change the owner has answered settles: the owner resolved or dismissed its task after the change was
 * raised. Posting a correction resolves the entry's open task (`postPriorPeriodCorrection`), so it settles the change
 * pending then, and only that one (re-review N1). The snapshot keeps Mercury's values: the same change isn't raised
 * again, while a later change is.
 */
export async function settleHandled(tx: Tx, companyId: string): Promise<void> {
  await tx.execute(sql`
    update mercury_transactions mt set state = coalesce(mt.review->>'settled', 'posted'), review = null
    where mt.company_id = ${companyId} and mt.state = 'reviewNeeded' and mt.bank_transaction_id is not null
      and exists (select 1 from journal_lines l join tasks t on t.journal_entry_id = l.journal_entry_id
        where l.bank_transaction_id = mt.bank_transaction_id and t.company_id = mt.company_id
          and t.kind = 'mercuryChangedAfterPost' and t.status in ('resolved', 'dismissed')
          and coalesce(t.detail->>'userSet', 'false') = 'true'
          and t.resolved_at >= coalesce((mt.review->>'raisedAt')::timestamptz, '-infinity'))`);
}

/**
 * A new change on an entry whose earlier change task the owner already resolved or dismissed reopens that task (the
 * task is one per entry): the new change is the owner's to answer, never settled by the old answer. Audited.
 */
export async function reopenRaised(tx: Tx, companyId: string): Promise<void> {
  const reopened = await tx.execute<{ id: string; status: string }>(sql`
    update tasks t set status = 'open', resolved_at = null, detail = coalesce(t.detail, '{}'::jsonb) - 'userSet' - 'autoResolved'
    from mercury_transactions mt join journal_lines l on l.bank_transaction_id = mt.bank_transaction_id
    where mt.company_id = ${companyId} and mt.state = 'reviewNeeded' and t.company_id = mt.company_id
      and t.kind = 'mercuryChangedAfterPost' and t.journal_entry_id = l.journal_entry_id
      and t.status in ('resolved', 'dismissed') and t.resolved_at < (mt.review->>'raisedAt')::timestamptz
    returning t.id, t.status`);
  for (const r of reopened.rows) {
    await writeAudit(tx, companyId, {
      actor: "mercury-sync",
      action: "task.status",
      entityType: "task",
      entityId: r.id,
      after: { status: "open", reason: "Mercury changed the transaction again" },
    });
  }
}
