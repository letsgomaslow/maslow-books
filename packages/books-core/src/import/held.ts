import { eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { importRows } from "../db/schema.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { loadCompany, loadWritableCompany } from "../ledger/company-state.ts";
import { postEntry } from "../ledger/post.ts";
import { addDays } from "../reports/periods.ts";
import { type BatchRecord, loadBatch, loadImportAccount, loadRow, type RowRecord } from "./batch-data.ts";
import { ImportBatchError } from "./errors.ts";

/** Rows dated on or before the close date are held: they count in the tie-out but never post. */
export async function holdAnalysis(tx: Tx, batch: BatchRecord, rows: RowRecord[]): Promise<void> {
  const { closeDate } = await loadCompany(tx, batch.companyId);
  for (const r of rows) {
    r.status = closeDate !== null && r.date <= closeDate ? "held" : "new";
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
    await tx.update(importRows).set({ decision: "skip" }).where(eq(importRows.id, row.id));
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
