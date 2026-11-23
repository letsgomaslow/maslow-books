export type ImportBlocker =
  | "PARSE_FAILED"
  | "NEEDS_BALANCES"
  | "NOT_TIED_OUT"
  | "UNDECIDED_ROWS"
  | "TRANSFER_TAKEN"
  | "UNACKNOWLEDGED_SKIPS";

/** A batch that may not post yet: the review's blockers say why. */
export class ImportGateError extends Error {
  readonly code: ImportBlocker | "BATCH_NOT_STAGED";
  readonly details: { blockers: ImportBlocker[] };
  constructor(code: ImportBlocker | "BATCH_NOT_STAGED", blockers: ImportBlocker[], message: string) {
    super(message);
    this.name = "ImportGateError";
    this.code = code;
    this.details = { blockers };
  }
}

export type ImportBatchCode =
  | "ACCOUNT_KIND_MISMATCH"
  | "NO_ACCOUNT_LEDGER"
  | "BATCH_NOT_STAGED"
  | "BATCH_NOT_POSTED"
  | "UNDO_LOCKED"
  | "ROW_HELD"
  | "ROW_NOT_HELD"
  | "ALREADY_CORRECTED"
  | "MISSING_UNCATEGORIZED_LEDGER"
  | "MISSING_CLEARING_LEDGER"
  | "NOT_A_TRANSFER_CANDIDATE"
  | "UNDO_BLOCKED_BY_LATER_BATCH"
  | "UNDO_BLOCKED_BY_CORRECTION"
  | "ALREADY_IN_BOOKS"
  | "NOT_A_CSV_BATCH"
  | "MAPPING_READS_NOTHING"
  | "REMAP_WOULD_DROP_WORK"
  | "NOT_A_PDF_BATCH";

/** The books say no to an import action (HTTP 409). */
export class ImportBatchError extends Error {
  readonly code: ImportBatchCode;
  constructor(code: ImportBatchCode, message: string) {
    super(message);
    this.name = "ImportBatchError";
    this.code = code;
  }
}

/** A category the books can't take for this transaction (HTTP 400 naming the field, like a form error). */
export class CategoryFieldError extends Error {
  readonly code = "CATEGORY_IS_ACCOUNT";
  readonly field = "ledgerId";
  constructor(message: string) {
    super(message);
    this.name = "CategoryFieldError";
  }
}
