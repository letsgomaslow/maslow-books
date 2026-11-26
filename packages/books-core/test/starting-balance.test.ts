import { afterEach, describe, expect, it } from "vitest";
import { closeDatabase } from "../src/db/client.ts";
import {
  constantGapFix,
  createSourceAccount,
  getBatchReview,
  listSourceAccounts,
  type NormalizedRow,
  type OpeningBalance,
  postBatch,
  postEntry,
  reconciliationPeriods,
  type SourceAccountKind,
  type StatementKind,
  setCloseDate,
  setTypedStatementBalance,
  startingBalanceFix,
  updateSourceAccount,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";

const TODAY = "2026-03-15";

const open: Books[] = [];
afterEach(async () => {
  for (const books of open.splice(0)) {
    await books.close();
    await closeDatabase(books.db);
  }
});

/** A starter business (books start 2025-01-01) with nothing posted. */
async function setup(): Promise<Books> {
  const books = await starterBooks(await newTestDb());
  open.push(books);
  return books;
}

async function account(b: Books, name: string, kind: SourceAccountKind, openingBalance?: OpeningBalance) {
  return createSourceAccount(b.db, b.companyId, { name, kind, openingBalance }, "t");
}

/** Stages `rows` as a tied-out statement file starting at `beginningCents` and posts it. */
async function postStatement(
  b: Books,
  accountId: string,
  rows: NormalizedRow[],
  beginningCents: bigint,
  kind: StatementKind = "bank",
) {
  const batchId = await b.stage(accountId, rows, { beginningCents, kind });
  await postBatch(b.db, b.companyId, batchId, "t");
}

async function typed(b: Books, sourceAccountId: string, endDate: string, endingCents: bigint) {
  await setTypedStatementBalance(b.db, b.companyId, { sourceAccountId, endDate, endingCents }, "t");
}

const gap = (on: string, booksMinusStatementCents: bigint) => ({ on, booksMinusStatementCents });

describe("SourceAccountView.startingBalance", () => {
  it("an account opened with a starting balance shows it", async () => {
    const b = await setup();
    const opened = await account(b, "Checking", "checking", { date: "2025-12-31", amountCents: 100000n });
    expect(opened.startingBalance).toEqual({ date: "2025-12-31", amountCents: 100000n, shared: false });
    const card = await account(b, "Card", "creditCard", { date: "2025-12-31", amountCents: 25000n });
    expect(card.startingBalance).toEqual({ date: "2025-12-31", amountCents: 25000n, shared: false });
    const bare = await account(b, "Savings", "savings");
    expect(bare.startingBalance).toBeNull();
    const listed = await listSourceAccounts(b.db, b.companyId);
    expect(listed.map((a) => [a.name, a.startingBalance?.amountCents ?? null])).toEqual([
      ["Checking", 100000n],
      ["Savings", null],
      ["Card", 25000n],
    ]);
  });

  it("a shared opening entry offers no fix and shows shared", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking");
    const savings = await account(b, "Savings", "savings");
    const lines = [
      { ledgerId: checking.ledgerId ?? "", amountCents: 100000n },
      { ledgerId: savings.ledgerId ?? "", amountCents: 50000n },
      { ledgerId: await b.ledger("80100"), amountCents: -150000n },
    ];
    const entry = { date: "2025-12-31", description: "Opening balances", creationSource: "manual" as const, lines };
    await postEntry(b.db, b.companyId, { ...entry, isOpeningBalance: true }, "t");
    const views = await listSourceAccounts(b.db, b.companyId);
    expect(views.map((v) => v.startingBalance)).toEqual([
      { date: "2025-12-31", amountCents: 100000n, shared: true },
      { date: "2025-12-31", amountCents: 50000n, shared: true },
    ]);
    // Every statement is off by the same 1,000.00: an unshared account would be offered the fix.
    await typed(b, checking.id, "2026-01-31", 200000n);
    await typed(b, checking.id, "2026-02-28", 200000n);
    expect(await constantGapFix(b.db, b.companyId, checking.id, TODAY)).toBeNull();
    expect(await startingBalanceFix(b.db, b.companyId, checking.id, gap("2026-02-28", -100000n), TODAY)).toBeNull();
  });
});

describe("startingBalanceFix", () => {
  it("a first-import gap with no starting balance offers Start at the statement's beginning the day before", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking");
    expect(await startingBalanceFix(b.db, b.companyId, checking.id, gap("2026-02-28", -100000n), TODAY)).toEqual({
      sourceAccountId: checking.id,
      accountName: "Checking",
      accountClass: "bank",
      date: "2026-02-28",
      amountCents: 100000n,
      currentCents: null,
      differenceCents: -100000n,
      lockedThrough: null,
    });
  });

  it("with no starting balance, the date is the day before the account's first line when that is earlier", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking");
    const lines = [
      { ledgerId: checking.ledgerId ?? "", amountCents: 5000n },
      { ledgerId: await b.ledger("41000"), amountCents: -5000n },
    ];
    await postEntry(
      b.db,
      b.companyId,
      { date: "2026-02-10", description: "Sale", creationSource: "manual", lines },
      "t",
    );
    const fix = await startingBalanceFix(b.db, b.companyId, checking.id, gap("2026-02-28", -100000n), TODAY);
    expect(fix?.date).toBe("2026-02-09");
  });

  it("card: 250.00 more owed than the books offers 250.00 owed", async () => {
    const b = await setup();
    const card = await account(b, "Card", "creditCard");
    const fix = await startingBalanceFix(b.db, b.companyId, card.id, gap("2026-02-28", -25000n), TODAY);
    expect(fix).toMatchObject({ accountClass: "card", amountCents: 25000n, differenceCents: -25000n });
  });

  it("an existing starting balance is changed on its own date", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2025-12-31", amountCents: 90000n });
    // The statement starts the day after the starting balance: no room for a missed month.
    const fix = await startingBalanceFix(b.db, b.companyId, checking.id, gap("2025-12-31", -10000n), TODAY);
    expect(fix).toMatchObject({ date: "2025-12-31", amountCents: 100000n, currentCents: 90000n });
  });

  it("a statement starting before the starting balance's date offers no fix", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2026-02-28", amountCents: 90000n });
    expect(await startingBalanceFix(b.db, b.companyId, checking.id, gap("2026-01-31", -10000n), TODAY)).toBeNull();
    const onTheDate = await startingBalanceFix(b.db, b.companyId, checking.id, gap("2026-02-28", -10000n), TODAY);
    expect(onTheDate?.date).toBe("2026-02-28");
  });

  it("a fix dated inside locked months says lockedThrough", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2025-12-31", amountCents: 90000n });
    const before = await startingBalanceFix(b.db, b.companyId, checking.id, gap("2025-12-31", -10000n), TODAY);
    expect(before?.lockedThrough).toBeNull();
    await setCloseDate(b.db, b.companyId, "2026-01-31", "t");
    const fix = await startingBalanceFix(b.db, b.companyId, checking.id, gap("2025-12-31", -10000n), TODAY);
    expect(fix).toMatchObject({ date: "2025-12-31", lockedThrough: "2026-01-31" });
  });

  it("a loan or an unknown account gets no fix; constantGapFix refuses them with UNKNOWN_ACCOUNT", async () => {
    const b = await setup();
    const loan = await account(b, "Loan", "loan");
    expect(await startingBalanceFix(b.db, b.companyId, loan.id, gap("2026-02-28", -100n), TODAY)).toBeNull();
    expect(await startingBalanceFix(b.db, b.companyId, "nope", gap("2026-02-28", -100n), TODAY)).toBeNull();
    await expect(constantGapFix(b.db, b.companyId, loan.id, TODAY)).rejects.toMatchObject({ code: "UNKNOWN_ACCOUNT" });
    await expect(constantGapFix(b.db, b.companyId, "nope", TODAY)).rejects.toMatchObject({ code: "UNKNOWN_ACCOUNT" });
  });

  it("no gap, no fix", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking");
    expect(await startingBalanceFix(b.db, b.companyId, checking.id, gap("2026-02-28", 0n), TODAY)).toBeNull();
    await postStatement(b, checking.id, [row("2026-01-02", "Sale", 10000n), row("2026-01-31", "Fee", -500n)], 0n);
    await postStatement(b, checking.id, [row("2026-02-02", "Sale", 3000n), row("2026-02-28", "Fee", -500n)], 9500n);
    expect(await constantGapFix(b.db, b.companyId, checking.id, TODAY)).toBeNull();
  });
});

describe("import review: changing an existing starting balance needs evidence (missed month)", () => {
  const FEB = [row("2026-02-02", "Sale", 3000n), row("2026-02-27", "Fee", -1000n)];

  it("an opening on Dec 31 and a staged February file, with no stored statement, offer nothing", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2025-12-31", amountCents: 90000n });
    const batchId = await b.stage(checking.id, FEB, { beginningCents: 100000n });
    const review = await getBatchReview(b.db, b.companyId, batchId);
    expect(review.continuity).toEqual({ status: "gap", ledgerBalanceCents: 90000n });
    expect(review.startingBalanceFix).toBeNull();
  });

  it("a typed balance for the missed month itself is no evidence: no offer", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2025-12-31", amountCents: 90000n });
    // January was never imported: its typed balance is off by the same 100.00 only because its activity is missing.
    await typed(b, checking.id, "2026-01-31", 100000n);
    const batchId = await b.stage(checking.id, FEB, { beginningCents: 100000n });
    const review = await getBatchReview(b.db, b.companyId, batchId);
    expect(review.continuity).toEqual({ status: "gap", ledgerBalanceCents: 90000n });
    expect(review.startingBalanceFix).toBeNull();
  });

  it("an opening inside January whose own line is January's only activity is no evidence: no offer", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2026-01-10", amountCents: 90000n });
    // Jan 11–31 may be the missed stretch: the typed balance is off by 100.00, and only the opening is in January.
    await typed(b, checking.id, "2026-01-31", 100000n);
    const batchId = await b.stage(checking.id, FEB, { beginningCents: 100000n });
    const review = await getBatchReview(b.db, b.companyId, batchId);
    expect(review.continuity).toEqual({ status: "gap", ledgerBalanceCents: 90000n });
    expect(review.startingBalanceFix).toBeNull();
  });

  it("the same opening plus a real January transaction after it is evidence: Change", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2026-01-10", amountCents: 90000n });
    const lines = [
      { ledgerId: checking.ledgerId ?? "", amountCents: 5000n },
      { ledgerId: await b.ledger("41000"), amountCents: -5000n },
    ];
    const sale = { date: "2026-01-15", description: "Sale", creationSource: "manual" as const, lines };
    await postEntry(b.db, b.companyId, sale, "t");
    // The books end January at 950.00, the typed statement at 1,050.00: off by the same 100.00 as February's file.
    await typed(b, checking.id, "2026-01-31", 105000n);
    const batchId = await b.stage(checking.id, FEB, { beginningCents: 105000n });
    const review = await getBatchReview(b.db, b.companyId, batchId);
    expect(review.continuity).toEqual({ status: "gap", ledgerBalanceCents: 95000n });
    expect(review.startingBalanceFix).toMatchObject({
      date: "2026-01-10",
      amountCents: 100000n,
      currentCents: 90000n,
      differenceCents: -10000n,
    });
  });

  it("an opening on Jan 31, the day before the February file starts, offers Change", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2026-01-31", amountCents: 90000n });
    const rows = [row("2026-02-01", "Sale", 3000n), row("2026-02-27", "Fee", -1000n)];
    const batchId = await b.stage(checking.id, rows, { beginningCents: 100000n });
    const review = await getBatchReview(b.db, b.companyId, batchId);
    expect(review.startingBalanceFix).toMatchObject({
      date: "2026-01-31",
      amountCents: 100000n,
      currentCents: 90000n,
      differenceCents: -10000n,
    });
  });

  it("an opening on Dec 31 and a posted January statement off by the same amount offer Change", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2025-12-31", amountCents: 90000n });
    // January's statement starts at 1,000.00: the books end January 100.00 short of it, as February's file shows.
    await postStatement(b, checking.id, [row("2026-01-02", "Sale", 10000n), row("2026-01-31", "Fee", -2000n)], 100000n);
    const batchId = await b.stage(checking.id, FEB, { beginningCents: 108000n });
    const review = await getBatchReview(b.db, b.companyId, batchId);
    expect(review.continuity).toEqual({ status: "gap", ledgerBalanceCents: 98000n });
    expect(review.startingBalanceFix).toMatchObject({
      date: "2025-12-31",
      amountCents: 100000n,
      currentCents: 90000n,
      differenceCents: -10000n,
    });
  });
});

describe("constantGapFix", () => {
  it("a single month off by a missing transaction offers no fix", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking");
    // January matches; February's statement starts 7.50 lower than January ended: a charge the books don't have.
    await postStatement(b, checking.id, [row("2026-01-02", "Sale", 50000n), row("2026-01-31", "Rent", -10000n)], 0n);
    await postStatement(b, checking.id, [row("2026-02-02", "Sale", 20000n), row("2026-02-28", "Fee", -5000n)], 39250n);
    expect(await constantGapFix(b.db, b.companyId, checking.id, TODAY)).toBeNull();
    expect(await startingBalanceFix(b.db, b.companyId, checking.id, gap("2026-01-31", 750n), TODAY)).toBeNull();
  });

  it("two statements off by the same amount offer the fix", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2025-12-31", amountCents: 50000n });
    await postStatement(b, checking.id, [row("2026-01-02", "Sale", 10000n), row("2026-01-31", "Fee", -2000n)], 150000n);
    await postStatement(b, checking.id, [row("2026-02-02", "Sale", 3000n), row("2026-02-28", "Fee", -1000n)], 158000n);
    expect(await constantGapFix(b.db, b.companyId, checking.id, TODAY)).toEqual({
      sourceAccountId: checking.id,
      accountName: "Checking",
      accountClass: "bank",
      date: "2025-12-31",
      amountCents: 150000n,
      currentCents: 50000n,
      differenceCents: -100000n,
      lockedThrough: null,
    });
  });

  it("one posted statement file whose beginning shows the same gap offers the fix", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking");
    await postStatement(b, checking.id, [row("2026-02-02", "Sale", 5000n), row("2026-02-27", "Fee", -2000n)], 100000n);
    expect(await constantGapFix(b.db, b.companyId, checking.id, TODAY)).toMatchObject({
      date: "2026-01-31",
      amountCents: 100000n,
      currentCents: null,
      differenceCents: -100000n,
    });
    // One typed balance off by the same amount is no evidence of a starting balance.
    const savings = await account(b, "Savings", "savings");
    await typed(b, savings.id, "2026-02-28", 100000n);
    expect(await constantGapFix(b.db, b.companyId, savings.id, TODAY)).toBeNull();
  });

  it("an opening dated on the first statement's first day is changed on that day", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2026-01-01", amountCents: 50000n });
    await postStatement(b, checking.id, [row("2026-01-01", "Sale", 10000n), row("2026-01-31", "Fee", -2000n)], 150000n);
    await postStatement(b, checking.id, [row("2026-02-02", "Sale", 3000n), row("2026-02-28", "Fee", -1000n)], 158000n);
    expect(await constantGapFix(b.db, b.companyId, checking.id, TODAY)).toMatchObject({
      date: "2026-01-01",
      amountCents: 150000n,
      currentCents: 50000n,
      differenceCents: -100000n,
    });
    // The import path measures the books before the period start, which an opening on that day doesn't reach (F7).
    expect(await startingBalanceFix(b.db, b.companyId, checking.id, gap("2025-12-31", -100000n), TODAY)).toBeNull();
  });

  it("applying the offer makes every statement match, bank and card, and leaves no offer", async () => {
    const b = await setup();
    const checking = await account(b, "Checking", "checking", { date: "2026-01-01", amountCents: 50000n });
    await postStatement(b, checking.id, [row("2026-01-01", "Sale", 10000n), row("2026-01-31", "Fee", -2000n)], 150000n);
    await postStatement(b, checking.id, [row("2026-02-02", "Sale", 3000n), row("2026-02-28", "Fee", -1000n)], 158000n);
    // A card: the statements owe 250.00 more than the books.
    const card = await account(b, "Card", "creditCard", { date: "2025-12-31", amountCents: 20000n });
    await postStatement(
      b,
      card.id,
      [row("2026-01-05", "Shop", -5000n), row("2026-01-31", "Pay", 2000n)],
      45000n,
      "card",
    );
    await postStatement(
      b,
      card.id,
      [row("2026-02-03", "Shop", -1000n), row("2026-02-28", "Pay", 500n)],
      48000n,
      "card",
    );
    for (const [id, amountCents] of [
      [checking.id, 150000n],
      [card.id, 45000n],
    ] as const) {
      const fix = await constantGapFix(b.db, b.companyId, id, TODAY);
      expect(fix?.amountCents).toBe(amountCents);
      if (!fix) continue;
      await updateSourceAccount(b.db, b.companyId, id, { openingBalance: { date: fix.date, amountCents } }, "t");
      const periods = await reconciliationPeriods(b.db, b.companyId, id, 2026, TODAY);
      const withStatement = periods.filter((p) => p.statement !== null);
      expect(withStatement.map((p) => p.differenceCents)).toEqual([0n, 0n]);
      expect(await constantGapFix(b.db, b.companyId, id, TODAY)).toBeNull();
    }
  });
});
