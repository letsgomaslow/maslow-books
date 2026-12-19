import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { importBatches, importRows } from "../db/schema.ts";
import type { FileStore } from "../files/store.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { validateDate } from "../ledger/entry-validation.ts";
import { analyzeBatch } from "./analyses.ts";
import { assertKindMatches, type BatchRecord, loadImportAccount, loadRows } from "./batch-data.ts";
import { ImportBatchError } from "./errors.ts";
import { rememberOfxAccount } from "./ofx/accounts.ts";
import {
  type CsvPreview,
  chosenByUser,
  type Extract,
  type Extractor,
  type ExtractResult,
  type ImportFormat,
  type NormalizedRow,
  type OfxAccount,
  type ParseFailureReason,
  type StatementBalances,
  type StatementKind,
} from "./types.ts";

export interface StageRowsInput {
  sourceAccountId: string;
  statementKind: StatementKind;
  format: ImportFormat;
  extractor: Extractor;
  rows: NormalizedRow[];
  balances: StatementBalances;
  warnings?: string[];
  /** Skipped content the user must acknowledge before the batch can post. */
  mustAcknowledge?: string[];
  /** The stored original; null for rows that come without a file (the Mercury sync). */
  fileId?: string | null;
  aiProviderId?: string | null;
  /** Bank QuickBooks/Quicken files only: the account the file's block belongs to. */
  ofxAccount?: OfxAccount;
}

export interface StageStatementInput {
  sourceAccountId: string;
  statementKind: StatementKind;
  fileName: string;
  mediaType: string;
  bytes: Uint8Array;
}

interface ParseFailure {
  reason: ParseFailureReason;
  message: string;
  csv?: CsvPreview;
}

const NO_BALANCES: StatementBalances = {
  periodStart: null,
  periodEnd: null,
  beginningCents: null,
  endingCents: null,
  source: null,
};

/** Runs the cross-batch analyses (transfers) again on the company's other staged batches. */
export async function refreshOtherBatches(tx: Tx, companyId: string, exceptBatchId: string): Promise<void> {
  const others = await tx
    .select()
    .from(importBatches)
    .where(
      and(
        eq(importBatches.companyId, companyId),
        eq(importBatches.status, "staged"),
        ne(importBatches.id, exceptBatchId),
      ),
    );
  for (const other of others) await analyzeBatch(tx, other, { crossBatchOnly: true });
}

/** The statement's rows, as staged: every row starts `new` and decided `post` until the analyses run. */
export async function insertRows(tx: Tx, batch: BatchRecord, rows: NormalizedRow[]): Promise<void> {
  if (rows.length === 0) return;
  await tx.insert(importRows).values(
    rows.map((r) => ({
      batchId: batch.id,
      companyId: batch.companyId,
      idx: r.index,
      date: r.date,
      description: r.description,
      amountCents: r.amountCents,
      runningBalanceCents: r.runningBalanceCents,
      bankRef: r.bankRef,
      relatedRefs: r.relatedRefs && r.relatedRefs.length > 0 ? r.relatedRefs : null,
      page: r.page,
      decision: "post" as const,
    })),
  );
}

/** A staged batch's rows replaced by a new reading of its file (a CSV mapping applied). */
export async function replaceRows(tx: Tx, batch: BatchRecord, rows: NormalizedRow[]): Promise<void> {
  await tx.delete(importRows).where(eq(importRows.batchId, batch.id));
  await insertRows(tx, batch, rows);
}

/**
 * A new reading of a batch's file replaces its rows: refused (`REMAP_WOULD_DROP_WORK`) while any row carries the
 * user's work (an edit, an added or excluded row, a category they chose, a dismissal or a posted correction).
 */
export async function assertNothingToLose(tx: Tx, batch: BatchRecord, how: string): Promise<void> {
  const rows = await loadRows(tx, batch.id);
  const touched = rows.filter(
    (r) =>
      r.postedEntryId !== null || r.dismissed || r.edited || r.added || r.excluded || chosenByUser(r.categorySource),
  );
  if (touched.length === 0) return;
  throw new ImportBatchError(
    "REMAP_WOULD_DROP_WORK",
    `${touched.length} row${touched.length === 1 ? " has" : "s have"} your changes or a fix for a later month; ` +
      `discard this import and upload the file again ${how}`,
  );
}

/** A staged batch's new reading of its file (by AI): its rows, balances and who read it. */
export interface Rereading {
  rows: NormalizedRow[];
  balances: StatementBalances;
  extractor: Extractor;
  aiProviderId: string | null;
}

/**
 * Replaces a staged batch's rows and balances with a new reading of its file, clears its parse failure, warnings and
 * skipped lines (they were the old reading's), and re-runs the analyses here and on the account's other batches.
 */
export async function replaceReading(tx: Tx, batch: BatchRecord, reading: Rereading): Promise<BatchRecord> {
  for (const r of reading.rows) validateDate(r.date);
  await replaceRows(tx, batch, reading.rows);
  const { balances } = reading;
  const [updated] = await tx
    .update(importBatches)
    .set({
      extractor: reading.extractor,
      aiProviderId: reading.aiProviderId,
      periodStart: balances.periodStart,
      periodEnd: balances.periodEnd,
      beginningCents: balances.beginningCents,
      endingCents: balances.endingCents,
      balanceSource: balances.source,
      parseReason: null,
      parseMessage: null,
      csvMapping: null,
      warnings: [],
      mustAcknowledge: [],
      acknowledgedAt: null,
      aiAttempt: null,
    })
    .where(eq(importBatches.id, batch.id))
    .returning();
  if (!updated) throw new Error("import batch was not updated");
  await analyzeBatch(tx, updated);
  await reanalyzeOtherBatches(tx, batch.companyId, updated);
  return updated;
}

/**
 * After a batch changes (an edit) or leaves the books or the queue (undo, discard): the account's other staged
 * batches are analyzed again in full, oldest first (their duplicate flags may point at its rows), then every staged
 * batch's transfers and rules. No real transaction can then be skipped in both batches.
 */
export async function reanalyzeOtherBatches(tx: Tx, companyId: string, changed: BatchRecord): Promise<void> {
  const sameAccount = await tx
    .select()
    .from(importBatches)
    .where(
      and(
        eq(importBatches.companyId, companyId),
        eq(importBatches.sourceAccountId, changed.sourceAccountId),
        eq(importBatches.status, "staged"),
        ne(importBatches.id, changed.id),
      ),
    )
    .orderBy(asc(importBatches.createdAt), asc(importBatches.id));
  for (const other of sameAccount) await analyzeBatch(tx, other);
  await refreshOtherBatches(tx, companyId, changed.id);
}

async function createBatch(
  tx: Tx,
  companyId: string,
  input: StageRowsInput,
  failure: ParseFailure | null,
  actor: string,
): Promise<BatchRecord> {
  await loadWritableCompany(tx, companyId);
  assertKindMatches(await loadImportAccount(tx, companyId, input.sourceAccountId), input.statementKind);
  // R6: a bank file's account is remembered here, inside this transaction, so a batch that fails to stage leaves none.
  const profileId = input.ofxAccount
    ? await rememberOfxAccount(tx, companyId, input.sourceAccountId, input.ofxAccount, actor)
    : null;
  for (const r of input.rows) validateDate(r.date);
  const [batch] = await tx
    .insert(importBatches)
    .values({
      companyId,
      sourceAccountId: input.sourceAccountId,
      statementKind: input.statementKind,
      format: input.format,
      extractor: input.extractor,
      fileId: input.fileId ?? null,
      periodStart: input.balances.periodStart,
      periodEnd: input.balances.periodEnd,
      beginningCents: input.balances.beginningCents,
      endingCents: input.balances.endingCents,
      balanceSource: input.balances.source,
      csvMapping: failure?.csv ? { preview: failure.csv } : null,
      profileId,
      parseReason: failure?.reason ?? null,
      parseMessage: failure?.message ?? null,
      warnings: input.warnings ?? [],
      mustAcknowledge: input.mustAcknowledge ?? [],
      aiProviderId: input.aiProviderId ?? null,
    })
    .returning();
  if (!batch) throw new Error("import batch was not created");
  await insertRows(tx, batch, input.rows);
  await analyzeBatch(tx, batch);
  await refreshOtherBatches(tx, companyId, batch.id);
  await writeAudit(tx, companyId, {
    actor,
    action: "import.stage",
    entityType: "import_batch",
    entityId: batch.id,
    // Only why it couldn't be read: a needs-mapping preview holds the file's first rows, which never reach the audit.
    after: {
      sourceAccountId: input.sourceAccountId,
      format: input.format,
      rows: input.rows.length,
      failure: failure ? { reason: failure.reason } : null,
    },
  });
  return batch;
}

/**
 * Stages already-normalized rows (no file bytes): the Mercury sync and AI extraction enter here. Checks
 * READ_ONLY_COMPANY, NOT_FOUND (account) and ACCOUNT_KIND_MISMATCH, then runs the row analyses. Audited `import.stage`.
 * Given a transaction, it runs as a savepoint inside it (the sync stages and records its snapshots atomically).
 */
export async function stageRows(
  db: DbOrTx,
  companyId: string,
  input: StageRowsInput,
  actor: string,
): Promise<{ batchId: string }> {
  const batch = await db.transaction((tx) => createBatch(tx, companyId, input, null, actor));
  return { batchId: batch.id };
}

function failureOf(result: Exclude<ExtractResult, { kind: "rows" }>): ParseFailure {
  switch (result.kind) {
    case "needsMapping":
      return {
        reason: "needsMapping",
        message: "Choose which columns hold the date, description and amount",
        csv: result.csv,
      };
    case "imageOnly":
      return {
        reason: "imageOnly",
        message: `This PDF is a scanned image (${result.pages} pages) with no text to read`,
      };
    default:
      return { reason: result.kind, message: result.reason };
  }
}

type UploadFormat = "csv" | "pdf" | "ofx";

const BANK_FILE_NAME = /\.(qbo|qfx|ofx)$/;

/** The sniffed type decides first; the name only when the type is generic (ruling R2). */
function formatOf(input: StageStatementInput): UploadFormat {
  if (input.mediaType === "application/pdf") return "pdf";
  if (input.mediaType === "application/x-ofx") return "ofx";
  const name = input.fileName.toLowerCase();
  if (name.endsWith(".pdf")) return "pdf";
  return BANK_FILE_NAME.test(name) ? "ofx" : "csv";
}

/** The extractor a file that couldn't be read is recorded under. */
function failedExtractor(format: UploadFormat): Extractor {
  switch (format) {
    case "pdf":
      return "pdfLocal";
    case "csv":
      return "csv";
    case "ofx":
      return "ofx";
    default: {
      const never: never = format;
      throw new Error(`Unknown upload format ${String(never)}`);
    }
  }
}

/** What a re-upload of a known file meets: its earlier batch was added ("posted") or is still waiting. */
export type SameFile = "posted" | "waiting";

/**
 * The earlier batch of this file (same bytes) in this account that still counts: one already posted wins over one
 * still waiting. Discarded and undone batches don't count, so that file can be brought in again.
 */
async function earlierBatchOf(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  fileId: string,
): Promise<{ id: string; status: SameFile } | null> {
  const hits = await db
    .select({ id: importBatches.id, status: importBatches.status })
    .from(importBatches)
    .where(
      and(
        eq(importBatches.companyId, companyId),
        eq(importBatches.sourceAccountId, sourceAccountId),
        eq(importBatches.fileId, fileId),
        inArray(importBatches.status, ["posted", "staged"]),
      ),
    )
    .orderBy(desc(importBatches.createdAt));
  const posted = hits.find((h) => h.status === "posted");
  const hit = posted ?? hits[0];
  return hit ? { id: hit.id, status: hit.status === "posted" ? "posted" : "waiting" } : null;
}

/**
 * Stores the file, reads it with `extract`, and stages its rows for review (a file that can't be read stages as a
 * parse failure, which can't post). Nothing reaches the books until the batch ties out and is posted.
 * A file this account already brought in stages nothing: the answer is the earlier batch, with `sameFile` saying
 * whether it was added or is still waiting.
 */
export async function stageStatement(
  db: BooksDb,
  store: FileStore,
  companyId: string,
  input: StageStatementInput,
  extract: Extract,
  actor: string,
): Promise<{ batchId: string; sameFile?: SameFile }> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    assertKindMatches(await loadImportAccount(tx, companyId, input.sourceAccountId), input.statementKind);
  });
  const file = await store.put(companyId, input.bytes, { fileName: input.fileName, mediaType: input.mediaType });
  const { sourceAccountId, statementKind, fileName, mediaType } = input;
  const earlier = await earlierBatchOf(db, companyId, sourceAccountId, file.id);
  if (earlier) return { batchId: earlier.id, sameFile: earlier.status };
  const result = await extract(input.bytes, { companyId, sourceAccountId, statementKind, fileName, mediaType });
  const format = formatOf(input);
  const base = { sourceAccountId, statementKind, format, fileId: file.id };
  const staged =
    result.kind === "rows"
      ? {
          ...base,
          extractor: result.extractor,
          rows: result.rows,
          balances: result.balances,
          warnings: result.warnings,
          mustAcknowledge: result.mustAcknowledge ?? [],
          ...(result.ofxAccount ? { ofxAccount: result.ofxAccount } : {}),
        }
      : {
          ...base,
          extractor: failedExtractor(format),
          rows: [],
          balances: NO_BALANCES,
        };
  const failure = result.kind === "rows" ? null : failureOf(result);
  const batch = await db.transaction((tx) => createBatch(tx, companyId, staged, failure, actor));
  return { batchId: batch.id };
}
