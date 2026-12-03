// Undo and discard of a Mercury sync batch (final review A I1, C2 m8, C2 observation 4): its transactions go back to
// the sync, and a Mercury reversal of one of its entries leaves with it.
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { journalEntries, mercuryTransactions } from "../db/schema.ts";
import type { Tx } from "../ledger/audit.ts";
import type { BatchRecord } from "./batch-data.ts";
import { ImportBatchError } from "./errors.ts";

/**
 * The batch's synced transactions return to `pending` with no stored content, so the next sync reads each one again
 * (by id when it is outside the window) and stages it like a new one: Mercury decides again what it is. Returns how
 * many. Nothing for a file batch. A held row whose posted correction is still in the books is left as it is (a
 * discard keeps the correction; undo removes it first, so call this after the batch's entries are gone).
 */
export async function resyncMercuryRows(tx: Tx, companyId: string, batch: BatchRecord): Promise<number> {
  if (batch.format !== "mercuryApi") return 0;
  const back = await tx
    .update(mercuryTransactions)
    .set({ state: "pending", contentHash: "", importRowId: null, bankTransactionId: null, review: null })
    .where(
      and(
        eq(mercuryTransactions.companyId, companyId),
        // A held row whose correction is still in the books stays out: the sync must never offer it again (N1).
        inArray(
          mercuryTransactions.importRowId,
          sql`(select r.id from import_rows r where r.batch_id = ${batch.id} and not exists
            (select 1 from journal_entries e where e.id = r.posted_entry_id))`,
        ),
      ),
    )
    .returning({ id: mercuryTransactions.mercuryId });
  return back.length;
}

/** What undo needs to know of an entry it would remove. */
export const UNDONE_ENTRY = {
  id: journalEntries.id,
  date: journalEntries.entryDate,
  priorPeriodCorrection: journalEntries.priorPeriodCorrection,
};
export type UndoneEntry = { id: string; date: string; priorPeriodCorrection: boolean };

/**
 * Entries outside the batch that correct one of its entries. For a sync batch these are Mercury reversals (the
 * owner's "Apply Mercury's change"), which leave with it; for a file batch undo is refused
 * (`UNDO_BLOCKED_BY_CORRECTION`), so an owner's own correction is never removed silently.
 */
export async function correctionsOf(tx: Tx, batch: BatchRecord, entryIds: string[]): Promise<UndoneEntry[]> {
  if (entryIds.length === 0) return [];
  const found = await tx
    .select(UNDONE_ENTRY)
    .from(journalEntries)
    .where(and(inArray(journalEntries.correctsEntryId, entryIds), notInArray(journalEntries.id, entryIds)));
  if (found.length > 0 && batch.format !== "mercuryApi") {
    throw new ImportBatchError(
      "UNDO_BLOCKED_BY_CORRECTION",
      "A correcting entry points at a transaction in this import; delete that correction first",
    );
  }
  return found;
}
