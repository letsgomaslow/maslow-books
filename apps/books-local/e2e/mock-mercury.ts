// What the local mock Mercury API (Task 9's `mock-server.ts`, never api.mercury.com) holds for the Mercury specs: the
// mini fixture's banking transactions, a few new ones, an organization and Mercury Books' categorizations. Read from
// the synthetic fixture with plain fs, so no database code loads in the Playwright runner.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CARD, CHECKING, type MockTxn, sent } from "../../../packages/books-core/test/support/mercury-world.ts";

// The window filtering, transaction shape and routes are shared with the core sync tests (one place to change).
export {
  CARD,
  CHECKING,
  type MercuryWorld,
  type MockTxn,
  serveWorld,
} from "../../../packages/books-core/test/support/mercury-world.ts";

const FIXTURE = fileURLToPath(
  new URL("../../../packages/books-core/test/fixtures/mercury-export-mini", import.meta.url),
);

export const ORG_NAME = "Fictional Studio LLC";
/** `GET /organization`: what Test connection and Fill from Mercury read. */
export const ORGANIZATION = { id: "org-e2e", legalBusinessName: ORG_NAME, ein: "12-3456789" };

/** A posted transaction from `payee`. */
export const paid = (id: string, accountId: string, date: string, amount: number, payee: string): MockTxn =>
  sent(id, accountId, date, amount, { counterpartyName: payee });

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
    return paid(id, accountId, t.datetime.slice(0, 10), t.amount, t.counterpartyName ?? "Unknown");
  });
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
