import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { bankTransactions } from "../src/db/schema.ts";
import {
  confirmMapping,
  createCompany,
  createMercuryClient,
  detectCardSign,
  importMercuryExport,
  listMercuryAccounts,
  listSourceAccounts,
  refreshMercuryAccounts,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";
import { type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

const TOKEN = "secret-token:TEST-abcdef123456";
const CARD = "mx-credit";
const CHECKING = "mx-checking";
const PAUSED =
  "Card sync paused: we couldn't confirm how Mercury signs this card's amounts. Nothing was posted for Mercury Credit.";

let db: BooksDb;
let mock: MercuryMock;
let companyId: string;
/** The card's banking ids already in the books, with their stored cents (Mercury Books' sign: charges negative). */
let cardRows: { id: string; cents: bigint }[];
let checkingRows: { id: string; cents: bigint }[];

const client = () => createMercuryClient({ baseUrl: mock.baseUrl, token: TOKEN, baseDelayMs: 1, maxRetries: 0 });
const dollars = (cents: bigint) => Number(cents) / 100;

async function sourceId(name: string): Promise<string> {
  const found = (await listSourceAccounts(db, companyId)).find((a) => a.name === name);
  if (!found) throw new Error(`no source account ${name}`);
  return found.id;
}

async function rowsOf(name: string) {
  const rows = await db
    .select({ id: bankTransactions.extBankId, cents: bankTransactions.amountCents })
    .from(bankTransactions)
    .where(and(eq(bankTransactions.companyId, companyId), eq(bankTransactions.sourceAccountId, await sourceId(name))));
  return rows.map((r) => ({ id: r.id ?? "", cents: r.cents }));
}

/** The mock's card transactions: each stored row's id with `sign(cents)` as its banking amount. */
function serveCard(sign: (cents: bigint, i: number) => bigint, extra: { id: string; amount: number }[] = []) {
  mock.on("GET", "/transactions", (req) => {
    const account = req.query.get("accountId[]");
    const own =
      account === CARD
        ? cardRows.map((r, i) => ({
            id: r.id,
            accountId: CARD,
            kind: "creditCardTransaction",
            amount: dollars(sign(r.cents, i)),
          }))
        : [];
    const checking =
      account === CHECKING
        ? checkingRows.map((r) => ({ id: r.id, accountId: CHECKING, amount: dollars(r.cents) }))
        : [];
    return {
      body: { transactions: [...own, ...checking, ...(account === CARD ? extra : [])], page: { nextPage: null } },
    };
  });
}

function serveStatement(statement: {
  startingBalance: number;
  endingBalance: number;
  transactions: { id: string; amount: number }[];
}) {
  mock.on("GET", `/credit/${CARD}/statements`, {
    statements: [
      {
        id: "st-open",
        startDate: "2099-01-01",
        endDate: "2099-01-31",
        startingBalance: 0,
        endingBalance: 999,
        transactions: [],
      },
      { id: "st-1", startDate: "2026-09-01", endDate: "2026-09-30", ...statement },
      {
        id: "st-0",
        startDate: "2026-08-01",
        endDate: "2026-08-31",
        startingBalance: 1,
        endingBalance: 1,
        transactions: [],
      },
    ],
  });
}

beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.reset();
  db = await newTestDb();
  ({ id: companyId } = await createCompany(db, {
    name: "Working",
    booksStartDate: "2025-01-01",
    kind: "working",
    mercuryRole: "working",
  }));
  await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId, mode: "working", actor: "test" });
  // The mini export holds two card rows (E3, E6); two more synced-history rows give the overlap its 3+ matches.
  const card = await sourceId("Mercury Credit");
  await db.insert(bankTransactions).values([
    { companyId, sourceAccountId: card, extBankId: "card-x1", amountCents: -1500n },
    { companyId, sourceAccountId: card, extBankId: "card-x2", amountCents: 2500n },
  ]);
  cardRows = await rowsOf("Mercury Credit");
  checkingRows = await rowsOf("Mercury Checking");
  mock.on("GET", "/accounts", {
    accounts: [{ id: CHECKING, name: "Mercury Checking", type: "mercury", status: "active", kind: "checking" }],
  });
  mock.on("GET", "/credit", { accounts: [{ id: CARD, status: "active" }] });
  mock.on("GET", `/credit/${CARD}/statements`, { statements: [] });
  serveCard((c) => c);
  await refreshMercuryAccounts(db, client(), companyId);
  await confirmMapping(db, companyId, CARD, { sourceAccountId: card }, "test");
});

const cardView = async () => (await listMercuryAccounts(db, companyId)).find((a) => a.mercuryAccountId === CARD);

describe("card sign", () => {
  it("card sign as-is from overlap", async () => {
    expect(cardRows).toHaveLength(4);
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r.sign).toBe("asIs");
    expect(r.evidence).toEqual([
      { method: "overlap", matches: 4, agreeing: 4, detail: expect.stringContaining("4 transactions") },
    ]);
    expect(await cardView()).toMatchObject({
      cardSign: "asIs",
      syncState: "ready",
      statusText: "Amounts confirmed against 4 transactions already in your books",
    });
  });

  it("flipped from overlap", async () => {
    serveCard((c) => -c);
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r.sign).toBe("flipped");
    expect(r.evidence[0]).toMatchObject({ method: "overlap", matches: 4, agreeing: 4 });
  });

  it("mixed signs stop the card", async () => {
    serveCard((c, i) => (i === 0 ? -c : c));
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r.sign).toBeNull();
    expect(r.evidence[0]).toMatchObject({ method: "overlap", matches: 4, agreeing: 3 });
    expect(await cardView()).toMatchObject({ cardSign: null, syncState: "paused", statusText: PAUSED });
  });

  it("statement method confirms the sign for a new user", async () => {
    serveCard(() => 0n, []);
    mock.on("GET", "/transactions", { transactions: [], page: { nextPage: null } });
    // Owed is negative: -100.00 owed, two charges and a refund, -145.00 owed at the end.
    serveStatement({
      startingBalance: -100,
      endingBalance: -145,
      transactions: [
        { id: "s1", amount: -50 },
        { id: "s2", amount: -25 },
        { id: "s3", amount: 30 },
      ],
    });
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r.sign).toBe("asIs");
    expect(r.evidence).toEqual([
      { method: "statement", matches: 3, agreeing: 3, detail: expect.stringContaining("2026-09-30") },
    ]);
    expect((await cardView())?.statusText).toBe("Amounts confirmed against your latest closed card statement");
  });

  it("a statement that ties out only with negated amounts is flipped", async () => {
    mock.on("GET", "/transactions", { transactions: [], page: { nextPage: null } });
    serveStatement({ startingBalance: -100, endingBalance: -145, transactions: [{ id: "s1", amount: 45 }] });
    expect((await detectCardSign(db, client(), companyId, CARD)).sign).toBe("flipped");
  });

  it("methods that disagree stop the card", async () => {
    serveStatement({ startingBalance: -100, endingBalance: -145, transactions: [{ id: "s1", amount: 45 }] });
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r.evidence.map((e) => e.method)).toEqual(["overlap", "statement"]);
    expect(r.sign).toBeNull();
    expect((await cardView())?.statusText).toBe(PAUSED);
  });

  it("a statement that ties out neither way stops the card", async () => {
    mock.on("GET", "/transactions", { transactions: [], page: { nextPage: null } });
    serveStatement({ startingBalance: -100, endingBalance: -145, transactions: [{ id: "s1", amount: -10 }] });
    expect((await detectCardSign(db, client(), companyId, CARD)).sign).toBeNull();
  });

  it("no evidence at all stops the card", async () => {
    mock.on("GET", "/transactions", { transactions: [], page: { nextPage: null } });
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r).toEqual({ sign: null, evidence: [] });
    expect((await cardView())?.syncState).toBe("paused");
  });

  it("depository accounts get the same overlap check: as-is passes, a flip stops the account", async () => {
    await confirmMapping(db, companyId, CHECKING, { sourceAccountId: await sourceId("Mercury Checking") }, "test");
    expect((await detectCardSign(db, client(), companyId, CHECKING)).sign).toBe("asIs");
    mock.on("GET", "/transactions", {
      transactions: checkingRows.map((r) => ({ id: r.id, accountId: CHECKING, amount: dollars(-r.cents) })),
      page: { nextPage: null },
    });
    expect((await detectCardSign(db, client(), companyId, CHECKING)).sign).toBeNull();
    const checking = (await listMercuryAccounts(db, companyId)).find((a) => a.mercuryAccountId === CHECKING);
    expect(checking?.syncState).toBe("paused");
  });
});
