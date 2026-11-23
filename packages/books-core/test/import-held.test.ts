import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { bankTransactions, importRows, journalEntries } from "../src/db/schema.ts";
import {
  discardBatch,
  dismissHeldRow,
  editRow,
  getBatchReview,
  postBatch,
  postHeldRowAsCorrection,
  reopenBooks,
  setCloseDate,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";

let db: BooksDb;
let books: Books;
let checking: { id: string; ledgerId: string };

beforeEach(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  checking = await books.account("Checking", "checking");
});
afterEach(async () => {
  await books.close();
});

const ROWS = () => [row("2026-01-20", "JANUARY RENT", -150000n), row("2026-02-10", "FEBRUARY FEE", -1500n)];
const review = (batchId: string) => getBatchReview(db, books.companyId, batchId);
const rowOn = async (batchId: string, date: string) => {
  const hit = (await review(batchId)).rows.find((r) => r.date === date);
  if (!hit) throw new Error(`no row on ${date}`);
  return hit;
};

/** A statement straddling a close on 2026-01-31: the January rent is held. */
async function stageClosedJanuary(): Promise<string> {
  await setCloseDate(db, books.companyId, "2026-01-31", "test");
  return books.stage(checking.id, ROWS(), { beginningCents: 500000n });
}

const rentEntries = () =>
  db
    .select()
    .from(bankTransactions)
    .where(and(eq(bankTransactions.companyId, books.companyId), eq(bankTransactions.description, "JANUARY RENT")));

describe("a held row's correction can't book to the account itself (final review A I3)", () => {
  it("refuses the account's own ledger and posts nothing", async () => {
    const batchId = await stageClosedJanuary();
    const rent = await rowOn(batchId, "2026-01-20");
    const input = { ledgerId: checking.ledgerId, note: "x" };
    await expect(postHeldRowAsCorrection(db, books.companyId, batchId, rent.id, input, "t")).rejects.toMatchObject({
      code: "CATEGORY_IS_ACCOUNT",
      field: "ledgerId",
    });
    expect((await rowOn(batchId, "2026-01-20")).correctionEntryId ?? null).toBeNull();
  });
});

describe("a held row the user handled stays handled", () => {
  it("a corrected held row never posts again after the books are reopened and the batch is re-analyzed", async () => {
    const batchId = await stageClosedJanuary();
    const rent = await rowOn(batchId, "2026-01-20");
    const { entryId } = await postHeldRowAsCorrection(
      db,
      books.companyId,
      batchId,
      rent.id,
      { ledgerId: await books.ledger("53910"), note: "January rent" },
      "test",
    );
    await reopenBooks(db, books.companyId, "2026-01-15", "test");
    const fee = await rowOn(batchId, "2026-02-10");
    await editRow(db, books.companyId, batchId, fee.id, { description: "FEBRUARY FEE X" }, "test");
    expect(await rowOn(batchId, "2026-01-20")).toMatchObject({
      status: "held",
      decision: "skip",
      correctionEntryId: entryId,
    });
    expect(await postBatch(db, books.companyId, batchId, "test")).toMatchObject({ posted: 1, held: 1 });
    expect(await rentEntries()).toEqual([]);
  });

  it("a dismissed held row stays dismissed after the books are reopened and the batch is re-analyzed", async () => {
    const batchId = await stageClosedJanuary();
    const rent = await rowOn(batchId, "2026-01-20");
    await dismissHeldRow(db, books.companyId, batchId, rent.id, "test");
    await reopenBooks(db, books.companyId, "2026-01-15", "test");
    const fee = await rowOn(batchId, "2026-02-10");
    await editRow(db, books.companyId, batchId, fee.id, { description: "FEBRUARY FEE X" }, "test");
    expect(await rowOn(batchId, "2026-01-20")).toMatchObject({ status: "held", decision: "skip" });
    await expect(editRow(db, books.companyId, batchId, rent.id, { decision: "post" }, "test")).rejects.toMatchObject({
      code: "ROW_HELD",
    });
    expect(await postBatch(db, books.companyId, batchId, "test")).toMatchObject({ posted: 1, held: 1 });
    expect(await rentEntries()).toEqual([]);
  });

  it("posting refuses a row that has a correction, whatever its stored status", async () => {
    const batchId = await stageClosedJanuary();
    const rent = await rowOn(batchId, "2026-01-20");
    await postHeldRowAsCorrection(
      db,
      books.companyId,
      batchId,
      rent.id,
      { ledgerId: await books.ledger("53910"), note: "x" },
      "t",
    );
    await reopenBooks(db, books.companyId, "2026-01-15", "test");
    await db.update(importRows).set({ status: "new", decision: "post" }).where(eq(importRows.id, rent.id));
    expect(await postBatch(db, books.companyId, batchId, "test")).toMatchObject({ posted: 1, held: 1 });
    expect(await rentEntries()).toEqual([]);
  });

  it("correct, discard, restage: the restaged row is recognized as already corrected", async () => {
    const first = await stageClosedJanuary();
    const rent = await rowOn(first, "2026-01-20");
    const rentLedger = await books.ledger("53910");
    const { entryId } = await postHeldRowAsCorrection(
      db,
      books.companyId,
      first,
      rent.id,
      { ledgerId: rentLedger, note: "x" },
      "test",
    );
    await discardBatch(db, books.companyId, first, "test");
    const again = await books.stage(checking.id, ROWS(), { beginningCents: 500000n });
    const restaged = await rowOn(again, "2026-01-20");
    expect(restaged).toMatchObject({ status: "held", decision: "skip", alreadyInBooks: true });
    expect(restaged.duplicateOf).toMatchObject({ importRowId: rent.id, correctionEntryId: entryId });
    await expect(
      postHeldRowAsCorrection(db, books.companyId, again, restaged.id, { ledgerId: rentLedger, note: "y" }, "test"),
    ).rejects.toMatchObject({ code: "ALREADY_CORRECTED" });
    const corrections = await db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, books.companyId), eq(journalEntries.priorPeriodCorrection, true)));
    expect(corrections).toHaveLength(1);
  });

  it("restaged into an open period, a corrected transaction is a duplicate of its correction", async () => {
    const first = await stageClosedJanuary();
    const rent = await rowOn(first, "2026-01-20");
    await postHeldRowAsCorrection(
      db,
      books.companyId,
      first,
      rent.id,
      { ledgerId: await books.ledger("53910"), note: "x" },
      "t",
    );
    await discardBatch(db, books.companyId, first, "test");
    await reopenBooks(db, books.companyId, "2026-01-15", "test");
    const again = await books.stage(checking.id, ROWS(), { beginningCents: 500000n });
    expect(await rowOn(again, "2026-01-20")).toMatchObject({ status: "duplicate", decision: "skip" });
    expect((await postBatch(db, books.companyId, again, "test")).posted).toBe(1);
    expect(await rentEntries()).toEqual([]);
  });
});

describe("two staged copies of one statement", () => {
  const corrections = () =>
    db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, books.companyId), eq(journalEntries.priorPeriodCorrection, true)));

  it("correcting the held row in one copy makes the other copy's row already corrected", async () => {
    const a = await stageClosedJanuary();
    const b = await books.stage(checking.id, ROWS(), { beginningCents: 500000n });
    const rentLedger = await books.ledger("53910");
    const rentA = await rowOn(a, "2026-01-20");
    const { entryId } = await postHeldRowAsCorrection(
      db,
      books.companyId,
      a,
      rentA.id,
      { ledgerId: rentLedger, note: "x" },
      "test",
    );
    const rentB = await rowOn(b, "2026-01-20");
    expect(rentB).toMatchObject({ status: "held", decision: "skip", alreadyInBooks: true });
    expect(rentB.duplicateOf).toMatchObject({ importRowId: rentA.id, correctionEntryId: entryId });
    for (const ignoreDuplicate of [false, true]) {
      await expect(
        postHeldRowAsCorrection(
          db,
          books.companyId,
          b,
          rentB.id,
          { ledgerId: rentLedger, note: "y", ignoreDuplicate },
          "test",
        ),
      ).rejects.toMatchObject({ code: "ALREADY_CORRECTED" });
    }
    expect(await corrections()).toHaveLength(1);
  });

  it("the correction checks the books at write time, not the copy's stored analysis", async () => {
    const a = await stageClosedJanuary();
    const b = await books.stage(checking.id, ROWS(), { beginningCents: 500000n });
    const rentLedger = await books.ledger("53910");
    await postHeldRowAsCorrection(
      db,
      books.companyId,
      a,
      (await rowOn(a, "2026-01-20")).id,
      { ledgerId: rentLedger, note: "x" },
      "t",
    );
    const rentB = await rowOn(b, "2026-01-20");
    // As if B's analysis were stale (computed before A was corrected).
    await db
      .update(importRows)
      .set({ duplicateOfImportRowId: null, duplicateOfBankTransactionId: null, decision: null })
      .where(eq(importRows.id, rentB.id));
    await expect(
      postHeldRowAsCorrection(db, books.companyId, b, rentB.id, { ledgerId: rentLedger, note: "y" }, "test"),
    ).rejects.toMatchObject({ code: "ALREADY_CORRECTED" });
    expect(await corrections()).toHaveLength(1);
  });

  it("a reworded copy of a corrected row is already in the books, which the user may override for a real second payment", async () => {
    const a = await stageClosedJanuary();
    const rentLedger = await books.ledger("53910");
    await postHeldRowAsCorrection(
      db,
      books.companyId,
      a,
      (await rowOn(a, "2026-01-20")).id,
      { ledgerId: rentLedger, note: "x" },
      "t",
    );
    const b = await books.stage(
      checking.id,
      [row("2026-01-20", "Rent payment January", -150000n), row("2026-02-10", "FEBRUARY FEE", -1500n)],
      { beginningCents: 500000n },
    );
    const rentB = await rowOn(b, "2026-01-20");
    expect(rentB).toMatchObject({ alreadyInBooks: true, decision: "skip" });
    await expect(
      postHeldRowAsCorrection(db, books.companyId, b, rentB.id, { ledgerId: rentLedger, note: "y" }, "test"),
    ).rejects.toMatchObject({ code: "ALREADY_IN_BOOKS" });
    await postHeldRowAsCorrection(
      db,
      books.companyId,
      b,
      rentB.id,
      { ledgerId: rentLedger, note: "a second, real payment", ignoreDuplicate: true },
      "test",
    );
    expect(await corrections()).toHaveLength(2);
  });
});

describe("held rows go through dedupe", () => {
  it("a held row already in the books says so and defaults to dismiss, not to a correction", async () => {
    const january = await books.stage(checking.id, [row("2026-01-20", "JANUARY RENT", -150000n)]);
    await postBatch(db, books.companyId, january, "test");
    const batchId = await stageClosedJanuary();
    const rent = await rowOn(batchId, "2026-01-20");
    expect(rent).toMatchObject({ status: "held", decision: "skip", alreadyInBooks: true });
    expect(rent.duplicateOf?.bankTransactionId).not.toBeNull();
    const rentLedger = await books.ledger("53910");
    await expect(
      postHeldRowAsCorrection(db, books.companyId, batchId, rent.id, { ledgerId: rentLedger, note: "x" }, "test"),
    ).rejects.toMatchObject({ code: "ALREADY_IN_BOOKS" });
    const forced = await postHeldRowAsCorrection(
      db,
      books.companyId,
      batchId,
      rent.id,
      { ledgerId: rentLedger, note: "a second, real payment", ignoreDuplicate: true },
      "test",
    );
    expect(forced.entryId).toBeTruthy();
  });

  it("a held row with nothing like it in the books waits for the user", async () => {
    const batchId = await stageClosedJanuary();
    expect(await rowOn(batchId, "2026-01-20")).toMatchObject({ status: "held", decision: null, alreadyInBooks: false });
  });
});
