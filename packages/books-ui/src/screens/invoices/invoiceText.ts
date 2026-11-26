import type { CandidateReason, InvoiceDetail, InvoiceSyncResult, UnmatchBlock } from "../../api/types";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";

/** Why a deposit is suggested, as text (never a score or colour alone). */
export const REASON_TEXT: Record<CandidateReason, string> = {
  mercuryMatched: "Mercury Invoicing lists this deposit as the invoice's payment",
  amountEqualsRemaining: "Amount equals what's outstanding",
  amountWithinRemaining: "Amount is less than what's outstanding",
  nameMatches: "Name matches the customer",
  nearDueDate: "Within 14 days of the due date",
};

export const reasonsText = (reasons: CandidateReason[]): string => reasons.map((r) => REASON_TEXT[r]).join("; ");

/** Why Unmatch is not offered for a payment (owner-facing wording, ruling for Task 11). */
export const UNMATCH_BLOCK_TEXT: Record<UnmatchBlock, string> = {
  closedPeriod: "This payment is in a closed period.",
  sharedDeposit:
    "This deposit pays more than one invoice, so it can't be unmatched here. A correcting entry can change it.",
};

type SkipReason = Extract<InvoiceSyncResult, { status: "ok" }>["invoices"]["skipped"][number]["reason"];

/** Why the sync left an invoice out (it changed nothing for it). */
export const SKIP_TEXT: Record<SkipReason, string> = {
  numberConflict: "an invoice from the export has this number with a different amount.",
  malformed: "Mercury's copy has no invoice date, no due date or no line items.",
  notFound: "Mercury listed it but didn't return its details.",
  currency: "it isn't in US dollars.",
};

type MercuryPayment = NonNullable<InvoiceDetail["mercury"]>["payments"][number];

const HOW: Record<string, string> = {
  transaction: "paid by transfer",
  cardCharge: "paid by card",
  manual: "marked paid",
};

/** `Mercury: paid by transfer on Nov 22, 2026 (1,000.00)`. */
export const mercuryPaymentText = (p: MercuryPayment): string =>
  `Mercury: ${HOW[p.type] ?? "paid"} on ${formatDate(p.appliedDate, "long")} (${formatCents(p.amountCents)})`;

/** A sync's counts in words: what it created, updated, linked to exported invoices and left unchanged. */
export function syncCountsText(r: Extract<InvoiceSyncResult, { status: "ok" }>): string {
  const i = r.invoices;
  const invoices = `${i.created} new, ${i.updated} updated, ${i.adopted} linked to invoices from the export, ${i.unchanged} unchanged`;
  return `Invoices: ${invoices}. Customers: ${r.customers.created} new, ${r.customers.updated} updated.`;
}
