import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { sourceAccounts } from "../src/db/schema.ts";
import { continuity, createSourceAccount, getBatchReview, type StatementBalances, tieOut } from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { row, starterBooks } from "./import-helpers.ts";

const balances = (beginningCents: bigint | null, endingCents: bigint | null): StatementBalances => ({
  periodStart: "2026-03-01",
  periodEnd: "2026-03-31",
  beginningCents,
  endingCents,
  source: "file",
});
const rows = (...amounts: bigint[]) => amounts.map((amountCents) => ({ amountCents, runningBalanceCents: null }));

describe("tieOut", () => {
  it("bank: beginning + Σ amounts = ending ties out", () => {
    expect(tieOut(rows(25000n, -4025n), balances(100000n, 120975n), "bank")).toEqual({
      status: "tiesOut",
      expectedEndingCents: 120975n,
      differenceCents: 0n,
      firstBreak: null,
    });
  });

  it("bank: an ending 5 cents short is a difference of -5", () => {
    expect(tieOut(rows(25000n, -4025n), balances(100000n, 120970n), "bank")).toMatchObject({
      status: "difference",
      expectedEndingCents: 120975n,
      differenceCents: -5n,
    });
  });

  it("card: owed − Σ amounts; a charge raises what is owed, a payment lowers it", () => {
    expect(tieOut(rows(-12000n, 50000n), balances(50000n, 12000n), "card")).toMatchObject({
      status: "tiesOut",
      expectedEndingCents: 12000n,
    });
  });

  it("a missing ending (or beginning) balance needs balances", () => {
    expect(tieOut(rows(100n), balances(100000n, null), "bank").status).toBe("needsBalances");
    expect(tieOut(rows(100n), balances(null, 100n), "bank").status).toBe("needsBalances");
  });

  it("running balances locate the first row where the stated balance breaks", () => {
    const withRunning = [
      { amountCents: 25000n, runningBalanceCents: 125000n },
      { amountCents: -4025n, runningBalanceCents: 120970n },
    ];
    expect(tieOut(withRunning, balances(100000n, 120970n), "bank").firstBreak).toEqual({
      index: 1,
      computedCents: 120975n,
      statedCents: 120970n,
    });
  });
});

describe("continuity", () => {
  it("connected or a gap against the ledger balance the day before the statement", async () => {
    const db = await newTestDb();
    const books = await starterBooks(db);
    const { id } = await createSourceAccount(
      db,
      books.companyId,
      { name: "Checking", kind: "checking", openingBalance: { date: "2026-01-01", amountCents: 100000n } },
      "test",
    );
    // An opening dated on the period start isn't before it: the books there are 0.00.
    expect(
      await continuity(db, books.companyId, id, { ...balances(0n, 0n), periodStart: "2026-01-01" }, "bank"),
    ).toEqual({ status: "connected", ledgerBalanceCents: 0n });
    expect(await continuity(db, books.companyId, id, balances(100000n, 0n), "bank")).toEqual({
      status: "connected",
      ledgerBalanceCents: 100000n,
    });
    expect(await continuity(db, books.companyId, id, balances(90000n, 0n), "bank")).toEqual({
      status: "gap",
      ledgerBalanceCents: 100000n,
    });
    await books.close();
  });
});

describe("continuity on a first import (A1)", () => {
  async function newChecking() {
    const db = await newTestDb();
    const books = await starterBooks(db);
    const { id } = await createSourceAccount(db, books.companyId, { name: "Checking", kind: "checking" }, "test");
    return { db, books, id };
  }

  it("a first import into an account with no starting balance is a gap against 0.00", async () => {
    const { db, books, id } = await newChecking();
    expect(await continuity(db, books.companyId, id, balances(100000n, 100000n), "bank")).toEqual({
      status: "gap",
      ledgerBalanceCents: 0n,
    });
    await books.close();
  });

  it("a first import that starts at 0.00 connects", async () => {
    const { db, books, id } = await newChecking();
    expect(await continuity(db, books.companyId, id, balances(0n, 0n), "bank")).toEqual({
      status: "connected",
      ledgerBalanceCents: 0n,
    });
    await books.close();
  });

  it("no period start is unknown", async () => {
    const { db, books, id } = await newChecking();
    const unknown = { status: "unknown", ledgerBalanceCents: 0n };
    const noStart = { ...balances(100000n, 100000n), periodStart: null };
    expect(await continuity(db, books.companyId, id, noStart, "bank")).toEqual(unknown);
    // No beginning balance either: nothing to compare.
    expect(await continuity(db, books.companyId, id, balances(null, 100000n), "bank")).toEqual(unknown);
    await books.close();
  });

  it("an account with no ledger is unknown", async () => {
    const { db, books, id } = await newChecking();
    await db.update(sourceAccounts).set({ ledgerId: null }).where(eq(sourceAccounts.id, id));
    expect(await continuity(db, books.companyId, id, balances(100000n, 100000n), "bank")).toEqual({
      status: "unknown",
      ledgerBalanceCents: 0n,
    });
    await books.close();
  });
});

describe("the gate for bank QuickBooks files", () => {
  it("an OFX batch without balances needs balances, not notVerifiable", async () => {
    const db = await newTestDb();
    const books = await starterBooks(db);
    const { id } = await books.account("Checking", "checking");
    const noBalances: StatementBalances = {
      periodStart: null,
      periodEnd: null,
      beginningCents: null,
      endingCents: null,
      source: "file",
    };
    const batchId = await books.stage(id, [row("2026-03-03", "COFFEE", -450n)], {
      format: "ofx",
      balances: noBalances,
    });
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.batch).toMatchObject({ format: "ofx", extractor: "ofx" });
    expect(review.tieOut.status).toBe("needsBalances");
    expect(review.blockers).toContain("NEEDS_BALANCES");
    await books.close();
  });
});
