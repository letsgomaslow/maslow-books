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
  "Card sync paused: we couldn't confirm how Mercury signs this card's amounts. Nothing was added for Mercury credit card.";

let db: BooksDb;
let mock: MercuryMock;
let companyId: string;
/**
 * The card's banking ids already in the books, with their cents as posted: the card line's sign (charges negative),
 * so `amount_cents` and the books' amount agree here (a real export stores card charges positive instead).
 */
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

type Line = { id: string; amount: number };
/** Card transactions Mercury returns beyond the overlap rows (a statement's lines). */
let statementLines: Line[];
/** Extra transactions served for any account query (a mock that ignores `accountId[]`). */
let leaked: (Line & { accountId: string })[];

/**
 * The mock's transactions. For the card: the first `count` stored rows' ids with `sign(cents)` as their banking
 * amount (no overlap rows when `sign` is null), plus `statementLines`. For checking: its stored rows as-is.
 */
function serveCard(sign: ((cents: bigint, i: number) => bigint) | null, count = Number.POSITIVE_INFINITY) {
  mock.on("GET", "/transactions", (req) => {
    const account = req.query.get("accountId[]");
    const overlap = sign === null ? [] : cardRows.slice(0, count);
    const own =
      account === CARD
        ? [
            ...overlap.map((r, i) => ({
              id: r.id,
              accountId: CARD,
              kind: "creditCardTransaction",
              amount: dollars(sign?.(r.cents, i) ?? 0n),
            })),
            ...statementLines.map((l) => ({ ...l, accountId: CARD, kind: "creditCardTransaction" })),
          ]
        : [];
    const checking =
      account === CHECKING
        ? checkingRows.map((r) => ({ id: r.id, accountId: CHECKING, amount: dollars(r.cents) }))
        : [];
    return { body: { transactions: [...own, ...checking, ...leaked], page: { nextPage: null } } };
  });
}

/** A credit statement in Mercury's documented shape: balances under `details.accountDetails`, an id list of lines. */
const documented = (id: string, startDate: string, endDate: string, start: number, end: number, ids: string[]) => ({
  id,
  startDate,
  endDate,
  details: { accountDetails: { startingBalance: start, endingBalance: end } },
  transactions: ids,
});

/** The latest closed statement ends 2026-09-30; its lines are served as card transactions. */
function serveStatement(statement: { startingBalance: number; endingBalance: number; transactions: Line[] }) {
  statementLines = statement.transactions;
  const ids = statement.transactions.map((t) => t.id);
  mock.on("GET", `/credit/${CARD}/statements`, {
    statements: [
      documented("st-open", "2099-01-01", "2099-01-31", 0, 999, []),
      documented("st-1", "2026-09-01", "2026-09-30", statement.startingBalance, statement.endingBalance, ids),
      documented("st-0", "2026-08-01", "2026-08-31", 1, 1, []),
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
  statementLines = [];
  leaked = [];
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
    serveCard(null);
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
    serveCard(null);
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
    serveCard(null);
    serveStatement({ startingBalance: -100, endingBalance: -145, transactions: [{ id: "s1", amount: -10 }] });
    expect((await detectCardSign(db, client(), companyId, CARD)).sign).toBeNull();
  });

  it("no evidence at all stops the card", async () => {
    serveCard(null);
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

  it("a depository account with 2 flipped matches pauses (too few to confirm, enough to veto)", async () => {
    await confirmMapping(db, companyId, CHECKING, { sourceAccountId: await sourceId("Mercury Checking") }, "test");
    mock.on("GET", "/transactions", {
      transactions: checkingRows.slice(0, 2).map((r) => ({ id: r.id, accountId: CHECKING, amount: dollars(-r.cents) })),
      page: { nextPage: null },
    });
    const r = await detectCardSign(db, client(), companyId, CHECKING);
    expect(r.sign).toBeNull();
    expect(r.evidence[0]).toMatchObject({ method: "overlap", matches: 2, agreeing: 2 });
  });

  it("a depository account with 2 as-is matches is ready (nothing points the other way)", async () => {
    await confirmMapping(db, companyId, CHECKING, { sourceAccountId: await sourceId("Mercury Checking") }, "test");
    mock.on("GET", "/transactions", {
      transactions: checkingRows.slice(0, 2).map((r) => ({ id: r.id, accountId: CHECKING, amount: dollars(r.cents) })),
      page: { nextPage: null },
    });
    expect((await detectCardSign(db, client(), companyId, CHECKING)).sign).toBe("asIs");
  });

  it("a card with 2 flipped overlap rows and an as-is statement pauses", async () => {
    serveCard((c) => -c, 2);
    serveStatement({ startingBalance: -100, endingBalance: -145, transactions: [{ id: "s1", amount: -45 }] });
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r.evidence.map((e) => [e.method, e.matches, e.agreeing])).toEqual([
      ["overlap", 2, 2],
      ["statement", 1, 1],
    ]);
    expect(r.sign).toBeNull();
  });

  it("a card with 2 as-is overlap rows and an as-is statement is as-is", async () => {
    serveCard((c) => c, 2);
    serveStatement({ startingBalance: -100, endingBalance: -145, transactions: [{ id: "s1", amount: -45 }] });
    expect((await detectCardSign(db, client(), companyId, CARD)).sign).toBe("asIs");
  });
});

describe("credit statement shape", () => {
  it("falls back to top-level balances (and inline line amounts) when details.accountDetails is absent", async () => {
    serveCard(null);
    mock.on("GET", `/credit/${CARD}/statements`, {
      statements: [
        {
          id: "flat",
          startDate: "2026-09-01",
          endDate: "2026-09-30",
          startingBalance: -100,
          endingBalance: -145,
          transactions: [{ id: "f1", amount: -45 }],
        },
      ],
    });
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r.sign).toBe("asIs");
    expect(r.evidence[0]).toMatchObject({ method: "statement", matches: 1, agreeing: 1 });
  });

  it("a statement without balances is no evidence: never a veto, so strong overlap still confirms", async () => {
    mock.on("GET", `/credit/${CARD}/statements`, {
      statements: [{ id: "bare", startDate: "2026-09-01", endDate: "2026-09-30", details: {}, transactions: [] }],
    });
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r.sign).toBe("asIs");
    expect(r.evidence.map((e) => e.method)).toEqual(["overlap"]);
  });

  it("a statement listing a line Mercury doesn't return is no evidence, and alone confirms nothing", async () => {
    serveCard(null);
    mock.on("GET", `/credit/${CARD}/statements`, {
      statements: [documented("st-1", "2026-09-01", "2026-09-30", -100, -145, ["missing"])],
    });
    expect(await detectCardSign(db, client(), companyId, CARD)).toEqual({ sign: null, evidence: [] });
  });
});

describe("account scoping", () => {
  it("the overlap compares only rows booked to the mapped source account", async () => {
    // Mercury returns checking's banking ids on the card query, with the opposite sign; they must not count.
    leaked = checkingRows.map((r) => ({ id: r.id, accountId: CARD, amount: dollars(-r.cents) }));
    const r = await detectCardSign(db, client(), companyId, CARD);
    expect(r.sign).toBe("asIs");
    expect(r.evidence[0]).toMatchObject({ method: "overlap", matches: 4, agreeing: 4 });
  });
});

describe("re-mapping (C1 minor M13)", () => {
  it("a re-mapped account is checked again, never trusted on the old account's evidence", async () => {
    await detectCardSign(db, client(), companyId, CARD);
    expect((await cardView())?.syncState).toBe("ready");
    const { createSourceAccount } = await import("../src/index.ts");
    const other = await createSourceAccount(db, companyId, { name: "Other card", kind: "creditCard" }, "test");
    await confirmMapping(db, companyId, CARD, { sourceAccountId: other.id }, "test");
    expect(await cardView()).toMatchObject({ cardSign: null, cardSignEvidence: null, syncState: "signUnchecked" });
  });

  it("confirming the same account again keeps the confirmed sign", async () => {
    await detectCardSign(db, client(), companyId, CARD);
    await confirmMapping(db, companyId, CARD, { sourceAccountId: await sourceId("Mercury Credit") }, "test");
    expect(await cardView()).toMatchObject({ cardSign: "asIs", syncState: "ready" });
  });
});
