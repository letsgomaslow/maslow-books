// Auto-mark (spec §5.4, owner decision 7.4): after each sync, every period that matches the bank exactly is marked
// reconciled by the app, through the owner's own `markReconciled` (its NOT_BALANCED guard unchanged). A period the
// owner unmarked is left alone until its books change.
import { and, asc, eq } from "drizzle-orm";
import { lastMonthEnd } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { auditLog } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { ReconcileError } from "./errors.ts";
import { clipToBooks, companyFacts, periodsBetween } from "./periods.ts";
import { markReconciled } from "./reconcile.ts";
import { reconcileAccounts } from "./statements.ts";

/** The actor of a mark the app made; the period view shows it as `reconciledBy`. */
export const AUTO_MARK_ACTOR = "sync";

/** A cents string field of an audit row's jsonb, or null. */
function centsField(json: unknown, field: string): string | null {
  if (typeof json !== "object" || json === null) return null;
  const value = (json as Record<string, unknown>)[field];
  return typeof value === "string" ? value : null;
}

/**
 * The ledger balance at each period's latest `reconcile.unmark`, keyed by the audit entity id
 * `${sourceAccountId}:${endDate}`. An unmark audited before `ledgerAtUnmarkCents` existed gives the balance its mark
 * agreed at. Audit ids only grow, so the last row read for a key is the latest.
 */
async function unmarkedLedgers(db: DbOrTx, companyId: string): Promise<Map<string, string | null>> {
  const rows = await db
    .select({ entityId: auditLog.entityId, before: auditLog.before })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.companyId, companyId),
        eq(auditLog.action, "reconcile.unmark"),
        eq(auditLog.entityType, "reconciliation"),
      ),
    )
    .orderBy(asc(auditLog.id));
  const out = new Map<string, string | null>();
  for (const r of rows) {
    if (r.entityId === null) continue;
    out.set(r.entityId, centsField(r.before, "ledgerAtUnmarkCents") ?? centsField(r.before, "ledgerCents"));
  }
  return out;
}

/**
 * Marks every `ready` period of each non-archived bank and card account, from the books start through the end of last
 * month (closed periods included), reconciled by `sync`. Skips a period whose latest owner unmark recorded the ledger
 * balance it has now. A period that stops matching between the read and the mark (`ReconcileError`) is skipped.
 */
export async function autoMarkReady(
  db: BooksDb,
  companyId: string,
  opts: { today: string },
): Promise<{ marked: number }> {
  const facts = await companyFacts(db, companyId);
  const months = clipToBooks(facts, facts.booksStartDate.slice(0, 7), lastMonthEnd(opts.today).slice(0, 7));
  if (!months) return { marked: 0 };
  const unmarked = await unmarkedLedgers(db, companyId);
  let marked = 0;
  for (const account of await reconcileAccounts(db, companyId)) {
    if (account.archived) continue;
    const periods = await periodsBetween(db, companyId, account, { ...months, closeDate: facts.closeDate });
    for (const p of periods) {
      if (p.status !== "ready") continue;
      if (unmarked.get(`${account.id}:${p.endDate}`) === p.ledgerCents.toString()) continue;
      try {
        await markReconciled(db, companyId, { sourceAccountId: account.id, endDate: p.endDate }, AUTO_MARK_ACTOR);
        marked += 1;
      } catch (e) {
        if (!(e instanceof ReconcileError)) throw e;
      }
    }
  }
  return { marked };
}
