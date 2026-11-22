export type EntryValidationCode =
  | "UNBALANCED"
  | "TOO_FEW_LINES"
  | "UNKNOWN_LEDGER"
  | "ZERO_LINE"
  | "CLOSED_PERIOD"
  | "INVALID_SOURCE"
  | "NO_CLOSED_PERIOD"
  | "READ_ONLY_COMPANY"
  | "INVALID_DATE";

export class EntryValidationError extends Error {
  readonly code: EntryValidationCode;
  constructor(code: EntryValidationCode, message: string) {
    super(message);
    this.name = "EntryValidationError";
    this.code = code;
  }
}
