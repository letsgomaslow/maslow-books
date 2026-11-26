// Certain invoice payments matched by the sync (spec §5.6, C8). This overrides "the owner confirms every match" for one
// case only: Mercury links the deposit to the invoice, it is exactly what the invoice still owes, and nothing else is in
// play (the invoice has no other candidate and no other open invoice lists the deposit). The match books through the
// owner's own `matchInvoicePayment`, so the deposit is `matched` and still waits for the owner's OK (unreviewed).
import { and, eq, inArray } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { invoices, journalEntries } from "../db/schema.ts";
import { EntryValidationError, NotFoundError } from "../ledger/errors.ts";
import { InvoiceMatchError } from "./errors.ts";
import { matchInvoicePayment } from "./match.ts";
import { openInvoiceSql } from "./open.ts";
import { type DepositCandidate, suggestDeposits } from "./suggest.ts";

/** Each open invoice's candidate deposits, as the owner's suggestions list them. */
async function candidatesByInvoice(db: BooksDb, companyId: string): Promise<Map<string, DepositCandidate[]>> {
  const open = await db
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.companyId, companyId), openInvoiceSql))
    .orderBy(invoices.dueDate, invoices.referenceNumber, invoices.id);
  const out = new Map<string, DepositCandidate[]>();
  for (const { id } of open) out.set(id, await suggestDeposits(db, companyId, id));
  return out;
}

interface Pair {
  invoiceId: string;
  bankTransactionId: string;
  entryId: string;
}

/** The certain pairs: an invoice whose only candidate Mercury links and pays in full, listed by no other invoice. */
function certainPairs(byInvoice: Map<string, DepositCandidate[]>): Pair[] {
  const listedBy = new Map<string, number>();
  for (const list of byInvoice.values()) {
    for (const c of list) listedBy.set(c.bankTransactionId, (listedBy.get(c.bankTransactionId) ?? 0) + 1);
  }
  const out: Pair[] = [];
  for (const [invoiceId, list] of byInvoice) {
    const [only] = list;
    if (list.length !== 1 || !only) continue;
    if (!only.reasons.includes("mercuryMatched") || !only.reasons.includes("amountEqualsRemaining")) continue;
    if (listedBy.get(only.bankTransactionId) !== 1) continue;
    out.push({ invoiceId, bankTransactionId: only.bankTransactionId, entryId: only.entryId });
  }
  return out;
}

/** Methods that are the owner's own pick: the app never rebooks them (nor a row the owner reviewed). */
const OWNER_METHODS = ["user", "ai"];

/** The pairs whose deposit the app may rebook: not reviewed, and not categorized by the owner. */
async function appMayRebook(db: BooksDb, companyId: string, pairs: Pair[]): Promise<Pair[]> {
  if (pairs.length === 0) return [];
  const rows = await db
    .select({ id: journalEntries.id, review: journalEntries.reviewStatus, method: journalEntries.categorizationMethod })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.companyId, companyId),
        inArray(
          journalEntries.id,
          pairs.map((p) => p.entryId),
        ),
      ),
    );
  const owners = new Set(
    rows.filter((r) => r.review === "reviewed" || OWNER_METHODS.includes(r.method ?? "")).map((r) => r.id),
  );
  return pairs.filter((p) => !owners.has(p.entryId));
}

/** A refusal the matcher gives the owner too (LINE_NEEDS_LEDGER, CLOSED_PERIOD, ALREADY_MATCHED …): skip the pair. */
const isRefusal = (e: unknown): boolean =>
  e instanceof InvoiceMatchError || e instanceof EntryValidationError || e instanceof NotFoundError;

/**
 * Matches each certain pair (see `certainPairs`) through `matchInvoicePayment` as `actor`. The pairs are found before
 * any match, so one match never changes which others count as certain. A deposit the owner reviewed or categorized
 * (method `user` or `ai`) is never rebooked: it stays a candidate for the owner to match. A pair the matcher refuses is
 * skipped, never thrown; anything else (a database failure) still throws.
 */
export async function autoMatchInvoices(db: BooksDb, companyId: string, actor: string): Promise<{ matched: number }> {
  let matched = 0;
  const pairs = await appMayRebook(db, companyId, certainPairs(await candidatesByInvoice(db, companyId)));
  for (const { invoiceId, bankTransactionId } of pairs) {
    try {
      await matchInvoicePayment(db, companyId, { invoiceId, bankTransactionId }, actor);
      matched += 1;
    } catch (e) {
      if (!isRefusal(e)) throw e;
    }
  }
  return { matched };
}
