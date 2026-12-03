// Attaching a receipt to its transaction. Attachments are metadata: they never touch the entry or its lines, so
// they are allowed on entries in a closed period (no period-lock trigger covers `entry_attachments`).
import { and, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { entryAttachments, journalEntries, journalLines, receipts } from "../db/schema.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { assertWorking, type CompanyState, loadWritableCompany, lockCompany } from "../ledger/company-state.ts";
import { recategorizeEntry } from "../ledger/edit.ts";
import { EntryValidationError, NotFoundError } from "../ledger/errors.ts";
import { candidatesFor, isClearWinner } from "./match.ts";
import { getReceipt, loadReceiptRow, ReceiptError, type ReceiptRow, type ReceiptView } from "./views.ts";

async function loadEntry(tx: Tx, companyId: string, entryId: string) {
  const [entry] = await tx
    .select({ id: journalEntries.id, date: journalEntries.entryDate })
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, entryId)));
  if (!entry) throw new NotFoundError(`Journal entry ${entryId} not found`);
  return entry;
}

/** Writes the attachment and marks the receipt matched; audited `receipt.attach` (ids and the score only). */
async function attachIn(tx: Tx, companyId: string, r: ReceiptRow, entryId: string, opts: AttachOptions) {
  await tx
    .insert(entryAttachments)
    .values({ entryId, fileId: r.fileId, companyId, receiptId: r.id })
    .onConflictDoNothing();
  await tx
    .update(receipts)
    .set({ status: "matched", matchedEntryId: entryId, matchScore: opts.score })
    .where(eq(receipts.id, r.id));
  await writeAudit(tx, companyId, {
    actor: opts.actor,
    action: "receipt.attach",
    entityType: "receipt",
    entityId: r.id,
    before: { status: r.status },
    after: { status: "matched", entryId, fileId: r.fileId, score: opts.score, auto: opts.auto },
  });
}

type AttachOptions = { actor: string; score: number | null; auto: boolean };

/**
 * Attach the receipt to `entryId` (the owner's choice). Allowed on locked entries: the books don't change.
 * RECEIPT_ATTACHED when it is attached to another entry (detach it first); NOT_FOUND; READ_ONLY_COMPANY.
 */
export async function attachReceipt(
  db: BooksDb,
  companyId: string,
  receiptId: string,
  entryId: string,
  actor: string,
): Promise<ReceiptView> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const r = await loadReceiptRow(tx, companyId, receiptId);
    await loadEntry(tx, companyId, entryId);
    if (r.status === "matched" && r.matchedEntryId === entryId) return;
    if (r.status === "matched") throw new ReceiptError("RECEIPT_ATTACHED", "This receipt is attached to another entry");
    await attachIn(tx, companyId, r, entryId, { actor, score: null, auto: false });
  });
  return getReceipt(db, companyId, receiptId);
}

/** Take the receipt off its entry; it waits in the inbox again. RECEIPT_NOT_MATCHED; audited `receipt.detach`. */
export async function detachReceipt(db: BooksDb, companyId: string, receiptId: string, actor: string) {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const r = await loadReceiptRow(tx, companyId, receiptId);
    if (r.status !== "matched") throw new ReceiptError("RECEIPT_NOT_MATCHED", "This receipt isn't attached");
    await tx.delete(entryAttachments).where(eq(entryAttachments.receiptId, r.id));
    await tx
      .update(receipts)
      .set({ status: "needsReview", matchedEntryId: null, matchScore: null })
      .where(eq(receipts.id, r.id));
    await writeAudit(tx, companyId, {
      actor,
      action: "receipt.detach",
      entityType: "receipt",
      entityId: r.id,
      before: { status: "matched", entryId: r.matchedEntryId, fileId: r.fileId },
      after: { status: "needsReview" },
    });
  });
  return getReceipt(db, companyId, receiptId);
}

/**
 * Match a receipt that is waiting (not matched or dismissed): a clear winner (score ≥ 0.75, 0.15 ahead of the next)
 * is attached; otherwise it waits in the inbox (`needsReview`) with its candidates.
 */
export async function settleMatch(db: BooksDb, companyId: string, receiptId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const r = await loadReceiptRow(tx, companyId, receiptId);
    if (r.status === "matched" || r.status === "dismissed") return;
    const facts = { id: r.id, merchant: r.merchant, date: r.receiptDate, totalCents: r.totalCents };
    const candidates = await candidatesFor(tx, companyId, facts);
    const [best] = candidates;
    if (best && isClearWinner(candidates)) {
      await attachIn(tx, companyId, r, best.entryId, { actor, score: best.score, auto: true });
    } else if (r.status !== "needsReview") {
      await tx.update(receipts).set({ status: "needsReview" }).where(eq(receipts.id, r.id));
    }
  });
}

/** The matched entry's single category line and its bank total; READ_ONLY_COMPANY, CLOSED_PERIOD, ENTRY_IS_SPLIT. */
async function categoryTarget(tx: Tx, company: CompanyState, companyId: string, entryId: string) {
  const { closeDate } = company;
  assertWorking(company, companyId);
  const entry = await loadEntry(tx, companyId, entryId);
  if (closeDate !== null && entry.date <= closeDate) {
    throw new EntryValidationError("CLOSED_PERIOD", `Entry ${entryId} is in a closed period`);
  }
  const lines = await tx.select().from(journalLines).where(eq(journalLines.journalEntryId, entryId));
  const bank = lines.filter((l) => l.bankTransactionId !== null);
  const other = lines.filter((l) => l.bankTransactionId === null);
  if (bank.length === 0) throw new EntryValidationError("NOT_A_BANK_ENTRY", "Only a bank entry can be recategorized");
  if (other.length !== 1) throw new ReceiptError("ENTRY_IS_SPLIT", "This entry is split; change it in its splits");
  return { bankTotal: bank.reduce((sum, l) => sum + l.amountCents, 0n) };
}

/**
 * "Use suggested category": recategorize the matched entry to the receipt's suggested ledger, only when the owner
 * asks. RECEIPT_NOT_MATCHED, NO_SUGGESTION, CLOSED_PERIOD, ENTRY_IS_SPLIT; audited `receipt.apply_category`.
 */
export async function applySuggestedCategory(db: BooksDb, companyId: string, receiptId: string, actor: string) {
  await db.transaction(async (tx) => {
    const company = await lockCompany(tx, companyId);
    const r = await loadReceiptRow(tx, companyId, receiptId);
    if (r.status !== "matched" || !r.matchedEntryId) {
      throw new ReceiptError("RECEIPT_NOT_MATCHED", "Attach the receipt to a transaction first");
    }
    const ledgerId = r.suggestedLedgerId;
    if (!ledgerId) throw new ReceiptError("NO_SUGGESTION", "This receipt has no suggested category");
    const entryId = r.matchedEntryId;
    const { bankTotal } = await categoryTarget(tx, company, companyId, entryId);
    const splits = [{ ledgerId, amountCents: -bankTotal }];
    await recategorizeEntry(tx, companyId, entryId, splits, actor, { reason: "receiptCategory" });
    const audit = { actor, action: "receipt.apply_category", entityType: "receipt", entityId: r.id };
    await writeAudit(tx, companyId, { ...audit, after: { entryId, ledgerId } });
  });
  return getReceipt(db, companyId, receiptId);
}
