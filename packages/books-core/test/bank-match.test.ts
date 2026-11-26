import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { closeDatabase } from "../src/db/client.ts";
import { mercuryStatements, sourceAccounts } from "../src/db/schema.ts";
import {
  bankMatch,
  createCompany,
  lastMonthEnd,
  markReconciled,
  postBatch,
  postEntry,
  setTypedStatementBalance,
  undoBatch,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, booksFor, row } from "./import-helpers.ts";

interface Fixture {
  books: Books;
  companyId: string;
  checking: { id: string; ledgerId: string };
  card: { id: string; ledgerId: string };
  income: string;
  expense: string;
}

const open: Books[] = [];
afterEach(async () => {
  for (const books of open.splice(0)) {
    await books.close();
    await closeDatabase(books.db);
  }
});

/** A starter business from 2024 with a checking and a card source account, and nothing posted yet. */
async function setup(): Promise<Fixture> {
  const db = await newTestDb();
  const { id: companyId } = await createCompany(db, { name: "Acme", booksStartDate: "2024-01-01", chart: "starter" });
  const books = await booksFor(db, companyId);
  open.push(books);
  return {
    books,
    companyId,
    checking: await books.account("Checking", "checking"),
    card: await books.account("Card", "creditCard"),
    income: await books.ledger("41000"),
    expense: await books.ledger("54020"),
  };
}

async function post(f: Fixture, date: string, debit: string, credit: string, cents: bigint): Promise<void> {
  const lines = [
    { ledgerId: debit, amountCents: cents },
    { ledgerId: credit, amountCents: -cents },
  ];
  await postEntry(
    f.books.db,
    f.companyId,
    { date, description: `Entry ${date}`, creationSource: "manual", lines },
    "t",
  );
}

const deposit = (f: Fixture, date: string, cents: bigint) => post(f, date, f.checking.ledgerId, f.income, cents);
const charge = (f: Fixture, date: string, cents: bigint) => post(f, date, f.expense, f.card.ledgerId, cents);

/** A Mercury statement row as the sync stores it: `expectedCents` is debit-positive (a card owes a negative). */
async function mercury(f: Fixture, ledgerId: string, endDate: string, expectedCents: bigint): Promise<void> {
  await f.books.db.insert(mercuryStatements).values({
    companyId: f.companyId,
    mercuryAccountId: `m-${ledgerId}`,
    endDate,
    ledgerId,
    endingCents: 0n,
    expectedCents,
  });
}

const typed = (f: Fixture, endDate: string, endingCents: bigint | null, id = f.checking.id) =>
  setTypedStatementBalance(f.books.db, f.companyId, { sourceAccountId: id, endDate, endingCents }, "t");

const checkingMatch = async (f: Fixture, window: { after: string | null; through: string }) => {
  const match = await bankMatch(f.books.db, f.companyId, window);
  return { match, checking: match.accounts.find((a) => a.sourceAccountId === f.checking.id) };
};

describe("bankMatch", () => {
  it("a period with a statement and a non-zero difference counts as doesn't match", async () => {
    const f = await setup();
    await deposit(f, "2026-03-05", 100_000n);
    await typed(f, "2026-03-31", 95_000n);
    const { match, checking } = await checkingMatch(f, { after: "2026-02-28", through: "2026-03-31" });
    expect(match).toMatchObject({ mismatched: 1, noStatement: 0 });
    expect(checking).toEqual({
      sourceAccountId: f.checking.id,
      name: "Checking",
      mismatchedEnds: ["2026-03-31"],
      noStatementEnds: [],
    });
  });

  it("a month with no statement counts only as no statement", async () => {
    const f = await setup();
    await deposit(f, "2026-01-05", 1_000n);
    await deposit(f, "2026-02-05", 1_000n);
    const { match, checking } = await checkingMatch(f, { after: "2025-12-31", through: "2026-02-28" });
    expect(match).toMatchObject({ mismatched: 0, noStatement: 2 });
    expect(checking?.noStatementEnds).toEqual(["2026-01-31", "2026-02-28"]);
    expect(checking?.mismatchedEnds).toEqual([]);
  });

  it("a ready period counts as neither", async () => {
    const f = await setup();
    await deposit(f, "2026-03-05", 100_000n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 100_000n);
    const match = await bankMatch(f.books.db, f.companyId, { after: "2026-02-28", through: "2026-03-31" });
    expect(match).toEqual({ mismatched: 0, noStatement: 0, accounts: [] });
  });

  it("a reconciled period counts as neither", async () => {
    const f = await setup();
    await deposit(f, "2026-03-05", 100_000n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 100_000n);
    const at = { sourceAccountId: f.checking.id, endDate: "2026-03-31" };
    await markReconciled(f.books.db, f.companyId, at, "t");
    const match = await bankMatch(f.books.db, f.companyId, { after: "2026-02-28", through: "2026-03-31" });
    expect(match).toEqual({ mismatched: 0, noStatement: 0, accounts: [] });
  });

  it("a stale period at zero counts as neither; with a difference it counts as doesn't match", async () => {
    const f = await setup();
    await deposit(f, "2026-03-05", 100_000n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 100_000n);
    await markReconciled(f.books.db, f.companyId, { sourceAccountId: f.checking.id, endDate: "2026-03-31" }, "t");
    const window = { after: "2026-02-28", through: "2026-03-31" };
    // The books and the statement both moved after the mark: stale, yet they agree, so it counts as neither.
    await deposit(f, "2026-03-20", 1_000n);
    await f.books.db
      .update(mercuryStatements)
      .set({ expectedCents: 101_000n })
      .where(eq(mercuryStatements.endDate, "2026-03-31"));
    expect((await bankMatch(f.books.db, f.companyId, window)).mismatched).toBe(0);
    expect((await bankMatch(f.books.db, f.companyId, window)).noStatement).toBe(0);
    await deposit(f, "2026-03-22", 1_000n);
    expect(await checkingMatch(f, window)).toMatchObject({ checking: { mismatchedEnds: ["2026-03-31"] } });
  });

  it("a stale period with no statement counts as neither", async () => {
    const f = await setup();
    const batchId = await f.books.stage(f.checking.id, [row("2026-06-03", "DEPOSIT", 20_000n)], { format: "csv" });
    await postBatch(f.books.db, f.companyId, batchId, "t");
    await markReconciled(f.books.db, f.companyId, { sourceAccountId: f.checking.id, endDate: "2026-06-03" }, "t");
    await undoBatch(f.books.db, f.companyId, batchId, "t");
    const match = await bankMatch(f.books.db, f.companyId, { after: "2026-05-31", through: "2026-06-30" });
    expect(match).toEqual({ mismatched: 0, noStatement: 0, accounts: [] });
  });

  it("an idle $0 month counts as neither", async () => {
    const f = await setup();
    await mercury(f, f.card.ledgerId, "2026-02-14", 0n);
    const match = await bankMatch(f.books.db, f.companyId, { after: "2025-12-31", through: "2026-02-28" });
    expect(match).toEqual({ mismatched: 0, noStatement: 0, accounts: [] });
  });

  it("archived accounts are left out", async () => {
    const f = await setup();
    await deposit(f, "2026-01-05", 1_000n);
    await charge(f, "2026-02-03", 500n);
    const window = { after: "2025-12-31", through: "2026-02-28" };
    // Checking misses Jan and Feb; the card misses a February period, the same calendar month: 2 months.
    expect((await bankMatch(f.books.db, f.companyId, window)).noStatement).toBe(2);
    await f.books.db.update(sourceAccounts).set({ archived: true }).where(eq(sourceAccounts.id, f.checking.id));
    const { match, checking } = await checkingMatch(f, window);
    expect(match.noStatement).toBe(1);
    expect(checking).toBeUndefined();
  });

  it("a card statement ending on the 14th is its own period", async () => {
    const f = await setup();
    await charge(f, "2026-03-03", 500n);
    await typed(f, "2026-03-14", -900n, f.card.id);
    const match = await bankMatch(f.books.db, f.companyId, { after: "2026-02-28", through: "2026-03-14" });
    expect(match.mismatched).toBe(1);
    expect(match.accounts.find((a) => a.sourceAccountId === f.card.id)?.mismatchedEnds).toEqual(["2026-03-14"]);
  });

  it("counts only the periods after the close date and through the end date", async () => {
    const f = await setup();
    await deposit(f, "2025-11-05", 1_000n);
    await deposit(f, "2026-01-05", 1_000n);
    await charge(f, "2026-02-03", 500n);
    await mercury(f, f.card.ledgerId, "2026-02-14", -500n);
    const count = async (w: { after: string | null; through: string }) =>
      (await bankMatch(f.books.db, f.companyId, w)).noStatement;
    // Checking: Jan and Feb have no statement; the card's Feb 14 statement agrees (ready: neither).
    expect(await count({ after: "2025-12-31", through: "2026-02-28" })).toBe(2);
    // March adds checking's month and the card's Feb 15 to Mar 31 period (no activity, but it owes 5.00): both are
    // March, one calendar month.
    expect(await count({ after: "2025-12-31", through: "2026-03-31" })).toBe(3);
    // From the books start, Nov 2025 and Dec 2025 (checking's 5.00 since November) join Jan and Feb.
    expect(await count({ after: null, through: "2026-02-28" })).toBe(4);
  });

  it("months are distinct calendar months across accounts: two accounts off in the same month count as 1", async () => {
    const f = await setup();
    await deposit(f, "2026-03-05", 100_000n);
    await charge(f, "2026-03-03", 500n);
    await typed(f, "2026-03-31", 95_000n);
    await typed(f, "2026-03-14", -900n, f.card.id);
    const off = await bankMatch(f.books.db, f.companyId, { after: "2026-02-28", through: "2026-03-31" });
    expect(off.mismatched).toBe(1);
    // Each account still lists its own end dates.
    expect(off.accounts.flatMap((a) => a.mismatchedEnds).sort()).toEqual(["2026-03-14", "2026-03-31"]);
    await deposit(f, "2026-04-05", 1_000n);
    await charge(f, "2026-04-03", 500n);
    const missing = await bankMatch(f.books.db, f.companyId, { after: "2026-03-31", through: "2026-04-30" });
    expect(missing.noStatement).toBe(1);
    expect(missing.accounts.filter((a) => a.noStatementEnds.length > 0)).toHaveLength(2);
  });

  it("a different period with a zero ledger counts as doesn't match", async () => {
    const f = await setup();
    await typed(f, "2026-01-31", 5_000n);
    const { match } = await checkingMatch(f, { after: "2025-12-31", through: "2026-01-31" });
    expect(match.mismatched).toBe(1);
  });
});

describe("lastMonthEnd", () => {
  it("is the last day of the month before today's", () => {
    expect(lastMonthEnd("2026-11-26")).toBe("2026-10-31");
    expect(lastMonthEnd("2026-03-01")).toBe("2026-02-28");
    expect(lastMonthEnd("2024-03-10")).toBe("2024-02-29");
    expect(lastMonthEnd("2026-01-15")).toBe("2025-12-31");
  });
});
