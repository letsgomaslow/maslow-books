// The rule of every route of the local app, as docs/superpowers/plans/2026-12-03-hosted-h2a-route-rules.md gives it: that
// document in code, with the reasons left there. Adding, removing or re-ruling a route changes both.
import type { Role } from "@maslow/books-core";
import type { Express } from "express";
import type { AccessKind } from "../scope.ts";

export type IdKind =
  | "entry"
  | "journalEntry"
  | "ledger"
  | "ledgerCode"
  | "sourceAccount"
  | "batch"
  | "row"
  | "receipt"
  | "file"
  | "rule"
  | "tag"
  | "tagGroup"
  | "task"
  | "payee"
  | "invoice"
  | "application"
  | "bankTransaction"
  | "mercuryAccount"
  | "mercuryTransaction"
  | "customer"
  | "einToken"
  | "member";

/** What a route answers to one id of another business, every other id being the caller's own. */
export interface ForeignCase {
  in: "path" | "query" | "body";
  /** As in the route rules, for example `splits[].ledgerId`. */
  field: string;
  /** `ledgerCode`: for `parentKey`, a sort code only the other business has. */
  kind: IdKind;
  status: number;
  code?: string;
  /** 200 with no rows, or a count of 0. */
  empty?: true;
}

export interface RouteRule {
  rule: Role | AccessKind;
  kind: "read" | "write";
  group: "core" | "files" | "mercury" | "none";
  foreign: ForeignCase[];
}

type Access = RouteRule["rule"];
type Group = RouteRule["group"];

const read = (rule: Access, group: Group, ...foreign: ForeignCase[]): RouteRule => ({
  rule,
  kind: "read",
  group,
  foreign,
});
const write = (rule: Access, group: Group, ...foreign: ForeignCase[]): RouteRule => ({
  rule,
  kind: "write",
  group,
  foreign,
});

/** An id in the path: 404. */
const inPath = (field: string, kind: IdKind, code = "NOT_FOUND"): ForeignCase => ({
  in: "path",
  field,
  kind,
  status: 404,
  code,
});
/** A filter in the query string: 200 with no rows. */
const inQuery = (field: string, kind: IdKind): ForeignCase => ({ in: "query", field, kind, status: 200, empty: true });
/** An id in the body: 404 unless the route says otherwise. */
const inBody = (field: string, kind: IdKind, status = 404, code = "NOT_FOUND"): ForeignCase => ({
  in: "body",
  field,
  kind,
  status,
  code,
});
const unknownLedger = (field: string): ForeignCase => inBody(field, "ledger", 422, "UNKNOWN_LEDGER");
const unknownTag = (field: string): ForeignCase => inBody(field, "tag", 422, "UNKNOWN_TAG");

export const ROUTE_RULES: Record<string, RouteRule> = {
  // Businesses
  "GET /api/companies": read("signedIn", "core"),
  "POST /api/companies": write("approvedCreator", "core"),
  "POST /api/companies/demo": write("localOnly", "none"),
  "PUT /api/companies/:companyId/name": write("owner", "core"),
  "POST /api/companies/:companyId/onboarding/complete": write("owner", "core"),

  // Transactions, entries, journal
  "GET /api/companies/:companyId/transactions": read(
    "viewer",
    "core",
    inQuery("ledgerId", "ledger"),
    inQuery("sourceAccountId", "sourceAccount"),
    inQuery("batchId", "batch"),
    inQuery("tags[]", "tag"),
  ),
  "GET /api/companies/:companyId/line-entries": read("viewer", "core", {
    in: "query",
    field: "ledgerId",
    kind: "ledger",
    status: 404,
    code: "NOT_FOUND",
  }),
  "GET /api/companies/:companyId/entries/:entryId": read("viewer", "core", inPath("entryId", "entry")),
  "PUT /api/companies/:companyId/entries/:entryId/categorization": write(
    "bookkeeper",
    "core",
    inPath("entryId", "entry"),
    unknownLedger("splits[].ledgerId"),
    unknownTag("splits[].tagIds[]"),
  ),
  "POST /api/companies/:companyId/entries/:entryId/categorization/restore": write(
    "bookkeeper",
    "core",
    inPath("entryId", "entry"),
    { in: "body", field: "entryId", kind: "entry", status: 204 },
    unknownLedger("splits[].ledgerId"),
    unknownTag("splits[].tagIds[]"),
  ),
  "POST /api/companies/:companyId/entries/categorize": write(
    "bookkeeper",
    "core",
    inBody("entryIds[]", "entry"),
    unknownLedger("ledgerId"),
  ),
  "POST /api/companies/:companyId/entries/categorize/undo": write(
    "bookkeeper",
    "core",
    inBody("prior[].entryId", "entry"),
    unknownLedger("prior[].splits[].ledgerId"),
    unknownTag("prior[].splits[].tagIds[]"),
    inBody("ruleId", "rule"),
  ),
  "POST /api/companies/:companyId/entries/review": write("bookkeeper", "core", inBody("entryIds[]", "entry")),
  "GET /api/companies/:companyId/journal-entries": read("viewer", "core"),
  "POST /api/companies/:companyId/journal-entries": write("bookkeeper", "core", unknownLedger("lines[].ledgerId")),
  "PUT /api/companies/:companyId/journal-entries/:id": write(
    "bookkeeper",
    "core",
    inPath("id", "journalEntry"),
    unknownLedger("lines[].ledgerId"),
    unknownTag("lines[].tagIds[]"),
  ),
  "DELETE /api/companies/:companyId/journal-entries/:id": write("bookkeeper", "core", inPath("id", "journalEntry")),
  "POST /api/companies/:companyId/corrections": write(
    "accountant",
    "core",
    inBody("correctsEntryId", "entry"),
    unknownLedger("lines[].ledgerId"),
  ),

  // Categories and reports
  "GET /api/companies/:companyId/ledgers": read("viewer", "core"),
  "POST /api/companies/:companyId/ledgers": write(
    "bookkeeper",
    "core",
    inBody("parentKey", "ledgerCode", 422, "UNKNOWN_LEDGER"),
  ),
  "PUT /api/companies/:companyId/ledgers/:id": write(
    "bookkeeper",
    "core",
    inPath("id", "ledger"),
    inBody("parentKey", "ledgerCode", 422, "UNKNOWN_LEDGER"),
  ),
  "POST /api/companies/:companyId/ledgers/:id/archive": write("bookkeeper", "core", inPath("id", "ledger")),
  "GET /api/companies/:companyId/reports/balance-sheet": read("viewer", "core"),
  "GET /api/companies/:companyId/reports/profit-and-loss": read("viewer", "core"),
  "GET /api/companies/:companyId/reports/cash-flow": read("viewer", "core"),
  "GET /api/companies/:companyId/reports/trial-balance": read("viewer", "core"),
  "GET /api/companies/:companyId/reports/prior-period-corrections": read("viewer", "core"),
  "GET /api/companies/:companyId/reports/prior-period-corrections.csv": read("viewer", "core"),
  "GET /api/companies/:companyId/dashboard": read("viewer", "core"),

  // Home, tasks, card payments, closing
  "GET /api/companies/:companyId/needs-you": read("viewer", "core"),
  "GET /api/companies/:companyId/tasks": read("viewer", "core"),
  "POST /api/companies/:companyId/tasks/refresh": write("bookkeeper", "core"),
  "PATCH /api/companies/:companyId/tasks/:id": write("bookkeeper", "core", inPath("id", "task")),
  "GET /api/companies/:companyId/card-payments": read("viewer", "core"),
  "GET /api/companies/:companyId/card-payments.csv": read("viewer", "core"),
  "POST /api/companies/:companyId/card-payments/preview": read(
    "bookkeeper",
    "core",
    inBody("taskIds[]", "task"),
    inBody("cardSourceAccountId", "sourceAccount"),
  ),
  "POST /api/companies/:companyId/card-payments/paid": write(
    "bookkeeper",
    "core",
    inBody("taskIds[]", "task"),
    inBody("cardSourceAccountId", "sourceAccount"),
  ),
  "GET /api/companies/:companyId/close/checklist": read("viewer", "core"),
  "POST /api/companies/:companyId/close": write("accountant", "core"),
  "POST /api/companies/:companyId/close/reopen": write("accountant", "core"),
  "PUT /api/companies/:companyId/taxes-filed-through": write("owner", "core"),

  // Invoices
  "GET /api/companies/:companyId/invoices": read("viewer", "core", inQuery("customerId", "customer")),
  "GET /api/companies/:companyId/invoices/unmatched-deposits": read("viewer", "core"),
  "GET /api/companies/:companyId/invoices/:invoiceId": read("viewer", "core", inPath("invoiceId", "invoice")),
  "GET /api/companies/:companyId/invoices/:invoiceId/suggestions": read(
    "viewer",
    "core",
    inPath("invoiceId", "invoice"),
  ),
  "GET /api/companies/:companyId/invoices/:invoiceId/match-preview": read(
    "viewer",
    "core",
    inPath("invoiceId", "invoice"),
    { in: "query", field: "bankTransactionId", kind: "bankTransaction", status: 404, code: "NOT_FOUND" },
  ),
  "POST /api/companies/:companyId/invoices/:invoiceId/payments": write(
    "bookkeeper",
    "core",
    inPath("invoiceId", "invoice"),
    inBody("bankTransactionId", "bankTransaction"),
    unknownLedger("ledgerForUnmapped"),
  ),
  "DELETE /api/companies/:companyId/invoices/:invoiceId/payments/:applicationId": write(
    "bookkeeper",
    "core",
    inPath("invoiceId", "invoice"),
    inPath("applicationId", "application"),
  ),
  "POST /api/companies/:companyId/invoices/sync": write("bookkeeper", "mercury"),

  // Tags and rules
  "GET /api/companies/:companyId/tags": read("viewer", "core"),
  "POST /api/companies/:companyId/tag-groups": write("bookkeeper", "core"),
  "PATCH /api/companies/:companyId/tag-groups/:groupId": write("bookkeeper", "core", inPath("groupId", "tagGroup")),
  "DELETE /api/companies/:companyId/tag-groups/:groupId": write("bookkeeper", "core", inPath("groupId", "tagGroup")),
  "POST /api/companies/:companyId/tags": write("bookkeeper", "core", inBody("groupId", "tagGroup")),
  "PATCH /api/companies/:companyId/tags/:tagId": write(
    "bookkeeper",
    "core",
    inPath("tagId", "tag"),
    inBody("groupId", "tagGroup"),
  ),
  "DELETE /api/companies/:companyId/tags/:tagId": write("bookkeeper", "core", inPath("tagId", "tag")),
  "POST /api/companies/:companyId/entries/tags": write(
    "bookkeeper",
    "core",
    inBody("entryIds[]", "entry"),
    unknownTag("add[]"),
    unknownTag("remove[]"),
  ),
  "GET /api/companies/:companyId/rules": read("viewer", "core"),
  "POST /api/companies/:companyId/rules": write(
    "bookkeeper",
    "core",
    unknownLedger("ledgerId"),
    inBody("match.sourceAccountId", "sourceAccount"),
  ),
  "POST /api/companies/:companyId/rules/reorder": write("bookkeeper", "core", inBody("ids[]", "rule")),
  "POST /api/companies/:companyId/rules/preview": read("bookkeeper", "core", {
    in: "body",
    field: "match.sourceAccountId",
    kind: "sourceAccount",
    status: 200,
    empty: true,
  }),
  "PUT /api/companies/:companyId/rules/:id": write(
    "bookkeeper",
    "core",
    inPath("id", "rule"),
    unknownLedger("ledgerId"),
    inBody("match.sourceAccountId", "sourceAccount"),
  ),
  "DELETE /api/companies/:companyId/rules/:id": write("bookkeeper", "core", inPath("id", "rule")),
  "POST /api/companies/:companyId/rules/:id/apply": write("bookkeeper", "core", inPath("id", "rule")),
  "GET /api/companies/:companyId/entries/:entryId/rule-suggestion": read("viewer", "core", inPath("entryId", "entry")),

  // Business details and accounts
  "GET /api/companies/:companyId/business-profile": read("viewer", "core"),
  "PUT /api/companies/:companyId/business-profile": write("accountant", "core"),
  "GET /api/companies/:companyId/books-start-date": read("viewer", "core"),
  "PUT /api/companies/:companyId/books-start-date": write("owner", "core"),
  "GET /api/companies/:companyId/source-accounts": read("viewer", "core"),
  "POST /api/companies/:companyId/source-accounts": write("bookkeeper", "core"),
  "PUT /api/companies/:companyId/source-accounts/:id": write("bookkeeper", "core", inPath("id", "sourceAccount")),
  "GET /api/companies/:companyId/source-accounts/:id/starting-balance-fix": read(
    "viewer",
    "core",
    inPath("id", "sourceAccount", "UNKNOWN_ACCOUNT"),
  ),

  // Taxes and payees
  "GET /api/companies/:companyId/tax/catalog": read("viewer", "core"),
  "GET /api/companies/:companyId/tax/mapping": read("viewer", "core"),
  "PUT /api/companies/:companyId/tax/mapping": write("accountant", "core", inBody("ledgerId", "ledger")),
  "GET /api/companies/:companyId/tax/summary": read("viewer", "core"),
  "GET /api/companies/:companyId/tax/summary.csv": read("viewer", "core"),
  "GET /api/companies/:companyId/tax/year-end": read("viewer", "core"),
  "GET /api/companies/:companyId/tax/estimated": read("viewer", "core"),
  "GET /api/companies/:companyId/tax/money": read("viewer", "core"),
  "GET /api/companies/:companyId/tax/money/settings": read("viewer", "core"),
  "PUT /api/companies/:companyId/tax/money/settings": write(
    "accountant",
    "core",
    inBody("taxAccountId", "sourceAccount", 400, "VALIDATION_ERROR"),
  ),
  "PUT /api/companies/:companyId/tax/money/paid": write("accountant", "core"),
  "GET /api/companies/:companyId/payees": read("viewer", "core"),
  "GET /api/companies/:companyId/payees/candidates": read("viewer", "core"),
  "POST /api/companies/:companyId/payees": write("bookkeeper", "core"),
  "PUT /api/companies/:companyId/payees/:id": write("bookkeeper", "core", inPath("id", "payee")),
  "POST /api/companies/:companyId/payees/:id/reveal-tin": write("accountant", "core", inPath("id", "payee")),
  "GET /api/companies/:companyId/contractors": read("viewer", "core"),

  // Reconciliation
  "GET /api/companies/:companyId/reconciliation/accounts": read("viewer", "core"),
  "GET /api/companies/:companyId/reconciliation/:sourceAccountId": read(
    "viewer",
    "core",
    inPath("sourceAccountId", "sourceAccount", "UNKNOWN_ACCOUNT"),
  ),
  "GET /api/companies/:companyId/reconciliation/:sourceAccountId/register": read(
    "viewer",
    "core",
    inPath("sourceAccountId", "sourceAccount", "UNKNOWN_ACCOUNT"),
  ),
  "GET /api/companies/:companyId/reconciliation/:sourceAccountId/differences": read(
    "viewer",
    "core",
    inPath("sourceAccountId", "sourceAccount", "UNKNOWN_ACCOUNT"),
  ),
  "PUT /api/companies/:companyId/reconciliation/:sourceAccountId/statement": write(
    "bookkeeper",
    "core",
    inPath("sourceAccountId", "sourceAccount", "UNKNOWN_ACCOUNT"),
  ),
  "POST /api/companies/:companyId/reconciliation/:sourceAccountId/reconciled": write(
    "bookkeeper",
    "core",
    inPath("sourceAccountId", "sourceAccount", "UNKNOWN_ACCOUNT"),
  ),
  "DELETE /api/companies/:companyId/reconciliation/:sourceAccountId/reconciled": write(
    "bookkeeper",
    "core",
    inPath("sourceAccountId", "sourceAccount", "UNKNOWN_ACCOUNT"),
  ),

  // Statement imports
  "POST /api/companies/:companyId/imports": write("bookkeeper", "files", {
    in: "query",
    field: "sourceAccountId",
    kind: "sourceAccount",
    status: 404,
    code: "NOT_FOUND",
  }),
  "GET /api/companies/:companyId/imports": read("viewer", "core", inQuery("sourceAccountId", "sourceAccount")),
  "GET /api/companies/:companyId/imports/:batchId": read("viewer", "files", inPath("batchId", "batch")),
  "GET /api/companies/:companyId/imports/:batchId/csv-preview": read("viewer", "files", inPath("batchId", "batch")),
  "PUT /api/companies/:companyId/imports/:batchId/mapping": write("bookkeeper", "files", inPath("batchId", "batch")),
  "PUT /api/companies/:companyId/imports/:batchId/balances": write("bookkeeper", "files", inPath("batchId", "batch")),
  "POST /api/companies/:companyId/imports/:batchId/acknowledge": write(
    "bookkeeper",
    "files",
    inPath("batchId", "batch"),
  ),
  "POST /api/companies/:companyId/imports/:batchId/rows": write("bookkeeper", "files", inPath("batchId", "batch")),
  "PATCH /api/companies/:companyId/imports/:batchId/rows/:rowId": write(
    "bookkeeper",
    "files",
    inPath("batchId", "batch"),
    inPath("rowId", "row"),
    unknownLedger("ledgerId"),
  ),
  "PUT /api/companies/:companyId/imports/:batchId/rows/:rowId/transfer": write(
    "bookkeeper",
    "files",
    inPath("batchId", "batch"),
    inPath("rowId", "row"),
    inBody("counterpartId", "bankTransaction", 409, "NOT_A_TRANSFER_CANDIDATE"),
  ),
  "POST /api/companies/:companyId/imports/:batchId/groups": write(
    "bookkeeper",
    "files",
    inPath("batchId", "batch"),
    unknownLedger("ledgerId"),
  ),
  "POST /api/companies/:companyId/imports/:batchId/held/:rowId/dismiss": write(
    "bookkeeper",
    "files",
    inPath("batchId", "batch"),
    inPath("rowId", "row"),
  ),
  "POST /api/companies/:companyId/imports/:batchId/held/:rowId/correction": write(
    "accountant",
    "files",
    inPath("batchId", "batch"),
    inPath("rowId", "row"),
    unknownLedger("ledgerId"),
  ),
  "POST /api/companies/:companyId/imports/:batchId/read-with-ai": write(
    "bookkeeper",
    "files",
    inPath("batchId", "batch"),
  ),
  "POST /api/companies/:companyId/imports/:batchId/suggest-categories": write(
    "bookkeeper",
    "files",
    inPath("batchId", "batch"),
  ),
  "POST /api/companies/:companyId/imports/:batchId/post": write("bookkeeper", "files", inPath("batchId", "batch")),
  "POST /api/companies/:companyId/imports/:batchId/discard": write("bookkeeper", "files", inPath("batchId", "batch")),
  "POST /api/companies/:companyId/imports/:batchId/undo": write("bookkeeper", "files", inPath("batchId", "batch")),

  // Receipts, files, CPA package
  "POST /api/companies/:companyId/receipts": write("bookkeeper", "files"),
  "GET /api/companies/:companyId/receipts": read("viewer", "core"),
  "GET /api/companies/:companyId/receipts/:id": read("viewer", "files", inPath("id", "receipt")),
  "PUT /api/companies/:companyId/receipts/:id": write("bookkeeper", "files", inPath("id", "receipt")),
  "POST /api/companies/:companyId/receipts/:id/extract": write("bookkeeper", "files", inPath("id", "receipt")),
  "POST /api/companies/:companyId/receipts/:id/attach": write(
    "bookkeeper",
    "files",
    inPath("id", "receipt"),
    inBody("entryId", "entry"),
  ),
  "POST /api/companies/:companyId/receipts/:id/detach": write("bookkeeper", "files", inPath("id", "receipt")),
  "POST /api/companies/:companyId/receipts/:id/apply-category": write("bookkeeper", "files", inPath("id", "receipt")),
  "POST /api/companies/:companyId/receipts/:id/dismiss": write("bookkeeper", "files", inPath("id", "receipt")),
  "GET /api/companies/:companyId/files/:fileId": read("viewer", "files", inPath("fileId", "file")),
  "GET /api/companies/:companyId/cpa-package": read("viewer", "files"),

  // Mercury
  "GET /api/companies/:companyId/mercury/connection": read("viewer", "core"),
  "GET /api/companies/:companyId/mercury/accounts": read("viewer", "core"),
  "GET /api/companies/:companyId/mercury/sync/status": read("viewer", "core"),
  "PUT /api/companies/:companyId/mercury/token": write("owner", "mercury"),
  "DELETE /api/companies/:companyId/mercury/token": write("owner", "mercury"),
  "POST /api/companies/:companyId/mercury/connection/test": write("owner", "mercury"),
  "GET /api/companies/:companyId/mercury/profile-suggestion": read("owner", "mercury"),
  "POST /api/companies/:companyId/mercury/profile-suggestion/apply": write(
    "owner",
    "mercury",
    inBody("einToken", "einToken", 409, "EIN_TOKEN_EXPIRED"),
  ),
  "POST /api/companies/:companyId/mercury/accounts/refresh": write("owner", "mercury"),
  "PUT /api/companies/:companyId/mercury/accounts/:mercuryAccountId/mapping": write(
    "owner",
    "mercury",
    inPath("mercuryAccountId", "mercuryAccount", "UNKNOWN_MERCURY_ACCOUNT"),
    inBody("sourceAccountId", "sourceAccount"),
  ),
  "POST /api/companies/:companyId/mercury/accounts/:mercuryAccountId/detect-sign": write(
    "owner",
    "mercury",
    inPath("mercuryAccountId", "mercuryAccount", "UNKNOWN_MERCURY_ACCOUNT"),
  ),
  "POST /api/companies/:companyId/mercury/sync": write("bookkeeper", "mercury"),
  "POST /api/companies/:companyId/mercury/changes/:mercuryId/apply": write("bookkeeper", "mercury", {
    in: "path",
    field: "mercuryId",
    kind: "mercuryTransaction",
    status: 409,
    code: "NO_MERCURY_CHANGE",
  }),
  "POST /api/companies/:companyId/mercury/statements/load": write("bookkeeper", "mercury"),
  "GET /api/companies/:companyId/entries/:entryId/mercury-attachments": read(
    "viewer",
    "mercury",
    inPath("entryId", "entry"),
  ),
  "POST /api/companies/:companyId/mercury/token/import-env": write("localOnly", "none"),
  "GET /api/companies/:companyId/mercury/comparison": read("localOnly", "none"),
  "POST /api/companies/:companyId/mercury/comparison/:entryId/use-mercury": write(
    "localOnly",
    "none",
    inPath("entryId", "entry"),
  ),
  "POST /api/companies/:companyId/mercury/comparison/:entryId/keep-ours": write("localOnly", "none", {
    in: "path",
    field: "entryId",
    kind: "entry",
    status: 200,
  }),
  "POST /api/companies/:companyId/mercury/books-pull": write("localOnly", "none"),

  // AI settings and this Mac
  "GET /api/ai/providers": read("localOnly", "none"),
  "GET /api/ai/settings": read("localOnly", "none"),
  "PUT /api/ai/settings": write("localOnly", "none"),
  "PUT /api/ai/providers/:id/key": write("localOnly", "none"),
  "DELETE /api/ai/providers/:id/key": write("localOnly", "none"),
  // Its body's `companyId` names the business itself, so it has no case here (the gate never mounts it).
  "POST /api/ai/providers/:id/test": write("localOnly", "none"),
  "POST /api/ai/providers/:id/check": read("localOnly", "none"),
  "GET /api/ai/usage": read("localOnly", "none"),
  "GET /api/data-location": read("localOnly", "none"),
  "POST /api/data-location/reveal": read("localOnly", "none"),
};

interface Layer {
  handle: unknown;
  rawPath?: unknown;
  route?: { stack: { method?: string; handle: unknown }[] };
}

const stackOf = (handler: unknown): Layer[] | undefined =>
  typeof handler === "function" && "stack" in handler ? (handler.stack as Layer[]) : undefined;

/** The path a route or router was mounted at. Express has no public way to ask, so a change there must fail loudly. */
function pathOf(layer: Layer): string {
  if (typeof layer.rawPath !== "string") throw new Error("An Express layer has no rawPath string: fix walkRoutes");
  return layer.rawPath === "/" ? "" : layer.rawPath;
}

/**
 * A `router.param` handler runs before a route's marker and could answer by itself, so none is allowed. Express keeps
 * them on the router, with no public way to ask.
 */
function refuseParamHandlers(router: object, at: string): void {
  if (!("params" in router) || typeof router.params !== "object" || router.params === null) {
    throw new Error("An Express router has no params object: fix walkRoutes");
  }
  const names = Object.keys(router.params);
  if (names.length > 0) throw new Error(`router.param("${names[0]}") under "${at}" would run before a route's marker`);
}

interface Walked {
  /** One per method, with the handler that runs first for it (`router.all` has no method: key "ALL …"). */
  routes: { key: string; first: unknown }[];
  /** Every other handler, in order: `<where it was mounted> <its function's name>`. */
  middleware: string[];
}

function walk(router: object, prefix: string): Walked {
  refuseParamHandlers(router, prefix);
  const walked: Walked = { routes: [], middleware: [] };
  for (const layer of stackOf(router) ?? []) {
    const path = prefix + pathOf(layer);
    if (layer.route) {
      const first = new Map<string, unknown>();
      for (const { method = "all", handle } of layer.route.stack) {
        if (!first.has(method)) first.set(method, handle);
      }
      walked.routes.push(
        ...[...first].map(([method, handle]) => ({ key: `${method.toUpperCase()} ${path}`, first: handle })),
      );
    } else if (stackOf(layer.handle)) {
      const inner = walk(layer.handle as object, path);
      walked.routes.push(...inner.routes);
      walked.middleware.push(...inner.middleware);
    } else {
      walked.middleware.push(`${path || "/"} ${(layer.handle as { name?: string }).name || "(unnamed)"}`);
    }
  }
  return walked;
}

/** Every route the app serves, with its first handler: the marker, or the test fails. */
export const walkRoutes = (app: Express): Walked["routes"] => walk(app.router, "").routes;

/**
 * Every handler that isn't a route's. One of these answers without a rule (`app.use("/api/…", handler)`), so each app's
 * test lists the ones it may have: a new one fails it.
 */
export const walkMiddleware = (app: Express): string[] => walk(app.router, "").middleware;
