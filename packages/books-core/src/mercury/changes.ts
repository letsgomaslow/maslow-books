// "Apply Mercury's change": the owner's answer to a `mercuryChangedAfterPost` task. An amount or date change edits
// the booked transaction in an open period; a status change (reversed, cancelled, failed) posts a reversing entry in
// the first open period. Never a silent edit, never a locked entry: always audited.
import { and, eq, isNull } from "drizzle-orm";
import { detectInTransaction } from "../cleanup/detectors.ts";
import { localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { bankTransactions, journalEntries, journalLines, mercuryTransactions } from "../db/schema.ts";
import { lockedThrough } from "../import/held.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { assertNoInvoicePayment } from "../ledger/edit.ts";
import { assertDateOpen, isLocked } from "../ledger/entry-validation.ts";
import { postEntry } from "../ledger/post.ts";
import { assertPriorPeriodAllowed, type PriorPeriodOptions } from "../members/roles.ts";
import { addDays } from "../reports/periods.ts";
import { loadMercuryCompany, MercuryError } from "./errors.ts";
import type { ReviewNote } from "./review-state.ts";

type Change = Awaited<ReturnType<typeof loadChange>>;
type Booked = Awaited<ReturnType<typeof bookedEntry>>;

async function loadChange(tx: Tx, companyId: string, mercuryId: string) {
  const [mt] = await tx
    .select()
    .from(mercuryTransactions)
    .where(and(eq(mercuryTransactions.companyId, companyId), eq(mercuryTransactions.mercuryId, mercuryId)));
  const review = (mt?.review ?? null) as ReviewNote | null;
  if (mt?.state !== "reviewNeeded" || !mt.bankTransactionId || !review?.changes || !review.booksCents) {
    throw new MercuryError("NO_MERCURY_CHANGE", "Mercury hasn't changed this transaction since it was booked");
  }
  const status = review.changes.find((c) => c.field === "status")?.to ?? null;
  return { mercuryId, review, status, bankTransactionId: mt.bankTransactionId, booksCents: BigInt(review.booksCents) };
}

/** The booked entry: its bank line and every other line. */
async function bookedEntry(tx: Tx, companyId: string, bankTransactionId: string) {
  const [bank] = await tx.select().from(journalLines).where(eq(journalLines.bankTransactionId, bankTransactionId));
  if (!bank) throw new MercuryError("NO_MERCURY_CHANGE", "This transaction has no entry in the books");
  const [entry] = await tx
    .select()
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, bank.journalEntryId)));
  if (!entry) throw new MercuryError("NO_MERCURY_CHANGE", "This transaction has no entry in the books");
  const others = await tx
    .select()
    .from(journalLines)
    .where(and(eq(journalLines.journalEntryId, entry.id), isNull(journalLines.bankTransactionId)));
  return { entry, bank, others };
}

/** Amount and/or date: the bank transaction, both lines and the entry date follow Mercury (open period only). */
async function editToMercury(tx: Tx, companyId: string, c: Change, b: Booked) {
  const other = b.others[0];
  if (!other || b.others.length !== 1) {
    throw new MercuryError(
      "MERCURY_CHANGE_UNSUPPORTED",
      "This entry is split across several categories: edit it yourself to match Mercury, then resolve the task",
    );
  }
  // Only a reported date change moves the entry (a duplicate's date is never compared, so never moved).
  const date = (c.review.changes?.some((x) => x.field === "date") ? c.review.postedDate : null) ?? b.entry.entryDate;
  const locked = await lockedThrough(tx, companyId);
  assertDateOpen(b.entry.entryDate, locked);
  assertDateOpen(date, locked);
  const at = new Date(`${date}T12:00:00Z`);
  await tx
    .update(bankTransactions)
    .set({ amountCents: c.booksCents, postedAt: at })
    .where(eq(bankTransactions.id, c.bankTransactionId));
  await tx.update(journalEntries).set({ entryDate: date, entryAt: at }).where(eq(journalEntries.id, b.entry.id));
  await tx.update(journalLines).set({ amountCents: c.booksCents }).where(eq(journalLines.id, b.bank.id));
  await tx.update(journalLines).set({ amountCents: -c.booksCents }).where(eq(journalLines.id, other.id));
  return { state: c.review.settled ?? "posted", after: { date, amountCents: c.booksCents.toString() } };
}

/**
 * Reversed, cancelled or failed after posting: a reversing entry (every line negated, no bank link) that corrects the
 * original, dated the original's day when open, else the first open day (a prior-period correction). The original,
 * locked or not, is never edited.
 */
async function reverse(tx: Tx, companyId: string, c: Change, b: Booked, actor: string, opts: PriorPeriodOptions) {
  const locked = await lockedThrough(tx, companyId);
  const prior = isLocked(b.entry.entryDate, locked);
  if (prior) assertPriorPeriodAllowed(opts);
  const date = prior && locked ? addDays(locked, 1) : b.entry.entryDate;
  const lines = [b.bank, ...b.others].map((l) => ({
    ledgerId: l.ledgerId,
    amountCents: -l.amountCents,
    ...(l.memo ? { memo: l.memo } : {}),
  }));
  const description = `Reversal: ${b.entry.description ?? ""} (Mercury says ${c.status})`;
  const input = { date, description, creationSource: "correction", lines, correctsEntryId: b.entry.id };
  const { id } = await postEntry(tx, companyId, { ...input, priorPeriodCorrection: prior }, actor);
  return { state: "cancelled" as const, after: { reversalEntryId: id, date, status: c.status } };
}

/**
 * Applies what Mercury changed, in one audited transaction (`mercury.apply_change`), and settles the change.
 * `CLOSED_PERIOD` for an amount or date change on a locked entry (the owner posts a correcting entry instead);
 * `MERCURY_CHANGE_UNSUPPORTED` for an amount or date change on a split entry; `MATCHED_TO_INVOICE` while the deposit
 * pays an invoice; `PRIOR_PERIOD_NOT_ALLOWED` for a locked entry's reversal without `allowPriorPeriod`; the mirror is
 * read-only.
 */
export async function applyMercuryChange(
  db: BooksDb,
  companyId: string,
  mercuryId: string,
  actor: string,
  opts: PriorPeriodOptions = {},
) {
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const c = await loadChange(tx, companyId, mercuryId);
    const b = await bookedEntry(tx, companyId, c.bankTransactionId);
    // A deposit that pays an invoice changes only once it is unmatched (its amount is what the invoice was paid).
    await assertNoInvoicePayment(tx, [b.bank.id]);
    const done = c.status ? await reverse(tx, companyId, c, b, actor, opts) : await editToMercury(tx, companyId, c, b);
    await tx
      .update(mercuryTransactions)
      .set({ state: done.state, review: null })
      .where(and(eq(mercuryTransactions.companyId, companyId), eq(mercuryTransactions.mercuryId, mercuryId)));
    await writeAudit(tx, companyId, {
      actor,
      action: "mercury.apply_change",
      entityType: "journal_entry",
      entityId: b.entry.id,
      before: { date: b.entry.entryDate, amountCents: b.bank.amountCents.toString() },
      after: { ...done.after, mercuryId, changes: c.review.changes },
    });
    await detectInTransaction(tx, companyId, localToday());
  });
}
