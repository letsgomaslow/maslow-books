// What the mock Mercury API serves, shared by the core sync tests (`mercury-sync-fixture.ts`) and the e2e Mercury
// specs (`apps/books-local/e2e/mock-mercury.ts`): the transaction shape, the window the client asks for, and the HTTP
// routes. Pure: it imports nothing from `src/` (no database code), so the Playwright runner can load it.
import type { MercuryMock, MockRequest } from "./mock-server.ts";

export const CHECKING = "mx-checking";
export const CARD = "mx-credit";

/** A transaction as Mercury's `/transactions` returns it (amount in dollars, money in positive). */
export interface MockTxn {
  id: string;
  accountId: string;
  amount: number;
  status: string;
  postedAt: string | null;
  createdAt: string;
  kind: string;
  counterpartyName: string | null;
  bankDescription: string | null;
  relatedTransactions?: { id: string }[];
}

/** A statement: balances, and (credit statements) its lines as ids or with their amounts. */
export interface MockStatement {
  id?: string;
  startDate: string;
  endDate: string;
  startingBalance?: number;
  endingBalance: number;
  transactions?: (string | { id: string; amount: number })[];
}

/** What the mock Mercury holds; specs edit it between requests. */
export interface MercuryWorld {
  /** `GET /accounts` (default: Mercury Checking alone); `status` defaults to `active`. */
  depository?: { id: string; name: string; kind: string; status?: string }[];
  /** `GET /credit` (default: the one Mercury credit account); `status` defaults to `active`. */
  credit?: { id: string; name?: string; status?: string }[];
  txns: MockTxn[];
  /** Statements by Mercury account id (depository or credit). */
  statements: Record<string, MockStatement[]>;
  /** Credit statements per page at most (default: the request's `limit`, else Mercury's 25). */
  statementPageSize?: number;
  /** The mock ignores `accountId[]` and returns every transaction for every query (a lax filter). */
  ignoreAccountFilter: boolean;
  /** The mock returns posted transactions whatever `postedStart`/`postedEnd` say. */
  ignoreDates: boolean;
  /** `GET /transactions` for these account ids answers this HTTP status (Mercury refusing one account). */
  refuse?: Record<string, number>;
  /** `GET /organization`, served only when set. */
  organization?: Record<string, unknown>;
  /** Mercury Books' journal entries (`GET /books/journal-entries`), served only when set. */
  booksEntries?: unknown[];
  /** Mercury Invoicing (`/ar/*`): empty lists when unset. */
  ar?: MockAr;
}

/** A customer as `GET /ar/customers` lists it. */
export interface MockArCustomer {
  id: string;
  name: string;
  email: string;
  address?: null;
  deletedAt?: string | null;
}

/** An invoice as `GET /ar/invoices` lists it, plus its `lineItems` (detail) and `payments` (payments route). */
export interface MockArInvoice {
  id: string;
  invoiceNumber: string;
  /** Documented as required; null only to test a malformed invoice. */
  invoiceDate: string | null;
  dueDate: string | null;
  amount: number;
  currencyCode: string;
  status: string;
  customerId: string;
  createdAt: string;
  updatedAt: string;
  canceledAt?: string | null;
  /** Left out only to test a malformed invoice. */
  lineItems?: { name: string; unitPrice: number; quantity: number; salesTaxRate?: number | null }[];
  payments: MockArPayment[];
}

export interface MockArPayment {
  id: string;
  amount: number;
  currencyCode: string;
  appliedDate: string;
  createdAt: string;
  type: "transaction" | "cardCharge" | "manual";
  transaction?: { id: string; kind: string; status: string; counterpartyName: string; matchedBy: string } | null;
  cardCharge?: { brand: string; last4: string } | null;
  manual?: { method: string } | null;
}

export interface MockAr {
  customers: MockArCustomer[];
  invoices: MockArInvoice[];
  /** Items per page (default: the request's `limit`): smaller pages make the client follow `page.nextPage`. */
  pageSize?: number;
}

const DEFAULT_DEPOSITORY = [{ id: CHECKING, name: "Mercury Checking", kind: "checking" }];
const DEFAULT_CREDIT = [{ id: CARD }];

/** A posted (`sent`) transaction on `date` (UTC afternoon); a card account's is a card transaction. */
export function sent(
  id: string,
  accountId: string,
  date: string,
  amount: number,
  more: Partial<MockTxn> = {},
): MockTxn {
  return {
    id,
    accountId,
    amount,
    status: "sent",
    postedAt: `${date}T15:00:00Z`,
    createdAt: `${date}T14:00:00Z`,
    kind: accountId === CARD ? "creditCardTransaction" : "externalTransfer",
    counterpartyName: `Payee ${id}`,
    bankDescription: null,
    ...more,
  };
}

/** A pending transaction (no `postedAt`). */
export const pending = (id: string, accountId: string, date: string, amount: number): MockTxn => ({
  ...sent(id, accountId, date, amount),
  status: "pending",
  postedAt: null,
});

/** Whether `t` answers the query: pending ones for `status[]=pending`, else posted ones in `postedStart`–`postedEnd`. */
export function inWindow(t: MockTxn, q: URLSearchParams, ignoreDates: boolean): boolean {
  if (q.get("status[]") === "pending") return t.status === "pending";
  const date = t.postedAt?.slice(0, 10);
  if (!date) return false;
  if (ignoreDates) return true;
  const start = q.get("postedStart");
  const end = q.get("postedEnd");
  return (!start || date >= start) && (!end || date <= end);
}

/** The path segment after `/account/` or `/credit/`. */
const accountIn = (req: MockRequest): string => req.path.split("/")[2] ?? "";

function serveAccounts(mock: MercuryMock, world: MercuryWorld): void {
  mock.on("GET", "/accounts", () => ({
    body: {
      accounts: (world.depository ?? DEFAULT_DEPOSITORY).map((a) => ({ status: "active", ...a, type: "mercury" })),
    },
  }));
  mock.on("GET", "/credit", () => ({
    body: { accounts: (world.credit ?? DEFAULT_CREDIT).map((a) => ({ status: "active", ...a })) },
  }));
  mock.on("GET", "/account/:account/statements", (req) => ({
    body: { statements: (world.statements[accountIn(req)] ?? []).filter((s) => startsIn(s, req.query)) },
  }));
  mock.on("GET", "/credit/:card/statements", (req) => ({
    body: statementPage(world.statements[accountIn(req)], req, world.statementPageSize),
  }));
}

/** Mercury's `start`/`end` filter a statement by its period start date (both inclusive). */
function startsIn(s: MockStatement, q: URLSearchParams): boolean {
  const start = s.startDate.slice(0, 10);
  const from = q.get("start");
  const to = q.get("end");
  return (!from || start >= from) && (!to || start <= to);
}

/** Credit statements: Mercury's cursor paging (`limit`, default 25; `start_after`; `page.nextPage`). */
function statementPage(all: MockStatement[] = [], req: MockRequest, pageSize: number | undefined) {
  const after = req.query.get("start_after");
  const from = after ? all.findIndex((s) => s.id === after) + 1 : 0;
  const size = Math.min(Number(req.query.get("limit") ?? 25), pageSize ?? Number.POSITIVE_INFINITY);
  const statements = all.slice(from, from + size);
  const more = from + size < all.length;
  return { statements, page: { nextPage: more ? (statements.at(-1)?.id ?? null) : null, previousPage: null } };
}

function serveTransactions(mock: MercuryMock, world: MercuryWorld): void {
  mock.on("GET", "/transactions", (req) => {
    const account = req.query.get("accountId[]");
    const refused = world.refuse?.[account ?? ""];
    if (refused) return { status: refused, body: { errors: { message: "Refused" } } };
    const txns = world.txns.filter(
      (t) => (world.ignoreAccountFilter || t.accountId === account) && inWindow(t, req.query, world.ignoreDates),
    );
    return { body: { transactions: txns, page: { nextPage: null } } };
  });
  // One transaction by id (Mercury's `GET /account/{id}/transaction/{transactionId}`); 404 once it is gone.
  mock.on("GET", "/account/:account/transaction/:id", (req) => {
    const hit = world.txns.find((t) => t.id === req.path.split("/").at(-1));
    return hit ? { body: hit } : { status: 404, body: { errors: { message: "Not found" } } };
  });
}

/** One cursor page of `items`: those after `start_after`, at most `limit` (or `pageSize`) of them. */
function arPage<T extends { id: string }>(items: T[], req: MockRequest, pageSize: number | undefined) {
  const after = req.query.get("start_after");
  const from = after ? items.findIndex((i) => i.id === after) + 1 : 0;
  const size = Math.min(Number(req.query.get("limit") ?? 1000), pageSize ?? 1000);
  const page = items.slice(from, from + size);
  const more = from + size < items.length;
  return { page, nextPage: more ? (page.at(-1)?.id ?? null) : null };
}

const arInvoice = (world: MercuryWorld, req: MockRequest) =>
  world.ar?.invoices.find((i) => i.id === req.path.split("/")[3]);

/** Mercury Invoicing, read from `world.ar` (empty lists when unset); an unknown invoice is a 404. */
function serveInvoicing(mock: MercuryMock, world: MercuryWorld): void {
  mock.on("GET", "/ar/customers", (req) => {
    const { page, nextPage } = arPage(world.ar?.customers ?? [], req, world.ar?.pageSize);
    return { body: { customers: page, page: { nextPage, previousPage: null } } };
  });
  mock.on("GET", "/ar/invoices", (req) => {
    const { page, nextPage } = arPage(world.ar?.invoices ?? [], req, world.ar?.pageSize);
    const invoices = page.map(({ lineItems: _l, payments: _p, ...listed }) => listed);
    return { body: { invoices, page: { nextPage, previousPage: null } } };
  });
  const missing = { status: 404, body: { errors: { message: "Not found" } } };
  mock.on("GET", "/ar/invoices/:id", (req) => {
    const hit = arInvoice(world, req);
    if (!hit) return missing;
    const { payments: _p, ...detail } = hit;
    return { body: detail };
  });
  mock.on("GET", "/ar/invoices/:id/payments", (req) => {
    const hit = arInvoice(world, req);
    return hit ? { body: { payments: hit.payments } } : missing;
  });
}

/** Serves `world` on `mock`; every route reads it at request time. */
export function serveWorld(mock: MercuryMock, world: MercuryWorld): void {
  serveAccounts(mock, world);
  serveTransactions(mock, world);
  serveInvoicing(mock, world);
  const { organization, booksEntries } = world;
  if (organization) mock.on("GET", "/organization", { organization });
  if (booksEntries) {
    mock.on("GET", "/books/journal-entries", () => ({
      body: { journalEntries: world.booksEntries ?? [], nextPageToken: null },
    }));
  }
}
