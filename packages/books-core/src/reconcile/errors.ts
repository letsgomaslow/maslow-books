export type ReconcileErrorCode =
  | "UNKNOWN_ACCOUNT"
  | "NO_STATEMENT"
  | "NOT_BALANCED"
  | "STATEMENT_FROM_SOURCE"
  | "INVALID_DATE";

/**
 * A reconciliation request the books refuse: an account that isn't a reconcilable source account of the company
 * (`UNKNOWN_ACCOUNT`), a mark without a statement (`NO_STATEMENT`) or with a difference (`NOT_BALANCED`), a typed
 * balance where Mercury or a statement file already gives one (`STATEMENT_FROM_SOURCE`), or a date that isn't a real
 * day inside the books (`INVALID_DATE`). Messages never carry amounts.
 */
export class ReconcileError extends Error {
  readonly code: ReconcileErrorCode;
  constructor(code: ReconcileErrorCode, message: string) {
    super(message);
    this.name = "ReconcileError";
    this.code = code;
  }
}
