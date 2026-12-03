// Receipts: uploaded, read by the receipt provider the owner turned on (or typed in), matched and attached.
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import type { AiRegistry } from "../ai/registry.ts";
import { chosenProvider, runAiTask } from "../ai/run.ts";
import { isIsoDate } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { files, ledgers, receipts } from "../db/schema.ts";
import type { FileStore } from "../files/store.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { assertWritableCompany, loadWritableCompany, lockCompany } from "../ledger/company-state.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { getAiSettings } from "../settings/app-settings.ts";
import { settleMatch } from "./attach.ts";
import { checkReceiptJson, type ReceiptFields, receiptJsonSchema, receiptPrompt } from "./extract.ts";
import {
  type Extraction,
  getReceipt,
  loadReceiptRow,
  ReceiptError,
  type ReceiptRow,
  type ReceiptUpload,
  type ReceiptView,
  storedLineItems,
} from "./views.ts";

export { applySuggestedCategory, attachReceipt, detachReceipt } from "./attach.ts";
export { getReceipt, listReceipts } from "./views.ts";

/** What a receipt may be: an image or a PDF. */
export const RECEIPT_MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"] as const;

export const NO_RECEIPT_PROVIDER = "No AI provider is on for receipts. Enter the total and date yourself.";
export const READ_INTERRUPTED =
  "Reading this receipt was interrupted. Choose Read again, or enter the total and date yourself.";
/** Longer than any read can take (the AI run timeout is 2 minutes): a receipt still reading after this is stuck. */
const STALE_READ_MS = 5 * 60_000;

/** Expense ledgers a suggested category may name (not archived, not the system's uncategorized ledgers). */
async function expenseLedgers(db: DbOrTx, companyId: string): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: ledgers.id, name: ledgers.name })
    .from(ledgers)
    .where(
      and(
        eq(ledgers.companyId, companyId),
        eq(ledgers.type, "expense"),
        eq(ledgers.archived, false),
        isNull(ledgers.requiredPurpose),
      ),
    )
    .orderBy(asc(ledgers.sortCode));
}

type ReadTarget = {
  companyId: string;
  id: string;
  fileId: string;
  mediaType: string;
  actor: string;
  /** The receipt as the read began. */
  before: Pick<ReceiptRow, "status" | "extraction">;
};

/**
 * Locks the company; whether the read's outcome may still be written. Not once someone attached or dismissed the
 * receipt, or typed or read its fields, while the provider was reading. The status alone doesn't say that: "Read again"
 * works on a dismissed receipt, and recovery moves a slow read's receipt to `needsReview`, whose reading is still good.
 */
async function stillOurs(tx: Tx, t: ReadTarget): Promise<boolean> {
  await loadWritableCompany(tx, t.companyId);
  const now = await loadReceiptRow(tx, t.companyId, t.id);
  if (now.status === "matched" || (now.status === "dismissed" && t.before.status !== "dismissed")) return false;
  return JSON.stringify(now.extraction) === JSON.stringify(t.before.extraction);
}

/** The receipt waits for the owner: nothing was read (`message` says why). */
async function markUnread(db: BooksDb, t: ReadTarget, message: string): Promise<void> {
  await db.transaction(async (tx) => {
    if (!(await stillOurs(tx, t))) return;
    await tx.update(receipts).set({ status: "needsReview", extractionMessage: message }).where(eq(receipts.id, t.id));
  });
}

/** Stores a checked reading; audited `receipt.extract` with the provider, outcome and amounts only. */
async function storeReading(
  db: BooksDb,
  t: ReadTarget,
  extraction: Extraction,
  fields: ReceiptFields,
  ledgerId: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    if (!(await stillOurs(tx, t))) return;
    await tx
      .update(receipts)
      .set({
        merchant: fields.merchant,
        receiptDate: fields.date,
        totalCents: fields.totalCents,
        taxCents: fields.taxCents,
        currency: fields.currency,
        lineItems: storedLineItems(fields.lineItems),
        suggestedLedgerId: ledgerId,
        extraction,
        extractionMessage: null,
      })
      .where(eq(receipts.id, t.id));
    await writeAudit(tx, t.companyId, {
      actor: t.actor,
      action: "receipt.extract",
      entityType: "receipt",
      entityId: t.id,
      after: { providerId: extraction.providerId, ok: true, totalCents: fields.totalCents.toString() },
    });
  });
}

/**
 * Reads the receipt with the receipt provider, only when one is on (ruling P17: otherwise nothing is sent and it
 * waits for the owner's figures). A failed or unusable reading leaves the fields empty with the reason.
 */
async function readReceipt(db: BooksDb, store: FileStore, registry: AiRegistry, t: ReadTarget): Promise<void> {
  const chosen = chosenProvider(await getAiSettings(db), registry, "receipt");
  if (!chosen?.enabled) return markUnread(db, t, NO_RECEIPT_PROVIDER);
  const offered = await expenseLedgers(db, t.companyId);
  const names = offered.map((l) => l.name);
  const path = await store.pathFor(t.companyId, t.fileId);
  const result = await runAiTask(
    { db, registry, companyId: t.companyId, fileId: t.fileId },
    {
      task: "receipt",
      file: { path, mediaType: t.mediaType },
      prompt: receiptPrompt(names),
      schema: receiptJsonSchema,
      schemaName: "receipt",
    },
  );
  const checked = result.ok ? checkReceiptJson(result.value, names) : { invalid: result.message };
  if ("invalid" in checked) {
    await auditFailedRead(db, t, chosen.id, result.ok ? "INVALID_OUTPUT" : result.code);
    return markUnread(db, t, checked.invalid);
  }
  const ledgerId = offered.find((l) => l.name === checked.suggestedCategory)?.id ?? null;
  const extraction: Extraction = {
    by: "ai",
    providerId: chosen.id,
    at: new Date().toISOString(),
    label: chosen.provider.descriptor.label,
  };
  await storeReading(db, t, extraction, checked, ledgerId);
}

/** Reads the receipt; whatever throws (the file, the provider), it waits in the inbox with a fixed message. */
async function readOrRelease(db: BooksDb, store: FileStore, registry: AiRegistry, t: ReadTarget): Promise<void> {
  try {
    await readReceipt(db, store, registry, t);
  } catch {
    // Never the error's text: it may hold a file path or the provider's words.
    await markUnread(db, t, READ_INTERRUPTED);
  }
}

/**
 * Receipts left `extracting` by a read that never finished (the server stopped mid-read) go to the inbox with
 * `READ_INTERRUPTED`, audited `receipt.read_interrupted`. At server start every one is stale (one process holds the
 * database), so that form is for the local app's startup only, before anyone else writes: it spans every business and
 * locks none. Otherwise only those of `companyId`, which is locked, older than `olderThan`. Returns how many.
 */
export async function recoverInterruptedReceipts(
  db: BooksDb,
  only?: { companyId: string; olderThan: Date },
): Promise<number> {
  return db.transaction(async (tx) => {
    if (only) await lockCompany(tx, only.companyId);
    const where = only
      ? and(
          eq(receipts.status, "extracting"),
          eq(receipts.companyId, only.companyId),
          lt(receipts.createdAt, only.olderThan),
        )
      : eq(receipts.status, "extracting");
    const stuck = await tx
      .update(receipts)
      .set({ status: "needsReview", extractionMessage: READ_INTERRUPTED })
      .where(where)
      .returning({ id: receipts.id, companyId: receipts.companyId });
    for (const r of stuck) {
      const audit = { actor: "system", action: "receipt.read_interrupted", entityType: "receipt", entityId: r.id };
      await writeAudit(tx, r.companyId, {
        ...audit,
        before: { status: "extracting" },
        after: { status: "needsReview" },
      });
    }
    return stuck.length;
  });
}

async function auditFailedRead(db: BooksDb, t: ReadTarget, providerId: string, code: string): Promise<void> {
  await db.transaction(async (tx) => {
    await writeAudit(tx, t.companyId, {
      actor: t.actor,
      action: "receipt.extract",
      entityType: "receipt",
      entityId: t.id,
      after: { providerId, ok: false, code },
    });
  });
}

/** The new receipt row (`extracting`), audited `receipt.upload` (ids only); null when the file already has one. */
async function insertReceipt(db: BooksDb, companyId: string, fileId: string, actor: string): Promise<string | null> {
  return db.transaction(async (tx) => {
    const id = crypto.randomUUID();
    const inserted = await tx
      .insert(receipts)
      .values({ id, companyId, fileId, status: "extracting" })
      .onConflictDoNothing()
      .returning({ id: receipts.id });
    if (inserted.length === 0) return null;
    const audit = { actor, action: "receipt.upload", entityType: "receipt", entityId: id };
    await writeAudit(tx, companyId, { ...audit, after: { fileId, status: "extracting" } });
    return id;
  });
}

async function receiptForFile(db: DbOrTx, companyId: string, fileId: string): Promise<string | null> {
  const [hit] = await db
    .select({ id: receipts.id })
    .from(receipts)
    .where(and(eq(receipts.companyId, companyId), eq(receipts.fileId, fileId)));
  return hit?.id ?? null;
}

/**
 * Stores a receipt (the same bytes again return the existing receipt, `duplicate: true`), reads it with the receipt
 * provider when one is on, then matches it: a clear winner is attached; otherwise it waits in the inbox.
 */
export async function uploadReceipt(
  db: BooksDb,
  store: FileStore,
  registry: AiRegistry,
  companyId: string,
  input: { fileName: string; mediaType: string; bytes: Uint8Array },
  actor: string,
): Promise<ReceiptUpload> {
  await assertWritableCompany(db, companyId);
  if (!(RECEIPT_MEDIA_TYPES as readonly string[]).includes(input.mediaType)) {
    throw new ReceiptError("UNSUPPORTED_FILE", "Receipts are images (PNG, JPEG, WebP, GIF) or PDFs");
  }
  const stored = await store.put(companyId, input.bytes, { fileName: input.fileName, mediaType: input.mediaType });
  const id = await insertReceipt(db, companyId, stored.id, actor);
  if (id === null) {
    const known = (await receiptForFile(db, companyId, stored.id)) ?? "";
    await recoverInterruptedReceipts(db, { companyId, olderThan: new Date(Date.now() - STALE_READ_MS) });
    return { ...(await getReceipt(db, companyId, known)), duplicate: true };
  }
  const before = { status: "extracting" as const, extraction: null };
  const target = { companyId, id, fileId: stored.id, mediaType: input.mediaType, actor, before };
  await readOrRelease(db, store, registry, target);
  await settleMatch(db, companyId, id, actor);
  return { ...(await getReceipt(db, companyId, id)), duplicate: false };
}

/** "Read again" (the owner asked): reads a receipt that isn't attached with the receipt provider, then matches. */
export async function extractReceipt(
  db: BooksDb,
  store: FileStore,
  registry: AiRegistry,
  companyId: string,
  receiptId: string,
  actor: string,
): Promise<ReceiptView> {
  await assertWritableCompany(db, companyId);
  const before = await loadReceiptRow(db, companyId, receiptId);
  if (before.status === "matched") {
    throw new ReceiptError("RECEIPT_ATTACHED", "Detach the receipt before reading it again");
  }
  const [file] = await db
    .select({ mediaType: files.mediaType })
    .from(files)
    .where(and(eq(files.companyId, companyId), eq(files.id, before.fileId)));
  if (!file) throw new NotFoundError(`File ${before.fileId} not found`);
  const target = { companyId, id: before.id, fileId: before.fileId, mediaType: file.mediaType, actor, before };
  await readOrRelease(db, store, registry, target);
  await settleMatch(db, companyId, before.id, actor);
  return getReceipt(db, companyId, before.id);
}

export interface ReceiptFieldsInput {
  merchant?: string;
  date?: string;
  totalCents?: Cents;
  taxCents?: Cents | null;
}

/** The fields as they would be after the edit; RECEIPT_INVALID for a bad date, a total ≤ 0 or tax over the total. */
function checkedEdit(r: typeof receipts.$inferSelect, f: ReceiptFieldsInput) {
  const next = {
    merchant: f.merchant === undefined ? r.merchant : f.merchant.trim() || null,
    receiptDate: f.date === undefined ? r.receiptDate : f.date,
    totalCents: f.totalCents === undefined ? r.totalCents : f.totalCents,
    taxCents: f.taxCents === undefined ? r.taxCents : f.taxCents,
  };
  const bad = (m: string) => new ReceiptError("RECEIPT_INVALID", m);
  if (next.receiptDate !== null && !isIsoDate(next.receiptDate)) throw bad("Enter a real date (YYYY-MM-DD)");
  if (next.totalCents !== null && next.totalCents <= 0n) throw bad("The total must be more than zero");
  if (next.taxCents !== null && next.taxCents < 0n) throw bad("The tax can't be negative");
  if (next.taxCents !== null && next.totalCents !== null && next.taxCents > next.totalCents) {
    throw bad("The tax can't be more than the total");
  }
  return next;
}

/** JSON-safe for the audit log. */
const auditable = (o: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]));

/** The owner's own figures (manual entry), then a fresh match. Audited `receipt.update` with what they changed. */
export async function updateReceipt(
  db: BooksDb,
  companyId: string,
  receiptId: string,
  fields: ReceiptFieldsInput,
  actor: string,
): Promise<ReceiptView> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const r = await loadReceiptRow(tx, companyId, receiptId);
    const next = checkedEdit(r, fields);
    const edited = Object.keys(fields).filter((k) => fields[k as keyof ReceiptFieldsInput] !== undefined);
    const pick = (o: Record<string, unknown>) =>
      auditable(Object.fromEntries(edited.map((k) => [k, o[k === "date" ? "receiptDate" : k]])));
    const extraction: Extraction = { by: "user", providerId: null, at: new Date().toISOString(), label: null };
    await tx
      .update(receipts)
      .set({ ...next, extraction, extractionMessage: null })
      .where(eq(receipts.id, r.id));
    const audit = { actor, action: "receipt.update", entityType: "receipt", entityId: r.id };
    await writeAudit(tx, companyId, { ...audit, before: pick(r), after: pick(next) });
  });
  await settleMatch(db, companyId, receiptId, actor);
  return getReceipt(db, companyId, receiptId);
}

/** "Dismiss": the receipt leaves the inbox (RECEIPT_ATTACHED while attached); audited `receipt.dismiss`. */
export async function dismissReceipt(db: BooksDb, companyId: string, receiptId: string, actor: string) {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const r = await loadReceiptRow(tx, companyId, receiptId);
    if (r.status === "matched") throw new ReceiptError("RECEIPT_ATTACHED", "Detach the receipt before dismissing it");
    await tx.update(receipts).set({ status: "dismissed" }).where(eq(receipts.id, r.id));
    const audit = { actor, action: "receipt.dismiss", entityType: "receipt", entityId: r.id };
    await writeAudit(tx, companyId, { ...audit, before: { status: r.status }, after: { status: "dismissed" } });
  });
  return getReceipt(db, companyId, receiptId);
}
