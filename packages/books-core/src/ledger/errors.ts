export type EntryValidationCode =
  | "UNBALANCED"
  | "TOO_FEW_LINES"
  | "UNKNOWN_LEDGER"
  | "ZERO_LINE"
  | "CLOSED_PERIOD"
  | "INVALID_SOURCE"
  | "NO_CLOSED_PERIOD"
  | "CLOSE_NOT_FORWARD"
  | "CLOSE_NOT_BACKWARD"
  | "READ_ONLY_COMPANY"
  | "INVALID_DATE"
  | "NOT_A_BANK_ENTRY"
  | "SPLITS_DO_NOT_BALANCE"
  | "NOT_MANUAL"
  | "UNKNOWN_TAG"
  | "TAXES_FILED"
  | "TAXES_FILED_AFTER_CLOSE"
  | "MISSING_OPENING_LEDGER"
  /** The deposit pays an invoice: unmatch it first. */
  | "MATCHED_TO_INVOICE"
  /** The parent given to a ledger is under that ledger already (or is the ledger itself). */
  | "LEDGER_PARENT_LOOP";

export class EntryValidationError extends Error {
  readonly code: EntryValidationCode;
  constructor(code: EntryValidationCode, message: string) {
    super(message);
    this.name = "EntryValidationError";
    this.code = code;
  }
}

export type LedgerEditCode =
  | "LEDGER_LOCKED"
  | "LEDGER_EXISTS"
  | "LEDGER_REQUIRED"
  | "LEDGER_HAS_CHILDREN"
  | "LEDGER_HAS_BALANCE";

export class LedgerEditError extends Error {
  readonly code: LedgerEditCode;
  constructor(code: LedgerEditCode, message: string) {
    super(message);
    this.name = "LedgerEditError";
    this.code = code;
  }
}

/** A requested record does not exist (or belongs to another company). */
export class NotFoundError extends Error {
  readonly code = "NOT_FOUND";
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}
