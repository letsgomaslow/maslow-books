import { eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { importRows } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { loadCompany, loadWritableCompany } from "../ledger/company-state.ts";
import { postEntry } from "../ledger/post.ts";
import { addDays } from "../reports/periods.ts";
import { type BatchRecord, loadBatch, loadImportAccount, loadRow, type RowRecord } from "./batch-data.ts";
import { ImportBatchError } from "./errors.ts";

/** A held row the user already handled (corrected or dismissed): it never posts, whatever the close date says now. */
export const handledHeld = (r: Pick<RowRecord, "postedEntryId" | "dismissed">): boolean =>
  r.postedEntryId !== null || r.dismissed;

/** The date on or before which nothing may post: the close date (taxes are never filed past it, but check both). */
export async function lockedThrough(tx: DbOrTx, companyId: string): Promise<string | null> {
  const { closeDate, taxesFiledThrough } = await loadCompany(tx, companyId);
  if (closeDate === null) return taxesFiledThrough;
  return taxesFiledThrough !== null && taxesFiledThrough > closeDate ? taxesFiledThrough : closeDate;
}

/** A held row is dismissed (`skip`) once handled or already in the books; otherwise it waits for the user. */
export const heldDecision = (r: RowRecord): RowRecord["decision"] =>
  handledHeld(r) || r.duplicateOfBankTransactionId || r.duplicateOfImportRowId ? "skip" : null;

/**
 * The batch's rows as they stand now: a row on or before the lock date, or one the user already handled, is held,
 * whatever it was staged as (the books may have closed since). The review and the post both use this, so a batch
 * the review says can post never fails on a newly locked row.
 */
export function rowsAsOfNow(
  rows: readonly RowRecord[],
  locked: string | null,
): { rows: RowRecord[]; newlyHeld: number } {
  let newlyHeld = 0;
  const now = rows.map((r) => {
    const lockedNow = handledHeld(r) || (locked !== null && r.date <= locked);
    if (r.status === "held" || !lockedNow) return r;
    if (!r.excluded) newlyHeld++;
    const held = { ...r, status: "held" as const };
    return { ...held, decision: heldDecision(held) };
  });
  return { rows: now, newlyHeld };
}

/** The review's and the post result's note about rows the close date has caught since staging. */
export const newlyHeldWarnings = (n: number): string[] =>
  n === 0 ? [] : [`${n} ${n === 1 ? "row is" : "rows are"} now in a closed period and will be held, not posted`];

/**
 * Rows dated on or before the close date are held: they count in the tie-out but never post. A row the user already
 * corrected or dismissed stays held even after the books are reopened, so it can never post a second time.
 */
export async function holdAnalysis(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<void> {
  const locked = await lockedThrough(tx, batch.companyId);
  for (const r of rows) {
    if (handledHeld(r)) {
      r.status = "held";
      continue;
    }
    r.status = locked !== null && r.date <= locked ? "held" : "new";
    r.duplicateOfBankTransactionId = null;
    r.duplicateOfImportRowId = null;
  }
}

async function loadHeldRow(tx: Tx, companyId: string, batchId: string, rowId: string) {
  await loadWritableCompany(tx, companyId);
  const batch = await loadBatch(tx, companyId, batchId);
  if (batch.status !== "staged" && batch.status !== "posted") {
    throw new ImportBatchError("BATCH_NOT_STAGED", `Import batch ${batchId} is ${batch.status}`);
  }
  const row = await loadRow(tx, batch, rowId);
  if (row.status !== "held") throw new ImportBatchError("ROW_NOT_HELD", "Only a held row can be handled here");
  if (row.postedEntryId) {
    throw new ImportBatchError("ALREADY_CORRECTED", "This row already has a prior-period correction");
  }
  return { batch, row };
}

/** A held row whose transaction was corrected before (in an earlier batch) is never corrected again. */
async function assertNotInBooks(tx: Tx, row: RowRecord, ignoreDuplicate: boolean): Promise<void> {
  if (row.duplicateOfImportRowId) {
    const [earlier] = await tx
      .select({ entryId: importRows.postedEntryId })
      .from(importRows)
      .where(eq(importRows.id, row.duplicateOfImportRowId));
    if (earlier?.entryId) {
      throw new ImportBatchError("ALREADY_CORRECTED", "This transaction already has a prior-period correction");
    }
  }
  if (ignoreDuplicate || (!row.duplicateOfBankTransactionId && !row.duplicateOfImportRowId)) return;
  throw new ImportBatchError(
    "ALREADY_IN_BOOKS",
    "This transaction is already in the books; dismiss it (or confirm it is a different payment)",
  );
}

/** The user leaves a held row out of the books (decision `skip`), audited `import.dismiss_held`. */
export async function dismissHeldRow(
  db: BooksDb,
  companyId: string,
  batchId: string,
  rowId: string,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const { row } = await loadHeldRow(tx, companyId, batchId, rowId);
    await tx.update(importRows).set({ decision: "skip", dismissed: true }).where(eq(importRows.id, row.id));
    await writeAudit(tx, companyId, {
      actor,
      action: "import.dismiss_held",
      entityType: "import_row",
      entityId: row.id,
      before: { decision: row.decision },
      after: { decision: "skip", batchId },
    });
  });
}

export interface HeldCorrectionInput {
  ledgerId: string;
  note: string;
  /** Default: the first open day (the day after the close date). Must be after the close date. */
  date?: string;
  /** The row matches a transaction already in the books, and the user says it is a different payment. */
  ignoreDuplicate?: boolean;
}

/**
 * Books a held row in the open period as a prior-period correction: the account line and `ledgerId`, dated the
 * first open day by default, flagged `prior_period_correction` (it corrects no entry), audited
 * `import.held_correction`. The closed period itself never changes (`CLOSED_PERIOD` for a date on or before it).
 */
export async function postHeldRowAsCorrection(
  db: BooksDb,
  companyId: string,
  batchId: string,
  rowId: string,
  input: HeldCorrectionInput,
  actor: string,
): Promise<{ entryId: string }> {
  return db.transaction(async (tx) => {
    const { batch, row } = await loadHeldRow(tx, companyId, batchId, rowId);
    await assertNotInBooks(tx, row, input.ignoreDuplicate ?? false);
    const { closeDate } = await loadCompany(tx, companyId);
    const account = await loadImportAccount(tx, companyId, batch.sourceAccountId);
    const memo = `Originally dated ${row.date}: ${input.note}`;
    const { id } = await postEntry(
      tx,
      companyId,
      {
        date: input.date ?? (closeDate ? addDays(closeDate, 1) : row.date),
        description: `Correction: ${row.date} ${row.description}`,
        creationSource: "correction",
        priorPeriodCorrection: true,
        importBatchId: batch.id,
        lines: [
          { ledgerId: account.ledgerId, amountCents: row.amountCents, memo },
          { ledgerId: input.ledgerId, amountCents: -row.amountCents, memo },
        ],
      },
      actor,
    );
    await tx.update(importRows).set({ postedEntryId: id, decision: "skip" }).where(eq(importRows.id, row.id));
    await writeAudit(tx, companyId, {
      actor,
      action: "import.held_correction",
      entityType: "import_row",
      entityId: row.id,
      after: { batchId, entryId: id, originalDate: row.date, note: input.note },
    });
    return { entryId: id };
  });
}
