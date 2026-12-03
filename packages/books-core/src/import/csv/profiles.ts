import { createHash } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { BooksDb } from "../../db/client.ts";
import { importBatches, importProfiles } from "../../db/schema.ts";
import type { FileStore } from "../../files/store.ts";
import { type DbOrTx, type Tx, writeAudit } from "../../ledger/audit.ts";
import { loadWritableCompany } from "../../ledger/company-state.ts";
import { analyzeBatch } from "../analyses.ts";
import { loadStagedBatch } from "../batch-data.ts";
import { ImportBatchError } from "../errors.ts";
import { assertNothingToLose, reanalyzeOtherBatches, replaceRows } from "../stage.ts";
import type { CsvPreview, Extract as ExtractFn, ExtractResult } from "../types.ts";
import { type CsvMapping, guessMapping, type MappingGuess } from "./detect.ts";
import { parseCsv, parseCsvRecords, readCsv } from "./parse.ts";

/** sha256 of the lowercased, trimmed header cells joined with `|`. */
export function headerSignature(headers: readonly string[]): string {
  return createHash("sha256")
    .update(headers.map((h) => h.trim().toLowerCase()).join("|"))
    .digest("hex");
}

/** The header cells, or `column 1…n` for a file without a header. */
function headersOf(records: readonly string[][], headerRow: number): string[] {
  if (headerRow >= 0) return records[headerRow] ?? [];
  let width = 0;
  for (const r of records) width = Math.max(width, r.length);
  return Array.from({ length: width }, (_, i) => `column ${i + 1}`);
}

export interface ImportProfile {
  id: string;
  sourceAccountId: string | null;
  headerSignature: string;
  mapping: CsvMapping;
}

type ProfileRow = typeof importProfiles.$inferSelect;
const toProfile = (r: ProfileRow): ImportProfile => ({
  id: r.id,
  sourceAccountId: r.sourceAccountId,
  headerSignature: r.headerSignature,
  mapping: r.mapping as CsvMapping,
});

/**
 * The saved mapping for files with this header signature: the account's own profile first, then one saved for any
 * of the company's accounts. The signature must always match (other headers mean other columns).
 */
export async function findProfile(
  db: DbOrTx,
  companyId: string,
  key: { sourceAccountId: string | null; headerSignature: string },
): Promise<ImportProfile | null> {
  const own = key.sourceAccountId === null ? sql`false` : eq(importProfiles.sourceAccountId, key.sourceAccountId);
  const [hit] = await db
    .select()
    .from(importProfiles)
    .where(and(eq(importProfiles.companyId, companyId), eq(importProfiles.headerSignature, key.headerSignature)))
    .orderBy(desc(own), sql`${importProfiles.lastUsedAt} desc nulls last`, desc(importProfiles.createdAt))
    .limit(1);
  return hit ? toProfile(hit) : null;
}

/** Saves (or updates) the account's mapping for this header signature. Audited `importProfile.save`. */
export async function saveProfile(
  db: DbOrTx,
  companyId: string,
  input: { sourceAccountId: string | null; headerSignature: string; mapping: CsvMapping },
  actor: string,
): Promise<ImportProfile> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const account =
      input.sourceAccountId === null
        ? isNull(importProfiles.sourceAccountId)
        : eq(importProfiles.sourceAccountId, input.sourceAccountId);
    const where = and(
      eq(importProfiles.companyId, companyId),
      eq(importProfiles.headerSignature, input.headerSignature),
      account,
    );
    const [existing] = await tx.select().from(importProfiles).where(where);
    const values = { mapping: input.mapping, lastUsedAt: new Date() };
    const [saved] = existing
      ? await tx.update(importProfiles).set(values).where(eq(importProfiles.id, existing.id)).returning()
      : await tx
          .insert(importProfiles)
          .values({ companyId, ...input, ...values })
          .returning();
    if (!saved) throw new Error("import profile was not saved");
    await writeAudit(tx, companyId, {
      actor,
      action: "importProfile.save",
      entityType: "import_profile",
      entityId: saved.id,
      before: existing ? { mapping: existing.mapping } : null,
      after: { sourceAccountId: saved.sourceAccountId, headerSignature: saved.headerSignature, mapping: saved.mapping },
    });
    return toProfile(saved);
  });
}

/** What the mapping screen starts from: headers, the first 8 data rows, and the guess. */
export function csvPreview(records: readonly string[][], guess: MappingGuess, profileId: string | null): CsvPreview {
  const { mapping, confidence, reasons } = guess;
  return {
    headers: headersOf(records, mapping.headerRow),
    sample: records.slice(mapping.headerRow + 1, mapping.headerRow + 9).map((r) => [...r]),
    mapping,
    confidence,
    reasons,
    dateAmbiguous: reasons.some((r) => r.includes("month/day")),
    profileId,
  };
}

/**
 * The CSV extractor for one account: a saved profile for the file's headers reads it; else a high-confidence guess
 * does; else the file waits for the user's mapping (`needsMapping`, with a preview).
 */
export function csvExtractor(db: DbOrTx, companyId: string, sourceAccountId: string): ExtractFn {
  return async (bytes, ctx): Promise<ExtractResult> => {
    const file = readCsv(bytes);
    if ("error" in file) return { kind: "unreadable", reason: file.error };
    const records = file.records.map((r) => r.cells);
    if (records.length === 0) return { kind: "unreadable", reason: "The file has no rows" };
    const guess = guessMapping(records, ctx.statementKind);
    const signature = headerSignature(headersOf(records, guess.mapping.headerRow));
    const profile = await findProfile(db, companyId, { sourceAccountId, headerSignature: signature });
    const kind = ctx.statementKind;
    if (profile) return parseCsvRecords(file.records, { ...profile.mapping, headerRow: guess.mapping.headerRow }, kind);
    if (guess.confidence === "high") return parseCsvRecords(file.records, guess.mapping, kind);
    return { kind: "needsMapping", csv: csvPreview(records, guess, null) };
  };
}

type RowsResult = Extract<ExtractResult, { kind: "rows" }>;

async function reread(db: BooksDb, store: FileStore, companyId: string, batchId: string) {
  const batch = await loadStagedBatch(db, companyId, batchId);
  if (batch.format !== "csv" || batch.fileId === null) {
    throw new ImportBatchError("NOT_A_CSV_BATCH", `Import batch ${batchId} is not a CSV file`);
  }
  const { bytes } = await store.read(companyId, batch.fileId);
  return bytes;
}

/**
 * What "Change columns" starts from for a staged CSV batch: its file's headers and first 8 rows, with the mapping now
 * in use (the one applied, else the account's saved profile, else the guess). Reads the stored file; writes nothing.
 */
export async function csvPreviewForBatch(
  db: BooksDb,
  store: FileStore,
  companyId: string,
  batchId: string,
): Promise<CsvPreview> {
  const bytes = await reread(db, store, companyId, batchId);
  const batch = await loadStagedBatch(db, companyId, batchId);
  const file = readCsv(bytes);
  if ("error" in file) throw new ImportBatchError("MAPPING_READS_NOTHING", file.error);
  const records = file.records.map((r) => r.cells);
  const guess = guessMapping(records, batch.statementKind);
  const signature = headerSignature(headersOf(records, guess.mapping.headerRow));
  const stored = batch.csvMapping as { mapping?: CsvMapping; preview?: CsvPreview } | null;
  const profile = await findProfile(db, companyId, {
    sourceAccountId: batch.sourceAccountId,
    headerSignature: signature,
  });
  const mapping = stored?.mapping ?? profile?.mapping ?? stored?.preview?.mapping ?? guess.mapping;
  return csvPreview(records, { ...guess, mapping }, profile?.id ?? null);
}

async function updateBatch(tx: Tx, batchId: string, mapping: CsvMapping, read: RowsResult, profileId: string | null) {
  const b = read.balances;
  const [updated] = await tx
    .update(importBatches)
    .set({
      periodStart: b.periodStart,
      periodEnd: b.periodEnd,
      ...(b.source === "file"
        ? { beginningCents: b.beginningCents, endingCents: b.endingCents, balanceSource: "file" as const }
        : {}),
      csvMapping: { mapping },
      profileId,
      parseReason: null,
      parseMessage: null,
      warnings: read.warnings,
      mustAcknowledge: read.mustAcknowledge ?? [],
      acknowledgedAt: null,
    })
    .where(eq(importBatches.id, batchId))
    .returning();
  if (!updated) throw new Error("import batch was not updated");
  return updated;
}

/**
 * Reads a staged CSV batch's stored file again with `mapping`, replaces its rows and re-runs the analyses (here and
 * on the account's other staged batches); optionally saves the mapping as the account's profile. Audited
 * `import.applyMapping`.
 */
export async function applyMapping(
  db: BooksDb,
  store: FileStore,
  companyId: string,
  batchId: string,
  mapping: CsvMapping,
  opts: { saveProfile: boolean },
  actor: string,
): Promise<{ batchId: string; rows: number; profileId: string | null }> {
  const bytes = await reread(db, store, companyId, batchId);
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const batch = await loadStagedBatch(tx, companyId, batchId);
    await assertNothingToLose(tx, batch, "to read it with other columns");
    const read = parseCsv(bytes, mapping, batch.statementKind);
    if (read.kind !== "rows")
      throw new ImportBatchError("MAPPING_READS_NOTHING", "No rows could be read with these columns");
    const file = readCsv(bytes);
    const records = "error" in file ? [] : file.records.map((r) => r.cells);
    const signature = headerSignature(headersOf(records, mapping.headerRow));
    const profile = opts.saveProfile
      ? await saveProfile(
          tx,
          companyId,
          { sourceAccountId: batch.sourceAccountId, headerSignature: signature, mapping },
          actor,
        )
      : null;
    await replaceRows(tx, batch, read.rows);
    const updated = await updateBatch(tx, batch.id, mapping, read, profile?.id ?? null);
    await analyzeBatch(tx, updated);
    await reanalyzeOtherBatches(tx, companyId, updated);
    await writeAudit(tx, companyId, {
      actor,
      action: "import.applyMapping",
      entityType: "import_batch",
      entityId: batch.id,
      after: { mapping, rows: read.rows.length, profileId: profile?.id ?? null },
    });
    return { batchId: batch.id, rows: read.rows.length, profileId: profile?.id ?? null };
  });
}
