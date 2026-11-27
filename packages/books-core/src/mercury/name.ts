/**
 * The name owner-facing messages use for the bank connection. Wording that names the bank builds from this, so a
 * second bank only needs its own name. The UI keeps a copy in `books-ui/src/format/bankName.ts` (it can't import
 * core); a test asserts the two are equal.
 */
export const BANK_CONNECTION_NAME = "Mercury";
