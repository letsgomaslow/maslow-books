import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import {
  auditLog,
  bankTransactions,
  importRows,
  journalEntries,
  journalLines,
  ledgers,
  sourceAccounts,
  tasks,
  transferMatches,
} from "../src/db/schema.ts";
import { settleTransfer } from "../src/import/transfer-post.ts";
import {
  addBusinessDays,
  createCompany,
  discardBatch,
  editRow,
  findClearingLedger,
  getBatchReview,
  importMercuryExport,
  postBatch,
  postEntry,
  reopenBooks,
  setCloseDate,
  setTransfer,
  undoBatch,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";
import { type Books, booksFor, row, starterBooks } from "./import-helpers.ts";

let db: BooksDb;
let books: Books | undefined;

afterEach(async () => {
  await books?.close();
  books = undefined;
});

/** The books of the current test (set in each `beforeEach`). */
const b = (): Books => {
  if (!books) throw new Error("no books");
  return books;
};

/** Natural balance of the ledger with `code` (debit-positive for assets). */
async function balance(code: string): Promise<bigint> {
  const id = await b().ledger(code);
  const [r] = await db
    .select({ total: sql<string | null>`sum(${journalLines.amountCents})` })
    .from(journalLines)
    .where(eq(journalLines.ledgerId, id));
  return BigInt(r?.total ?? "0");
}

/** What the company owes on every liability ledger, in natural (credit-positive) terms. */
async function liabilities(): Promise<bigint> {
  const [r] = await db
    .select({ total: sql<string | null>`sum(${journalLines.amountCents})` })
    .from(journalLines)
    .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
    .where(and(eq(ledgers.companyId, b().companyId), eq(ledgers.type, "liability")));
  return -BigInt(r?.total ?? "0");
}

async function categoryCodesOf(batchId: string): Promise<string[]> {
  const rows = await db
    .select({ code: ledgers.sortCode })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
    .where(and(eq(journalEntries.importBatchId, batchId), isNull(journalLines.bankTransactionId)));
  return rows.map((r) => r.code).sort();
}

const review = (batchId: string) => getBatchReview(db, b().companyId, batchId);
const firstRow = async (batchId: string) => (await review(batchId)).rows[0];

describe("business days", () => {
  it("adds weekdays only", () => {
    expect(addBusinessDays("2026-03-03", 1)).toBe("2026-03-04");
    expect(addBusinessDays("2026-02-20", 1)).toBe("2026-02-23");
    expect(addBusinessDays("2025-12-30", 5)).toBe("2026-01-06");
    expect(addBusinessDays("2026-02-21", 0)).toBe("2026-02-21");
  });
});

describe("transfers in a new business", () => {
  let checking: { id: string; ledgerId: string };
  let card: { id: string; ledgerId: string };

  beforeEach(async () => {
    db = await newTestDb();
    books = await starterBooks(db);
    checking = await b().account("Checking", "checking");
    card = await b().account("Card", "creditCard");
  });

  it("checking and card uploaded together match as one transfer", async () => {
    const out = await b().stage(checking.id, [row("2026-03-03", "PAYMENT TO CARD", -50000n)]);
    const into = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    for (const [batchId, counterpartAccount] of [
      [out, "Card"],
      [into, "Checking"],
    ] as const) {
      const r = await firstRow(batchId);
      expect(r?.transfer).toMatchObject({
        kind: "cardPayment",
        confirmed: true,
        existingEntryAction: null,
        counterpart: { type: "staged", accountName: counterpartAccount },
      });
      expect(r?.category).toMatchObject({ source: "transfer", ledgerName: "Credit Card Payments in Transit" });
    }
    expect((await review(into)).counts.transfers).toBe(1);
    await postBatch(db, b().companyId, out, "test");
    expect((await postBatch(db, b().companyId, into, "test")).transfersMatched).toBe(1);
    expect(await balance("19300")).toBe(0n);
    expect(await categoryCodesOf(out)).toEqual(["19300"]);
    expect(await categoryCodesOf(into)).toEqual(["19300"]);
    const matches = await db.select().from(transferMatches).where(eq(transferMatches.companyId, b().companyId));
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ kind: "cardPayment", method: "auto", batchId: into });
    const expenses = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(journalLines)
      .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
      .where(and(eq(ledgers.companyId, b().companyId), eq(ledgers.type, "expense")));
    expect(expenses[0]?.n).toBe(0);
  });

  it("late card file pairs with an already-posted checking payment", async () => {
    const out = await b().stage(checking.id, [row("2026-03-03", "PAYMENT TO CARD", -50000n)]);
    const [payment] = (await review(out)).rows;
    await editRow(db, b().companyId, out, payment?.id ?? "", { ledgerId: await b().ledger("19300") }, "test");
    await postBatch(db, b().companyId, out, "test");
    const clearingTask = () =>
      db
        .select()
        .from(tasks)
        .where(and(eq(tasks.companyId, b().companyId), eq(tasks.kind, "clearingBalanceNonZero")));
    expect((await clearingTask())[0]?.status).toBe("open");

    const into = await b().stage(card.id, [row("2026-03-05", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    expect((await firstRow(into))?.transfer).toMatchObject({ confirmed: true, counterpart: { type: "posted" } });
    expect((await postBatch(db, b().companyId, into, "test")).transfersMatched).toBe(1);
    expect(await balance("19300")).toBe(0n);
    expect((await clearingTask())[0]).toMatchObject({
      status: "resolved",
      detail: expect.objectContaining({ autoResolved: true }),
    });
  });

  it("own transfer between checking and savings", async () => {
    const savings = await b().account("Savings", "savings");
    const out = await b().stage(checking.id, [row("2026-03-10", "TRANSFER TO SAVINGS", -100000n)]);
    const into = await b().stage(savings.id, [row("2026-03-10", "TRANSFER FROM CHECKING", 100000n)]);
    expect((await firstRow(into))?.transfer).toMatchObject({ kind: "ownTransfer", confirmed: true });
    await postBatch(db, b().companyId, into, "test");
    await postBatch(db, b().companyId, out, "test");
    expect(await categoryCodesOf(out)).toEqual(["19000"]);
    expect(await balance("19000")).toBe(0n);
    const [match] = await db.select().from(transferMatches);
    expect(match?.kind).toBe("ownTransfer");
  });

  it.each(["checking first", "card first"])("two candidates leave the proposal unconfirmed (%s)", async (order) => {
    const twoPayments = [row("2026-03-03", "PAYMENT A", -50000n), row("2026-03-03", "PAYMENT B", -50000n)];
    const stageChecking = () => b().stage(checking.id, twoPayments);
    const stageCard = () => b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    let out: string;
    let into: string;
    if (order === "checking first") {
      out = await stageChecking();
      into = await stageCard();
    } else {
      into = await stageCard();
      out = await stageChecking();
    }
    expect((await firstRow(into))?.transfer).toMatchObject({ confirmed: false });
    expect((await firstRow(into))?.category.source).toBeNull();
    expect((await review(out)).rows.every((r) => r.transfer === null || r.transfer.confirmed === false)).toBe(true);
    expect((await review(out)).rows.every((r) => r.category.source === null)).toBe(true);
    await postBatch(db, b().companyId, into, "test");
    expect(await categoryCodesOf(into)).toEqual(["43600"]);
    expect(await db.$count(transferMatches)).toBe(0);
  });

  it("the user confirms, changes or removes a proposal; a removed one is not proposed again", async () => {
    const out = await b().stage(checking.id, [
      row("2026-03-03", "PAYMENT A", -50000n),
      row("2026-03-03", "PAYMENT B", -50000n),
    ]);
    const into = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    const target = (await review(out)).rows[1];
    const cardRow = await firstRow(into);
    await setTransfer(db, b().companyId, into, cardRow?.id ?? "", { counterpartId: target?.id ?? "" }, "test");
    expect((await firstRow(into))?.transfer).toMatchObject({ confirmed: true, counterpart: { id: target?.id } });
    expect((await review(out)).rows[1]?.transfer).toMatchObject({ confirmed: true, counterpart: { id: cardRow?.id } });
    expect((await review(out)).rows[0]?.transfer).toBeNull();
    await expect(
      setTransfer(db, b().companyId, into, cardRow?.id ?? "", { counterpartId: "not-a-candidate" }, "test"),
    ).rejects.toMatchObject({ code: "NOT_A_TRANSFER_CANDIDATE" });

    await setTransfer(db, b().companyId, into, cardRow?.id ?? "", { counterpartId: null }, "test");
    await editRow(db, b().companyId, into, cardRow?.id ?? "", { description: "PAYMENT RECEIVED" }, "test");
    expect((await firstRow(into))?.transfer).toBeNull();
    expect(await b().auditCount("import.set_transfer")).toBe(2);
  });

  it.each(["checking", "card"])(
    "pairings the owner chose hold when the %s batch posts first (final A I2)",
    async (first) => {
      const out = await b().stage(checking.id, [
        row("2026-03-03", "PAYMENT A", -50000n),
        row("2026-03-03", "PAYMENT B", -50000n),
      ]);
      const into = await b().stage(
        card.id,
        [row("2026-03-04", "PAYMENT ONE", 50000n), row("2026-03-04", "PAYMENT TWO", 50000n)],
        { kind: "card" },
      );
      const [a, bRow] = (await review(out)).rows;
      const [one, two] = (await review(into)).rows;
      await setTransfer(db, b().companyId, into, one?.id ?? "", { counterpartId: a?.id ?? "" }, "test");
      await setTransfer(db, b().companyId, into, two?.id ?? "", { counterpartId: bRow?.id ?? "" }, "test");
      const [firstBatch, secondBatch] = first === "checking" ? [out, into] : [into, out];
      await postBatch(db, b().companyId, firstBatch, "test");
      const waiting = (await review(secondBatch)).rows;
      expect(waiting.map((r) => [r.transfer?.confirmed, r.category.source])).toEqual([
        [true, "transfer"],
        [true, "transfer"],
      ]);
      expect((await postBatch(db, b().companyId, secondBatch, "test")).transfersMatched).toBe(2);
      expect(await balance("19300")).toBe(0n);
      expect(await balance("43600")).toBe(0n);
      expect(await balance("59900")).toBe(0n);
      expect(await db.$count(transferMatches)).toBe(2);
    },
  );

  it("a staged side follows its counterpart when that batch posts or is undone", async () => {
    const out = await b().stage(checking.id, [row("2026-03-03", "PAYMENT TO CARD", -50000n)]);
    const into = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    await postBatch(db, b().companyId, out, "test");
    expect((await firstRow(into))?.transfer).toMatchObject({ confirmed: true, counterpart: { type: "posted" } });
    await undoBatch(db, b().companyId, out, "test");
    expect((await firstRow(into))?.transfer).toBeNull();
    expect((await firstRow(into))?.category.source).toBeNull();
  });

  it("discarding one side of a staged pair leaves the other unpaired", async () => {
    const out = await b().stage(checking.id, [row("2026-03-03", "PAYMENT TO CARD", -50000n)]);
    const into = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    expect((await firstRow(into))?.category.source).toBe("transfer");
    await discardBatch(db, b().companyId, out, "test");
    expect((await firstRow(into))?.transfer).toBeNull();
    expect((await firstRow(into))?.category.source).toBeNull();
  });

  /** A Mercury-export-style bank-feed row (no import batch) on `clearing`, as the export leaves history. */
  async function exportRow(account: { id: string; ledgerId: string }, date: string, cents: bigint, clearing: string) {
    const bankTransactionId = crypto.randomUUID();
    await db.insert(bankTransactions).values({
      id: bankTransactionId,
      companyId: b().companyId,
      sourceAccountId: account.id,
      amountCents: cents,
      postedAt: new Date(`${date}T12:00:00Z`),
      description: cents < 0n ? "TRANSFER TO SAVINGS" : "TRANSFER FROM CHECKING",
    });
    await postEntry(
      db,
      b().companyId,
      {
        date,
        description: "Transfer",
        creationSource: "transaction",
        lines: [
          { ledgerId: account.ledgerId, amountCents: cents, bankTransactionId },
          { ledgerId: clearing, amountCents: -cents },
        ],
      },
      "test",
    );
    return bankTransactionId;
  }

  it("an already-netted export transfer is proposed, never auto-confirmed, and clearing stays at zero", async () => {
    const savings = await b().account("Savings", "savings");
    const l19000 = await b().ledger("19000");
    const checkingLeg = await exportRow(checking, "2026-03-03", -50000n, l19000);
    await exportRow(savings, "2026-03-03", 50000n, l19000);
    expect(await balance("19000")).toBe(0n);
    const into = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    const proposed = await firstRow(into);
    expect(proposed?.transfer).toMatchObject({
      confirmed: false,
      counterpart: { type: "posted", id: checkingLeg },
    });
    expect(proposed?.transfer?.note).toBe(
      "Booked from your Mercury history on 2026-03-03: confirm it if this is the same transfer",
    );
    expect(proposed?.category.source).toBeNull();
    await postBatch(db, b().companyId, into, "test");
    expect(await balance("19000")).toBe(0n);
    expect(await categoryCodesOf(into)).toEqual(["43600"]);
    expect(await db.$count(transferMatches)).toBe(0);
  });

  it("reviewer probe: a transfer already netted on clearing through imports is proposed, not confirmed; 19000 ends at 0", async () => {
    const savings = await b().account("Savings", "savings");
    const l19000 = await b().ledger("19000");
    const out = await b().stage(checking.id, [row("2026-03-03", "TRANSFER TO SAVINGS", -50000n)]);
    const outRow = (await review(out)).rows[0];
    await editRow(db, b().companyId, out, outRow?.id ?? "", { ledgerId: l19000 }, "t");
    await postBatch(db, b().companyId, out, "t");
    const into = await b().stage(savings.id, [row("2026-03-03", "TRANSFER FROM CHECKING", 50000n)]);
    const inRow = (await review(into)).rows[0];
    await setTransfer(db, b().companyId, into, inRow?.id ?? "", { counterpartId: null }, "t");
    await editRow(db, b().companyId, into, inRow?.id ?? "", { ledgerId: l19000 }, "t");
    await postBatch(db, b().companyId, into, "t");
    const c = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    expect((await firstRow(c))?.transfer).toMatchObject({
      confirmed: false,
      counterpart: { type: "posted" },
      note: "Already booked against another account on 2026-03-03: confirm it only if this is the same transfer",
    });
    await postBatch(db, b().companyId, c, "t");
    expect(await balance("19000")).toBe(0n);
  });

  it("weekly autopay: every week's card payment auto-confirms against its checking payment, and 19300 ends at 0", async () => {
    const l19300 = await b().ledger("19300");
    const weeks = [
      ["2026-03-02", "2026-03-03"],
      ["2026-03-09", "2026-03-10"],
      ["2026-03-16", "2026-03-17"],
      ["2026-03-23", "2026-03-24"],
    ];
    for (const [paid, received] of weeks) {
      const out = await b().stage(checking.id, [row(paid ?? "", "AUTOPAY TO CARD", -50000n)]);
      const [payment] = (await review(out)).rows;
      await editRow(db, b().companyId, out, payment?.id ?? "", { ledgerId: l19300 }, "test");
      await postBatch(db, b().companyId, out, "test");
      const into = await b().stage(card.id, [row(received ?? "", "AUTOPAY THANK YOU", 50000n)], { kind: "card" });
      expect((await firstRow(into))?.transfer).toMatchObject({ confirmed: true, counterpart: { type: "posted" } });
      expect((await postBatch(db, b().companyId, into, "test")).transfersMatched).toBe(1);
    }
    expect(await balance("19300")).toBe(0n);
    expect(await db.$count(transferMatches)).toBe(4);
  });

  it("the user can still confirm an export-history counterpart with one choice", async () => {
    const l19300 = await b().ledger("19300");
    const checkingLeg = await exportRow(checking, "2026-03-03", -50000n, l19300);
    const into = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    const cardRow = await firstRow(into);
    await setTransfer(db, b().companyId, into, cardRow?.id ?? "", { counterpartId: checkingLeg }, "test");
    expect((await firstRow(into))?.transfer).toMatchObject({ confirmed: true });
    expect((await postBatch(db, b().companyId, into, "test")).transfersMatched).toBe(1);
    expect(await balance("19300")).toBe(0n);
  });

  it("a card's payment row a Mercury export stored with the opposite sign is still the counterpart (Task 7b)", async () => {
    const cardLeg = await exportRow(card, "2026-03-04", 50000n, await b().ledger("19300"));
    // The export keeps Mercury Books' amount for a card row: the opposite sign of its card line.
    await db.update(bankTransactions).set({ amountCents: -50000n }).where(eq(bankTransactions.id, cardLeg));
    const out = await b().stage(checking.id, [row("2026-03-03", "PAYMENT TO CARD", -50000n)]);
    const payment = await firstRow(out);
    expect(payment?.transfer).toMatchObject({ counterpart: { type: "posted", id: cardLeg } });
    // Confirmed and posted, the pair nets 19300 to zero.
    await setTransfer(db, b().companyId, out, payment?.id ?? "", { counterpartId: cardLeg }, "test");
    expect((await postBatch(db, b().companyId, out, "test")).transfersMatched).toBe(1);
    expect(await balance("19300")).toBe(0n);
  });

  it("a second claim on a matched counterpart is a typed error, not a silent skip", async () => {
    const l19300 = await b().ledger("19300");
    const out = await b().stage(checking.id, [row("2026-03-03", "PAYMENT TO CARD", -50000n)]);
    const [payment] = (await review(out)).rows;
    await editRow(db, b().companyId, out, payment?.id ?? "", { ledgerId: l19300 }, "test");
    await postBatch(db, b().companyId, out, "test");
    const into = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    const [cardRow] = await db.select().from(importRows).where(eq(importRows.batchId, into));
    const [paymentRow] = await db.select().from(importRows).where(eq(importRows.batchId, out));
    const paymentBt = paymentRow?.postedBankTransactionId ?? "";
    const otherBt = await exportRow(card, "2026-03-05", 50000n, l19300);
    await db.insert(transferMatches).values({
      companyId: b().companyId,
      kind: "cardPayment",
      fromBankTransactionId: paymentBt,
      toBankTransactionId: otherBt,
      method: "user",
    });
    if (!cardRow) throw new Error("no card row");
    const ctx = { companyId: b().companyId, batchId: into, closeDate: null, actor: "test" };
    await expect(db.transaction((tx) => settleTransfer({ ...ctx, tx }, cardRow, otherBt))).rejects.toMatchObject({
      code: "TRANSFER_TAKEN",
    });
  });

  it("an unmatched row that looks like a transfer stays uncategorized", async () => {
    const out = await b().stage(checking.id, [row("2026-03-10", "TRANSFER TO SAVINGS", -25000n)]);
    expect((await firstRow(out))?.transfer).toBeNull();
    await postBatch(db, b().companyId, out, "test");
    expect(await categoryCodesOf(out)).toEqual(["59900"]);
  });

  it("undoing a batch a later batch matched against is refused until the later one is undone", async () => {
    const out = await b().stage(checking.id, [row("2026-03-03", "PAYMENT TO CARD", -50000n)]);
    const into = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    await postBatch(db, b().companyId, out, "test");
    await postBatch(db, b().companyId, into, "test");
    await expect(undoBatch(db, b().companyId, out, "test")).rejects.toMatchObject({
      code: "UNDO_BLOCKED_BY_LATER_BATCH",
    });
    await undoBatch(db, b().companyId, into, "test");
    expect(await db.$count(transferMatches)).toBe(0);
    await undoBatch(db, b().companyId, out, "test");
    expect(await balance("19300")).toBe(0n);
  });

  it("a company without a clearing ledger can't match transfers", async () => {
    const { id } = await createCompany(db, { name: "Bare", booksStartDate: "2026-01-01" });
    await expect(db.transaction((tx) => findClearingLedger(tx, id, "cardPayment"))).rejects.toMatchObject({
      code: "MISSING_CLEARING_LEDGER",
    });
    const id19300 = await db.transaction((tx) => findClearingLedger(tx, b().companyId, "cardPayment"));
    expect(id19300).toBe(await b().ledger("19300"));
  });
});

describe("the 74-task shape: card payments booked straight to Credit Cards Payable", () => {
  let mercuryChecking: string;

  beforeEach(async () => {
    db = await newTestDb();
    const { id } = await createCompany(db, { name: "Working books", booksStartDate: "2025-01-01" });
    await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId: id, mode: "working", actor: "test" });
    books = await booksFor(db, id);
    const [account] = await db
      .select({ id: sourceAccounts.id })
      .from(sourceAccounts)
      .where(and(eq(sourceAccounts.companyId, id), eq(sourceAccounts.name, "Mercury Checking")));
    mercuryChecking = account?.id ?? "";
  });

  /** A Mercury Checking bank-feed payment to Credit Cards Payable (the shape of E4), posted through an import. */
  async function postCardPayableEntry(date: string): Promise<string> {
    const batchId = await b().stage(mercuryChecking, [row(date, "MERCURY CREDIT PAYMENT", -30000n)]);
    const [payment] = (await review(batchId)).rows;
    await editRow(db, b().companyId, batchId, payment?.id ?? "", { ledgerId: await b().ledger("21000") }, "test");
    await postBatch(db, b().companyId, batchId, "test");
    const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.importBatchId, batchId));
    return entry?.id ?? "";
  }

  const taskOf = async (entryId: string) =>
    (
      await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.journalEntryId, entryId), eq(tasks.kind, "cardPaymentToCardPayable")))
    )[0];

  async function nonBankCodes(entryId: string): Promise<string[]> {
    const rows = await db
      .select({ code: ledgers.sortCode })
      .from(journalLines)
      .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
      .where(and(eq(journalLines.journalEntryId, entryId), isNull(journalLines.bankTransactionId)));
    return rows.map((r) => r.code);
  }

  it("a card payment matches the existing card-payable entry and repoints it", async () => {
    const owedBefore = await liabilities();
    const clearingBefore = await balance("19000");
    const existing = await postCardPayableEntry("2026-02-20");
    expect((await taskOf(existing))?.status).toBe("open");
    const summit = await b().account("Summit Card", "creditCard");
    const [summitLedger] = await db.select().from(ledgers).where(eq(ledgers.id, summit.ledgerId));
    expect(summitLedger?.sortCode).toBe("2102");

    const into = await b().stage(summit.id, [row("2026-02-21", "PAYMENT THANK YOU", 30000n)], { kind: "card" });
    const proposal = (await firstRow(into))?.transfer;
    expect(proposal).toMatchObject({
      kind: "cardPayment",
      confirmed: true,
      existingEntryAction: "repointToClearing",
      counterpart: { type: "existingCardPayable", id: existing, date: "2026-02-20", locked: false },
      note: "Also move 2026-02-20 MERCURY CREDIT PAYMENT from Credit Cards Payable to Transfers Between Accounts",
    });

    const result = await postBatch(db, b().companyId, into, "test");
    expect(result).toMatchObject({ posted: 1, transfersMatched: 1, entriesRepointed: 1, needsCorrection: [] });
    expect(await nonBankCodes(existing)).toEqual(["19000"]);
    expect(await categoryCodesOf(into)).toEqual(["19000"]);
    expect(await balance("19000")).toBe(clearingBefore);
    expect(await liabilities()).toBe(owedBefore - 30000n);
    expect(await taskOf(existing)).toMatchObject({
      status: "resolved",
      detail: expect.objectContaining({ autoResolved: true }),
    });
    const [audit] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "entry.recategorize"), eq(auditLog.entityId, existing)));
    expect(audit).toMatchObject({ actor: "test", after: expect.objectContaining({ reason: "transferMatch" }) });
    const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.id, existing));
    expect(entry?.categorizationMethod).toBe("matched");
  });

  it("undo reverses the repoint", async () => {
    const existing = await postCardPayableEntry("2026-02-20");
    const summit = await b().account("Summit Card", "creditCard");
    const into = await b().stage(summit.id, [row("2026-02-21", "PAYMENT THANK YOU", 30000n)], { kind: "card" });
    await postBatch(db, b().companyId, into, "test");
    await undoBatch(db, b().companyId, into, "test");
    expect(await nonBankCodes(existing)).toEqual(["21000"]);
    const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.id, existing));
    expect(entry?.categorizationMethod).toBe("user");
    expect((await taskOf(existing))?.status).toBe("open");
    expect(await db.$count(transferMatches)).toBe(0);
  });

  it("a locked card-payable entry gets a correction link, not an edit", async () => {
    await reopenBooks(db, b().companyId, "2025-12-29", "test");
    const existing = await postCardPayableEntry("2025-12-30");
    await setCloseDate(db, b().companyId, "2025-12-31", "test");
    const lines = () => db.select().from(journalLines).where(eq(journalLines.journalEntryId, existing));
    const before = await lines();
    const summit = await b().account("Summit Card", "creditCard");
    const into = await b().stage(summit.id, [row("2026-01-02", "PAYMENT THANK YOU", 30000n)], { kind: "card" });
    const link = `/cleanup-tasks?correct=${existing}`;
    expect((await firstRow(into))?.transfer).toMatchObject({
      confirmed: true,
      existingEntryAction: "needsCorrection",
      counterpart: { type: "existingCardPayable", id: existing, locked: true },
      correctionLink: link,
    });
    const result = await postBatch(db, b().companyId, into, "test");
    expect(result).toMatchObject({
      entriesRepointed: 0,
      transfersMatched: 1,
      needsCorrection: [{ entryId: existing, link }],
    });
    expect(await lines()).toEqual(before);
    expect(await categoryCodesOf(into)).toEqual(["19000"]);
    const matched = await db
      .select()
      .from(transferMatches)
      .where(inArray(transferMatches.batchId, [into]));
    expect(matched).toHaveLength(1);
  });
});
