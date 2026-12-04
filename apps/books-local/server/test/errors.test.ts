// Every error books-core can throw, as `toErrorBody` answers it: status, code, message (and details where the client
// reads them). Each table below is a `Record` over a core code union, so a new code fails to compile until it is
// listed here; the class scan fails when core exports a new error class this file doesn't know.
import * as core from "@maslow/books-core";
import {
  type AiErrorCode,
  AiSettingsError,
  type AiSettingsErrorCode,
  AiTaskError,
  CardPaymentError,
  type CardPaymentErrorCode,
  CategoryFieldError,
  CloseBlockedError,
  type CompanyEditCode,
  CompanyEditError,
  CompanyNameError,
  DemoError,
  type DemoErrorCode,
  type EntryValidationCode,
  EntryValidationError,
  FORBIDDEN_MESSAGE,
  type ImportBatchCode,
  ImportBatchError,
  type ImportBlocker,
  ImportGateError,
  type InvoiceMatchCode,
  InvoiceMatchError,
  type LedgerEditCode,
  LedgerEditError,
  MemberError,
  type MemberErrorCode,
  MercuryApiError,
  type MercuryApiErrorCode,
  MercuryError,
  type MercuryErrorCode,
  NotFoundError,
  type PayeeFieldCode,
  PayeeFieldError,
  ProfileFieldError,
  ReceiptError,
  type ReceiptErrorCode,
  ReconcileError,
  type ReconcileErrorCode,
  RoleError,
  type RoleErrorCode,
  RuleError,
  type SecretStoreCode,
  SecretStoreError,
  SourceAccountFieldError,
  TagError,
  type TagErrorCode,
  TaxError,
  type TaxErrorCode,
  TaxMoneyFieldError,
  UNAUTHORIZED_MESSAGE,
  UNREACHABLE_MESSAGE,
} from "@maslow/books-core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ApiError,
  CARD_PAYMENT_ERRORS,
  type ErrorBody,
  READ_ONLY_MESSAGE,
  TAG_ERRORS,
  toErrorBody,
} from "../errors.ts";

/** What core said: passed through where the server trusts core's wording, never where it has its own copy. */
const RAW = "core's own words";

interface Case {
  name: string;
  error: unknown;
  body: ErrorBody;
}

const passThrough = (status: number, code: string, message = RAW): ErrorBody => ({ status, error: { code, message } });

/** One case per code: `make(code)` thrown, answered `status(code)` with core's message passed through. */
function perCode<C extends string>(
  cls: string,
  statuses: Record<C, number>,
  make: (code: C) => Error & { code: string },
): Case[] {
  return (Object.keys(statuses) as C[]).map((code) => ({
    name: `${cls} ${code}`,
    error: make(code),
    body: passThrough(statuses[code], code),
  }));
}

const ENTRY_VALIDATION: Record<EntryValidationCode, number> = {
  UNBALANCED: 422,
  TOO_FEW_LINES: 422,
  UNKNOWN_LEDGER: 422,
  ZERO_LINE: 422,
  CLOSED_PERIOD: 409,
  INVALID_SOURCE: 422,
  NO_CLOSED_PERIOD: 409,
  CLOSE_NOT_FORWARD: 409,
  CLOSE_NOT_BACKWARD: 409,
  READ_ONLY_COMPANY: 409,
  INVALID_DATE: 422,
  NOT_A_BANK_ENTRY: 422,
  SPLITS_DO_NOT_BALANCE: 422,
  NOT_MANUAL: 422,
  UNKNOWN_TAG: 422,
  TAXES_FILED: 409,
  TAXES_FILED_AFTER_CLOSE: 409,
  MISSING_OPENING_LEDGER: 409,
  MATCHED_TO_INVOICE: 409,
  LEDGER_PARENT_LOOP: 422,
};
const LEDGER_EDIT: Record<LedgerEditCode, number> = {
  LEDGER_LOCKED: 409,
  LEDGER_EXISTS: 409,
  LEDGER_REQUIRED: 409,
  LEDGER_HAS_CHILDREN: 409,
  LEDGER_HAS_BALANCE: 409,
};
const IMPORT_GATE: Record<ImportBlocker | "BATCH_NOT_STAGED", number> = {
  PARSE_FAILED: 409,
  NEEDS_BALANCES: 409,
  NOT_TIED_OUT: 409,
  UNDECIDED_ROWS: 409,
  TRANSFER_TAKEN: 409,
  UNACKNOWLEDGED_SKIPS: 409,
  BATCH_NOT_STAGED: 409,
};
const IMPORT_BATCH: Record<ImportBatchCode, number> = {
  ACCOUNT_KIND_MISMATCH: 409,
  NO_ACCOUNT_LEDGER: 409,
  BATCH_NOT_STAGED: 409,
  BATCH_NOT_POSTED: 409,
  UNDO_LOCKED: 409,
  ROW_HELD: 409,
  ROW_NOT_HELD: 409,
  ALREADY_CORRECTED: 409,
  MISSING_UNCATEGORIZED_LEDGER: 409,
  MISSING_CLEARING_LEDGER: 409,
  NOT_A_TRANSFER_CANDIDATE: 409,
  UNDO_BLOCKED_BY_LATER_BATCH: 409,
  UNDO_BLOCKED_BY_CORRECTION: 409,
  ALREADY_IN_BOOKS: 409,
  NOT_A_CSV_BATCH: 409,
  MAPPING_READS_NOTHING: 409,
  REMAP_WOULD_DROP_WORK: 409,
  NOT_A_PDF_BATCH: 409,
};
const DEMO: Record<DemoErrorCode, number> = { DEMO_EXISTS: 409, NOT_A_DEMO: 409 };
const COMPANY_EDIT: Record<CompanyEditCode, number> = { HAS_ENTRIES: 409, DEMO_COMPANY: 409 };
const TAX: Record<TaxErrorCode, number> = {
  TAX_YEAR_UNSUPPORTED: 422,
  UNKNOWN_TAX_LINE: 422,
  NO_TAX_CLASSIFICATION: 409,
};
const RECEIPT: Record<ReceiptErrorCode, number> = {
  RECEIPT_INVALID: 422,
  RECEIPT_ATTACHED: 409,
  RECEIPT_NOT_MATCHED: 409,
  NO_SUGGESTION: 409,
  ENTRY_IS_SPLIT: 409,
  UNSUPPORTED_FILE: 415,
};
const RECONCILE: Record<ReconcileErrorCode, number> = {
  UNKNOWN_ACCOUNT: 404,
  NO_STATEMENT: 409,
  NOT_BALANCED: 409,
  STATEMENT_FROM_SOURCE: 409,
  INVALID_DATE: 400,
};
const INVOICE_MATCH: Record<InvoiceMatchCode, number> = {
  INVOICE_NOT_OPEN: 409,
  NOT_A_DEPOSIT: 409,
  DEPOSIT_REVERSED: 409,
  ALREADY_MATCHED: 409,
  AMOUNT_EXCEEDS_REMAINING: 409,
  PARTIAL_NEEDS_POSITIVE_LINES: 409,
  LINE_NEEDS_LEDGER: 409,
  SHARED_DEPOSIT: 409,
};
const MERCURY: Record<MercuryErrorCode, number> = {
  INVALID_TOKEN: 422,
  ENV_TOKEN_NOT_FOUND: 404,
  NOT_A_WORKING_COMPANY: 409,
  NOT_CONNECTED: 409,
  EIN_TOKEN_EXPIRED: 409,
  UNKNOWN_MERCURY_ACCOUNT: 404,
  ALREADY_MAPPED: 409,
  INVALID_MAPPING: 422,
  SYNC_RUNNING: 409,
  NO_MERCURY_CHANGE: 409,
  MERCURY_CHANGE_UNSUPPORTED: 409,
  MERCURY_LEDGER_MISSING: 409,
};
const MEMBER: Record<MemberErrorCode, number> = { ALREADY_MEMBER: 409, LAST_OWNER: 409, NOT_FOUND: 404 };
const ROLE: Record<RoleErrorCode, number> = { ROLE_NOT_ALLOWED: 403, PRIOR_PERIOD_NOT_ALLOWED: 403 };
const AI_SETTINGS: Record<AiSettingsErrorCode, number> = { NO_BUSINESS: 409 };
const SECRET_STORE: Record<SecretStoreCode, number> = {
  INVALID_SECRET: 422,
  INVALID_ACCOUNT: 422,
  SECRET_STORE_FAILED: 503,
};
const CARD_PAYMENT: Record<CardPaymentErrorCode, number> = {
  WRONG_TASK_KIND: 422,
  TASK_NOT_OPEN: 409,
  NOT_A_CARD: 422,
  NO_PAYMENT_LINE: 409,
  COUNTERPART_BOOKED_ELSEWHERE: 409,
  CARD_STATEMENTS_ALREADY_BALANCE: 409,
  CARD_STATEMENTS_NOT_LOADED: 409,
};
const TAG: Record<TagErrorCode, number> = {
  TAG_EXISTS: 409,
  TAG_IN_USE: 409,
  TAG_GROUP_NOT_EMPTY: 409,
  TAG_DISABLED: 409,
  UNKNOWN_TAG: 422,
  INVALID_NAME: 400,
};
/** Mercury's own text never reaches the owner: each code has the server's words. */
const MERCURY_API: Record<MercuryApiErrorCode, string> = {
  UNAUTHORIZED: UNAUTHORIZED_MESSAGE,
  FORBIDDEN: FORBIDDEN_MESSAGE,
  NOT_FOUND: "Mercury couldn't answer right now. Try again later.",
  RATE_LIMITED: "Mercury is busy right now. Try again in a few minutes.",
  BAD_REQUEST: "Mercury couldn't answer right now. Try again later.",
  SERVER: "Mercury couldn't answer right now. Try again later.",
  NETWORK: UNREACHABLE_MESSAGE,
};
/** An AI refusal before anything was sent is 409 with its code; anything the provider did is 502 `AI_FAILED`. */
const AI_TASK: Record<AiErrorCode, "refused" | "failed"> = {
  DISABLED: "refused",
  NO_PROVIDER: "refused",
  UNSUPPORTED_INPUT: "refused",
  NOT_INSTALLED: "refused",
  NOT_SIGNED_IN: "refused",
  KEY_MISSING: "refused",
  AUTH_FAILED: "failed",
  RATE_LIMITED: "failed",
  TIMEOUT: "failed",
  REFUSED: "failed",
  NO_STRUCTURED_OUTPUT: "failed",
  INVALID_OUTPUT: "failed",
  PROVIDER_ERROR: "failed",
};
const PAYEE_FIELD: Record<PayeeFieldCode, true> = { INVALID_TIN: true, ALIAS_TAKEN: true, INVALID_FIELD: true };

const fieldBody = (path: string, message = RAW): ErrorBody => ({
  status: 400,
  error: { code: "VALIDATION_ERROR", message, details: { issues: [{ path, message }] } },
});

/** Classes whose answer doesn't depend on a code (or that carry details or fixed copy). */
function shapedCases(): Case[] {
  const name = new CompanyNameError();
  const blocked = new CloseBlockedError([]);
  return [
    {
      name: "ApiError",
      error: new ApiError(418, "TEAPOT", RAW, { a: 1 }),
      body: { status: 418, error: { code: "TEAPOT", message: RAW, details: { a: 1 } } },
    },
    { name: "ProfileFieldError", error: new ProfileFieldError("duns", RAW), body: fieldBody("duns") },
    { name: "SourceAccountFieldError", error: new SourceAccountFieldError("name", RAW), body: fieldBody("name") },
    { name: "CategoryFieldError", error: new CategoryFieldError(RAW), body: fieldBody("ledgerId") },
    { name: "TaxMoneyFieldError", error: new TaxMoneyFieldError("amounts", RAW), body: fieldBody("amounts") },
    ...(Object.keys(PAYEE_FIELD) as PayeeFieldCode[]).map((code) => ({
      name: `PayeeFieldError ${code}`,
      error: new PayeeFieldError("tin", code, RAW),
      body: fieldBody("tin"),
    })),
    { name: "CompanyNameError", error: name, body: fieldBody("name", name.message) },
    { name: "NotFoundError", error: new NotFoundError(RAW), body: passThrough(404, "NOT_FOUND") },
    {
      name: "CloseBlockedError",
      error: blocked,
      body: { status: 409, error: { code: "CLOSE_BLOCKED", message: blocked.message, details: { items: [] } } },
    },
    ...(Object.keys(IMPORT_GATE) as (keyof typeof IMPORT_GATE)[]).map((code) => ({
      name: `ImportGateError ${code}`,
      error: new ImportGateError(code, ["NEEDS_BALANCES"], RAW),
      body: { status: 409, error: { code, message: RAW, details: { blockers: ["NEEDS_BALANCES"] } } },
    })),
    { name: "RuleError RULE_EMPTY", error: new RuleError("RULE_EMPTY", RAW), body: passThrough(422, "RULE_EMPTY") },
  ];
}

/** Classes the server answers in its own words, whatever core said. */
function copyCases(): Case[] {
  return [
    ...(Object.keys(CARD_PAYMENT) as CardPaymentErrorCode[]).map((code) => ({
      name: `CardPaymentError ${code}`,
      error: new CardPaymentError(code, RAW),
      body: passThrough(CARD_PAYMENT[code], code, CARD_PAYMENT_ERRORS[code].message),
    })),
    ...(Object.keys(TAG) as TagErrorCode[]).map((code) => ({
      name: `TagError ${code}`,
      error: new TagError(code, RAW),
      body: passThrough(TAG[code], code, TAG_ERRORS[code].message),
    })),
    ...(Object.keys(MERCURY_API) as MercuryApiErrorCode[]).map((code) => ({
      name: `MercuryApiError ${code}`,
      error: new MercuryApiError(500, code, "/accounts", RAW),
      body: passThrough(502, `MERCURY_${code}`, MERCURY_API[code]),
    })),
    ...(Object.keys(AI_TASK) as AiErrorCode[]).map((code) => ({
      name: `AiTaskError ${code}`,
      error: new AiTaskError(code, RAW),
      body:
        AI_TASK[code] === "refused"
          ? passThrough(409, code)
          : { status: 502, error: { code: "AI_FAILED", message: RAW, details: { code } } },
    })),
    ...(Object.keys(ENTRY_VALIDATION) as EntryValidationCode[]).map((code) => ({
      name: `EntryValidationError ${code}`,
      error: new EntryValidationError(code, RAW),
      body: passThrough(ENTRY_VALIDATION[code], code, code === "READ_ONLY_COMPANY" ? READ_ONLY_MESSAGE : RAW),
    })),
  ];
}

function codedCases(): Case[] {
  return [
    ...perCode("DemoError", DEMO, (c) => new DemoError(c, RAW, "company-id")),
    ...perCode("CompanyEditError", COMPANY_EDIT, (c) => new CompanyEditError(c, RAW)),
    ...perCode("LedgerEditError", LEDGER_EDIT, (c) => new LedgerEditError(c, RAW)),
    ...perCode("ImportBatchError", IMPORT_BATCH, (c) => new ImportBatchError(c, RAW)),
    ...perCode("TaxError", TAX, (c) => new TaxError(c, RAW)),
    ...perCode("ReceiptError", RECEIPT, (c) => new ReceiptError(c, RAW)),
    ...perCode("ReconcileError", RECONCILE, (c) => new ReconcileError(c, RAW)),
    ...perCode("InvoiceMatchError", INVOICE_MATCH, (c) => new InvoiceMatchError(c, RAW)),
    ...perCode("MercuryError", MERCURY, (c) => new MercuryError(c, RAW)),
    ...perCode("AiSettingsError", AI_SETTINGS, (c) => new AiSettingsError(c, RAW)),
    ...perCode("MemberError", MEMBER, (c) => new MemberError(c, RAW)),
    ...perCode("RoleError", ROLE, (c) => new RoleError(c, RAW)),
    ...perCode("SecretStoreError", SECRET_STORE, (c) => new SecretStoreError(c, RAW)),
  ];
}

const CASES = [...shapedCases(), ...copyCases(), ...codedCases()];

/** Core error classes the server doesn't map: they are programming or start-up failures, answered as a plain 500. */
const UNMAPPED = new Set(["DatabaseLockedError", "ImportError", "PdfLimitError"]);
const INTERNAL: ErrorBody = { status: 500, error: { code: "INTERNAL_ERROR", message: "Internal server error" } };

/** A database error `code`, two causes deep. */
const lostRace = (code: string): Error => {
  const driver = Object.assign(new Error("driver"), { code });
  return new Error("outer", { cause: new Error("Failed query", { cause: driver }) });
};

describe("toErrorBody", () => {
  it.each(CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(toErrorBody(c.error)).toEqual(c.body);
  });

  it("a zod failure is 400 VALIDATION_ERROR with its issues", () => {
    const parsed = z.object({ a: z.string() }).safeParse({});
    expect(toErrorBody(parsed.error)).toMatchObject({
      status: 400,
      error: { code: "VALIDATION_ERROR", message: "Invalid request", details: { issues: [{ path: "a" }] } },
    });
  });

  it("a request that can't be read is 400; anything else is a 500 that says nothing more", () => {
    const read = { status: 400, error: { code: "VALIDATION_ERROR", message: "Request body could not be read" } };
    const tooLarge = { status: 413, statusCode: 413, expose: true, type: "entity.too.large" };
    expect(toErrorBody(Object.assign(new Error("too large"), tooLarge))).toEqual(read);
    expect(toErrorBody(Object.assign(new URIError("bad address"), { status: 400 }))).toEqual(read);
    // The status another service answered us with says nothing about the caller's request.
    for (const status of [400, 401, 404, 422, 429]) {
      expect(toErrorBody(Object.assign(new Error("a service refused"), { status }))).toEqual(INTERNAL);
      const typed = { status, statusCode: status, expose: true, type: "authentication_error", code: "ERR_SERVICE" };
      expect(toErrorBody(Object.assign(new Error("a service refused"), typed))).toEqual(INTERNAL);
    }
    expect(toErrorBody(Object.assign(new Error("boom"), { status: 500 }))).toEqual(INTERNAL);
    expect(toErrorBody(new Error("boom"))).toEqual(INTERNAL);
    expect(toErrorBody("boom")).toEqual(INTERNAL);
  });

  it("losing to another writer, however deep the database's code is, is 409 BUSY", () => {
    const busy = { status: 409, error: { code: "BUSY", message: "Someone else is changing these books. Try again." } };
    expect(toErrorBody(lostRace("40P01"))).toEqual(busy);
    expect(toErrorBody(lostRace("55P03"))).toEqual(busy);
    expect(toErrorBody(lostRace("40001"))).toEqual(busy);
    expect(toErrorBody(lostRace("23505"))).toEqual(INTERNAL);
  });

  it("every error class books-core exports is mapped above or is a known 500", () => {
    const exported: Record<string, unknown> = { ...core };
    const classes = Object.entries(exported).filter(
      (entry): entry is [string, new (...args: never[]) => Error] =>
        typeof entry[1] === "function" && entry[1].prototype instanceof Error,
    );
    const mapped = new Set(CASES.map((c) => (c.error as Error).constructor.name));
    for (const [name, cls] of classes) {
      if (UNMAPPED.has(name)) {
        expect(toErrorBody(Object.create(cls.prototype))).toEqual(INTERNAL);
      } else {
        expect(mapped, `${name} has no case in this file`).toContain(name);
      }
    }
    expect(classes.length).toBeGreaterThan(20);
  });
});
