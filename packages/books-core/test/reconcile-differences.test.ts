import { afterEach, describe, expect, it } from "vitest";
import { closeDatabase } from "../src/db/client.ts";
import { bankTransactions, mercuryStatements } from "../src/db/schema.ts";
import {
  accountRegister,
  createCompany,
  findDifferences,
  postBatch,
  postEntry,
  ReconcileError,
  reconciliationPeriods,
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

type Account = { id: string; ledgerId: string };

/**
 * A bank row on `account` as the books hold one: the bank transaction (`moneyIn` positive = money in) and its entry,
 * whose bank line is debit-positive on the account's ledger against `other` (income or expense by default).
 */
async function bankRow(
  f: Fixture,
  account: Account,
  date: string,
  description: string,
  moneyIn: bigint,
  otherLedgerId?: string,
) {
  const [bt] = await f.books.db
    .insert(bankTransactions)
    .values({ companyId: f.companyId, sourceAccountId: account.id, amountCents: moneyIn, description })
    .returning({ id: bankTransactions.id });
  if (!bt) throw new Error("no bank transaction");
  const other = otherLedgerId ?? (moneyIn > 0n ? f.income : f.expense);
  const lines = [
    { ledgerId: account.ledgerId, amountCents: moneyIn, bankTransactionId: bt.id },
    { ledgerId: other, amountCents: -moneyIn },
  ];
  const entry = await postEntry(
    f.books.db,
    f.companyId,
    { date, description, creationSource: "transaction", lines },
    "t",
  );
  return { entryId: entry.id, bankTransactionId: bt.id };
}

/** A journal-only entry (no bank transaction): debits `debit`, credits `credit`. */
async function journal(f: Fixture, date: string, debit: string, credit: string, cents: bigint, description: string) {
  const lines = [
    { ledgerId: debit, amountCents: cents },
    { ledgerId: credit, amountCents: -cents },
  ];
  const entry = await postEntry(f.books.db, f.companyId, { date, description, creationSource: "manual", lines }, "t");
  return entry.id;
}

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

const differences = (f: Fixture, account: Account, endDate: string) =>
  findDifferences(f.books.db, f.companyId, account.id, endDate);

describe("reconciliation register", () => {
  it("the register runs from the opening balance to the period's ledger balance", async () => {
    const f = await setup();
    await bankRow(f, f.checking, "2026-02-10", "OPENING DEPOSIT", 50_000n);
    await bankRow(f, f.checking, "2026-03-03", "CLIENT PAYMENT", 20_000n);
    await bankRow(f, f.checking, "2026-03-09", "OFFICE DEPOT", -4_500n);
    await bankRow(f, f.checking, "2026-04-02", "NEXT MONTH", 1_000n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 65_500n);
    const register = await accountRegister(f.books.db, f.companyId, f.checking.id, "2026-03-31");
    const periods = await reconciliationPeriods(f.books.db, f.companyId, f.checking.id, 2026, "2026-04-15");
    const march = periods.find((p) => p.endDate === "2026-03-31");
    expect(register).toMatchObject({
      startDate: "2026-03-01",
      endDate: "2026-03-31",
      openingCents: 50_000n,
      closingCents: march?.ledgerCents,
      truncated: false,
    });
    expect(register.closingCents).toBe(65_500n);
    expect(register.lines.map((l) => [l.date, l.description, l.amountCents, l.runningCents])).toEqual([
      ["2026-03-03", "CLIENT PAYMENT", 20_000n, 70_000n],
      ["2026-03-09", "OFFICE DEPOT", -4_500n, 65_500n],
    ]);
  });

  it("journal-only lines appear in the register", async () => {
    const f = await setup();
    await bankRow(f, f.checking, "2026-03-03", "CLIENT PAYMENT", 20_000n);
    const entryId = await journal(f, "2026-03-15", f.checking.ledgerId, f.income, 3_000n, "Owner contribution");
    const register = await accountRegister(f.books.db, f.companyId, f.checking.id, "2026-03-31");
    const line = register.lines.find((l) => l.entryId === entryId);
    expect(line).toMatchObject({
      date: "2026-03-15",
      bankTransactionId: null,
      description: "Owner contribution",
      amountCents: 3_000n,
      runningCents: 23_000n,
    });
    expect(register.closingCents).toBe(23_000n);
  });

  it("a card's register is in amounts owed", async () => {
    const f = await setup();
    await bankRow(f, f.card, "2026-03-05", "AWS", -12_000n);
    await bankRow(f, f.card, "2026-03-20", "PAYMENT THANK YOU", 12_000n);
    const register = await accountRegister(f.books.db, f.companyId, f.card.id, "2026-03-31");
    expect(register.lines.map((l) => [l.amountCents, l.runningCents])).toEqual([
      [12_000n, 12_000n],
      [-12_000n, 0n],
    ]);
  });

  it("an end date that no period ends on is refused", async () => {
    const f = await setup();
    await expect(accountRegister(f.books.db, f.companyId, f.checking.id, "2026-03-15")).rejects.toBeInstanceOf(
      ReconcileError,
    );
    await expect(findDifferences(f.books.db, f.companyId, f.checking.id, "2026-02-30")).rejects.toMatchObject({
      code: "INVALID_DATE",
    });
  });
});

describe("diff finder", () => {
  it("a statement 7.50 above the books flags the 7.50 row as equalsDifference", async () => {
    const f = await setup();
    await bankRow(f, f.checking, "2026-03-02", "CLIENT PAYMENT", 100_000n);
    const coffee = await bankRow(f, f.checking, "2026-03-12", "BLUE BOTTLE COFFEE", -750n);
    await bankRow(f, f.checking, "2026-03-14", "STAPLES", -2_000n);
    // The books hold 972.50; the statement says 980.00.
    await mercury(f, f.checking.ledgerId, "2026-03-31", 98_000n);
    const d = await differences(f, f.checking, "2026-03-31");
    expect(d.differenceCents).toBe(-750n);
    expect(d.suspects).toEqual([
      {
        kind: "equalsDifference",
        date: "2026-03-12",
        amountCents: -750n,
        entryIds: [coffee.entryId],
        bankTransactionIds: [coffee.bankTransactionId],
        description: "BLUE BOTTLE COFFEE",
      },
    ]);
  });

  it("a row booked with the wrong sign is a signFlip suspect", async () => {
    const f = await setup();
    // A card: the 40.00 refund was booked as a 40.00 charge. Mercury's statement (debit-positive) owes 160.00.
    await bankRow(f, f.card, "2026-04-03", "AWS", -20_000n);
    const refund = await bankRow(f, f.card, "2026-04-10", "AWS REFUND", -4_000n);
    await mercury(f, f.card.ledgerId, "2026-04-30", -16_000n);
    const d = await differences(f, f.card, "2026-04-30");
    expect(d.differenceCents).toBe(8_000n);
    expect(d.signReversed).toBe(false);
    expect(d.suspects).toEqual([
      {
        kind: "signFlip",
        date: "2026-04-10",
        amountCents: 4_000n,
        entryIds: [refund.entryId],
        bankTransactionIds: [refund.bankTransactionId],
        description: "AWS REFUND",
      },
    ]);
  });

  it("a statement that is the books' balance with the opposite sign is reported as such", async () => {
    const f = await setup();
    // The card owes 240.00 in the books; the stored statement carries the same 240.00 with the opposite sign.
    await bankRow(f, f.card, "2026-04-03", "AWS", -20_000n);
    await bankRow(f, f.card, "2026-04-10", "GITHUB", -4_000n);
    await mercury(f, f.card.ledgerId, "2026-04-30", 24_000n);
    const d = await differences(f, f.card, "2026-04-30");
    expect(d.differenceCents).toBe(48_000n);
    expect(d.signReversed).toBe(true);
  });

  it("two equal rows two days apart with similar descriptions are duplicates", async () => {
    const f = await setup();
    await bankRow(f, f.checking, "2026-05-01", "CLIENT PAYMENT", 100_000n);
    const a = await bankRow(f, f.checking, "2026-05-03", "AMAZON MKTPLACE 12345678", -2_599n);
    const b = await bankRow(f, f.checking, "2026-05-05", "AMAZON MKTPLACE PMTS", -2_599n);
    await bankRow(f, f.checking, "2026-05-20", "AMAZON WEB SERVICES", -2_599n);
    await bankRow(f, f.checking, "2026-05-06", "UBER TRIP", -2_599n);
    await mercury(f, f.checking.ledgerId, "2026-05-31", 100_000n - 3n * 2_599n);
    const d = await differences(f, f.checking, "2026-05-31");
    expect(d.differenceCents).toBe(-2_599n);
    const duplicates = d.suspects.filter((s) => s.kind === "duplicate");
    expect(duplicates).toEqual([
      {
        kind: "duplicate",
        date: "2026-05-03",
        amountCents: -2_599n,
        entryIds: [a.entryId, b.entryId],
        bankTransactionIds: [a.bankTransactionId, b.bankTransactionId],
        description: "AMAZON MKTPLACE 12345678",
      },
    ]);
    // Every suspect here would close the difference exactly; they are then in date order.
    expect(d.suspects.map((s) => [s.kind, s.date])).toEqual([
      ["duplicate", "2026-05-03"],
      ["equalsDifference", "2026-05-03"],
      ["equalsDifference", "2026-05-05"],
      ["equalsDifference", "2026-05-06"],
      ["equalsDifference", "2026-05-20"],
    ]);
  });

  it("two equal rows on the same date with the same description are duplicates", async () => {
    const f = await setup();
    await bankRow(f, f.checking, "2026-03-02", "CLIENT PAYMENT", 100_000n);
    const a = await bankRow(f, f.checking, "2026-03-10", "ADOBE CREATIVE CLOUD", -5_499n);
    const b = await bankRow(f, f.checking, "2026-03-10", "ADOBE CREATIVE CLOUD", -5_499n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 100_000n - 5_499n);
    const d = await differences(f, f.checking, "2026-03-31");
    const duplicates = d.suspects.filter((s) => s.kind === "duplicate");
    expect(duplicates).toMatchObject([
      { date: "2026-03-10", amountCents: -5_499n, description: "ADOBE CREATIVE CLOUD" },
    ]);
    // Same-day rows have no order of their own, so the pair is compared as a set.
    expect(new Set(duplicates[0]?.entryIds)).toEqual(new Set([a.entryId, b.entryId]));
    expect(new Set(duplicates[0]?.bankTransactionIds)).toEqual(new Set([a.bankTransactionId, b.bankTransactionId]));
  });

  it("a transfer posted from both accounts is a duplicate, whatever the two banks call it", async () => {
    const f = await setup();
    const savings = await f.books.account("Savings", "savings");
    // Checking's row was booked to the Savings ledger, and Savings' own row was posted too: Savings holds it twice.
    const out = await bankRow(f, f.checking, "2026-03-02", "TRANSFER TO MERCURY SAVINGS", -100_000n, savings.ledgerId);
    const inn = await bankRow(f, savings, "2026-03-03", "TRANSFER FROM MERCURY CHECKING", 100_000n);
    await mercury(f, savings.ledgerId, "2026-03-31", 100_000n);
    const d = await differences(f, savings, "2026-03-31");
    expect(d.differenceCents).toBe(100_000n);
    expect(d.suspects.filter((s) => s.kind === "duplicate")).toEqual([
      {
        kind: "duplicate",
        date: "2026-03-02",
        amountCents: 100_000n,
        entryIds: [out.entryId, inn.entryId],
        bankTransactionIds: [inn.bankTransactionId],
        description: "TRANSFER TO MERCURY SAVINGS",
      },
    ]);
  });

  it("suspects that would close the difference exactly come first", async () => {
    const f = await setup();
    await bankRow(f, f.checking, "2026-03-01", "CLIENT PAYMENT", 100_000n);
    // The statement is 10.00 below the books: removing the -10.00 row would widen it; the +10.00 row would close it.
    await bankRow(f, f.checking, "2026-03-05", "ATM FEE", -1_000n);
    await bankRow(f, f.checking, "2026-03-20", "INTEREST", 1_000n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 100_000n - 1_000n);
    const d = await differences(f, f.checking, "2026-03-31");
    expect(d.differenceCents).toBe(1_000n);
    expect(d.suspects.map((s) => [s.kind, s.date, s.amountCents])).toEqual([
      ["equalsDifference", "2026-03-20", 1_000n],
      ["equalsDifference", "2026-03-05", -1_000n],
    ]);
  });

  it("running balances locate the first day the balances diverge", async () => {
    const f = await setup();
    const batchId = await f.books.stage(f.checking.id, [
      row("2026-03-01", "CLIENT PAYMENT", 10_000n, { runningBalanceCents: 10_000n }),
      row("2026-03-02", "STAPLES", -3_000n, { runningBalanceCents: 7_000n }),
      row("2026-03-02", "GUSTO", -1_000n, { runningBalanceCents: 6_000n }),
      row("2026-03-04", "STRIPE", 5_000n, { runningBalanceCents: 11_000n }),
    ]);
    await postBatch(f.books.db, f.companyId, batchId, "t");
    // A 5.00 entry on the 2nd that the bank never saw.
    await journal(f, "2026-03-02", f.expense, f.checking.ledgerId, 500n, "Petty cash");
    const d = await differences(f, f.checking, "2026-03-04");
    expect(d.differenceCents).toBe(-500n);
    expect(d.firstDivergence).toEqual({
      date: "2026-03-02",
      booksCents: 5_500n,
      statementCents: 6_000n,
      basis: "runningBalance",
    });
  });

  it("running balances in a newest-first file are read from the day's latest row", async () => {
    const f = await setup();
    const batchId = await f.books.stage(f.checking.id, [
      row("2026-03-04", "STRIPE", 5_000n, { runningBalanceCents: 11_000n }),
      row("2026-03-02", "GUSTO", -1_000n, { runningBalanceCents: 6_000n }),
      row("2026-03-02", "STAPLES", -3_000n, { runningBalanceCents: 7_000n }),
      row("2026-03-01", "CLIENT PAYMENT", 10_000n, { runningBalanceCents: 10_000n }),
    ]);
    await postBatch(f.books.db, f.companyId, batchId, "t");
    const d = await differences(f, f.checking, "2026-03-04");
    expect(d.differenceCents).toBe(0n);
    expect(d.firstDivergence).toBeNull();
  });

  it("a difference carried in from an earlier period is reported there, not on a day of this one", async () => {
    const f = await setup();
    // February: a 5.00 entry the bank never saw, so the books end 5.00 under the statement and carry it forward.
    await bankRow(f, f.checking, "2026-02-02", "CLIENT PAYMENT", 10_000n);
    await journal(f, "2026-02-10", f.expense, f.checking.ledgerId, 500n, "Petty cash");
    await mercury(f, f.checking.ledgerId, "2026-02-28", 10_000n);
    // March: a statement file whose running balances are all right, starting from the bank's 100.00.
    const batchId = await f.books.stage(
      f.checking.id,
      [
        row("2026-03-03", "STRIPE", 5_000n, { runningBalanceCents: 15_000n }),
        row("2026-03-05", "STAPLES", -2_000n, { runningBalanceCents: 13_000n }),
      ],
      { beginningCents: 10_000n },
    );
    await postBatch(f.books.db, f.companyId, batchId, "t");
    const d = await differences(f, f.checking, "2026-03-05");
    expect(d.differenceCents).toBe(-500n);
    expect(d.firstDivergence).toEqual({
      date: "2026-02-28",
      booksCents: 9_500n,
      statementCents: 10_000n,
      basis: "statementPeriod",
    });
  });

  it("without running balances the first disagreeing statement period is reported", async () => {
    const f = await setup();
    // 2024-03 disagrees; the months after have no statement until 2025-02, which still disagrees.
    await bankRow(f, f.checking, "2024-03-05", "CLIENT PAYMENT", 100_000n);
    await mercury(f, f.checking.ledgerId, "2024-03-31", 120_000n);
    await bankRow(f, f.checking, "2025-02-01", "CLIENT PAYMENT", 20_000n);
    await mercury(f, f.checking.ledgerId, "2025-02-28", 140_000n);
    const d = await differences(f, f.checking, "2025-02-28");
    expect(d.differenceCents).toBe(-20_000n);
    expect(d.firstDivergence).toEqual({
      date: "2024-03-31",
      booksCents: 100_000n,
      statementCents: 120_000n,
      basis: "statementPeriod",
    });
  });

  it("only the run of disagreeing periods that reaches the period asked about is reported", async () => {
    const f = await setup();
    // March is 5.00 short; an April correction fixes it; April and May agree; June and July are 10.00 short.
    await bankRow(f, f.checking, "2024-03-05", "CLIENT PAYMENT", 100_000n);
    await mercury(f, f.checking.ledgerId, "2024-03-31", 100_500n);
    await journal(f, "2024-04-02", f.checking.ledgerId, f.income, 500n, "Correction");
    await mercury(f, f.checking.ledgerId, "2024-04-30", 100_500n);
    await mercury(f, f.checking.ledgerId, "2024-05-31", 100_500n);
    await bankRow(f, f.checking, "2024-06-10", "STAPLES", -2_000n);
    await mercury(f, f.checking.ledgerId, "2024-06-30", 99_500n);
    await mercury(f, f.checking.ledgerId, "2024-07-31", 99_500n);
    const july = await differences(f, f.checking, "2024-07-31");
    expect(july.firstDivergence).toEqual({
      date: "2024-06-30",
      booksCents: 98_500n,
      statementCents: 99_500n,
      basis: "statementPeriod",
    });
    const may = await differences(f, f.checking, "2024-05-31");
    expect(may.differenceCents).toBe(0n);
    expect(may.firstDivergence).toBeNull();
  });

  it("an agreeing period has no divergence and no suspects", async () => {
    const f = await setup();
    await bankRow(f, f.checking, "2026-03-02", "CLIENT PAYMENT", 100_000n);
    await bankRow(f, f.checking, "2026-03-03", "AMAZON MKTPLACE", -2_599n);
    await bankRow(f, f.checking, "2026-03-04", "AMAZON MKTPLACE", -2_599n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 100_000n - 5_198n);
    const d = await differences(f, f.checking, "2026-03-31");
    expect(d).toEqual({ differenceCents: 0n, signReversed: false, firstDivergence: null, suspects: [] });
  });

  it("a period without a statement still shows duplicates", async () => {
    const f = await setup();
    const a = await bankRow(f, f.checking, "2026-03-03", "AMAZON MKTPLACE", -2_599n);
    const b = await bankRow(f, f.checking, "2026-03-04", "AMAZON MKTPLACE", -2_599n);
    const d = await differences(f, f.checking, "2026-03-31");
    expect(d.differenceCents).toBeNull();
    expect(d.firstDivergence).toBeNull();
    expect(d.suspects).toMatchObject([{ kind: "duplicate", entryIds: [a.entryId, b.entryId] }]);
  });
});
