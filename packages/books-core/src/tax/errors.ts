export type TaxErrorCode = "TAX_YEAR_UNSUPPORTED" | "UNKNOWN_TAX_LINE" | "NO_TAX_CLASSIFICATION";

/**
 * `TAX_YEAR_UNSUPPORTED` (no catalog for that year or any earlier one), `UNKNOWN_TAX_LINE` (not in the catalog) or
 * `NO_TAX_CLASSIFICATION` (the business profile doesn't say which return the business files).
 */
export class TaxError extends Error {
  readonly code: TaxErrorCode;
  constructor(code: TaxErrorCode, message: string) {
    super(message);
    this.name = "TaxError";
    this.code = code;
  }
}
