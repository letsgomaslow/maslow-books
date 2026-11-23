// What the local mock Mercury API (Task 9's `mock-server.ts`, never api.mercury.com) holds for the Mercury specs: the
// mini fixture's banking transactions, a few new ones, an organization and Mercury Books' categorizations. Read from
// the synthetic fixture with plain fs, so no database code loads in the Playwright runner.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { MercuryMock, MockRequest } from "../../../packages/books-core/test/support/mock-server.ts";

const FIXTURE = fileURLToPath(
  new URL("../../../packages/books-core/test/fixtures/mercury-export-mini", import.meta.url),
);

export const CHECKING = "mx-checking";
export const CARD = "mx-credit";
export const ORG_NAME = "Fictional Studio LLC";

/** A transaction as Mercury's `/transactions` returns it (amount in dollars, money in positive). */
export interface MockTxn {
  id: string;
  accountId: string;
  amount: number;
  status: "sent" | "pending";
  postedAt: string | null;
  createdAt: string;
  kind: string;
  counterpartyName: string;
  bankDescription: null;
}

/** A closed credit statement whose lines carry their amounts (card-sign detection's statement method). */
export interface MockStatement {
  startDate: string;
  endDate: string;
  startingBalance: number;
  endingBalance: number;
  transactions: { id: string; amount: number }[];
}

export interface MercuryWorld {
  /** `GET /accounts` (depository) and `GET /credit` (cards) list only these. */
  depository: { id: string; name: string; kind: string }[];
  credit: { id: string; name: string }[];
  txns: MockTxn[];
  statements: Record<string, MockStatement[]>;
  /** Return posted transactions whatever `postedStart`/`postedEnd` say (the mapping's look back over the export). */
  ignoreDates: boolean;
  /** Mercury Books' journal entries (`GET /books/journal-entries`), for the comparison. */
  booksEntries: unknown[];
}

const SOURCE_FOLDERS: Record<string, string> = {
  [CHECKING]: "7cba519f-8082-4bf6-a875-e6a93117e599",
  [CARD]: "a01c96e6-3972-46af-a321-5201774775ae",
};

interface ExportTxn {
  id: string;
  amount: number;
  datetime: string;
  counterpartyName: string | null;
}

const jsonLines = <T>(dir: string): T[] =>
  readdirSync(dir).flatMap((f) =>
    readFileSync(join(dir, f), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as T),
  );

interface ExportEntry {
  lineEntries: { transaction?: { id: string; externalMetadataId?: string | null } | null }[];
}

/** Each Books transaction's banking id (what Mercury's `/transactions` calls `id`), from the journal entries' lines. */
function bankingIds(): Map<string, string> {
  const entries = jsonLines<ExportEntry>(join(FIXTURE, "journal-entries"));
  const pairs = entries.flatMap((e) => e.lineEntries.flatMap((l) => l.transaction ?? []));
  return new Map(pairs.flatMap((t) => (t.externalMetadataId ? [[t.id, t.externalMetadataId] as const] : [])));
}

/** The fixture's transactions for one Mercury account as Mercury would list them: their banking ids and amounts. */
export function exportTxns(accountId: string): MockTxn[] {
  const ids = bankingIds();
  return jsonLines<ExportTxn>(join(FIXTURE, "transactions", SOURCE_FOLDERS[accountId] ?? "")).map((t) => {
    const id = ids.get(t.id);
    if (!id) throw new Error(`no banking id for the fixture's transaction ${t.id}`);
    return sent(id, accountId, t.datetime.slice(0, 10), t.amount, t.counterpartyName ?? "Unknown");
  });
}

/** A posted transaction on `date` (UTC afternoon). */
export function sent(id: string, accountId: string, date: string, amount: number, payee: string): MockTxn {
  return {
    id,
    accountId,
    amount,
    status: "sent",
    postedAt: `${date}T15:00:00Z`,
    createdAt: `${date}T14:00:00Z`,
    kind: accountId === CARD ? "creditCardTransaction" : "externalTransfer",
    counterpartyName: payee,
    bankDescription: null,
  };
}

/** The fixture's ledger ids in Mercury Books, by sort code (how a Books line names its ledger). */
export function booksLedgerId(sortCode: string): string {
  const ledgers = JSON.parse(readFileSync(join(FIXTURE, "ledgers.json"), "utf8")) as { id: string; sortCode: string }[];
  const hit = ledgers.find((l) => l.sortCode === sortCode);
  if (!hit) throw new Error(`no ledger ${sortCode} in the mini fixture`);
  return hit.id;
}

/** Mercury Books' entry for a synced checking payment: the bank line, and the expense line on `sortCode`. */
export function booksEntry(txn: MockTxn, sortCode: string): unknown {
  const amount = Math.abs(txn.amount);
  return {
    id: `books-${txn.id}`,
    datetime: txn.postedAt,
    reviewStatus: "unreviewed",
    autocatResult: { method: "llmClassifier", confidence: 0.9 },
    lineEntries: [
      {
        id: `${txn.id}-bank`,
        amount,
        debitCredit: "credit",
        ledgerId: booksLedgerId("1101"),
        transactionId: `tx-${txn.id}`,
        transaction: { id: `tx-${txn.id}`, externalMetadataId: txn.id },
      },
      { id: `${txn.id}-cat`, amount, debitCredit: "debit", ledgerId: booksLedgerId(sortCode), transactionId: null },
    ],
  };
}

function inWindow(t: MockTxn, q: URLSearchParams, ignoreDates: boolean): boolean {
  if (q.get("status[]") === "pending") return t.status === "pending";
  const date = t.postedAt?.slice(0, 10);
  if (!date) return false;
  if (ignoreDates) return true;
  const start = q.get("postedStart");
  const end = q.get("postedEnd");
  return (!start || date >= start) && (!end || date <= end);
}

/** Serves `world` (read on every request, so a spec may change it between steps). */
export function serveMercury(mock: MercuryMock, world: MercuryWorld): void {
  mock.on("GET", "/organization", { organization: { id: "org-e2e", legalBusinessName: ORG_NAME, ein: "12-3456789" } });
  mock.on("GET", "/accounts", () => ({
    body: { accounts: world.depository.map((a) => ({ ...a, type: "mercury", status: "active" })) },
  }));
  mock.on("GET", "/credit", () => ({ body: { accounts: world.credit.map((a) => ({ ...a, status: "active" })) } }));
  mock.on("GET", "/transactions", (req: MockRequest) => {
    const account = req.query.get("accountId[]");
    const txns = world.txns.filter((t) => t.accountId === account && inWindow(t, req.query, world.ignoreDates));
    return { body: { transactions: txns, page: { nextPage: null } } };
  });
  mock.on("GET", "/account/:account/transaction/:id", (req: MockRequest) => {
    const hit = world.txns.find((t) => t.id === req.path.split("/").at(-1));
    return hit ? { body: hit } : { status: 404, body: { errors: { message: "Not found" } } };
  });
  mock.on("GET", "/account/:account/statements", () => ({ body: { statements: [] } }));
  mock.on("GET", "/credit/:card/statements", (req: MockRequest) => ({
    body: { statements: world.statements[req.path.split("/")[2] ?? ""] ?? [] },
  }));
  mock.on("GET", "/books/journal-entries", () => ({
    body: { journalEntries: world.booksEntries, nextPageToken: null },
  }));
}
