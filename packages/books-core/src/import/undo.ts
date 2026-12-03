import { eq, inArray } from "drizzle-orm";
import { detectInTransaction } from "../cleanup/detectors.ts";
import { localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import {
  autocatResults,
  bankTransactions,
  importBatches,
  importRows,
  journalEntries,
  journalLines,
  lineTags,
  tasks,
  transferMatches,
} from "../db/schema.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { assertWorking, type CompanyState, loadWritableCompany, lockCompany } from "../ledger/company-state.ts";
import { assertNoInvoicePayment } from "../ledger/edit.ts";
import { isLocked } from "../ledger/entry-validation.ts";
import { assertPriorPeriodAllowed, type PriorPeriodOptions } from "../members/roles.ts";
import { releaseEntryReceipts } from "../receipts/release.ts";
import { addRuleHits } from "../rules/rules.ts";
import { type BatchRecord, loadBatch, loadStagedBatch } from "./batch-data.ts";
import { ImportBatchError } from "./errors.ts";
import type { BatchEffects } from "./post.ts";
import { reanalyzeOtherBatches } from "./stage.ts";
import { assertNoLaterMatches, assertRepointsOpen, reverseRepoints } from "./transfer-post.ts";
import { assertNoDuplicateDependents } from "./undo-deps.ts";
import { correctionsOf, resyncMercuryRows, UNDONE_ENTRY, type UndoneEntry } from "./undo-mercury.ts";

/** Entries the batch posted (its bank-feed rows and held-row corrections). */
async function batchEntries(tx: Tx, batchId: string) {
  return tx.select(UNDONE_ENTRY).from(journalEntries).where(eq(journalEntries.importBatchId, batchId));
}

async function assertUndoable(
  tx: Tx,
  company: CompanyState,
  batch: BatchRecord,
  entries: UndoneEntry[],
  opts: PriorPeriodOptions,
) {
  const { closeDate } = company;
  assertWorking(company, batch.companyId);
  if (batch.status !== "posted") {
    throw new ImportBatchError("BATCH_NOT_POSTED", `This import hasn't been added, so it can't be undone`);
  }
  if (entries.some((e) => isLocked(e.date, closeDate))) {
    throw new ImportBatchError("UNDO_LOCKED", "The books are closed over this batch, so it can't be undone");
  }
  await assertNoInvoicePaymentIn(
    tx,
    entries.map((e) => e.id),
  );
  await assertRepointsOpen(tx, effectsOf(batch).repoints, closeDate);
  await assertNoLaterMatches(tx, batch.id);
  await assertNoDuplicateDependents(tx, batch.id);
  if (entries.some((e) => e.priorPeriodCorrection)) assertPriorPeriodAllowed(opts);
}

/** MATCHED_TO_INVOICE when a deposit among the entries pays an invoice (unmatch it first). */
async function assertNoInvoicePaymentIn(tx: Tx, entryIds: string[]): Promise<void> {
  if (entryIds.length === 0) return;
  const lines = await tx
    .select({ id: journalLines.id })
    .from(journalLines)
    .where(inArray(journalLines.journalEntryId, entryIds));
  await assertNoInvoicePayment(
    tx,
    lines.map((l) => l.id),
  );
}

const effectsOf = (batch: BatchRecord): BatchEffects => (batch.effects as BatchEffects | null) ?? { repoints: [] };

/** Removes entries with their lines (and the tags, autocat results, tasks and receipt attachments off them). */
async function removeEntries(tx: Tx, entryIds: string[]): Promise<void> {
  if (entryIds.length === 0) return;
  const lines = await tx
    .select({ id: journalLines.id })
    .from(journalLines)
    .where(inArray(journalLines.journalEntryId, entryIds));
  const lineIds = lines.map((l) => l.id);
  if (lineIds.length > 0) await tx.delete(lineTags).where(inArray(lineTags.journalLineId, lineIds));
  await tx.delete(tasks).where(inArray(tasks.journalEntryId, entryIds));
  await tx.delete(autocatResults).where(inArray(autocatResults.journalEntryId, entryIds));
  await releaseEntryReceipts(tx, entryIds);
  await tx.delete(journalLines).where(inArray(journalLines.journalEntryId, entryIds));
  await tx.delete(journalEntries).where(inArray(journalEntries.id, entryIds));
}

/** What undo takes out besides the entries: matches, bank transactions, repoints, rule hits, posted row links. */
async function takeOut(tx: Tx, companyId: string, batch: BatchRecord, actor: string): Promise<void> {
  const effects = effectsOf(batch);
  await tx.delete(bankTransactions).where(eq(bankTransactions.importBatchId, batch.id));
  await reverseRepoints(tx, companyId, effects.repoints, actor);
  await addRuleHits(tx, effects.ruleHits ?? {}, -1);
  await tx
    .update(importRows)
    .set({ postedBankTransactionId: null, postedEntryId: null })
    .where(eq(importRows.batchId, batch.id));
  await tx.update(importBatches).set({ status: "undone", undoneAt: new Date() }).where(eq(importBatches.id, batch.id));
}

/**
 * Takes a posted batch back out of the books: its entries, lines and bank transactions go, and what posting changed
 * elsewhere (`effects`) is reversed. A sync batch's transactions go back to the sync, and Mercury reversals of its
 * entries leave with them. `UNDO_LOCKED` once any of it is on or before the close date; refused while a later batch
 * or the sync depends on it, and, without `allowPriorPeriod`, when a prior-period correction would go with it
 * (`PRIOR_PERIOD_NOT_ALLOWED`). Audited `import.undo`; the cleanup detectors run afterwards.
 */
export async function undoBatch(
  db: BooksDb,
  companyId: string,
  batchId: string,
  actor: string,
  opts: PriorPeriodOptions = {},
): Promise<{ removed: number }> {
  return db.transaction(async (tx) => {
    const company = await lockCompany(tx, companyId);
    const batch = await loadBatch(tx, companyId, batchId);
    const entries = await batchEntries(tx, batch.id);
    const reversals = await correctionsOf(
      tx,
      batch,
      entries.map((e) => e.id),
    );
    await assertUndoable(tx, company, batch, [...entries, ...reversals], opts);
    await tx.delete(transferMatches).where(eq(transferMatches.batchId, batch.id));
    await removeEntries(
      tx,
      [...reversals, ...entries].map((e) => e.id),
    );
    // After the entries: a held row's correction left with them, so its transaction goes back to the sync too.
    const resynced = await resyncMercuryRows(tx, companyId, batch);
    await takeOut(tx, companyId, batch, actor);
    await writeAudit(tx, companyId, {
      actor,
      action: "import.undo",
      entityType: "import_batch",
      entityId: batch.id,
      after: {
        removedEntries: entries.length,
        restoredEntries: effectsOf(batch).repoints.length,
        removedReversals: reversals.length,
        resyncedMercuryTransactions: resynced,
      },
    });
    await reanalyzeOtherBatches(tx, companyId, batch);
    await detectInTransaction(tx, companyId, localToday());
    return { removed: entries.length };
  });
}

/** Drops a staged batch without posting anything, audited `import.discard`. */
export async function discardBatch(db: BooksDb, companyId: string, batchId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const batch = await loadStagedBatch(tx, companyId, batchId);
    await tx.update(importBatches).set({ status: "discarded" }).where(eq(importBatches.id, batch.id));
    const resynced = await resyncMercuryRows(tx, companyId, batch);
    await writeAudit(tx, companyId, {
      actor,
      action: "import.discard",
      entityType: "import_batch",
      entityId: batch.id,
      before: { status: "staged" },
      after: { status: "discarded", ...(resynced > 0 ? { resyncedMercuryTransactions: resynced } : {}) },
    });
    await reanalyzeOtherBatches(tx, companyId, batch);
  });
}
