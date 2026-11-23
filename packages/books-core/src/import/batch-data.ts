// Internal (not re-exported from the package): loading batches, rows and the batch's account.
import { and, asc, eq } from "drizzle-orm";
import { type AccountClass, classOf } from "../accounts/source-accounts.ts";
import { importBatches, importRows, ledgers, sourceAccounts } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { NotFoundError } from "../ledger/errors.ts";
import { ImportBatchError } from "./errors.ts";
import type { StatementKind } from "./types.ts";

export type BatchRecord = typeof importBatches.$inferSelect;
export type RowRecord = typeof importRows.$inferSelect;

export interface ImportAccount {
  id: string;
  name: string;
  ledgerId: string;
  cls: AccountClass;
  last4: string | null;
}

export async function loadBatch(db: DbOrTx, companyId: string, batchId: string): Promise<BatchRecord> {
  const [batch] = await db
    .select()
    .from(importBatches)
    .where(and(eq(importBatches.companyId, companyId), eq(importBatches.id, batchId)));
  if (!batch) throw new NotFoundError(`Import batch ${batchId} not found`);
  return batch;
}

export async function loadStagedBatch(db: DbOrTx, companyId: string, batchId: string): Promise<BatchRecord> {
  const batch = await loadBatch(db, companyId, batchId);
  if (batch.status !== "staged") {
    throw new ImportBatchError("BATCH_NOT_STAGED", `Import batch ${batchId} is ${batch.status}, not staged`);
  }
  return batch;
}

export async function loadRows(db: DbOrTx, batchId: string): Promise<RowRecord[]> {
  return db.select().from(importRows).where(eq(importRows.batchId, batchId)).orderBy(asc(importRows.idx));
}

export async function loadRow(db: DbOrTx, batch: BatchRecord, rowId: string): Promise<RowRecord> {
  const [row] = await db
    .select()
    .from(importRows)
    .where(and(eq(importRows.batchId, batch.id), eq(importRows.id, rowId)));
  if (!row) throw new NotFoundError(`Row ${rowId} not found in batch ${batch.id}`);
  return row;
}

/** The account a batch belongs to, with its ledger (NO_ACCOUNT_LEDGER without one) and class. */
export async function loadImportAccount(db: DbOrTx, companyId: string, accountId: string): Promise<ImportAccount> {
  const [row] = await db
    .select({ account: sourceAccounts, fat: ledgers.financialAccountType })
    .from(sourceAccounts)
    .leftJoin(ledgers, eq(ledgers.id, sourceAccounts.ledgerId))
    .where(and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.id, accountId)));
  if (!row) throw new NotFoundError(`Account ${accountId} not found`);
  const { account } = row;
  if (!account.ledgerId) {
    throw new ImportBatchError("NO_ACCOUNT_LEDGER", `Account ${account.name} has no ledger to post to`);
  }
  const cls = classOf(account.kind, row.fat);
  return { id: account.id, name: account.name, ledgerId: account.ledgerId, cls, last4: account.last4 };
}

/** The chooser's statement kind must match the account: a card file can't post onto a checking account. */
export function assertKindMatches(account: ImportAccount, kind: StatementKind): void {
  if (account.cls === kind) return;
  const what = kind === "card" ? "a credit card statement" : "a bank statement";
  throw new ImportBatchError(
    "ACCOUNT_KIND_MISMATCH",
    `${account.name} is ${account.cls === "card" ? "a credit card" : `a ${account.cls} account`}; it can't take ${what}`,
  );
}

/** Today's decision for a row of this status: new rows post, duplicates skip, the rest wait for the user. */
export function defaultDecision(status: RowRecord["status"]): RowRecord["decision"] {
  if (status === "new") return "post";
  if (status === "duplicate") return "skip";
  return null;
}

/** A held row the user already handled (corrected or dismissed): it never posts, whatever the close date says now. */
export const handledHeld = (r: Pick<RowRecord, "postedEntryId" | "dismissed">): boolean =>
  r.postedEntryId !== null || r.dismissed;
