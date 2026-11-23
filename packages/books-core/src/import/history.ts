import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import { files, importBatches, sourceAccounts } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { BatchRecord } from "./batch-data.ts";
import type { ImportFormat, StatementKind } from "./types.ts";

export type ImportBatchStatus = BatchRecord["status"];

/** One import in an account's history (the Accounts screen): its file, period, status and posted count. */
export interface ImportHistoryRow {
  id: string;
  fileName: string | null;
  sourceAccountId: string;
  sourceAccountName: string;
  statementKind: StatementKind;
  format: ImportFormat;
  status: ImportBatchStatus;
  periodStart: string | null;
  periodEnd: string | null;
  /** Rows now in the books as bank transactions (0 once undone). */
  posted: number;
  createdAt: Date;
  postedAt: Date | null;
}

export interface ImportHistoryFilter {
  sourceAccountId?: string;
  status?: ImportBatchStatus;
}

/** The company's import batches, newest first; by account and status when asked. */
export async function listImportBatches(
  db: DbOrTx,
  companyId: string,
  filter: ImportHistoryFilter = {},
): Promise<ImportHistoryRow[]> {
  const where: SQL[] = [eq(importBatches.companyId, companyId)];
  if (filter.sourceAccountId) where.push(eq(importBatches.sourceAccountId, filter.sourceAccountId));
  if (filter.status) where.push(eq(importBatches.status, filter.status));
  return db
    .select({
      id: importBatches.id,
      fileName: files.fileName,
      sourceAccountId: importBatches.sourceAccountId,
      sourceAccountName: sourceAccounts.name,
      statementKind: importBatches.statementKind,
      format: importBatches.format,
      status: importBatches.status,
      periodStart: importBatches.periodStart,
      periodEnd: importBatches.periodEnd,
      posted: sql<number>`(select count(*)::int from import_rows r
        where r.batch_id = ${importBatches.id} and r.posted_bank_transaction_id is not null)`,
      createdAt: importBatches.createdAt,
      postedAt: importBatches.postedAt,
    })
    .from(importBatches)
    .innerJoin(sourceAccounts, eq(sourceAccounts.id, importBatches.sourceAccountId))
    .leftJoin(files, eq(files.id, importBatches.fileId))
    .where(and(...where))
    .orderBy(desc(importBatches.createdAt), desc(importBatches.id));
}
