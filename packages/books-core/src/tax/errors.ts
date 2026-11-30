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

/** The payee fields `savePayee` checks. */
export type PayeeField =
  | "name"
  | "entityType"
  | "tinType"
  | "tin"
  | "w9ReceivedOn"
  | "addressStreet"
  | "addressCity"
  | "addressState"
  | "addressZip"
  | "email"
  | "aliasKeys";

/** `INVALID_TIN` (never echoes the TIN), `ALIAS_TAKEN` (another payee has that key) or `INVALID_FIELD`. */
export type PayeeFieldCode = "INVALID_TIN" | "ALIAS_TAKEN" | "INVALID_FIELD";

/** A payee field the owner must fix; the server answers 400 naming the field, like `ProfileFieldError`. */
export class PayeeFieldError extends Error {
  readonly field: PayeeField;
  readonly code: PayeeFieldCode;
  constructor(field: PayeeField, code: PayeeFieldCode, message: string) {
    super(message);
    this.name = "PayeeFieldError";
    this.field = field;
    this.code = code;
  }
}

/** The tax-money setting `updateTaxMoneySettings` refused. */
export type TaxMoneyField = "taxAccountId" | "rateBasisPoints" | "amounts" | "accountantName" | "paidOn";

/** A tax-money setting the owner must fix; the server answers 400 naming the field, like `ProfileFieldError`. */
export class TaxMoneyFieldError extends Error {
  readonly code = "INVALID_FIELD";
  readonly field: TaxMoneyField;
  constructor(field: TaxMoneyField, message: string) {
    super(message);
    this.name = "TaxMoneyFieldError";
    this.field = field;
  }
}
