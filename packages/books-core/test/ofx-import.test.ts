// Task 12: a bank's QuickBooks file end to end, through staging, review, adding, a repeat, an overlapping download,
// the wrong account, undo and reconciliation (rulings R4, R5, R6, R8).
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { importBatches, importRows } from "../src/db/schema.ts";
import * as words from "../src/import/ofx/messages.ts";
import {
  acknowledgeSkipped,
  discardBatch,
  getBatchReview,
  ofxExtractor,
  postBatch,
  setBalances,
  stageStatement,
  undoBatch,
  updateSourceAccount,
} from "../src/index.ts";
import { loadReconcileAccount, sourceStatements } from "../src/reconcile/statements.ts";
import { addDays } from "../src/reports/periods.ts";
import { generateActivity, type SynthStatement } from "../src/synth/ledger.ts";
import { renderOfx } from "../src/synth/ofx.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, starterBooks } from "./import-helpers.ts";

const sum = (rows: { amountCents: bigint }[]): bigint => rows.reduce((a, r) => a + r.amountCents, 0n);

const [jan, febOnly] =
  generateActivity({
    seed: 43,
    start: "2026-01-01",
    months: 2,
    accounts: [{ key: "checking", kind: "checking", openingCents: 2_413_350n }],
  }).accounts[0]?.statements ?? [];
if (!jan || !febOnly) throw new Error("no statements");

/** February's download, reaching back over January's last 5 days: 5 rows, two of them the same coffee. */
const overlapStart = addDays(jan.periodEnd, -4);
const overlap = jan.rows.filter((r) => r.date >= overlapStart);
const feb: SynthStatement = {
  ...febOnly,
  periodStart: overlapStart,
  beginningCents: jan.endingCents - sum(overlap),
  rows: [...overlap, ...febOnly.rows],
};

const JAN_FILE = renderOfx(jan, { version: "1", fitidStyle: "stable" });
// Every description changes, so the overlapping rows can match January's only by the bank's ids (R8).
const FEB_FILE = renderOfx(feb, { version: "1", fitidStyle: "stable", describe: (d) => `${d} WEB ORDER 2` });
const LAST4 = "5678";

let db: BooksDb;
let books: Books;
let checking: { id: string };
let savings: { id: string };
let janId: string;
let febId: string;

beforeAll(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  checking = await books.account("Checking", "checking");
  savings = await books.account("Savings", "savings");
});
afterAll(async () => {
  await books.close();
});

function upload(accountId: string, bytes: Uint8Array) {
  const input = {
    sourceAccountId: accountId,
    statementKind: "bank" as const,
    fileName: "statement.qbo",
    mediaType: "application/x-ofx",
    bytes,
  };
  return stageStatement(db, books.store, books.companyId, input, ofxExtractor(db, books.companyId, accountId), "test");
}

async function batchOf(batchId: string) {
  const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, batchId));
  if (!batch) throw new Error("no batch");
  return batch;
}

const review = (batchId: string) => getBatchReview(db, books.companyId, batchId);
const batchCount = () => db.$count(importBatches, eq(importBatches.companyId, books.companyId));

describe("a bank's QuickBooks file: bring in, repeat and undo", () => {
  it("1. January: asks to check the account, is Off by on empty books, then ties out once typed and added", async () => {
    expect(jan.beginningCents).not.toBe(0n);
    ({ batchId: janId } = await upload(checking.id, JAN_FILE));
    const first = await review(janId);
    expect(first.batch.format).toBe("ofx");
    expect(first.acknowledge.items).toEqual([words.checkAccount(LAST4, "Checking")]);
    expect(first.balances).toMatchObject({ beginningCents: 0n, endingCents: jan.endingCents });
    expect(first.tieOut.status).toBe("difference");

    await setBalances(db, books.companyId, janId, { beginningCents: jan.beginningCents }, "test");
    expect(await batchOf(janId)).toMatchObject({ endingCents: jan.endingCents, balanceSource: "user" });
    const typed = await review(janId);
    expect(typed.tieOut.status).toBe("tiesOut");

    // Typing the beginning changes only this statement; the starting balance makes the books agree with it.
    const fix = typed.startingBalanceFix;
    if (!fix) throw new Error("no starting-balance fix offered");
    expect(fix.date < jan.periodStart).toBe(true);
    expect(fix.amountCents).toBe(jan.beginningCents);
    const openingBalance = { date: fix.date, amountCents: fix.amountCents };
    await updateSourceAccount(db, books.companyId, checking.id, { openingBalance }, "test");

    await acknowledgeSkipped(db, books.companyId, janId, "test");
    await postBatch(db, books.companyId, janId, "test");
    expect((await batchOf(janId)).status).toBe("posted");
  });

  it("2. the same bytes again add nothing", async () => {
    const before = await batchCount();
    expect(await upload(checking.id, JAN_FILE)).toEqual({ batchId: janId, sameFile: "posted" });
    expect(await batchCount()).toBe(before);
  });

  it("3. February, overlapping January's last 5 days: repeats found by id, beginning from the books, ties out", async () => {
    expect(overlap).toHaveLength(5);
    const staged = await upload(checking.id, FEB_FILE);
    expect(staged.sameFile).toBeUndefined();
    febId = staged.batchId;

    const rows = await db.select().from(importRows).where(eq(importRows.batchId, febId));
    const repeats = rows.filter((r) => r.date < febOnly.periodStart);
    expect(repeats).toHaveLength(overlap.length);
    for (const r of repeats) {
      expect(r.status).toBe("duplicate");
      expect(r.duplicateOfBankTransactionId).not.toBeNull();
    }
    // The two same-day coffees repeat two different transactions, never one twice.
    expect(new Set(repeats.map((r) => r.duplicateOfBankTransactionId)).size).toBe(overlap.length);
    expect(rows.filter((r) => r.status === "duplicate")).toHaveLength(overlap.length);

    const r = await review(febId);
    expect(r.balances).toMatchObject({ beginningCents: feb.beginningCents, endingCents: feb.endingCents });
    expect(r.warnings).toContain(words.beginningFromBooks(addDays(overlapStart, -1)));
    expect(r.tieOut.status).toBe("tiesOut");
    expect(r.acknowledge.items).toEqual([]);
    expect(r.blockers).toEqual([]);
    await postBatch(db, books.companyId, febId, "test");
  });

  it("4. reconciliation lists January's file statement with its period end and ending", async () => {
    const account = await loadReconcileAccount(db, books.companyId, checking.id);
    const statements = await sourceStatements(db, books.companyId, account, { from: "2026-01-01", to: "2026-03-31" });
    expect(statements.get(jan.periodEnd)).toEqual({
      endDate: jan.periodEnd,
      endingCents: jan.endingCents,
      source: "file",
    });
  });

  it("5. the January file under Savings is refused, naming Checking, and the refused try is discarded", async () => {
    const { batchId } = await upload(savings.id, JAN_FILE);
    const refused = await batchOf(batchId);
    expect(refused.parseReason).toBe("unrecognized");
    expect(refused.parseMessage).toBe(words.fileIsFor("Checking", LAST4));
    expect(refused.profileId).toBeNull();
    await discardBatch(db, books.companyId, batchId, "test");
  });

  it("6. after undoing February then January, Savings may take the file, asking to check it", async () => {
    await undoBatch(db, books.companyId, febId, "test");
    await undoBatch(db, books.companyId, janId, "test");
    const { batchId, sameFile } = await upload(savings.id, JAN_FILE);
    expect(sameFile).toBeUndefined();
    const batch = await batchOf(batchId);
    expect(batch.parseReason).toBeNull();
    expect(batch.mustAcknowledge).toEqual([words.checkAccount(LAST4, "Savings")]);
    await discardBatch(db, books.companyId, batchId, "test");
    const staged = await db
      .select()
      .from(importBatches)
      .where(and(eq(importBatches.companyId, books.companyId), eq(importBatches.status, "staged")));
    expect(staged).toEqual([]);
  });
});
