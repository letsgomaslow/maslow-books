export type TaxErrorCode = "TAX_YEAR_UNSUPPORTED" | "UNKNOWN_TAX_LINE";

/** `TAX_YEAR_UNSUPPORTED` (no catalog for that year or any earlier one) or `UNKNOWN_TAX_LINE` (not in the catalog). */
export class TaxError extends Error {
  readonly code: TaxErrorCode;
  constructor(code: TaxErrorCode, message: string) {
    super(message);
    this.name = "TaxError";
    this.code = code;
  }
}
