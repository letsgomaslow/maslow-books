// Certain invoice payments matched by the sync (spec §5.6, C8). This overrides "the owner confirms every match" for one
// case only: Mercury links the deposit to the invoice, it is exactly what the invoice still owes, and nothing else is in
// play (the invoice has no other candidate and the deposit is no other open invoice's candidate, uncapped). The match books through the
// owner's own `matchInvoicePayment`, so the deposit is `matched` and still waits for the owner's OK (unreviewed).
import type { BooksDb } from "../db/client.ts";
import { EntryValidationError, NotFoundError } from "../ledger/errors.ts";
import { InvoiceMatchError } from "./errors.ts";
import { matchInvoicePayment, OwnerDecidedError, ownerDecidedEntries } from "./match.ts";
import { candidatesByInvoice, type DepositCandidate } from "./suggest.ts";

interface Pair {
  invoiceId: string;
  bankTransactionId: string;
  entryId: string;
}

/** The certain pairs: an invoice whose only candidate Mercury links and pays in full, a candidate of no other invoice. */
function certainPairs(byInvoice: Map<string, DepositCandidate[]>): Pair[] {
  const listedBy = new Map<string, number>();
  for (const list of byInvoice.values()) {
    for (const c of list) listedBy.set(c.bankTransactionId, (listedBy.get(c.bankTransactionId) ?? 0) + 1);
  }
  const out: Pair[] = [];
  for (const [invoiceId, list] of byInvoice) {
    const [only] = list;
    if (list.length !== 1 || !only) continue;
    if (!only.reasons.includes("mercuryMatched") || !only.reasons.includes("amountEqualsRemaining")) continue;
    if (listedBy.get(only.bankTransactionId) !== 1) continue;
    out.push({ invoiceId, bankTransactionId: only.bankTransactionId, entryId: only.entryId });
  }
  return out;
}

/** The pairs whose deposit the app may rebook: not reviewed, and not categorized by the owner. */
async function appMayRebook(db: BooksDb, companyId: string, pairs: Pair[]): Promise<Pair[]> {
  const owners = await ownerDecidedEntries(
    db,
    companyId,
    pairs.map((p) => p.entryId),
  );
  return pairs.filter((p) => !owners.has(p.entryId));
}

/**
 * A refusal the matcher gives the owner too (LINE_NEEDS_LEDGER, CLOSED_PERIOD, ALREADY_MATCHED …), or the owner decided
 * about the deposit since the pairs were read: skip the pair.
 */
const isRefusal = (e: unknown): boolean =>
  e instanceof OwnerDecidedError ||
  e instanceof InvoiceMatchError ||
  e instanceof EntryValidationError ||
  e instanceof NotFoundError;

/**
 * Matches each certain pair (see `certainPairs`) through `matchInvoicePayment` as `actor`. The pairs are found before
 * any match, so one match never changes which others count as certain. A deposit the owner reviewed or categorized
 * (method `user` or `ai`) is never rebooked: it stays a candidate for the owner to match. A pair the matcher refuses is
 * skipped, never thrown; anything else (a database failure) still throws.
 */
export async function autoMatchInvoices(db: BooksDb, companyId: string, actor: string): Promise<{ matched: number }> {
  let matched = 0;
  const pairs = await appMayRebook(db, companyId, certainPairs(await candidatesByInvoice(db, companyId)));
  for (const { invoiceId, bankTransactionId } of pairs) {
    try {
      await matchInvoicePayment(db, companyId, { invoiceId, bankTransactionId }, actor, "auto");
      matched += 1;
    } catch (e) {
      if (!isRefusal(e)) throw e;
    }
  }
  return { matched };
}
