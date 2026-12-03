import { and, asc, eq, inArray } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import {
  autocatResults,
  journalEntries,
  journalLines,
  lineTags,
  paymentApplications,
  tags,
  tasks,
} from "../db/schema.ts";
import type { Cents } from "../money.ts";
import { releaseEntryReceipts } from "../receipts/release.ts";
import { type DbOrTx, type Tx, writeAudit } from "./audit.ts";
import { assertWorking, type CompanyState, lockCompany } from "./company-state.ts";
import { assertDateOpen, assertLedgersExist, validateDate, validateLines } from "./entry-validation.ts";
import { EntryValidationError, NotFoundError } from "./errors.ts";
import type { PostEntryInput } from "./post.ts";

export interface Split {
  ledgerId: string;
  amountCents: Cents;
  memo?: string;
  /** Exactly these tags go on the new line. Omitted: it inherits the tags of a replaced line on the same ledger. */
  tagIds?: string[];
}

interface NewLine extends Split {
  bankTransactionId?: string;
}

/** `PostEntryInput` whose lines may also carry `tagIds`. */
export type ManualEntryInput = Omit<PostEntryInput, "lines"> & { lines: NewLine[] };

interface AuditLine {
  ledgerId: string;
  amountCents: string;
  memo: string | null;
  tagIds: string[];
}

type EntryRow = typeof journalEntries.$inferSelect;
type LineRow = typeof journalLines.$inferSelect;

async function loadEntryRow(tx: DbOrTx, companyId: string, entryId: string): Promise<EntryRow> {
  const [row] = await tx
    .select()
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, entryId)));
  if (!row) throw new NotFoundError(`Journal entry ${entryId} not found`);
  return row;
}

async function loadLineRows(tx: DbOrTx, entryId: string): Promise<LineRow[]> {
  return tx
    .select()
    .from(journalLines)
    .where(eq(journalLines.journalEntryId, entryId))
    .orderBy(asc(journalLines.sortOrder), asc(journalLines.id));
}

/** JSON-safe lines for the audit log (bigint cents become strings). */
function auditLines(
  lines: readonly { ledgerId: string; amountCents: Cents; memo?: string | null }[],
  tagsOf: (i: number) => string[],
): AuditLine[] {
  return lines.map((l, i) => ({
    ledgerId: l.ledgerId,
    amountCents: l.amountCents.toString(),
    memo: l.memo ?? null,
    tagIds: tagsOf(i),
  }));
}

async function loadTagMap(tx: DbOrTx, lineIds: readonly string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (lineIds.length === 0) return map;
  const rows = await tx
    .select({ lineId: lineTags.journalLineId, tagId: lineTags.tagId })
    .from(lineTags)
    .where(inArray(lineTags.journalLineId, [...lineIds]))
    .orderBy(asc(lineTags.tagId));
  for (const r of rows) map.set(r.lineId, [...(map.get(r.lineId) ?? []), r.tagId]);
  return map;
}

async function assertTagsExist(tx: DbOrTx, companyId: string, tagIds: readonly string[]): Promise<void> {
  const unique = [...new Set(tagIds)];
  if (unique.length === 0) return;
  const found = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.companyId, companyId), inArray(tags.id, unique)));
  if (found.length !== unique.length) {
    throw new EntryValidationError("UNKNOWN_TAG", "One or more tags do not exist in this company");
  }
}

/**
 * Each new line's tags. Tags are the entry's (as `setEntryTags` writes them), so a category change keeps them:
 * explicit `tagIds` win; else the first not-yet-used old line on the same ledger passes on its own tags; else a
 * non-bank line takes every tag the replaced non-bank lines carried. A bank line never gains tags.
 */
function resolveTags(old: readonly LineRow[], oldTags: Map<string, string[]>, next: readonly NewLine[]): string[][] {
  const used = new Set<string>();
  const replaced = old.filter((o) => o.bankTransactionId === null).flatMap((o) => oldTags.get(o.id) ?? []);
  const inherited = [...new Set(replaced)].sort();
  return next.map((n) => {
    if (n.tagIds) return [...new Set(n.tagIds)].sort();
    if (n.bankTransactionId) return [];
    const match = old.find((o) => o.ledgerId === n.ledgerId && !used.has(o.id));
    if (!match) return inherited;
    used.add(match.id);
    return oldTags.get(match.id) ?? [];
  });
}

async function deleteLines(tx: Tx, lineIds: readonly string[]): Promise<void> {
  if (lineIds.length === 0) return;
  await tx.delete(lineTags).where(inArray(lineTags.journalLineId, [...lineIds]));
  await tx.delete(journalLines).where(inArray(journalLines.id, [...lineIds]));
}

/** Replace `old` lines with `next` (sort order from `start`), carrying tags over; returns audit before/after. */
async function replaceLines(
  tx: Tx,
  companyId: string,
  entryId: string,
  old: LineRow[],
  next: NewLine[],
  start: number,
): Promise<{ before: AuditLine[]; after: AuditLine[] }> {
  await assertTagsExist(
    tx,
    companyId,
    next.flatMap((n) => n.tagIds ?? []),
  );
  const oldTags = await loadTagMap(
    tx,
    old.map((o) => o.id),
  );
  const nextTags = resolveTags(old, oldTags, next);
  await deleteLines(
    tx,
    old.map((o) => o.id),
  );
  const ids = next.map(() => crypto.randomUUID());
  if (next.length > 0) {
    await tx.insert(journalLines).values(
      next.map((n, i) => ({
        id: ids[i] as string,
        companyId,
        journalEntryId: entryId,
        ledgerId: n.ledgerId,
        amountCents: n.amountCents,
        memo: n.memo ?? null,
        bankTransactionId: n.bankTransactionId ?? null,
        sortOrder: start + i,
      })),
    );
  }
  const tagRows = nextTags.flatMap((t, i) => t.map((tagId) => ({ companyId, journalLineId: ids[i] as string, tagId })));
  if (tagRows.length > 0) await tx.insert(lineTags).values(tagRows);
  return {
    before: auditLines(old, (i) => oldTags.get(old[i]?.id ?? "") ?? []),
    after: auditLines(next, (i) => nextTags[i] ?? []),
  };
}

function dbMessage(e: unknown): string {
  const parts: string[] = [];
  for (let cur = e; cur instanceof Error && parts.length < 5; cur = cur.cause) parts.push(cur.message);
  return parts.join(" ");
}

/** Typed errors pass through; a database period-lock violation (a race past the TypeScript check) becomes CLOSED_PERIOD. */
async function mapDbErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof EntryValidationError || e instanceof NotFoundError) throw e;
    if (dbMessage(e).includes("closed period")) {
      throw new EntryValidationError("CLOSED_PERIOD", "The entry is in a closed period");
    }
    throw e;
  }
}

/** Common guard: the (locked) company must be writable and the entry's current date open. */
function guardEditable(company: CompanyState, companyId: string, entry: EntryRow): void {
  assertWorking(company, companyId);
  assertDateOpen(entry.entryDate, company.closeDate);
}

function validateSplits(bankLines: LineRow[], splits: readonly Split[]): void {
  try {
    validateLines([...bankLines, ...splits]);
  } catch (e) {
    if (e instanceof EntryValidationError && e.code === "UNBALANCED") {
      throw new EntryValidationError("SPLITS_DO_NOT_BALANCE", "Splits must sum to the negative of the bank line(s)");
    }
    throw e;
  }
}

/** MATCHED_TO_INVOICE when an invoice payment is applied to any of these (deposit) lines: unmatch it first. */
export async function assertNoInvoicePayment(tx: DbOrTx, lineIds: readonly string[]): Promise<void> {
  if (lineIds.length === 0) return;
  const [hit] = await tx
    .select({ id: paymentApplications.id })
    .from(paymentApplications)
    .where(inArray(paymentApplications.journalLineId, [...lineIds]))
    .limit(1);
  if (hit) throw new EntryValidationError("MATCHED_TO_INVOICE", "This deposit pays an invoice: unmatch it first");
}

export interface RecategorizeOptions {
  /** The entry's new `categorization_method`: `user` (default) for the user's choice; `matched` or `rule` otherwise. */
  method?: string | null;
  /** Why the system changed the category (`transferMatch`); recorded in the audit row. */
  reason?: string;
  /** `true`: the owner chose this category, so the entry is also marked reviewed, in the same transaction. */
  reviewed?: boolean;
}

/**
 * Every `categorization_method` the books hold (review M8: the restore route takes only these): the app's own, and
 * the values the Mercury Books export brings.
 */
export const CATEGORIZATION_METHODS = [
  "user",
  "ai",
  "rule",
  "matched",
  "payee",
  "auto-ai",
  "auto-ai-unsure",
  "manual",
  "rules",
  "similarity",
  "transferBetweenAccounts",
  "uncategorized",
] as const;
export type CategorizationMethod = (typeof CATEGORIZATION_METHODS)[number];

/** A stored method as a known one; anything else reads as none (as the list reads it: imported). */
export const knownMethod = (method: string | null): CategorizationMethod | null =>
  CATEGORIZATION_METHODS.find((m) => m === method) ?? null;

/** An entry's categorization as it was: what `recategorizeEntry` returns and `restoreCategorization` puts back. */
export interface CategorizationSnapshot {
  entryId: string;
  splits: Split[];
  method: CategorizationMethod | null;
  reviewStatus: "reviewed" | "unreviewed";
}

/**
 * Locks the company, then loads the entry's bank lines and the rest, after the entry guards: NOT_A_BANK_ENTRY when it has
 * no bank line, MATCHED_TO_INVOICE when an invoice payment is applied to one.
 */
async function bankAndOtherLines(tx: Tx, companyId: string, entryId: string) {
  const company = await lockCompany(tx, companyId);
  const entry = await loadEntryRow(tx, companyId, entryId);
  guardEditable(company, companyId, entry);
  const lines = await loadLineRows(tx, entryId);
  const bank = lines.filter((l) => l.bankTransactionId !== null);
  if (bank.length === 0) {
    throw new EntryValidationError("NOT_A_BANK_ENTRY", "Only entries with a bank transaction can be recategorized");
  }
  await assertNoInvoicePayment(
    tx,
    bank.map((l) => l.id),
  );
  return { entry, bank, old: lines.filter((l) => l.bankTransactionId === null) };
}

/** Replace the entry's non-bank lines, its method and (when given) its review status; returns the prior state. */
async function applyCategorization(
  tx: Tx,
  companyId: string,
  entryId: string,
  splits: Split[],
  change: { method: string | null; reviewStatus?: "reviewed" | "unreviewed" },
) {
  const { entry, bank, old } = await bankAndOtherLines(tx, companyId, entryId);
  validateSplits(bank, splits);
  await assertLedgersExist(
    tx,
    companyId,
    splits.map((s) => s.ledgerId),
  );
  const oldTags = await loadTagMap(
    tx,
    old.map((o) => o.id),
  );
  const prior: CategorizationSnapshot = {
    entryId,
    splits: old.map((l) => ({
      ledgerId: l.ledgerId,
      amountCents: l.amountCents,
      ...(l.memo ? { memo: l.memo } : {}),
      tagIds: oldTags.get(l.id) ?? [],
    })),
    method: knownMethod(entry.categorizationMethod),
    reviewStatus: entry.reviewStatus,
  };
  const start = Math.max(...bank.map((l) => l.sortOrder)) + 1;
  const audit = await replaceLines(tx, companyId, entryId, old, splits, start);
  await tx
    .update(journalEntries)
    .set({ categorizationMethod: change.method, ...(change.reviewStatus ? { reviewStatus: change.reviewStatus } : {}) })
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, entryId)));
  return { entry, prior, audit };
}

/**
 * Replace an entry's non-bank lines with `splits` (signed, debit-positive; they must sum to the negative of the
 * bank lines). Bank lines are untouched. Marks the entry `user`-categorized unless `opts.method` says otherwise; the
 * review status is unchanged unless `opts.reviewed` (the owner's own pick) also marks it reviewed. Returns the prior
 * state, which `restoreCategorization` can put back. Runs as a savepoint inside a transaction it is given.
 * Checks, in order: NOT_FOUND, READ_ONLY_COMPANY, CLOSED_PERIOD, NOT_A_BANK_ENTRY, MATCHED_TO_INVOICE, line
 * validation, UNKNOWN_LEDGER.
 */
export async function recategorizeEntry(
  db: DbOrTx,
  companyId: string,
  entryId: string,
  splits: Split[],
  actor: string,
  opts: RecategorizeOptions = {},
): Promise<CategorizationSnapshot> {
  return mapDbErrors(() =>
    db.transaction(async (tx) => {
      const method = opts.method === undefined ? "user" : opts.method;
      const reviewStatus = opts.reviewed ? "reviewed" : undefined;
      const { entry, prior, audit } = await applyCategorization(tx, companyId, entryId, splits, {
        method,
        reviewStatus,
      });
      // The user's own recategorize keeps its plain before/after lines; a system one also says why, a reviewed one says so.
      const why = opts.reason !== undefined;
      const extra = reviewStatus ? { reviewStatus } : {};
      await writeAudit(tx, companyId, {
        actor,
        action: "entry.recategorize",
        entityType: "journal_entry",
        entityId: entryId,
        before:
          why || reviewStatus
            ? {
                lines: audit.before,
                categorizationMethod: entry.categorizationMethod,
                ...(reviewStatus ? { reviewStatus: entry.reviewStatus } : {}),
              }
            : audit.before,
        after:
          why || reviewStatus
            ? { lines: audit.after, categorizationMethod: method, ...(why ? { reason: opts.reason } : {}), ...extra }
            : audit.after,
      });
      return prior;
    }),
  );
}

/**
 * Put an entry's categorization back as `snapshot` has it (the splits, the method and the review status), as one
 * transaction audited `entry.restore_categorization`. Same guards as `recategorizeEntry`: CLOSED_PERIOD, etc.
 * Runs as a savepoint inside a transaction it is given.
 */
export async function restoreCategorization(
  db: DbOrTx,
  companyId: string,
  snapshot: CategorizationSnapshot,
  actor: string,
): Promise<void> {
  await mapDbErrors(() =>
    db.transaction(async (tx) => {
      const { prior } = await applyCategorization(tx, companyId, snapshot.entryId, snapshot.splits, {
        method: snapshot.method,
        reviewStatus: snapshot.reviewStatus,
      });
      await writeAudit(tx, companyId, {
        actor,
        action: "entry.restore_categorization",
        entityType: "journal_entry",
        entityId: snapshot.entryId,
        before: auditSnapshot(prior),
        after: auditSnapshot(snapshot),
      });
    }),
  );
}

function auditSnapshot(s: CategorizationSnapshot) {
  return {
    splits: s.splits.map((l) => ({
      ledgerId: l.ledgerId,
      amountCents: l.amountCents.toString(),
      memo: l.memo ?? null,
      tagIds: l.tagIds ?? [],
    })),
    categorizationMethod: s.method,
    reviewStatus: s.reviewStatus,
  };
}

/**
 * Mark entries reviewed or unreviewed, all or nothing: NOT_FOUND for an unknown id, READ_ONLY_COMPANY, then
 * CLOSED_PERIOD if any entry is locked. Entries already in the requested status are not counted or audited.
 */
export async function setReviewStatus(
  db: BooksDb,
  companyId: string,
  entryIds: string[],
  status: "reviewed" | "unreviewed",
  actor: string,
): Promise<{ updated: number }> {
  const ids = [...new Set(entryIds)];
  return mapDbErrors(() =>
    db.transaction(async (tx) => {
      const company = await lockCompany(tx, companyId);
      const rows =
        ids.length === 0
          ? []
          : await tx
              .select()
              .from(journalEntries)
              .where(and(eq(journalEntries.companyId, companyId), inArray(journalEntries.id, ids)));
      if (rows.length !== ids.length) throw new NotFoundError("One or more journal entries not found");
      assertWorking(company, companyId);
      for (const r of rows) assertDateOpen(r.entryDate, company.closeDate);
      const changed = rows.filter((r) => r.reviewStatus !== status);
      if (changed.length === 0) return { updated: 0 };
      await tx
        .update(journalEntries)
        .set({ reviewStatus: status })
        .where(
          and(
            eq(journalEntries.companyId, companyId),
            inArray(
              journalEntries.id,
              changed.map((r) => r.id),
            ),
          ),
        );
      for (const r of changed) {
        await writeAudit(tx, companyId, {
          actor,
          action: "entry.review",
          entityType: "journal_entry",
          entityId: r.id,
          before: { reviewStatus: r.reviewStatus },
          after: { reviewStatus: status },
        });
      }
      return { updated: changed.length };
    }),
  );
}

/**
 * Shared by update and delete: locks the company, then NOT_FOUND, READ_ONLY_COMPANY, CLOSED_PERIOD (current date),
 * NOT_MANUAL, then MATCHED_TO_INVOICE (a typed-in deposit that pays an invoice).
 */
async function loadManualEntry(tx: Tx, companyId: string, entryId: string) {
  const company = await lockCompany(tx, companyId);
  const entry = await loadEntryRow(tx, companyId, entryId);
  guardEditable(company, companyId, entry);
  if (entry.creationSource !== "manual") {
    throw new EntryValidationError("NOT_MANUAL", "Only manual journal entries can be edited or deleted");
  }
  const lines = await loadLineRows(tx, entryId);
  await assertNoInvoicePayment(
    tx,
    lines.map((l) => l.id),
  );
  return { entry, closeDate: company.closeDate, lines };
}

function entrySnapshot(entry: EntryRow) {
  return { date: entry.entryDate, description: entry.description };
}

/**
 * Replace a manual entry's date, description and lines. Validated like `postEntry`; the new date must also be in an
 * open period. A new line without its own `tagIds` inherits the tags of a replaced line on the same ledger.
 * Source and categorization method are kept.
 */
export async function updateManualEntry(
  db: BooksDb,
  companyId: string,
  entryId: string,
  input: ManualEntryInput,
  actor: string,
): Promise<void> {
  await mapDbErrors(() =>
    db.transaction(async (tx) => {
      const { entry, closeDate, lines } = await loadManualEntry(tx, companyId, entryId);
      validateDate(input.date);
      validateLines(input.lines);
      assertDateOpen(input.date, closeDate);
      await assertLedgersExist(
        tx,
        companyId,
        input.lines.map((l) => l.ledgerId),
      );
      const audit = await replaceLines(tx, companyId, entryId, lines, input.lines, 0);
      await tx
        .update(journalEntries)
        .set({
          entryDate: input.date,
          entryAt: input.at ? new Date(input.at) : null,
          description: input.description,
          ...(input.reviewStatus ? { reviewStatus: input.reviewStatus } : {}),
          ...(input.isOpeningBalance === undefined ? {} : { isOpeningBalance: input.isOpeningBalance }),
        })
        .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, entryId)));
      await writeAudit(tx, companyId, {
        actor,
        action: "entry.update",
        entityType: "journal_entry",
        entityId: entryId,
        before: { ...entrySnapshot(entry), lines: audit.before },
        after: { date: input.date, description: input.description, lines: audit.after },
      });
    }),
  );
}

/** Delete a manual entry with its lines (and the tags, autocat results and tasks hanging off it). */
export async function deleteManualEntry(db: DbOrTx, companyId: string, entryId: string, actor: string): Promise<void> {
  await mapDbErrors(() =>
    db.transaction(async (tx) => {
      const { entry, lines } = await loadManualEntry(tx, companyId, entryId);
      const tagMap = await loadTagMap(
        tx,
        lines.map((l) => l.id),
      );
      const before = auditLines(lines, (i) => tagMap.get(lines[i]?.id ?? "") ?? []);
      await deleteLines(
        tx,
        lines.map((l) => l.id),
      );
      await tx.delete(autocatResults).where(eq(autocatResults.journalEntryId, entryId));
      await tx.delete(tasks).where(eq(tasks.journalEntryId, entryId));
      await releaseEntryReceipts(tx, [entryId]);
      await tx
        .delete(journalEntries)
        .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, entryId)));
      await writeAudit(tx, companyId, {
        actor,
        action: "entry.delete",
        entityType: "journal_entry",
        entityId: entryId,
        before: { ...entrySnapshot(entry), lines: before },
      });
    }),
  );
}
