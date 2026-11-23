// Kept apart from the receipt services so the ledger's delete paths can use it without importing them.
import { inArray } from "drizzle-orm";
import { entryAttachments, receipts } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";

/**
 * Before entries are deleted (an import undone, a manual entry deleted): their attachments go, and the receipts
 * matched to them wait in the inbox again.
 */
export async function releaseEntryReceipts(tx: DbOrTx, entryIds: readonly string[]): Promise<void> {
  if (entryIds.length === 0) return;
  const ids = [...entryIds];
  await tx.delete(entryAttachments).where(inArray(entryAttachments.entryId, ids));
  await tx
    .update(receipts)
    .set({ status: "needsReview", matchedEntryId: null, matchScore: null })
    .where(inArray(receipts.matchedEntryId, ids));
}
