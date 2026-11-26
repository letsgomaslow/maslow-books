export type InvoiceMatchCode =
  /** The invoice is paid, a draft, void or cancelled (in the books or in Mercury). */
  | "INVOICE_NOT_OPEN"
  /** Not money in on a non-card account with one bank line, booked only to Uncategorized Cash Inflow or revenue. */
  | "NOT_A_DEPOSIT"
  /** Mercury reversed, cancelled or failed the deposit after posting: another entry corrects it. */
  | "DEPOSIT_REVERSED"
  /** The deposit already pays an invoice. */
  | "ALREADY_MATCHED"
  | "AMOUNT_EXCEEDS_REMAINING"
  /** A partial payment can't be spread over an invoice with a zero or negative line. */
  | "PARTIAL_NEEDS_POSITIVE_LINES"
  /** An invoice line has no ledger and none was picked (`ledgerForUnmapped`). */
  | "LINE_NEEDS_LEDGER"
  /** The deposit carries several imported applications (Mercury split it over invoices): none can be unmatched here. */
  | "SHARED_DEPOSIT";

export class InvoiceMatchError extends Error {
  readonly code: InvoiceMatchCode;
  constructor(code: InvoiceMatchCode, message: string) {
    super(message);
    this.name = "InvoiceMatchError";
    this.code = code;
  }
}
