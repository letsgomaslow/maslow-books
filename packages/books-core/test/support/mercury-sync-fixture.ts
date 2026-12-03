// The Task 11 sync scenario: the mini Mercury export imported as working books (latest entry 2026-03-01, so sync
// starts 2026-03-02), Mercury Checking and Mercury Credit mapped with confirmed signs, and a mock Mercury that serves
// a mutable list of banking transactions and statements. Never the real api.mercury.com.
import { and, eq, sql } from "drizzle-orm";
import type { BooksDb } from "../../src/db/client.ts";
import { bankTransactions, mercuryAccounts } from "../../src/db/schema.ts";
import {
  type CardSign,
  confirmMapping,
  createCompany,
  createMemorySecretStore,
  createMercuryClient,
  importMercuryExport,
  listSourceAccounts,
  type MercuryClient,
  refreshMercuryAccounts,
  saveMercuryToken,
  upsertLedgers,
} from "../../src/index.ts";
import { MINI_EXPORT, newTestDb } from "../helpers.ts";
import { CARD, CHECKING, type MercuryWorld, serveWorld } from "./mercury-world.ts";
import type { MercuryMock } from "./mock-server.ts";

export {
  CARD,
  CHECKING,
  type MercuryWorld,
  type MockArCustomer,
  type MockArInvoice,
  type MockArPayment,
  type MockStatement,
  type MockTxn,
  pending,
  sent,
  serveWorld,
} from "./mercury-world.ts";

export const TOKEN = "secret-token:TEST-abcdef123456";

export interface SyncScene {
  db: BooksDb;
  companyId: string;
  world: MercuryWorld;
  client(): MercuryClient;
  sourceId(name: string): Promise<string>;
  ledgerId(code: string): Promise<string>;
  setSign(mercuryAccountId: string, sign: CardSign | null): Promise<void>;
}

async function ledgerByCode(db: BooksDb, companyId: string, code: string): Promise<string> {
  const res = await db.execute<{ id: string }>(
    sql`select id from ledgers where company_id = ${companyId} and sort_code = ${code}`,
  );
  const hit = res.rows[0];
  if (!hit) throw new Error(`No ledger ${code}`);
  return hit.id;
}

/** Marks an account's sign as confirmed (or paused with `null`), as Task 10's detection would. */
async function setSign(db: BooksDb, companyId: string, mercuryAccountId: string, sign: CardSign | null) {
  const evidence = [{ method: "overlap", matches: 4, agreeing: 4, detail: "test" }];
  await db
    .update(mercuryAccounts)
    .set({ cardSign: sign, cardSignEvidence: evidence })
    .where(and(eq(mercuryAccounts.companyId, companyId), eq(mercuryAccounts.mercuryAccountId, mercuryAccountId)));
}

/** The working books with the mini export, both Mercury accounts mapped and ready, the token saved (`opts`: `newTestDb`'s). */
export async function syncScene(mock: MercuryMock, opts: { max?: number } = {}): Promise<SyncScene> {
  const db = await newTestDb(opts);
  const { id: companyId } = await createCompany(db, {
    name: "Working",
    booksStartDate: "2025-01-01",
    kind: "working",
    mercuryRole: "working",
  });
  await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId, mode: "working", actor: "test" });
  // The owner's real books carry 43600 (P15); the mini chart has only 59900.
  await upsertLedgers(db, companyId, [
    {
      sortCode: "43600",
      name: "Uncategorized Cash Inflow",
      type: "revenue",
      normalSide: "credit",
      requiredPurpose: "uncatInflow",
    },
  ]);
  const world: MercuryWorld = { txns: [], statements: {}, ignoreAccountFilter: false, ignoreDates: false };
  serveWorld(mock, world);
  const client = () => createMercuryClient({ baseUrl: mock.baseUrl, token: TOKEN, baseDelayMs: 1, maxRetries: 0 });
  await saveMercuryToken(db, createMemorySecretStore(), companyId, TOKEN, "test");
  const sourceId = async (name: string) => {
    const found = (await listSourceAccounts(db, companyId)).find((a) => a.name === name);
    if (!found) throw new Error(`no source account ${name}`);
    return found.id;
  };
  await refreshMercuryAccounts(db, client(), companyId);
  await confirmMapping(db, companyId, CHECKING, { sourceAccountId: await sourceId("Mercury Checking") }, "test");
  await confirmMapping(db, companyId, CARD, { sourceAccountId: await sourceId("Mercury Credit") }, "test");
  await setSign(db, companyId, CHECKING, "asIs");
  await setSign(db, companyId, CARD, "asIs");
  return {
    db,
    companyId,
    world,
    client,
    sourceId,
    ledgerId: (code) => ledgerByCode(db, companyId, code),
    setSign: (id, sign) => setSign(db, companyId, id, sign),
  };
}

/** A banking id the export already holds, with its stored cents and booked date (E1–E9). */
export async function exportRow(db: BooksDb, companyId: string, label: string) {
  const res = await db.execute<{ ext: string; cents: string; date: string; account: string }>(sql`
    select bt.ext_bank_id as ext, bt.amount_cents::text as cents, e.entry_date::text as date, sa.name as account
    from bank_transactions bt
    join journal_lines l on l.bank_transaction_id = bt.id
    join journal_entries e on e.id = l.journal_entry_id
    join source_accounts sa on sa.id = bt.source_account_id
    where bt.company_id = ${companyId} and e.description like ${`${label} %`}
    limit 1`);
  const hit = res.rows[0];
  if (!hit) throw new Error(`no export row ${label}`);
  return { id: hit.ext, cents: BigInt(hit.cents), date: hit.date, account: hit.account };
}

export async function bankRowCount(db: BooksDb, companyId: string): Promise<number> {
  return db.$count(bankTransactions, eq(bankTransactions.companyId, companyId));
}
