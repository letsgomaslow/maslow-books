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
  /** `GET /accounts` (default: Mercury Checking alone). */
  depository?: { id: string; name: string; kind: string }[];
  /** `GET /credit` (default: the one Mercury credit account). */
  credit?: { id: string; name?: string }[];
  txns: MockTxn[];
  /** Statements by Mercury account id (depository or credit). */
  statements: Record<string, MockStatement[]>;
  /** The mock ignores `accountId[]` and returns every transaction for every query (a lax filter). */
  ignoreAccountFilter: boolean;
  /** The mock returns posted transactions whatever `postedStart`/`postedEnd` say. */
  ignoreDates: boolean;
  /** `GET /organization`, served only when set. */
  organization?: Record<string, unknown>;
  /** Mercury Books' journal entries (`GET /books/journal-entries`), served only when set. */
  booksEntries?: unknown[];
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
      accounts: (world.depository ?? DEFAULT_DEPOSITORY).map((a) => ({ ...a, type: "mercury", status: "active" })),
    },
  }));
  mock.on("GET", "/credit", () => ({
    body: { accounts: (world.credit ?? DEFAULT_CREDIT).map((a) => ({ ...a, status: "active" })) },
  }));
  mock.on("GET", "/account/:account/statements", (req) => ({
    body: { statements: world.statements[accountIn(req)] ?? [] },
  }));
  mock.on("GET", "/credit/:card/statements", (req) => ({
    body: { statements: world.statements[accountIn(req)] ?? [] },
  }));
}

function serveTransactions(mock: MercuryMock, world: MercuryWorld): void {
  mock.on("GET", "/transactions", (req) => {
    const account = req.query.get("accountId[]");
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

/** Serves `world` on `mock`; every route reads it at request time. */
export function serveWorld(mock: MercuryMock, world: MercuryWorld): void {
  serveAccounts(mock, world);
  serveTransactions(mock, world);
  const { organization, booksEntries } = world;
  if (organization) mock.on("GET", "/organization", { organization });
  if (booksEntries) {
    mock.on("GET", "/books/journal-entries", () => ({
      body: { journalEntries: world.booksEntries ?? [], nextPageToken: null },
    }));
  }
}
