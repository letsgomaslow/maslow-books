// A valid request for every route of a business: what the gate's suites send, as whoever they like, with A's ids or with
// one of B's in place of one of A's. A route whose path, query and body need nothing has no entry. One that needs
// something and has no entry fails, as does an entry no route has.
import { type BooksDb, schema } from "@maslow/books-core";
import {
  type ForeignCase,
  type IdKind,
  ROUTE_RULES,
  type RouteRule,
} from "@maslow/books-local/server/test/route-rules.ts";
import { eq } from "drizzle-orm";
import { HOSTED_ROUTE_RULES } from "../route-rules.ts";
import { CSV_MAPPING, type Ids, MARKED_END, MATCHING_END, type More, NEW, TAX_LINE } from "./seed.ts";

export const RULES: Record<string, RouteRule> = { ...ROUTE_RULES, ...HOSTED_ROUTE_RULES };

const SCOPE = "/api/companies/:companyId";
const isScoped = (key: string): boolean => key.split(" ")[1]?.startsWith(`${SCOPE}/`) ?? false;

/** Every route of a business that the hosted app can mount, from both tables. */
export const SCOPED = Object.keys(RULES).filter((key) => isScoped(key) && RULES[key]?.rule !== "localOnly");

export function ruleOf(key: string): RouteRule {
  const rule = RULES[key];
  if (!rule) throw new Error(`${key} has no rule: add it to the route rules`);
  return rule;
}

interface Case {
  /** Instead of the seed's usual id of a kind, one in the state the route needs. */
  use?: (m: More) => Partial<Record<IdKind, string>>;
  query?: (i: Ids) => Record<string, string>;
  body?: (i: Ids) => unknown;
  headers?: Record<string, string>;
  /** What the books need first, so that a write has something to do. */
  before?: (db: BooksDb, i: Ids) => Promise<unknown>;
}

const YEAR = { start: "2026-01-01", end: "2026-12-31" };
const RANGE = { from: YEAR.start, to: YEAR.end };
const report = { query: () => ({ ...YEAR, period: "monthly" }) };
const taxYear = { query: () => ({ year: "2026" }) };
const taxForm = { query: () => ({ form: "s_corp_1120s", year: "2026" }) };
const end = (date: string): Case => ({ query: () => ({ end: date }) });
const nothing: Case = { body: () => ({}) };

const held: Case["use"] = (m) => ({ batch: m.heldBatch, row: m.heldRow });
const attached: Case["use"] = (m) => ({ receipt: m.attachedReceipt });

/** `entry` is 10.37 out of the bank: split in two, the second part with the tags. */
const splits = (i: Ids) => [
  { ledgerId: i.more.otherLedger, amountCents: "1000", tagIds: [i.more.usedTag] },
  { ledgerId: i.ledger, amountCents: "37", tagIds: [i.more.usedTag, i.tag] },
];
const snapshot = (i: Ids) => ({ entryId: i.entry, splits: splits(i), method: "user", reviewStatus: "reviewed" });

const lines = (i: Ids) => [
  { ledgerId: i.more.otherLedger, amountCents: "2500" },
  { ledgerId: i.ledger, amountCents: "-2500" },
];
const manualEntry = (i: Ids) => ({ date: "2026-06-06", description: "Moved between categories", lines: lines(i) });

const rule = (i: Ids) => ({
  name: "Hardware",
  match: { descriptionContains: ["Old Mill"], sourceAccountId: i.sourceAccount },
  ledgerId: i.ledger,
});
const cardPaid = (i: Ids) => ({ taskIds: [i.task], cardSourceAccountId: i.sourceAccount });
const card: Case["use"] = (m) => ({ sourceAccount: m.card });
const payee = { name: NEW.payee, is1099: false, aliasKeys: [NEW.alias] };

/** By method and path below the business. */
const CASES: Record<string, Case> = {
  "PUT /name": { body: () => ({ name: "Renamed" }) },
  "POST /onboarding/complete": nothing,
  "GET /transactions": {
    use: (m) => ({ batch: m.postedBatch, tag: m.usedTag }),
    query: (i) => ({ ledgerId: i.ledger, sourceAccountId: i.sourceAccount, batchId: i.batch, tags: i.tag }),
  },
  "GET /line-entries": { query: (i) => ({ ...RANGE, ledgerId: i.ledger }) },
  "PUT /entries/:entryId/categorization": { body: (i) => ({ splits: splits(i) }) },
  "POST /entries/:entryId/categorization/restore": { body: snapshot },
  "POST /entries/categorize": { body: (i) => ({ entryIds: [i.entry], ledgerId: i.ledger, makeRule: true }) },
  "POST /entries/categorize/undo": { body: (i) => ({ prior: [snapshot(i)], ruleId: i.rule }) },
  "POST /entries/review": { body: (i) => ({ entryIds: [i.journalEntry, i.entry], status: "reviewed" }) },
  "POST /journal-entries": { body: manualEntry },
  "PUT /journal-entries/:id": {
    body: (i) => ({ ...manualEntry(i), lines: lines(i).map((l) => ({ ...l, tagIds: [i.tag] })) }),
  },
  "POST /corrections": {
    use: (m) => ({ entry: m.lockedEntry }),
    body: (i) => ({ correctsEntryId: i.entry, note: "Wrong category", lines: lines(i) }),
  },
  "POST /ledgers": {
    body: (i) => ({
      sortCode: NEW.ledgerCode,
      name: "New",
      type: "expense",
      subType: "operatingExpenses",
      normalSide: "debit",
      parentKey: i.ledgerCode,
    }),
  },
  "POST /ledgers/:id/archive": { use: (m) => ({ ledger: m.otherLedger }) },
  "PUT /ledgers/:id": {
    use: (m) => ({ ledger: m.otherLedger }),
    body: (i) => ({ name: "Renamed", parentKey: i.ledgerCode }),
  },
  "GET /reports/balance-sheet": report,
  "GET /reports/profit-and-loss": report,
  "GET /reports/cash-flow": report,
  "GET /reports/trial-balance": { query: () => ({ asOf: YEAR.end }) },
  "GET /dashboard": { query: () => RANGE },
  // Any other write looks for tasks too, so without this there are none to find.
  "POST /tasks/refresh": {
    before: (db, i) => db.delete(schema.tasks).where(eq(schema.tasks.companyId, i.more.company)),
    body: () => ({}),
  },
  "PATCH /tasks/:id": { body: () => ({ status: "dismissed" }) },
  "POST /card-payments/preview": { use: card, body: cardPaid },
  "POST /card-payments/paid": { use: card, body: cardPaid },
  "GET /close/checklist": { query: () => ({ date: "2026-01-31" }) },
  "POST /close": { body: () => ({ date: "2026-01-31" }) },
  "POST /close/reopen": { body: () => ({ date: "2025-11-30" }) },
  "PUT /taxes-filed-through": { body: () => ({ date: "2025-12-31" }) },
  "GET /invoices": { query: (i) => ({ customerId: i.customer }) },
  "GET /invoices/:invoiceId/match-preview": { query: (i) => ({ bankTransactionId: i.bankTransaction }) },
  "POST /invoices/:invoiceId/payments": {
    body: (i) => ({ bankTransactionId: i.bankTransaction, ledgerForUnmapped: i.ledger }),
  },
  "DELETE /invoices/:invoiceId/payments/:applicationId": { use: (m) => ({ invoice: m.paidInvoice }) },
  "POST /invoices/sync": nothing,
  "POST /tag-groups": { body: () => ({ name: NEW.tagGroup }) },
  "PATCH /tag-groups/:groupId": { body: () => ({ name: NEW.tagGroup }) },
  "POST /tags": { body: (i) => ({ name: NEW.tag, groupId: i.tagGroup }) },
  "PATCH /tags/:tagId": { body: (i) => ({ name: NEW.tag, groupId: i.tagGroup }) },
  "POST /entries/tags": {
    body: (i) => ({ entryIds: [i.journalEntry, i.entry], add: [i.tag], remove: [i.more.usedTag] }),
  },
  "POST /rules": { body: rule },
  "POST /rules/reorder": { body: (i) => ({ ids: [i.more.otherRule, i.rule] }) },
  "POST /rules/preview": { body: (i) => ({ match: rule(i).match }) },
  "PUT /rules/:id": { body: rule },
  "POST /rules/:id/apply": nothing,
  "PUT /business-profile": { body: () => ({ taxClassification: "partnership_1065" }) },
  "PUT /books-start-date": { body: () => ({ date: "2025-01-01" }) },
  "GET /source-accounts/:id/starting-balance-fix": { use: (m) => ({ sourceAccount: m.gapAccount }) },
  "POST /source-accounts": { body: () => ({ name: "New account", kind: "checking" }) },
  "PUT /source-accounts/:id": { body: () => ({ name: "Renamed" }) },
  "GET /tax/catalog": taxForm,
  "GET /tax/mapping": taxForm,
  "PUT /tax/mapping": {
    body: (i) => ({ ledgerId: i.ledger, form: "s_corp_1120s", taxYear: 2026, lineKey: TAX_LINE }),
  },
  "GET /tax/summary": taxYear,
  "GET /tax/summary.csv": taxYear,
  "GET /tax/year-end": taxYear,
  "PUT /tax/money/settings": {
    body: (i) => ({
      taxYear: 2026,
      taxAccountId: i.sourceAccount,
      rateBasisPoints: 3_000,
      amounts: [
        { installment: 1, amountCents: null },
        { installment: 2, amountCents: "7000" },
      ],
    }),
  },
  // Both businesses have this mark.
  "PUT /tax/money/paid": { body: () => ({ taxYear: 2026, installment: 1, paidOn: null }) },
  "GET /payees/candidates": taxYear,
  "POST /payees": { body: () => payee },
  "PUT /payees/:id": { body: () => payee },
  "POST /payees/:id/reveal-tin": nothing,
  "GET /contractors": taxYear,
  "GET /reconciliation/:sourceAccountId": taxYear,
  "GET /reconciliation/:sourceAccountId/register": end(MATCHING_END),
  "GET /reconciliation/:sourceAccountId/differences": end(MATCHING_END),
  "PUT /reconciliation/:sourceAccountId/statement": { body: () => ({ endDate: "2026-08-31", endingCents: "100" }) },
  "POST /reconciliation/:sourceAccountId/reconciled": { body: () => ({ endDate: MATCHING_END }) },
  "DELETE /reconciliation/:sourceAccountId/reconciled": end(MARKED_END),
  "POST /imports": {
    query: (i) => ({ sourceAccountId: i.sourceAccount, kind: "bank" }),
    body: () => NEW.statement,
    headers: { "content-type": "text/csv", "x-file-name": "august.csv" },
  },
  "GET /imports": { query: (i) => ({ sourceAccountId: i.sourceAccount }) },
  "PUT /imports/:batchId/mapping": { body: () => ({ mapping: CSV_MAPPING, saveProfile: true }) },
  "PUT /imports/:batchId/balances": { body: () => ({ endingCents: "100" }) },
  "POST /imports/:batchId/acknowledge": nothing,
  "POST /imports/:batchId/rows": {
    body: () => ({ date: "2026-05-20", description: "Added row", amountCents: "-100" }),
  },
  "PATCH /imports/:batchId/rows/:rowId": { body: (i) => ({ ledgerId: i.ledger }) },
  "PUT /imports/:batchId/rows/:rowId/transfer": {
    use: (m) => ({ bankTransaction: m.transferSide }),
    body: (i) => ({ counterpartId: i.bankTransaction }),
  },
  "POST /imports/:batchId/groups": {
    body: (i) => ({ payeeKey: i.more.payeeKey, ledgerId: i.ledger, saveRule: true }),
  },
  "POST /imports/:batchId/held/:rowId/dismiss": { use: held },
  "POST /imports/:batchId/held/:rowId/correction": {
    use: held,
    body: (i) => ({ ledgerId: i.ledger, note: "Left out of 2025" }),
  },
  "POST /imports/:batchId/read-with-ai": { use: (m) => ({ batch: m.pdfBatch }) },
  "POST /imports/:batchId/suggest-categories": nothing,
  "POST /imports/:batchId/post": nothing,
  "POST /imports/:batchId/discard": nothing,
  "POST /imports/:batchId/undo": { use: (m) => ({ batch: m.postedBatch }) },
  "POST /receipts": { body: () => NEW.receipt, headers: { "content-type": "image/png", "x-file-name": "new.png" } },
  "PUT /receipts/:id": { body: () => ({ merchant: "Typed in", date: "2026-05-21", totalCents: "4321" }) },
  // Reading it again without an AI says that there is none.
  "POST /receipts/:id/extract": { use: (m) => ({ receipt: m.typedReceipt }) },
  "POST /receipts/:id/attach": { body: (i) => ({ entryId: i.entry }) },
  "POST /receipts/:id/detach": { use: attached },
  "POST /receipts/:id/apply-category": { use: attached },
  "POST /receipts/:id/dismiss": nothing,
  "GET /cpa-package": taxYear,
  "PUT /mercury/token": { body: () => ({ token: "secret-token:TEST-another-000002" }) },
  "POST /mercury/connection/test": nothing,
  "POST /mercury/profile-suggestion/apply": {
    body: (i) => ({ fields: ["ein"], renameCompany: false, einToken: i.einToken }),
  },
  "POST /mercury/accounts/refresh": nothing,
  "PUT /mercury/accounts/:mercuryAccountId/mapping": { body: (i) => ({ sourceAccountId: i.sourceAccount }) },
  "POST /mercury/accounts/:mercuryAccountId/detect-sign": nothing,
  "POST /mercury/sync": nothing,
  "POST /mercury/changes/:mercuryId/apply": nothing,
  "POST /mercury/statements/load": nothing,
  "GET /entries/:entryId/mercury-attachments": { use: (m) => ({ entry: m.mercuryEntry }) },
  "POST /people/invites": { body: () => ({ email: NEW.email, role: "viewer" }) },
  "POST /people/:memberId/resend": { use: (m) => ({ member: m.invited }) },
  "PUT /people/:memberId/role": { body: () => ({ role: "accountant" }) },
};

export const CASE_KEYS = Object.keys(CASES).map((key) => key.replace(" ", ` ${SCOPE}`));

/** A route's entry. One that writes must have one, even if it sends nothing, so that it isn't forgotten. */
function caseOf(key: string): Case {
  const found = CASES[key.replace(SCOPE, "")];
  if (found) return found;
  if (!key.startsWith("GET ") && !key.startsWith("DELETE ")) throw new Error(`${key} needs a request in gate/cases.ts`);
  return {};
}

/** The ids the route is called with: the seed's, or others of the same kinds in the state it needs. */
export const idsFor = (key: string, ids: Ids): Ids => ({ ...ids, ...caseOf(key).use?.(ids.more) });

/** A valid body for the route; undefined when it needs none. */
export const bodyFor = (key: string, ids: Ids): unknown => caseOf(key).body?.(idsFor(key, ids));

/** Makes the books ready for the route's request, when it needs that. */
export const prepare = async (key: string, db: BooksDb, ids: Ids): Promise<unknown> => caseOf(key).before?.(db, ids);

export interface Request {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
}

/** A valid request to the route for the business `ids` is of. A path parameter is what its foreign case says it is. */
export function requestFor(key: string, ids: Ids): Request {
  const [method = "", pattern = ""] = key.split(" ");
  const mine = idsFor(key, ids);
  const { query, headers = {} } = caseOf(key);
  const { foreign } = ruleOf(key);
  const path = pattern.replace(/:(\w+)/g, (_all, name: string) => {
    if (name === "companyId") return ids.more.company;
    const param = foreign.find((f) => f.in === "path" && f.field === name);
    if (!param) throw new Error(`${key}: "${name}" has no foreign case in its rule`);
    return encodeURIComponent(mine[param.kind]);
  });
  return { method, path, query: query?.(mine) ?? {}, body: bodyFor(key, ids), headers };
}

export const urlOf = ({ path, query }: Pick<Request, "path" | "query">): string => {
  const text = new URLSearchParams(query).toString();
  return text ? `${path}?${text}` : path;
};

type Json = Record<string, unknown>;

/** `value` with the last item of every list on the way, and the field at the end, set to `id`. */
function replaced(value: unknown, steps: string[], id: string, what: string): unknown {
  const [step, ...rest] = steps;
  if (step === undefined) {
    if (typeof value !== "string" || value === id) throw new Error(`${what} has no id of A's to replace`);
    return id;
  }
  if (step === "[]") {
    if (!Array.isArray(value) || value.length === 0) throw new Error(`${what} is not in the request`);
    return [...value.slice(0, -1), replaced(value.at(-1), rest, id, what)];
  }
  if (typeof value !== "object" || value === null) throw new Error(`${what} is not in the request`);
  return { ...value, [step]: replaced((value as Json)[step], rest, id, what) };
}

/** `splits[].tagIds[]` as `splits`, `[]`, `tagIds`, `[]`. */
const stepsOf = (field: string): string[] => field.split(/\.|(?=\[\])/);

/** The route's valid request for A, with one id that is `id` instead. It throws when the request has no such id. */
export function withForeign(key: string, request: Request, a: Ids, f: ForeignCase, id: string): Request {
  const what = `${key}: ${f.in} ${f.field}`;
  if (f.in === "body") return { ...request, body: replaced(request.body, stepsOf(f.field), id, what) };
  if (f.in === "query") {
    const name = f.field.replace("[]", "");
    return { ...request, query: replaced(request.query, [name], id, what) as Record<string, string> };
  }
  const own = encodeURIComponent(idsFor(key, a)[f.kind]);
  if (!request.path.includes(`/${own}`)) throw new Error(`${what} is not in the path`);
  return { ...request, path: request.path.replace(`/${own}`, `/${encodeURIComponent(id)}`) };
}

function fieldsIn(value: unknown, own: ReadonlySet<string>, at: string): string[] {
  if (typeof value === "string") return own.has(value) ? [at] : [];
  if (Array.isArray(value)) return value.flatMap((v) => fieldsIn(v, own, `${at}[]`));
  if (typeof value !== "object" || value === null || value instanceof Uint8Array) return [];
  return Object.entries(value).flatMap(([k, v]) => fieldsIn(v, own, at === "" ? k : `${at}.${k}`));
}

/** Where the request's query and body name something of A's: each needs a foreign case. */
export function idFieldsOf(request: Request, own: ReadonlySet<string>): string[] {
  const inQuery = fieldsIn(request.query, own, "").map((f) => `query ${f}`);
  return [...new Set([...inQuery, ...fieldsIn(request.body, own, "").map((f) => `body ${f}`)])];
}
