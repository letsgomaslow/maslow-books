import { describe, expect, it } from "vitest";
import { continuity, createSourceAccount, type StatementBalances, tieOut } from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { starterBooks } from "./import-helpers.ts";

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
  it("first import, then connected or a gap against the ledger balance the day before the statement", async () => {
    const db = await newTestDb();
    const books = await starterBooks(db);
    const { id } = await createSourceAccount(
      db,
      books.companyId,
      { name: "Checking", kind: "checking", openingBalance: { date: "2026-01-01", amountCents: 100000n } },
      "test",
    );
    expect(
      await continuity(db, books.companyId, id, { ...balances(0n, 0n), periodStart: "2026-01-01" }, "bank"),
    ).toEqual({ status: "firstImport", ledgerBalanceCents: 0n });
    expect(await continuity(db, books.companyId, id, balances(100000n, 0n), "bank")).toEqual({
      status: "connected",
      ledgerBalanceCents: 100000n,
    });
    expect((await continuity(db, books.companyId, id, balances(90000n, 0n), "bank")).status).toBe("gap");
    await books.close();
  });
});
