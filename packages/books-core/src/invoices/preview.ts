// What a match would book, without booking it: the Match dialog's preview. It runs the match's own checks and split
// (`loadMatchable`, `planSplit`), so the owner sees exactly the lines the match posts.
import type { BooksDb } from "../db/client.ts";
import { assertWritableCompany } from "../ledger/company-state.ts";
import type { Cents } from "../money.ts";
import { orderedLines } from "./detail.ts";
import { loadMatchable } from "./match.ts";
import { planSplit, type SplitPlan } from "./split.ts";

export interface MatchPreview extends SplitPlan {
  depositCents: Cents;
  /** What the invoice owes before the match. */
  remainingCents: Cents;
}

/**
 * The category lines matching `bankTransactionId` to the invoice would book (zero shares dropped) and whether a
 * revenue ledger must be picked for them. Refuses as `matchInvoicePayment` does, except LINE_NEEDS_LEDGER (the
 * preview says `needsLedger` instead). Writes nothing.
 */
export async function previewInvoiceMatch(
  db: BooksDb,
  companyId: string,
  input: { invoiceId: string; bankTransactionId: string },
): Promise<MatchPreview> {
  return db.transaction(async (tx) => {
    const company = await assertWritableCompany(tx, companyId); // no lock: a preview never waits for a writer
    const { invoice, deposit } = await loadMatchable(tx, companyId, company, input);
    const plan = planSplit(await orderedLines(tx, invoice.id), invoice.grossCents, deposit.amountCents);
    return { ...plan, depositCents: deposit.amountCents, remainingCents: invoice.remainingCents };
  });
}
