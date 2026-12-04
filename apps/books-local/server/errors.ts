import {
  type AiErrorCode,
  AiSettingsError,
  AiTaskError,
  CardPaymentError,
  type CardPaymentErrorCode,
  CategoryFieldError,
  CloseBlockedError,
  CompanyEditError,
  CompanyNameError,
  DemoError,
  dbConflict,
  EntryValidationError,
  FORBIDDEN_MESSAGE,
  ImportBatchError,
  ImportGateError,
  type InvoiceMatchCode,
  InvoiceMatchError,
  LedgerEditError,
  MemberError,
  type MemberErrorCode,
  MercuryApiError,
  MercuryError,
  type MercuryErrorCode,
  NotFoundError,
  PayeeFieldError,
  ProfileFieldError,
  ReceiptError,
  type ReceiptErrorCode,
  ReconcileError,
  type ReconcileErrorCode,
  RoleError,
  RuleError,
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
import type { ErrorRequestHandler, Request, RequestHandler, Response } from "express";
import { ZodError } from "zod";
import { sendJson } from "./json.ts";

/** An error the route layer raises itself (bad input, unknown company). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Tax ids leave the server only through the reveal route (owner decision O2): a list or download asked to include
 * them is refused, never obeyed.
 */
export function refuseTaxIds(req: Request): void {
  if ("includeTaxIds" in req.query) {
    throw new ApiError(400, "TAX_IDS_NOT_ALLOWED", "Tax IDs are never included; reveal one payee's TIN instead");
  }
}

/** `EntryValidationError` codes that mean "the request is valid but the books say no"; every other code is 422. */
const CONFLICT_CODES = new Set([
  "CLOSED_PERIOD",
  "READ_ONLY_COMPANY",
  "CLOSE_NOT_FORWARD",
  "CLOSE_NOT_BACKWARD",
  "NO_CLOSED_PERIOD",
  "TAXES_FILED",
  "TAXES_FILED_AFTER_CLOSE",
  "MISSING_OPENING_LEDGER",
  // The deposit pays an invoice: unmatch it first (ruling G18).
  "MATCHED_TO_INVOICE",
]);

const MERCURY_STATUS: Record<MercuryErrorCode, number> = {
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

/** What the owner reads when Mercury refused or failed; never Mercury's own text (it may echo what was sent). */
function mercuryApiMessage(e: MercuryApiError): string {
  if (e.code === "UNAUTHORIZED") return UNAUTHORIZED_MESSAGE;
  if (e.code === "FORBIDDEN") return FORBIDDEN_MESSAGE;
  if (e.code === "NETWORK") return UNREACHABLE_MESSAGE;
  if (e.code === "RATE_LIMITED") return "Mercury is busy right now. Try again in a few minutes.";
  return "Mercury couldn't answer right now. Try again later.";
}

/** The AI refused before sending anything (the owner can fix it in Settings): 409 with its own code. */
const AI_REFUSALS = new Set<AiErrorCode>([
  "DISABLED",
  "NO_PROVIDER",
  "UNSUPPORTED_INPUT",
  "NOT_INSTALLED",
  "NOT_SIGNED_IN",
  "KEY_MISSING",
]);

/** An AI run's failure: a refusal is 409; anything the provider did (or failed to do) is 502 `AI_FAILED`. */
function aiTaskBody(e: AiTaskError): ErrorBody {
  if (AI_REFUSALS.has(e.code)) return { status: 409, error: { code: e.code, message: e.message } };
  return { status: 502, error: { code: "AI_FAILED", message: e.message, details: { code: e.code } } };
}

/** The people in a business: a refused change is the members' state (409); someone who isn't there is 404. */
const MEMBER_STATUS: Record<MemberErrorCode, number> = { ALREADY_MEMBER: 409, LAST_OWNER: 409, NOT_FOUND: 404 };

const RECEIPT_STATUS: Record<ReceiptErrorCode, number> = {
  RECEIPT_INVALID: 422,
  RECEIPT_ATTACHED: 409,
  RECEIPT_NOT_MATCHED: 409,
  NO_SUGGESTION: 409,
  ENTRY_IS_SPLIT: 409,
  UNSUPPORTED_FILE: 415,
};

/**
 * Reconciliation: the books' state refuses (409); an account that isn't the company's reconcilable one is 404; a date
 * that isn't a real date, or that no statement period of the account ends on, is 400 (books-core words each case).
 */
const RECONCILE_STATUS: Record<ReconcileErrorCode, number> = {
  NOT_BALANCED: 409,
  NO_STATEMENT: 409,
  STATEMENT_FROM_SOURCE: 409,
  UNKNOWN_ACCOUNT: 404,
  INVALID_DATE: 400,
};

/** Invoice matching: every refusal is the books' state (the invoice, the deposit or Mercury's split), never bad input. */
const INVOICE_MATCH_STATUS: Record<InvoiceMatchCode, number> = {
  INVOICE_NOT_OPEN: 409,
  NOT_A_DEPOSIT: 409,
  DEPOSIT_REVERSED: 409,
  ALREADY_MATCHED: 409,
  AMOUNT_EXCEEDS_REMAINING: 409,
  PARTIAL_NEEDS_POSITIVE_LINES: 409,
  LINE_NEEDS_LEDGER: 409,
  SHARED_DEPOSIT: 409,
};

/** No catalog or no such line is a bad request (422); no tax classification is the profile's state (409). */
const TAX_STATUS: Record<TaxErrorCode, number> = {
  TAX_YEAR_UNSUPPORTED: 422,
  UNKNOWN_TAX_LINE: 422,
  NO_TAX_CLASSIFICATION: 409,
};

/**
 * The card-payment worksheet's refusals, in the owner's words (ruling G21: never the code or an id). A wrong task kind
 * or an account that isn't a card is a bad choice (422); a settled task, a lost bank line or a card row booked where
 * the pair can't net is the books' state (409).
 */
export const CARD_PAYMENT_ERRORS: Record<CardPaymentErrorCode, { status: number; message: string }> = {
  WRONG_TASK_KIND: { status: 422, message: "Only card payments can be recorded on the card payment worksheet." },
  TASK_NOT_OPEN: {
    status: 409,
    message: "This card payment is already done. Reload the worksheet to see where it stands.",
  },
  NOT_A_CARD: {
    status: 422,
    message: "Choose a credit card. That account isn't a card, or has no ledger in your chart of accounts.",
  },
  NO_PAYMENT_LINE: {
    status: 409,
    message: "This payment is no longer linked to its bank transaction. Open it from Cleanup tasks to fix it there.",
  },
  COUNTERPART_BOOKED_ELSEWHERE: {
    status: 409,
    message:
      "The card's own record of this payment is booked to another account, so recording it here would leave a balance behind. Nothing was recorded. The worksheet row says where that card row is booked.",
  },
  CARD_STATEMENTS_ALREADY_BALANCE: {
    status: 409,
    message:
      "This card's Mercury statements already balance on and after that date without this payment, so it was paid to a different card.",
  },
  CARD_STATEMENTS_NOT_LOADED: {
    status: 409,
    message:
      "Sync brings in this card's statements from Mercury. Sync first, so the app can check whether this payment belongs to it.",
  },
};

/**
 * Tag and tag-group refusals, in the owner's words (ruling G21: never a name or id). A taken name, a tag still in use,
 * a group that still has tags and a disabled tag are the books' state (409); a tag that isn't the company's is 422
 * (as the ledger's UNKNOWN_TAG); a name that is empty or too long is bad input (400).
 */
export const TAG_ERRORS: Record<TagErrorCode, { status: number; message: string }> = {
  TAG_EXISTS: { status: 409, message: "That name is already taken. Choose a different name." },
  TAG_IN_USE: {
    status: 409,
    message: "This tag is in use, so it can't be deleted. Clear Enabled to stop offering it instead.",
  },
  TAG_GROUP_NOT_EMPTY: { status: 409, message: "This group still has tags. Delete its tags first." },
  TAG_DISABLED: { status: 409, message: "A disabled tag can't be added. Enable it in Settings first." },
  UNKNOWN_TAG: { status: 422, message: "One of those tags is no longer in your books. Reload and try again." },
  INVALID_NAME: { status: 400, message: "Enter a name of 1 to 60 characters." },
};

/** books-core's READ_ONLY_COMPANY message names the company id; the owner reads this instead (G21). */
export const READ_ONLY_MESSAGE = "The Mercury mirror is read-only. Make changes in your working books.";

/** A ledger refusal: the books' state (409) or bad input (422); READ_ONLY_COMPANY in plain words. */
function entryValidationBody(e: EntryValidationError): ErrorBody {
  const message = e.code === "READ_ONLY_COMPANY" ? READ_ONLY_MESSAGE : e.message;
  return { status: CONFLICT_CODES.has(e.code) ? 409 : 422, error: { code: e.code, message } };
}

export interface ErrorBody {
  status: number;
  error: { code: string; message: string; details?: unknown };
}

/** The `type` body-parser and raw-body give the errors that the caller's request caused. */
const UNREADABLE_TYPES = new Set<unknown>([
  "charset.unsupported",
  "encoding.unsupported",
  "entity.parse.failed",
  "entity.too.large",
  "request.aborted",
  "request.size.invalid",
]);
/** Node's codes for a body that isn't what its `Content-Encoding` says: gzip and deflate, brotli, zstd. */
const BAD_COMPRESSION = /^(?:Z_|ERR__ERROR_|ZSTD_)/;

/**
 * Whether Express couldn't read the request: its body, or an address with a malformed `%`. A 4xx `status` alone says
 * nothing, as errors from other services carry the one that service answered us with.
 */
function isUnreadableRequest(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const { status, type, code } = e as { status?: unknown; type?: unknown; code?: unknown };
  if (e instanceof URIError) return status === 400;
  // body-parser gives a decompression error a status, but no type.
  return UNREADABLE_TYPES.has(type) || (status === 400 && typeof code === "string" && BAD_COMPRESSION.test(code));
}

/** The answer to a request that can't be read. */
export const unreadableRequest = (): ApiError =>
  new ApiError(400, "VALIDATION_ERROR", "Request body could not be read");

/** A core refusal passed through with its own code and words. */
const plain = (status: number, e: { code: string; message: string }): ErrorBody => ({
  status,
  error: { code: e.code, message: e.message },
});

/** A field the owner must fix: the same shape as a zod failure, so the client reads field errors one way. */
const fieldIssue = (path: string, message: string): ErrorBody => ({
  status: 400,
  error: { code: "VALIDATION_ERROR", message, details: { issues: [{ path, message }] } },
});

/** A refusal answered in the server's own words (ruling G21), never core's. */
function copyBody<C extends string>(code: C, table: Record<C, { status: number; message: string }>): ErrorBody {
  const { status, message } = table[code];
  return { status, error: { code, message } };
}

function zodBody(e: ZodError): ErrorBody {
  const issues = e.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  return { status: 400, error: { code: "VALIDATION_ERROR", message: "Invalid request", details: { issues } } };
}

/** One thrown class and how it is answered. */
interface ErrorRule {
  body(e: unknown): ErrorBody | undefined;
}

function on<T>(cls: abstract new (...args: never[]) => T, body: (e: T) => ErrorBody): ErrorRule {
  return { body: (e) => (e instanceof cls ? body(e) : undefined) };
}

/** Every class the server maps, in the order they are tried (none extends another). */
const ERROR_RULES: ErrorRule[] = [
  on(ApiError, (e) => ({ status: e.status, error: { code: e.code, message: e.message, details: e.details } })),
  on(ZodError, zodBody),
  on(ProfileFieldError, (e) => fieldIssue(e.field, e.message)),
  on(SourceAccountFieldError, (e) => fieldIssue(e.field, e.message)),
  on(CategoryFieldError, (e) => fieldIssue(e.field, e.message)),
  on(PayeeFieldError, (e) => fieldIssue(e.field, e.message)),
  on(TaxMoneyFieldError, (e) => fieldIssue(e.field, e.message)),
  on(CompanyNameError, (e) => fieldIssue("name", e.message)),
  on(NotFoundError, (e) => plain(404, e)),
  on(DemoError, (e) => plain(409, e)),
  on(CompanyEditError, (e) => plain(409, e)),
  on(CloseBlockedError, (e) => ({
    status: 409,
    error: { code: e.code, message: e.message, details: { items: e.items } },
  })),
  on(LedgerEditError, (e) => plain(409, e)),
  on(ImportGateError, (e) => ({ status: 409, error: { code: e.code, message: e.message, details: e.details } })),
  on(ImportBatchError, (e) => plain(409, e)),
  on(MemberError, (e) => plain(MEMBER_STATUS[e.code], e)),
  on(RoleError, (e) => plain(403, e)),
  on(RuleError, (e) => plain(422, e)),
  on(TaxError, (e) => plain(TAX_STATUS[e.code], e)),
  on(ReceiptError, (e) => plain(RECEIPT_STATUS[e.code], e)),
  on(ReconcileError, (e) => plain(RECONCILE_STATUS[e.code], e)),
  on(InvoiceMatchError, (e) => plain(INVOICE_MATCH_STATUS[e.code], e)),
  on(CardPaymentError, (e) => copyBody(e.code, CARD_PAYMENT_ERRORS)),
  on(TagError, (e) => copyBody(e.code, TAG_ERRORS)),
  on(MercuryApiError, (e) => ({ status: 502, error: { code: `MERCURY_${e.code}`, message: mercuryApiMessage(e) } })),
  on(MercuryError, (e) => plain(MERCURY_STATUS[e.code], e)),
  on(AiSettingsError, (e) => plain(409, e)),
  on(AiTaskError, aiTaskBody),
  on(SecretStoreError, (e) => plain(e.code === "SECRET_STORE_FAILED" ? 503 : 422, e)),
  on(EntryValidationError, entryValidationBody),
];

/** The work lost to another writer (a deadlock, a lock timeout) and was rolled back, so trying again is safe. */
export const busyError = (): ApiError => new ApiError(409, "BUSY", "Someone else is changing these books. Try again.");

/** Maps anything thrown below the routes to an HTTP status and the `{ error }` payload. */
export function toErrorBody(e: unknown): ErrorBody {
  for (const rule of ERROR_RULES) {
    const body = rule.body(e);
    if (body) return body;
  }
  if (dbConflict(e)) return plain(409, busyError());
  if (isUnreadableRequest(e)) return plain(400, unreadableRequest());
  return { status: 500, error: { code: "INTERNAL_ERROR", message: "Internal server error" } };
}

/** Logs an error the server didn't expect, for this request. A string it returns is the request id to answer with. */
export type LogError = (e: unknown, req?: Request) => string | undefined;

const logToConsole: LogError = (e) => {
  console.error(e);
  return undefined;
};

export const createErrorHandler =
  (logError: LogError = logToConsole): ErrorRequestHandler =>
  (e: unknown, req, res: Response, _next) => {
    const { status, error } = toErrorBody(e);
    const requestId = status === 500 ? logError(e, req) : undefined;
    sendJson(res, { error: requestId === undefined ? error : { ...error, details: { requestId } } }, status);
  };

export const errorHandler = createErrorHandler();

export const notFoundHandler: RequestHandler = (req, res) => {
  sendJson(res, { error: { code: "NOT_FOUND", message: `No route for ${req.method} ${req.path}` } }, 404);
};
