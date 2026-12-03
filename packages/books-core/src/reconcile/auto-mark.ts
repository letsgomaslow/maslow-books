// Auto-mark (spec §5.4, owner decision 7.4): after each sync, every period that matches the bank exactly is marked
// reconciled by the app, through the owner's own `markReconciled` (its NOT_BALANCED guard unchanged). A period the
// owner unmarked is left alone until its books change.
import { lastMonthEnd } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { ReconcileError } from "./errors.ts";
import { clipToBooks, companyFacts, periodsBetween } from "./periods.ts";
import { markReconciled } from "./reconcile.ts";
import { reconcileAccounts } from "./statements.ts";
import { unmarkedLedgers } from "./unmarked.ts";

/** The actor of a mark the app made; the period view shows it as `reconciledBy`. */
export const AUTO_MARK_ACTOR = "sync";

/**
 * Marks every `ready` period of each non-archived bank and card account, from the books start through the end of last
 * month (closed periods included), reconciled by `sync`. Skips a period whose latest owner unmark recorded the ledger
 * balance it has now. `markReconciled` checks both again under the lock; a period that stopped matching meanwhile
 * (`ReconcileError`) is skipped.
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
        const at = { sourceAccountId: account.id, endDate: p.endDate };
        if (await markReconciled(db, companyId, at, AUTO_MARK_ACTOR, { auto: true })) marked += 1;
      } catch (e) {
        if (!(e instanceof ReconcileError)) throw e;
      }
    }
  }
  return { marked };
}
