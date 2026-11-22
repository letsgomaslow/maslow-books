import { and, asc, eq, inArray } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { autocatResults, journalEntries, journalLines, lineTags, tasks } from "../db/schema.ts";
import type { Cents } from "../money.ts";
import { type DbOrTx, type Tx, writeAudit } from "./audit.ts";
import { loadWritableCompany } from "./company-state.ts";
import { assertDateOpen, assertLedgersExist, validateDate, validateLines } from "./entry-validation.ts";
import { EntryValidationError, NotFoundError } from "./errors.ts";
import type { PostEntryInput } from "./post.ts";

export interface Split {
  ledgerId: string;
  amountCents: Cents;
  memo?: string;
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
function auditLines(lines: readonly { ledgerId: string; amountCents: Cents; memo?: string | null }[]) {
  return lines.map((l) => ({ ledgerId: l.ledgerId, amountCents: l.amountCents.toString(), memo: l.memo ?? null }));
}

async function deleteLines(tx: Tx, lineIds: readonly string[]): Promise<void> {
  if (lineIds.length === 0) return;
  await tx.delete(lineTags).where(inArray(lineTags.journalLineId, [...lineIds]));
  await tx.delete(journalLines).where(inArray(journalLines.id, [...lineIds]));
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

/** Common guard: the company must be writable and the entry's current date open. */
async function guardEditable(tx: Tx, companyId: string, entry: EntryRow): Promise<string | null> {
  const { closeDate } = await loadWritableCompany(tx, companyId);
  assertDateOpen(entry.entryDate, closeDate);
  return closeDate;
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

/**
 * Replace an entry's non-bank lines with `splits` (signed, debit-positive; they must sum to the negative of the
 * bank lines). Bank lines are untouched. Marks the entry `user`-categorized; the review status is unchanged.
 * Checks, in order: NOT_FOUND, READ_ONLY_COMPANY, CLOSED_PERIOD, NOT_A_BANK_ENTRY, line validation, UNKNOWN_LEDGER.
 */
export async function recategorizeEntry(
  db: BooksDb,
  companyId: string,
  entryId: string,
  splits: Split[],
  actor: string,
): Promise<void> {
  await mapDbErrors(() =>
    db.transaction(async (tx) => {
      const entry = await loadEntryRow(tx, companyId, entryId);
      await guardEditable(tx, companyId, entry);
      const lines = await loadLineRows(tx, entryId);
      const bank = lines.filter((l) => l.bankTransactionId !== null);
      const old = lines.filter((l) => l.bankTransactionId === null);
      if (bank.length === 0) {
        throw new EntryValidationError("NOT_A_BANK_ENTRY", "Only entries with a bank transaction can be recategorized");
      }
      validateSplits(bank, splits);
      await assertLedgersExist(
        tx,
        companyId,
        splits.map((s) => s.ledgerId),
      );
      await deleteLines(
        tx,
        old.map((l) => l.id),
      );
      const start = Math.max(...bank.map((l) => l.sortOrder)) + 1;
      await tx.insert(journalLines).values(
        splits.map((s, i) => ({
          id: crypto.randomUUID(),
          companyId,
          journalEntryId: entryId,
          ledgerId: s.ledgerId,
          amountCents: s.amountCents,
          memo: s.memo ?? null,
          sortOrder: start + i,
        })),
      );
      await tx
        .update(journalEntries)
        .set({ categorizationMethod: "user" })
        .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, entryId)));
      await writeAudit(tx, companyId, {
        actor,
        action: "entry.recategorize",
        entityType: "journal_entry",
        entityId: entryId,
        before: auditLines(old),
        after: auditLines(splits),
      });
    }),
  );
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
      const rows =
        ids.length === 0
          ? []
          : await tx
              .select()
              .from(journalEntries)
              .where(and(eq(journalEntries.companyId, companyId), inArray(journalEntries.id, ids)));
      if (rows.length !== ids.length) throw new NotFoundError("One or more journal entries not found");
      const { closeDate } = await loadWritableCompany(tx, companyId);
      for (const r of rows) assertDateOpen(r.entryDate, closeDate);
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

/** Shared by update and delete: NOT_FOUND, READ_ONLY_COMPANY, CLOSED_PERIOD (current date), then NOT_MANUAL. */
async function loadManualEntry(tx: Tx, companyId: string, entryId: string) {
  const entry = await loadEntryRow(tx, companyId, entryId);
  const closeDate = await guardEditable(tx, companyId, entry);
  if (entry.creationSource !== "manual") {
    throw new EntryValidationError("NOT_MANUAL", "Only manual journal entries can be edited or deleted");
  }
  return { entry, closeDate, lines: await loadLineRows(tx, entryId) };
}

function entrySnapshot(entry: EntryRow, lines: LineRow[]) {
  return { date: entry.entryDate, description: entry.description, lines: auditLines(lines) };
}

/**
 * Replace a manual entry's date, description and lines. Validated like `postEntry`; the new date must also be in an
 * open period. Tags on the replaced lines are dropped. Source and categorization method are kept.
 */
export async function updateManualEntry(
  db: BooksDb,
  companyId: string,
  entryId: string,
  input: PostEntryInput,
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
      await deleteLines(
        tx,
        lines.map((l) => l.id),
      );
      await tx.insert(journalLines).values(
        input.lines.map((l, i) => ({
          id: crypto.randomUUID(),
          companyId,
          journalEntryId: entryId,
          ledgerId: l.ledgerId,
          amountCents: l.amountCents,
          memo: l.memo ?? null,
          bankTransactionId: l.bankTransactionId ?? null,
          sortOrder: i,
        })),
      );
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
        before: entrySnapshot(entry, lines),
        after: { date: input.date, description: input.description, lines: auditLines(input.lines) },
      });
    }),
  );
}

/** Delete a manual entry with its lines (and the tags, autocat results and tasks hanging off it). */
export async function deleteManualEntry(db: BooksDb, companyId: string, entryId: string, actor: string): Promise<void> {
  await mapDbErrors(() =>
    db.transaction(async (tx) => {
      const { entry, lines } = await loadManualEntry(tx, companyId, entryId);
      await deleteLines(
        tx,
        lines.map((l) => l.id),
      );
      await tx.delete(autocatResults).where(eq(autocatResults.journalEntryId, entryId));
      await tx.delete(tasks).where(eq(tasks.journalEntryId, entryId));
      await tx
        .delete(journalEntries)
        .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, entryId)));
      await writeAudit(tx, companyId, {
        actor,
        action: "entry.delete",
        entityType: "journal_entry",
        entityId: entryId,
        before: entrySnapshot(entry, lines),
      });
    }),
  );
}
