// "Apply Mercury's change": the owner's answer to a `mercuryChangedAfterPost` task in an open period. The bank line,
// its category line and the entry date follow Mercury; audited. A locked entry is fixed with a correcting entry instead.
import { and, eq, isNull } from "drizzle-orm";
import { detectInTransaction } from "../cleanup/detectors.ts";
import { localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { bankTransactions, journalEntries, journalLines, mercuryTransactions } from "../db/schema.ts";
import { lockedThrough } from "../import/held.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { assertDateOpen } from "../ledger/entry-validation.ts";
import { loadMercuryCompany, MercuryError } from "./errors.ts";
import type { ReviewNote } from "./sync-store.ts";

async function loadChange(tx: Tx, companyId: string, mercuryId: string) {
  const [mt] = await tx
    .select()
    .from(mercuryTransactions)
    .where(and(eq(mercuryTransactions.companyId, companyId), eq(mercuryTransactions.mercuryId, mercuryId)));
  const review = (mt?.review ?? null) as ReviewNote | null;
  if (mt?.state !== "reviewNeeded" || !mt.bankTransactionId || !review?.changes || !review.booksCents) {
    throw new MercuryError("NO_MERCURY_CHANGE", "Mercury hasn't changed this transaction since it was booked");
  }
  if (review.changes.some((c) => c.field === "status")) {
    throw new MercuryError(
      "MERCURY_CHANGE_UNSUPPORTED",
      `Mercury now says this transaction is ${review.changes.find((c) => c.field === "status")?.to}: edit or remove the entry yourself, then resolve the task`,
    );
  }
  return { mt, review, bankTransactionId: mt.bankTransactionId, booksCents: BigInt(review.booksCents) };
}

async function entryLines(tx: Tx, companyId: string, bankTransactionId: string) {
  const [bank] = await tx.select().from(journalLines).where(eq(journalLines.bankTransactionId, bankTransactionId));
  if (!bank) throw new MercuryError("NO_MERCURY_CHANGE", "This transaction has no entry in the books");
  const [entry] = await tx
    .select()
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, bank.journalEntryId)));
  const others = await tx
    .select()
    .from(journalLines)
    .where(and(eq(journalLines.journalEntryId, bank.journalEntryId), isNull(journalLines.bankTransactionId)));
  if (!entry || others.length !== 1 || !others[0]) {
    throw new MercuryError(
      "MERCURY_CHANGE_UNSUPPORTED",
      "This entry is split across several categories: edit it yourself to match Mercury, then resolve the task",
    );
  }
  return { entry, bank, other: others[0] };
}

/**
 * Applies what Mercury changed (amount and/or date) to the booked transaction in an open period, in one audited
 * transaction (`mercury.apply_change`): the bank transaction, the bank line, the category line and the entry date.
 * `CLOSED_PERIOD` when the entry or its new date is locked (the owner posts a correcting entry instead);
 * `MERCURY_CHANGE_UNSUPPORTED` for a status change (reversed, cancelled) or a split entry; the mirror is read-only.
 */
export async function applyMercuryChange(
  db: BooksDb,
  companyId: string,
  mercuryId: string,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const { review, bankTransactionId, booksCents } = await loadChange(tx, companyId, mercuryId);
    const { entry, bank, other } = await entryLines(tx, companyId, bankTransactionId);
    // Only a reported date change moves the entry (a duplicate's date is never compared, so never moved).
    const moved = review.changes?.some((c) => c.field === "date") ? review.postedDate : null;
    const date = moved ?? entry.entryDate;
    const locked = await lockedThrough(tx, companyId);
    assertDateOpen(entry.entryDate, locked);
    assertDateOpen(date, locked);
    const at = new Date(`${date}T12:00:00Z`);
    await tx
      .update(bankTransactions)
      .set({ amountCents: booksCents, postedAt: at })
      .where(eq(bankTransactions.id, bankTransactionId));
    await tx.update(journalEntries).set({ entryDate: date, entryAt: at }).where(eq(journalEntries.id, entry.id));
    await tx.update(journalLines).set({ amountCents: booksCents }).where(eq(journalLines.id, bank.id));
    await tx.update(journalLines).set({ amountCents: -booksCents }).where(eq(journalLines.id, other.id));
    await tx
      .update(mercuryTransactions)
      .set({ state: review.settled ?? "posted", review: null })
      .where(and(eq(mercuryTransactions.companyId, companyId), eq(mercuryTransactions.mercuryId, mercuryId)));
    await writeAudit(tx, companyId, {
      actor,
      action: "mercury.apply_change",
      entityType: "journal_entry",
      entityId: entry.id,
      before: { date: entry.entryDate, amountCents: bank.amountCents.toString() },
      after: { date, amountCents: booksCents.toString(), mercuryId, changes: review.changes },
    });
    await detectInTransaction(tx, companyId, localToday());
  });
}
