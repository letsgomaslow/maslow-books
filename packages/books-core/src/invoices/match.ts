// Matching a deposit to an invoice payment, and undoing it (Plan 5 approach D). A match recategorizes the deposit's
// category lines to the invoice lines' ledgers (cash basis, "split by invoice line straight to revenue"), records the
// application on the deposit's bank line with the lines it replaced, and lowers what the invoice still owes.
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import {
  invoiceLines,
  invoices,
  journalEntries,
  journalLines,
  ledgers,
  lineTags,
  type PriorLine,
  paymentApplications,
} from "../db/schema.ts";
import { uncategorizedLedger } from "../import/uncategorized.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { recategorizeEntry, type Split } from "../ledger/edit.ts";
import { assertDateOpen } from "../ledger/entry-validation.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { loadInvoice, orderedLines, sharedDepositSql } from "./detail.ts";
import { InvoiceMatchError } from "./errors.ts";
import { isOpenInvoice } from "./open.ts";
import { type DepositRow, depositRows } from "./suggest.ts";

export interface MatchInput {
  invoiceId: string;
  bankTransactionId: string;
  /** The revenue ledger for invoice lines that have none (a synced invoice's "Sales tax" line). */
  ledgerForUnmapped?: string;
}

/**
 * Spreads `amount` over the invoice lines. A payment of exactly the lines' total takes each line's own amount (zero
 * and credit lines included); otherwise it is pro rata, by largest remainder in bigint cents, ties to the earlier
 * line. PARTIAL_NEEDS_POSITIVE_LINES when a partial payment meets a zero or negative line.
 */
export function allocatePayment(amount: Cents, lineCents: readonly Cents[]): Cents[] {
  const total = lineCents.reduce((sum, c) => sum + c, 0n);
  if (amount === total) return [...lineCents];
  if (lineCents.length === 0 || lineCents.some((c) => c <= 0n)) {
    throw new InvoiceMatchError(
      "PARTIAL_NEEDS_POSITIVE_LINES",
      "An invoice with a zero or credit line can only be matched in full",
    );
  }
  const shares = lineCents.map((c) => (amount * c) / total);
  const order = lineCents
    .map((c, i) => ({ i, rem: (amount * c) % total }))
    .sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  let left = amount - shares.reduce((sum, c) => sum + c, 0n);
  for (const { i } of order) {
    if (left === 0n) break;
    shares[i] = (shares[i] ?? 0n) + 1n;
    left -= 1n;
  }
  return shares;
}

/** The deposit behind `bankTransactionId`: NOT_FOUND, CLOSED_PERIOD, NOT_A_DEPOSIT, then ALREADY_MATCHED. */
async function loadDeposit(tx: Tx, companyId: string, bankTransactionId: string, closeDate: string | null) {
  const [bank] = await tx
    .select({ date: journalEntries.entryDate })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .where(and(eq(journalLines.companyId, companyId), eq(journalLines.bankTransactionId, bankTransactionId)));
  if (!bank) throw new NotFoundError(`Bank transaction ${bankTransactionId} has no entry in the books`);
  assertDateOpen(bank.date, closeDate);
  const [deposit] = await depositRows(tx, companyId, [sql`bt.id = ${bankTransactionId}`]);
  if (!deposit) {
    throw new InvoiceMatchError(
      "NOT_A_DEPOSIT",
      "Only money in on a bank account, booked to Uncategorized Cash Inflow or revenue, can pay an invoice",
    );
  }
  if (deposit.applied) throw new InvoiceMatchError("ALREADY_MATCHED", "This deposit already pays an invoice");
  return deposit;
}

type StoredInvoice = typeof invoices.$inferSelect;

/** The ledger picked for unmapped lines must be one of the company's revenue ledgers. */
async function assertRevenueLedger(tx: Tx, companyId: string, ledgerId: string): Promise<void> {
  const [hit] = await tx
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.id, ledgerId), eq(ledgers.type, "revenue")));
  if (!hit) throw new InvoiceMatchError("LINE_NEEDS_LEDGER", "Pick a revenue ledger for the lines that have none");
}

/** The deposit's new category lines (zero shares dropped, ruling G14), and the ledger picked for unmapped lines. */
async function splitsFor(tx: Tx, companyId: string, invoice: StoredInvoice, amount: Cents, picked: string | undefined) {
  const stored = await orderedLines(tx, invoice.id);
  const lines = stored.length > 0 ? stored : [{ description: null, ledgerId: null, amountCents: invoice.grossCents }];
  const unmapped = lines.some((l) => l.ledgerId === null);
  if (unmapped && picked === undefined) {
    throw new InvoiceMatchError("LINE_NEEDS_LEDGER", "Pick a revenue ledger for the lines that have none");
  }
  if (unmapped && picked !== undefined) await assertRevenueLedger(tx, companyId, picked);
  const shares = allocatePayment(
    amount,
    lines.map((l) => l.amountCents),
  );
  const splits: Split[] = lines.flatMap((l, i) => {
    const share = shares[i] ?? 0n;
    if (share === 0n) return [];
    return [
      { ledgerId: l.ledgerId ?? picked ?? "", amountCents: -share, ...(l.description ? { memo: l.description } : {}) },
    ];
  });
  return { splits, picked: unmapped && stored.length > 0 ? (picked ?? null) : null };
}

/** The deposit's category lines (with their tags) and its method, as the match found them. */
async function priorOf(tx: Tx, entryId: string): Promise<Prior> {
  const rows = await tx
    .select()
    .from(journalLines)
    .where(and(eq(journalLines.journalEntryId, entryId), isNull(journalLines.bankTransactionId)))
    .orderBy(asc(journalLines.sortOrder), asc(journalLines.id));
  const ids = rows.map((r) => r.id);
  const tagRows =
    ids.length === 0
      ? []
      : await tx.select().from(lineTags).where(inArray(lineTags.journalLineId, ids)).orderBy(asc(lineTags.tagId));
  const lines = rows.map((r) => ({
    ledgerId: r.ledgerId,
    amountCents: r.amountCents.toString(),
    memo: r.memo,
    tagIds: tagRows.filter((t) => t.journalLineId === r.id).map((t) => t.tagId),
  }));
  const [entry] = await tx
    .select({ method: journalEntries.categorizationMethod })
    .from(journalEntries)
    .where(eq(journalEntries.id, entryId));
  return { lines, method: entry?.method ?? null };
}

interface Prior {
  lines: PriorLine[];
  method: string | null;
}

/** The ledger the owner picked for the invoice's unmapped lines, as the `invoice.match` audit row records it. */
interface LedgerPick {
  ledgerId: string;
  lines: { description: string | null; before: null; after: string }[];
}

/** Writes the picked ledger onto the invoice's lines that have none (it stays after an unmatch). */
async function pickLedger(tx: Tx, invoiceId: string, ledgerId: string | null): Promise<LedgerPick | null> {
  if (!ledgerId) return null;
  const rows = await tx
    .update(invoiceLines)
    .set({ ledgerId })
    .where(and(eq(invoiceLines.invoiceId, invoiceId), isNull(invoiceLines.ledgerId)))
    .returning({ description: invoiceLines.description, sortOrder: invoiceLines.sortOrder, id: invoiceLines.id });
  rows.sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
  return { ledgerId, lines: rows.map((r) => ({ description: r.description, before: null, after: ledgerId })) };
}

/** Records the application on the deposit's bank line and lowers what the invoice owes (`paid` at 0). */
async function recordApplication(
  tx: Tx,
  companyId: string,
  invoice: StoredInvoice,
  d: DepositRow,
  changes: { prior: Prior; pick: LedgerPick | null },
  actor: string,
): Promise<string> {
  const { prior, pick } = changes;
  const [app] = await tx
    .insert(paymentApplications)
    .values({
      companyId,
      invoiceId: invoice.id,
      journalLineId: d.lineId,
      journalEntryId: d.entryId,
      matchedCents: d.amountCents,
      status: "applied",
      method: "user",
      priorLines: prior.lines,
      priorMethod: prior.method,
      priorStatus: invoice.status,
    })
    .returning({ id: paymentApplications.id });
  const remainingCents = invoice.remainingCents - d.amountCents;
  const status = remainingCents === 0n ? "paid" : invoice.status;
  await tx.update(invoices).set({ remainingCents, status }).where(eq(invoices.id, invoice.id));
  const applicationId = app?.id ?? "";
  await writeAudit(tx, companyId, {
    actor,
    action: "invoice.match",
    entityType: "invoice",
    entityId: invoice.id,
    before: { remainingCents: invoice.remainingCents.toString(), status: invoice.status },
    after: {
      applicationId,
      bankTransactionId: d.bankTransactionId,
      entryId: d.entryId,
      amountCents: d.amountCents.toString(),
      remainingCents: remainingCents.toString(),
      status,
      ...(pick ? { ledgerForUnmapped: pick } : {}),
    },
  });
  return applicationId;
}

/**
 * Matches a deposit to an invoice, in one transaction: the deposit's category lines become the invoice lines' ledgers
 * (the full amounts, or pro rata for a partial payment), marked `matched`; the application goes on its bank line with
 * the lines it replaced; the invoice owes less (`paid` at 0). A ledger picked for unmapped lines is kept on them.
 * Refuses, in order: READ_ONLY_COMPANY, NOT_FOUND, INVOICE_NOT_OPEN, CLOSED_PERIOD, NOT_A_DEPOSIT, ALREADY_MATCHED,
 * AMOUNT_EXCEEDS_REMAINING, LINE_NEEDS_LEDGER, PARTIAL_NEEDS_POSITIVE_LINES. Audited `invoice.match`.
 */
export async function matchInvoicePayment(
  db: BooksDb,
  companyId: string,
  input: MatchInput,
  actor: string,
): Promise<{ applicationId: string }> {
  return db.transaction(async (tx) => {
    const { closeDate } = await loadWritableCompany(tx, companyId);
    const invoice = await loadInvoice(tx, companyId, input.invoiceId);
    if (!isOpenInvoice(invoice))
      throw new InvoiceMatchError("INVOICE_NOT_OPEN", "This invoice isn't open for a payment");
    const deposit = await loadDeposit(tx, companyId, input.bankTransactionId, closeDate);
    if (deposit.amountCents > invoice.remainingCents) {
      throw new InvoiceMatchError("AMOUNT_EXCEEDS_REMAINING", "The deposit is more than the invoice still owes");
    }
    const { splits, picked } = await splitsFor(tx, companyId, invoice, deposit.amountCents, input.ledgerForUnmapped);
    const prior = await priorOf(tx, deposit.entryId);
    await recategorizeEntry(tx, companyId, deposit.entryId, splits, actor, {
      method: "matched",
      reason: "invoicePayment",
    });
    const pick = await pickLedger(tx, invoice.id, picked);
    return { applicationId: await recordApplication(tx, companyId, invoice, deposit, { prior, pick }, actor) };
  });
}

/** Back from `paid` once something is owed again: the status before this match, else `open` (ruling F8). */
function statusAfterUnmatch(status: string | null, remaining: Cents, priorStatus: string | null): string | null {
  if (status !== "paid" || remaining <= 0n) return status;
  return priorStatus !== null && priorStatus !== "paid" ? priorStatus : "open";
}

type Application = typeof paymentApplications.$inferSelect;

/** The deposit's category lines before the match; an imported application's deposit goes to Uncategorized Cash Inflow. */
async function restoredSplits(tx: Tx, companyId: string, app: Application, bankCents: Cents, actor: string) {
  if (app.priorLines) {
    return app.priorLines.map((l) => ({
      ledgerId: l.ledgerId,
      amountCents: BigInt(l.amountCents),
      tagIds: l.tagIds,
      ...(l.memo ? { memo: l.memo } : {}),
    }));
  }
  return [{ ledgerId: await uncategorizedLedger(tx, companyId, "uncatInflow", actor), amountCents: -bankCents }];
}

async function loadApplication(tx: Tx, companyId: string, applicationId: string, invoiceId: string | undefined) {
  const [app] = await tx
    .select()
    .from(paymentApplications)
    .where(and(eq(paymentApplications.companyId, companyId), eq(paymentApplications.id, applicationId)));
  if (!app || (invoiceId !== undefined && app.invoiceId !== invoiceId)) {
    throw new NotFoundError(`Payment ${applicationId} not found`);
  }
  const [bank] = await tx
    .select({ entryId: journalLines.journalEntryId, cents: journalLines.amountCents, date: journalEntries.entryDate })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .where(eq(journalLines.id, app.journalLineId));
  if (!bank) throw new NotFoundError(`Payment ${applicationId} has no deposit`);
  const shared = await tx.execute<{ shared: boolean }>(
    sql`select ${sharedDepositSql} as shared from payment_applications pa where pa.id = ${app.id}`,
  );
  return { app, bank, shared: shared.rows[0]?.shared === true };
}

/**
 * Unmatches a payment, in one transaction and in this order: the application goes (so the MATCHED_TO_INVOICE guard no
 * longer applies); the deposit gets back its category lines and method (an imported application's deposit goes to
 * Uncategorized Cash Inflow); the invoice owes the amount again, and a `paid` it no longer is returns to the status
 * before the match. Refuses, before anything changes: READ_ONLY_COMPANY; NOT_FOUND (also when `opts.invoiceId` names
 * another invoice); CLOSED_PERIOD for a closed-period deposit; SHARED_DEPOSIT when the deposit carries another
 * application too (Mercury split it over invoices; there is no group unmatch). Audited `invoice.unmatch`.
 */
export async function unmatchInvoicePayment(
  db: BooksDb,
  companyId: string,
  applicationId: string,
  actor: string,
  opts: { invoiceId?: string } = {},
): Promise<void> {
  await db.transaction(async (tx) => {
    const { closeDate } = await loadWritableCompany(tx, companyId);
    const { app, bank, shared } = await loadApplication(tx, companyId, applicationId, opts.invoiceId);
    assertDateOpen(bank.date, closeDate);
    if (shared) {
      throw new InvoiceMatchError(
        "SHARED_DEPOSIT",
        "Mercury applied this deposit to several invoices, so it can't be unmatched here",
      );
    }
    const invoice = await loadInvoice(tx, companyId, app.invoiceId);
    await tx.delete(paymentApplications).where(eq(paymentApplications.id, app.id));
    const splits = await restoredSplits(tx, companyId, app, bank.cents, actor);
    const method = app.method === "user" ? app.priorMethod : null;
    await recategorizeEntry(tx, companyId, bank.entryId, splits, actor, { method, reason: "invoiceUnmatch" });
    const remainingCents = invoice.remainingCents + app.matchedCents;
    const status = statusAfterUnmatch(invoice.status, remainingCents, app.method === "user" ? app.priorStatus : null);
    await tx.update(invoices).set({ remainingCents, status }).where(eq(invoices.id, invoice.id));
    await writeAudit(tx, companyId, {
      actor,
      action: "invoice.unmatch",
      entityType: "invoice",
      entityId: invoice.id,
      before: {
        applicationId: app.id,
        method: app.method,
        entryId: bank.entryId,
        amountCents: app.matchedCents.toString(),
        remainingCents: invoice.remainingCents.toString(),
        status: invoice.status,
      },
      after: { remainingCents: remainingCents.toString(), status },
    });
  });
}
