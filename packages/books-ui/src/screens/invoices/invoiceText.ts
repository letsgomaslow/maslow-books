import type { CandidateReason, InvoiceDetail, InvoiceSyncResult, UnmatchBlock } from "../../api/types";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";

/** Why a deposit is suggested, as text (never a score or colour alone). */
export const REASON_TEXT: Record<CandidateReason, string> = {
  mercuryMatched: `${BANK_CONNECTION_NAME} Invoicing lists this deposit as the invoice's payment`,
  amountEqualsRemaining: "Amount equals what's outstanding",
  amountWithinRemaining: "Amount is less than what's outstanding",
  nameMatches: "Name matches the customer",
  nearDueDate: "Within 14 days of the due date",
};

export const reasonsText = (reasons: CandidateReason[]): string => reasons.map((r) => REASON_TEXT[r]).join("; ");

/** Why Unmatch is not offered for a payment (owner-facing wording, ruling for Task 11). */
export const UNMATCH_BLOCK_TEXT: Record<UnmatchBlock, string> = {
  closedPeriod: "This payment is in a locked month.",
  sharedDeposit:
    "This deposit pays more than one invoice, so it can't be unmatched here. Use Fix in a later month to change it.",
};

type SkipReason = Extract<InvoiceSyncResult, { status: "ok" }>["invoices"]["skipped"][number]["reason"];

/** Why the sync couldn't add an invoice (it changed nothing for it), as a sentence. */
export const SKIP_TEXT: Record<SkipReason, string> = {
  numberConflict: "An invoice added Nov 21 already has this number, with a different amount.",
  malformed: `${BANK_CONNECTION_NAME}'s copy has no invoice date, no due date or no line items.`,
  notFound: `${BANK_CONNECTION_NAME} listed it but didn't return its details.`,
  currency: "It isn't in US dollars.",
};

type Skipped = Extract<InvoiceSyncResult, { status: "ok" }>["invoices"]["skipped"];

/**
 * "{n} invoices couldn't be added. {reason}" (spec §5.8). When every skipped invoice has the one reason it is in the
 * sentence; with several reasons each invoice's own is in the list below.
 */
export function skippedMessage(skipped: Skipped): string {
  const reasons = [...new Set(skipped.map((s) => SKIP_TEXT[s.reason]))];
  const count = `${skipped.length} ${skipped.length === 1 ? "invoice" : "invoices"} couldn't be added.`;
  return reasons.length === 1 ? `${count} ${reasons[0]}` : count;
}

type MercuryPayment = NonNullable<InvoiceDetail["mercury"]>["payments"][number];

const HOW: Record<string, string> = {
  transaction: "paid by transfer",
  cardCharge: "paid by card",
  manual: "marked paid",
};

/** `Mercury: paid by transfer on Nov 22, 2026 (1,000.00)`. */
export const mercuryPaymentText = (p: MercuryPayment): string =>
  `Mercury: ${HOW[p.type] ?? "paid"} on ${formatDate(p.appliedDate, "long")} (${formatCents(p.amountCents)})`;

/** A sync's counts in words: what it created, updated, linked to the invoices added Nov 21 and left unchanged. */
export function syncCountsText(r: Extract<InvoiceSyncResult, { status: "ok" }>): string {
  const i = r.invoices;
  const invoices = `${i.created} new, ${i.updated} updated, ${i.adopted} linked to invoices added Nov 21, ${i.unchanged} unchanged`;
  return `Invoices: ${invoices}. Customers: ${r.customers.created} new, ${r.customers.updated} updated.`;
}
