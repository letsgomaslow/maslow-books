// Internal: what posting and undoing a batch do for its transfer rows.
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { importRows, journalEntries, journalLines, ledgers, transferMatches } from "../db/schema.ts";
import type { DbOrTx, Tx } from "../ledger/audit.ts";
import { recategorizeEntry, type Split } from "../ledger/edit.ts";
import { isLocked } from "../ledger/entry-validation.ts";
import type { RowRecord } from "./batch-data.ts";
import { ImportBatchError, ImportGateError } from "./errors.ts";
import { type StoredTransfer, storedTransfer } from "./transfers.ts";

/** An existing entry posting moved to clearing, and how it was before (for undo). */
export interface Repoint {
  entryId: string;
  method: string | null;
  splits: { ledgerId: string; amountCents: string; memo: string | null }[];
}

export interface SettleContext {
  tx: Tx;
  companyId: string;
  batchId: string;
  closeDate: string | null;
  actor: string;
}

export interface Settled {
  matched: boolean;
  repoint: Repoint | null;
  needsCorrection: { entryId: string; link: string } | null;
}

async function recordMatch(
  ctx: SettleContext,
  row: RowRecord,
  rowBankTransactionId: string,
  otherBankTransactionId: string,
  stored: StoredTransfer,
): Promise<boolean> {
  const out = row.amountCents < 0n;
  const inserted = await ctx.tx
    .insert(transferMatches)
    .values({
      companyId: ctx.companyId,
      kind: stored.proposal?.kind ?? "ownTransfer",
      fromBankTransactionId: out ? rowBankTransactionId : otherBankTransactionId,
      toBankTransactionId: out ? otherBankTransactionId : rowBankTransactionId,
      method: stored.userSet ? "user" : "auto",
      score: String(stored.proposal?.score ?? 0),
      batchId: ctx.batchId,
    })
    .onConflictDoNothing()
    .returning({ id: transferMatches.id });
  if (inserted.length === 0) {
    throw new ImportGateError(
      "TRANSFER_TAKEN",
      ["TRANSFER_TAKEN"],
      "The other side of this transfer was matched by another import in the meantime; review the batch again",
    );
  }
  return true;
}

/** Moves the existing entry's card-liability line(s) to the clearing ledger (audited `entry.recategorize`). */
async function repointToClearing(ctx: SettleContext, entryId: string, clearingId: string): Promise<Repoint> {
  const lines = await ctx.tx
    .select({ line: journalLines, fat: ledgers.financialAccountType, code: ledgers.sortCode })
    .from(journalLines)
    .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
    .where(and(eq(journalLines.journalEntryId, entryId), isNull(journalLines.bankTransactionId)));
  const [entry] = await ctx.tx
    .select({ method: journalEntries.categorizationMethod })
    .from(journalEntries)
    .where(eq(journalEntries.id, entryId));
  const payable = (l: (typeof lines)[number]) => l.fat === "creditCard" || l.code === "21000";
  const splits: Split[] = lines.map((l) => ({
    ledgerId: payable(l) ? clearingId : l.line.ledgerId,
    amountCents: l.line.amountCents,
    ...(l.line.memo ? { memo: l.line.memo } : {}),
  }));
  await recategorizeEntry(ctx.tx, ctx.companyId, entryId, splits, ctx.actor, {
    method: "matched",
    reason: "transferMatch",
  });
  const before = lines.map(({ line }) => ({
    ledgerId: line.ledgerId,
    amountCents: line.amountCents.toString(),
    memo: line.memo,
  }));
  return { entryId, method: entry?.method ?? null, splits: before };
}

/** The staged counterpart's bank transaction, once its own batch has posted. */
async function postedFromStaged(ctx: SettleContext, rowId: string): Promise<string | null> {
  const [r] = await ctx.tx
    .select({ bt: importRows.postedBankTransactionId })
    .from(importRows)
    .where(eq(importRows.id, rowId));
  return r?.bt ?? null;
}

/**
 * After a transfer row posts to clearing: record the match with its counterpart (a staged counterpart only once its
 * own batch has posted), and for an existing card-payable entry, repoint it (open period) or list it for a
 * prior-period correction (closed period: nothing there changes).
 */
export async function settleTransfer(ctx: SettleContext, row: RowRecord, bankTransactionId: string): Promise<Settled> {
  const none: Settled = { matched: false, repoint: null, needsCorrection: null };
  const stored = storedTransfer(row);
  const p = stored?.proposal;
  if (!stored || !p?.confirmed || row.categorySource !== "transfer") return none;
  if (p.counterpart.type === "staged") {
    const other = await postedFromStaged(ctx, p.counterpart.id);
    return { ...none, matched: other ? await recordMatch(ctx, row, bankTransactionId, other, stored) : false };
  }
  if (!stored.bankTransactionId) return none;
  const matched = await recordMatch(ctx, row, bankTransactionId, stored.bankTransactionId, stored);
  if (p.counterpart.type === "posted" || !stored.entryId || !stored.clearingLedgerId) return { ...none, matched };
  if (isLocked(p.counterpart.date, ctx.closeDate)) {
    const link = `/cleanup-tasks?correct=${stored.entryId}`;
    return { ...none, matched, needsCorrection: { entryId: stored.entryId, link } };
  }
  return { ...none, matched, repoint: await repointToClearing(ctx, stored.entryId, stored.clearingLedgerId) };
}

/** UNDO_BLOCKED_BY_LATER_BATCH when a later batch matched one of this batch's bank transactions. */
export async function assertNoLaterMatches(tx: Tx, batchId: string): Promise<void> {
  const ids = sql`(select id from bank_transactions where import_batch_id = ${batchId})`;
  const [later] = await tx
    .select({ batchId: transferMatches.batchId })
    .from(transferMatches)
    .where(
      and(
        or(inArray(transferMatches.fromBankTransactionId, ids), inArray(transferMatches.toBankTransactionId, ids)),
        or(isNull(transferMatches.batchId), ne(transferMatches.batchId, batchId)),
      ),
    )
    .limit(1);
  if (later) {
    throw new ImportBatchError(
      "UNDO_BLOCKED_BY_LATER_BATCH",
      "A later import matched a transfer in this batch; undo that import first",
    );
  }
}

/** UNDO_LOCKED when an entry the batch repointed is now in a closed period. */
export async function assertRepointsOpen(tx: Tx, repoints: Repoint[], closeDate: string | null): Promise<void> {
  if (repoints.length === 0) return;
  const rows = await tx
    .select({ date: journalEntries.entryDate })
    .from(journalEntries)
    .where(
      inArray(
        journalEntries.id,
        repoints.map((r) => r.entryId),
      ),
    );
  if (rows.some((r) => isLocked(r.date, closeDate))) {
    throw new ImportBatchError(
      "UNDO_LOCKED",
      "An entry this import moved to Transfers Between Accounts is now in a locked month",
    );
  }
}

/** Puts every repointed entry back as it was (lines and categorization method). */
export async function reverseRepoints(tx: Tx, companyId: string, repoints: Repoint[], actor: string): Promise<void> {
  for (const r of repoints) {
    const splits = r.splits.map((s) => ({
      ledgerId: s.ledgerId,
      amountCents: BigInt(s.amountCents),
      ...(s.memo ? { memo: s.memo } : {}),
    }));
    await recategorizeEntry(tx, companyId, r.entryId, splits, actor, { method: r.method, reason: "undoTransferMatch" });
  }
}

/** The counterpart bank transaction a confirmed transfer row will be matched with, if it is booked yet. */
async function counterpartBankTransaction(tx: DbOrTx, stored: StoredTransfer): Promise<string | null> {
  const p = stored.proposal;
  if (!p?.confirmed) return null;
  if (p.counterpart.type !== "staged") return stored.bankTransactionId;
  const [r] = await tx
    .select({ bt: importRows.postedBankTransactionId })
    .from(importRows)
    .where(eq(importRows.id, p.counterpart.id));
  return r?.bt ?? null;
}

/** Transfer rows whose counterpart another match already holds: posting them would fail (`TRANSFER_TAKEN`). */
export async function takenTransfers(tx: DbOrTx, rows: readonly RowRecord[]): Promise<RowRecord[]> {
  const taken: RowRecord[] = [];
  for (const r of rows) {
    const stored = storedTransfer(r);
    if (r.excluded || r.categorySource !== "transfer" || !stored) continue;
    const bt = await counterpartBankTransaction(tx, stored);
    if (!bt) continue;
    const [hit] = await tx
      .select({ id: transferMatches.id })
      .from(transferMatches)
      .where(or(eq(transferMatches.fromBankTransactionId, bt), eq(transferMatches.toBankTransactionId, bt)))
      .limit(1);
    if (hit) taken.push(r);
  }
  return taken;
}
