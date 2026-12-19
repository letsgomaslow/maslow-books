import { and, eq, inArray, isNull, lte } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { bankTransactions, importBatches, journalEntries, journalLines, ledgers } from "../src/db/schema.ts";
import {
  addRow,
  createCompany,
  createSourceAccount,
  dismissHeldRow,
  type Extract,
  editRow,
  getBatchReview,
  postBatch,
  postEntry,
  postHeldRowAsCorrection,
  saveRule,
  setBalances,
  setCloseDate,
  setTaxesFiledThrough,
  stageRows,
  stageStatement,
  trialBalance,
  undoBatch,
  updateSourceAccount,
} from "../src/index.ts";
import { booksSnapshot, newTestDb } from "./helpers.ts";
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

const THREE = [
  row("2026-03-02", "CLIENT DEPOSIT", 100000n),
  row("2026-03-03", "CORNER BISTRO", -4500n),
  row("2026-03-05", "OFFICE SUPPLY", -2025n),
];

async function entriesOf(batchId: string) {
  return db.select().from(journalEntries).where(eq(journalEntries.importBatchId, batchId));
}

async function categoryCodes(entryIds: string[]): Promise<string[]> {
  const rows = await db
    .select({ code: ledgers.sortCode })
    .from(journalLines)
    .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
    .where(and(inArray(journalLines.journalEntryId, entryIds), isNull(journalLines.bankTransactionId)));
  return rows.map((r) => r.code).sort();
}

describe("stage", () => {
  it("stage refuses a card statement for a checking account", async () => {
    await expect(books.stage(checking.id, THREE, { kind: "card" })).rejects.toMatchObject({
      code: "ACCOUNT_KIND_MISMATCH",
    });
    const card = await books.account("Card", "creditCard");
    await expect(books.upload(card.id, "x", THREE, "bank")).rejects.toMatchObject({ code: "ACCOUNT_KIND_MISMATCH" });
    expect(await db.$count(importBatches)).toBe(0);
  });

  it("refuses the mirror and an unknown account", async () => {
    await expect(books.stage("no-such-account", THREE)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const { id: mirror } = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    const input = { sourceAccountId: checking.id, statementKind: "bank" as const, format: "csv" as const };
    await expect(
      stageRows(db, mirror, { ...input, extractor: "csv", rows: [], balances: emptyBalances }, "t"),
    ).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
  });

  it("a file nobody can read stages as a parse failure that cannot post", async () => {
    const input = {
      sourceAccountId: checking.id,
      statementKind: "bank" as const,
      fileName: "scan.pdf",
      mediaType: "application/pdf",
      bytes: new Uint8Array([1, 2, 3]),
    };
    const unreadable = async () => ({ kind: "unreadable" as const, reason: "The file is damaged" });
    const { batchId } = await stageStatement(db, books.store, books.companyId, input, unreadable, "test");
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.parse).toEqual({ ok: false, reason: "unreadable", message: "The file is damaged" });
    expect(review.batch).toMatchObject({ fileName: "scan.pdf", format: "pdf", status: "staged" });
    expect(review.blockers).toContain("PARSE_FAILED");
    await expect(postBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({ code: "PARSE_FAILED" });
  });
});

const emptyBalances = { periodStart: null, periodEnd: null, beginningCents: null, endingCents: null, source: null };

describe("ofx batches", () => {
  const ofxRows: Extract = async () => ({
    kind: "rows",
    extractor: "ofx",
    rows: [row("2026-01-05", "Coffee", -450n)],
    balances: {
      periodStart: "2026-01-05",
      periodEnd: "2026-01-05",
      beginningCents: 0n,
      endingCents: -450n,
      source: "file",
    },
    warnings: [],
  });

  async function upload(fileName: string, mediaType: string, extract: Extract = ofxRows, bytes = fileName) {
    const input = {
      sourceAccountId: checking.id,
      statementKind: "bank" as const,
      fileName,
      mediaType,
      bytes: new TextEncoder().encode(bytes),
    };
    const { batchId } = await stageStatement(db, books.store, books.companyId, input, extract, "test");
    const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, batchId));
    if (!batch) throw new Error("no batch");
    return batch;
  }

  it("records an OFX upload as format ofx", async () => {
    const batch = await upload("jan.qbo", "application/x-ofx");
    expect(batch.format).toBe("ofx");
    expect(batch.extractor).toBe("ofx");
  });

  it("the sniffed type decides the format before the name", async () => {
    expect((await upload("statement.pdf", "application/x-ofx")).format).toBe("ofx");
    expect((await upload("jan.qbo", "application/pdf")).format).toBe("pdf");
    expect((await upload("jan.QBO", "text/csv")).format).toBe("ofx");
    expect((await upload("jan.qfx", "text/csv")).format).toBe("ofx");
    expect((await upload("jan.ofx", "application/octet-stream")).format).toBe("ofx");
    expect((await upload("jan.csv", "text/csv")).format).toBe("csv");
  });

  it("a failed OFX read keeps extractor ofx", async () => {
    const unreadable: Extract = async () => ({ kind: "unreadable", reason: "x" });
    const batch = await upload("jan.qbo", "application/x-ofx", unreadable);
    expect(batch).toMatchObject({ format: "ofx", extractor: "ofx", parseReason: "unreadable" });
  });
});

describe("ofx batches: the same id with another amount (R8)", () => {
  const ofx = { format: "ofx" as const };
  const withId = (date: string, description: string, cents: bigint, id: string) =>
    row(date, description, cents, { bankRef: `ofx:${id}` });
  const DIFFERS =
    "Your bank's file has a transaction on Mar 5, 2026 with the same id as one brought in earlier, but a different amount. Check which is right.";
  const warningsOf = async (batchId: string) => (await getBatchReview(db, books.companyId, batchId)).warnings;
  const storedWarnings = async (batchId: string) =>
    (await db.select().from(importBatches).where(eq(importBatches.id, batchId)))[0]?.warnings;

  it("warns once, live: gone when the earlier file is undone, and never stored", async () => {
    const first = await books.stage(checking.id, [withId("2026-03-05", "CORNER BISTRO", -450n, "A1")], ofx);
    await postBatch(db, books.companyId, first, "test");
    const second = await books.stage(checking.id, [withId("2026-03-05", "CORNER BISTRO", -475n, "A1")], ofx);
    const stored = await storedWarnings(second);
    expect((await warningsOf(second)).filter((w) => w === DIFFERS)).toHaveLength(1);
    await undoBatch(db, books.companyId, first, "test");
    expect(await warningsOf(second)).not.toContain(DIFFERS);
    expect(await storedWarnings(second)).toEqual(stored);
    expect(stored).not.toContain(DIFFERS);
  });

  it("an earlier file never warns about a later one", async () => {
    const first = await books.stage(checking.id, [withId("2026-03-05", "CORNER BISTRO", -450n, "A1")], ofx);
    await postBatch(db, books.companyId, first, "test");
    const second = await books.stage(checking.id, [withId("2026-03-05", "CORNER BISTRO", -475n, "A1")], ofx);
    expect(await warningsOf(second)).toContain(DIFFERS);
    expect(await warningsOf(first)).not.toContain(DIFFERS);
  });

  it("shifted ids with other amounts raise no warning", async () => {
    const first = await books.stage(
      checking.id,
      [
        withId("2026-03-05", "A", -100n, "1"),
        withId("2026-03-06", "B", -200n, "2"),
        withId("2026-03-07", "C", -300n, "3"),
      ],
      ofx,
    );
    await postBatch(db, books.companyId, first, "test");
    const shifted = [
      withId("2026-03-05", "D", -150n, "2"),
      withId("2026-03-06", "E", -250n, "3"),
      withId("2026-03-07", "F", -350n, "4"),
    ];
    const second = await books.stage(checking.id, shifted, ofx);
    expect((await warningsOf(second)).some((w) => w.includes("same id"))).toBe(false);
  });

  it("an exact repeat of one earlier file never warns because another earlier file reused the id", async () => {
    const first = await books.stage(checking.id, [withId("2026-03-05", "CORNER BISTRO", -450n, "A1")], ofx);
    await postBatch(db, books.companyId, first, "test");
    const second = await books.stage(checking.id, [withId("2026-03-05", "PAPER GOODS", -475n, "A1")], ofx);
    await postBatch(db, books.companyId, second, "test");
    const third = await books.stage(checking.id, [withId("2026-03-05", "CORNER BISTRO", -450n, "A1")], ofx);
    const review = await getBatchReview(db, books.companyId, third);
    expect(review.rows.map((r) => r.status)).toEqual(["duplicate"]);
    expect(review.warnings).not.toContain(DIFFERS);
    expect(await warningsOf(second)).toContain(DIFFERS);
  });

  it("only bank files warn: a CSV with the same reference doesn't", async () => {
    const first = await books.stage(checking.id, [withId("2026-03-05", "CORNER BISTRO", -450n, "A1")], ofx);
    await postBatch(db, books.companyId, first, "test");
    const csv = await books.stage(checking.id, [withId("2026-03-05", "CORNER BISTRO", -475n, "A1")]);
    expect(await warningsOf(csv)).not.toContain(DIFFERS);
  });
});

describe("post", () => {
  it("rows the owner categorized in import review post reviewed; rule rows post unreviewed", async () => {
    const batchId = await books.stage(checking.id, [
      row("2026-03-02", "NORTHWIND CLOUD", -4500n),
      row("2026-03-03", "CORNER BISTRO", -1875n),
    ]);
    const [first] = (await getBatchReview(db, books.companyId, batchId)).rows;
    await editRow(db, books.companyId, batchId, first?.id ?? "", { ledgerId: await books.ledger("55600") }, "test");
    const bistro = {
      name: "Bistro",
      match: { descriptionContains: ["CORNER BISTRO"] },
      ledgerId: await books.ledger("55500"),
    };
    await saveRule(db, books.companyId, bistro, "test");
    await postBatch(db, books.companyId, batchId, "test");
    const posted = await db
      .select({ description: journalEntries.description, status: journalEntries.reviewStatus })
      .from(journalEntries)
      .where(eq(journalEntries.importBatchId, batchId));
    const statuses = Object.fromEntries(posted.map((e) => [e.description, e.status]));
    expect(statuses).toEqual({ "NORTHWIND CLOUD": "reviewed", "CORNER BISTRO": "unreviewed" });
  });

  it("a tied-out batch posts", async () => {
    const batchId = await books.upload(checking.id, "three rows", THREE);
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.tieOut.status).toBe("tiesOut");
    expect(review.counts).toMatchObject({ total: 3, toPost: 3, held: 0, undecided: 0 });
    expect(review.canPost).toBe(true);

    expect(await postBatch(db, books.companyId, batchId, "test")).toEqual({
      posted: 3,
      skipped: 0,
      held: 0,
      transfersMatched: 0,
      entriesRepointed: 0,
      needsCorrection: [],
      warnings: [],
    });
    const entries = await entriesOf(batchId);
    expect(entries).toHaveLength(3);
    expect(entries.every((e) => e.creationSource === "transaction" && e.reviewStatus === "unreviewed")).toBe(true);
    expect(await categoryCodes(entries.map((e) => e.id))).toEqual(["43600", "59900", "59900"]);
    const bts = await db.select().from(bankTransactions).where(eq(bankTransactions.importBatchId, batchId));
    expect(bts.map((b) => b.postedAt?.toISOString()).sort()).toEqual([
      "2026-03-02T12:00:00.000Z",
      "2026-03-03T12:00:00.000Z",
      "2026-03-05T12:00:00.000Z",
    ]);
    const tb = await trialBalance(db, books.companyId, { asOf: "2026-03-31" });
    expect(tb.totalDebits).toBe(tb.totalCredits);
    expect(await books.auditCount("import.post")).toBe(1);
    expect((await getBatchReview(db, books.companyId, batchId)).batch.status).toBe("posted");
    await expect(postBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({ code: "BATCH_NOT_STAGED" });
  });

  it("an untied batch cannot post, and nothing is written", async () => {
    const batchId = await books.stage(checking.id, THREE);
    await setBalances(db, books.companyId, batchId, { endingCents: 93470n }, "test");
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.balances.source).toBe("user");
    expect(review.tieOut).toMatchObject({ status: "difference", differenceCents: -5n });
    expect(review.blockers).toEqual(["NOT_TIED_OUT"]);
    await expect(postBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({
      code: "NOT_TIED_OUT",
      details: { blockers: ["NOT_TIED_OUT"] },
    });
    expect(await db.$count(bankTransactions)).toBe(0);
    expect(await entriesOf(batchId)).toEqual([]);
    expect(await books.auditCount("import.set_balances")).toBe(1);
  });

  it("missing balances block posting until the user types them", async () => {
    const batchId = await books.stage(checking.id, THREE);
    await setBalances(db, books.companyId, batchId, { endingCents: null as unknown as bigint }, "test");
    await expect(postBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({ code: "NEEDS_BALANCES" });
    await setBalances(db, books.companyId, batchId, { endingCents: 93475n }, "test");
    expect((await postBatch(db, books.companyId, batchId, "test")).posted).toBe(3);
  });

  it("excluding a junk row changes the tie-out, and is audited", async () => {
    const batchId = await books.stage(checking.id, THREE);
    const junk = await addRow(
      db,
      books.companyId,
      batchId,
      { date: "2026-03-01", description: "OPENING BALANCE", amountCents: 50000n },
      "test",
    );
    let review = await getBatchReview(db, books.companyId, batchId);
    expect(review.tieOut).toMatchObject({ status: "difference", differenceCents: -50000n });
    expect(review.rows.find((r) => r.id === junk.rowId)).toMatchObject({ added: true, status: "new" });
    await editRow(db, books.companyId, batchId, junk.rowId, { excluded: true }, "test");
    review = await getBatchReview(db, books.companyId, batchId);
    expect(review.tieOut.status).toBe("tiesOut");
    expect(review.counts.toPost).toBe(3);
    expect(await books.auditCount("import.edit_row")).toBe(2);
    expect((await postBatch(db, books.companyId, batchId, "test")).posted).toBe(3);
  });

  it("only Mercury API rows write their bank id; a CSV reference never becomes ext_bank_id", async () => {
    const csv = await books.stage(checking.id, [row("2026-03-02", "CHECK 1001", -5000n, { bankRef: "1001" })]);
    await postBatch(db, books.companyId, csv, "test");
    const api = await books.stage(checking.id, [row("2026-03-04", "VENDOR", -700n, { bankRef: "mt-abc" })], {
      format: "mercuryApi",
    });
    await postBatch(db, books.companyId, api, "test");
    const bts = await db.select().from(bankTransactions).where(eq(bankTransactions.companyId, books.companyId));
    expect(bts.map((b) => [b.description, b.extBankId]).sort()).toEqual([
      ["CHECK 1001", null],
      ["VENDOR", "mt-abc"],
    ]);
  });
});

describe("review: continuity and the starting-balance offer (A1)", () => {
  it("a staged first import with no starting balance carries the fix", async () => {
    // THREE starts on 2026-03-02: the fix is dated the day before, at the statement's beginning balance.
    const batchId = await books.stage(checking.id, THREE, { beginningCents: 100000n });
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.continuity).toEqual({ status: "gap", ledgerBalanceCents: 0n });
    expect(review.startingBalanceFix).toMatchObject({
      sourceAccountId: checking.id,
      accountName: "Checking",
      date: "2026-03-01",
      amountCents: 100000n,
      currentCents: null,
      differenceCents: -100000n,
      lockedThrough: null,
    });
    expect(review.canPost).toBe(true);
  });

  it("a posted batch carries none", async () => {
    const batchId = await books.stage(checking.id, THREE, { beginningCents: 100000n });
    await postBatch(db, books.companyId, batchId, "test");
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.continuity.status).toBe("gap");
    expect(review.startingBalanceFix).toBeNull();
  });

  it("a connected import carries none", async () => {
    const batchId = await books.stage(checking.id, THREE);
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.continuity).toEqual({ status: "connected", ledgerBalanceCents: 0n });
    expect(review.startingBalanceFix).toBeNull();
  });

  it('two staged files for a new account: only the earlier one carries the fix, even once an opening would allow "Change"', async () => {
    const jan = await books.stage(checking.id, [row("2026-01-02", "SALE", 5000n), row("2026-01-30", "FEE", -1000n)], {
      beginningCents: 100000n,
    });
    const feb = await books.stage(checking.id, [row("2026-02-02", "SALE", 3000n), row("2026-02-27", "FEE", -500n)], {
      beginningCents: 104000n,
    });
    const janFix = (await getBatchReview(db, books.companyId, jan)).startingBalanceFix;
    expect(janFix).toMatchObject({ date: "2026-01-01", amountCents: 100000n, currentCents: null });
    const before = await getBatchReview(db, books.companyId, feb);
    expect(before.continuity).toEqual({ status: "gap", ledgerBalanceCents: 0n });
    expect(before.startingBalanceFix).toBeNull();

    // A starting balance dated the day before February starts: on its own that would allow "Change" (nothing between
    // it and the file), but January's rows are still staged, so February offers nothing while January waits.
    await updateSourceAccount(
      db,
      books.companyId,
      checking.id,
      { openingBalance: { date: "2026-02-01", amountCents: 90000n } },
      "test",
    );
    const after = await getBatchReview(db, books.companyId, feb);
    expect(after.continuity).toEqual({ status: "gap", ledgerBalanceCents: 90000n });
    expect(after.startingBalanceFix).toBeNull();

    // January's own offer applied and January posted: February starts where the books leave off.
    const opening = { date: "2026-01-01", amountCents: 100000n };
    await updateSourceAccount(db, books.companyId, checking.id, { openingBalance: opening }, "test");
    await postBatch(db, books.companyId, jan, "test");
    const posted = await getBatchReview(db, books.companyId, feb);
    expect(posted.continuity).toEqual({ status: "connected", ledgerBalanceCents: 104000n });
    expect(posted.startingBalanceFix).toBeNull();
  });

  it("a staged CSV without statement balances blocks a later file's offer", async () => {
    const rows = [row("2026-01-05", "SALE", 5000n), row("2026-01-20", "FEE", -1000n)].map((r, index) => ({
      ...r,
      index,
    }));
    const input = { sourceAccountId: checking.id, statementKind: "bank" as const, format: "csv" as const };
    await stageRows(db, books.companyId, { ...input, extractor: "csv", rows, balances: emptyBalances }, "test");
    const feb = await books.stage(checking.id, [row("2026-02-02", "SALE", 3000n), row("2026-02-27", "FEE", -500n)], {
      beginningCents: 104000n,
    });
    const review = await getBatchReview(db, books.companyId, feb);
    expect(review.continuity).toEqual({ status: "gap", ledgerBalanceCents: 0n });
    expect(review.startingBalanceFix).toBeNull();
  });

  it("a Mercury sync batch is unknown and carries none", async () => {
    const batchId = await books.stage(checking.id, THREE, { format: "mercuryApi", beginningCents: 100000n });
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.continuity).toEqual({ status: "unknown", ledgerBalanceCents: 0n });
    expect(review.startingBalanceFix).toBeNull();
  });
});

describe("closed-period hold", () => {
  const STRADDLE = [
    row("2026-01-20", "JANUARY RENT", -150000n),
    row("2026-01-25", "JANUARY SALE", 30000n),
    row("2026-02-03", "FEBRUARY SALE", 45000n),
    row("2026-02-10", "FEBRUARY FEE", -1500n),
  ];

  async function stageStraddle(): Promise<string> {
    await setCloseDate(db, books.companyId, "2026-01-31", "test");
    const batchId = await books.stage(checking.id, STRADDLE, { beginningCents: 500000n });
    await setBalances(db, books.companyId, batchId, { periodStart: "2026-01-15", periodEnd: "2026-02-14" }, "test");
    return batchId;
  }

  it("held rows count in the tie-out but never post", async () => {
    const batchId = await stageStraddle();
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.counts).toMatchObject({ total: 4, held: 2, toPost: 2 });
    expect(review.rows.filter((r) => r.status === "held").map((r) => r.date)).toEqual(["2026-01-20", "2026-01-25"]);
    expect(review.tieOut.status).toBe("tiesOut");
    const before = await books.auditCount("entry.post");
    expect(await postBatch(db, books.companyId, batchId, "test")).toMatchObject({ posted: 2, held: 2 });
    expect((await books.auditCount("entry.post")) - before).toBe(2);
    const january = await db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, books.companyId), lte(journalEntries.entryDate, "2026-01-31")));
    expect(january).toEqual([]);
    expect((await entriesOf(batchId)).map((e) => e.entryDate).sort()).toEqual(["2026-02-03", "2026-02-10"]);
  });

  it("an edit that moves a row into the closed period holds it", async () => {
    const batchId = await stageStraddle();
    const feb = (await getBatchReview(db, books.companyId, batchId)).rows.find((r) => r.date === "2026-02-03");
    await editRow(db, books.companyId, batchId, feb?.id ?? "", { date: "2026-01-30" }, "test");
    const after = (await getBatchReview(db, books.companyId, batchId)).rows.find((r) => r.id === feb?.id);
    expect(after).toMatchObject({ status: "held", decision: null, edited: true });
  });

  it("held row becomes a prior-period correction", async () => {
    const batchId = await stageStraddle();
    const rent = (await getBatchReview(db, books.companyId, batchId)).rows.find((r) => r.date === "2026-01-20");
    const rentLedger = await books.ledger("53910");
    const { entryId } = await postHeldRowAsCorrection(
      db,
      books.companyId,
      batchId,
      rent?.id ?? "",
      { ledgerId: rentLedger, note: "January rent missing from the closed books" },
      "test",
    );
    const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.id, entryId));
    expect(entry).toMatchObject({
      entryDate: "2026-02-01",
      priorPeriodCorrection: true,
      correctsEntryId: null,
      description: "Correction: 2026-01-20 JANUARY RENT",
    });
    const lines = await db.select().from(journalLines).where(eq(journalLines.journalEntryId, entryId));
    expect(lines.map((l) => [l.ledgerId, l.amountCents])).toEqual(
      expect.arrayContaining([
        [checking.ledgerId, -150000n],
        [rentLedger, 150000n],
      ]),
    );
    expect(lines.every((l) => l.memo?.includes("2026-01-20") && l.memo.includes("January rent missing"))).toBe(true);
    expect(await books.auditCount("import.held_correction")).toBe(1);
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.rows.find((r) => r.id === rent?.id)?.correctionEntryId).toBe(entryId);
    await expect(
      postHeldRowAsCorrection(
        db,
        books.companyId,
        batchId,
        rent?.id ?? "",
        { ledgerId: rentLedger, note: "again" },
        "t",
      ),
    ).rejects.toMatchObject({ code: "ALREADY_CORRECTED" });

    const sale = review.rows.find((r) => r.date === "2026-01-25");
    await dismissHeldRow(db, books.companyId, batchId, sale?.id ?? "", "test");
    expect((await getBatchReview(db, books.companyId, batchId)).rows.find((r) => r.id === sale?.id)).toMatchObject({
      status: "held",
      decision: "skip",
    });
    expect(await books.auditCount("import.dismiss_held")).toBe(1);
  });

  it("taxes-filed floor: a held row's correction can't be dated into the filed years", async () => {
    const batchId = await stageStraddle();
    await setTaxesFiledThrough(db, books.companyId, "2026-01-31", "test");
    const rent = (await getBatchReview(db, books.companyId, batchId)).rows.find((r) => r.date === "2026-01-20");
    const ledgerId = await books.ledger("59900");
    for (const date of ["2026-01-20", "2026-01-31"]) {
      await expect(
        postHeldRowAsCorrection(db, books.companyId, batchId, rent?.id ?? "", { ledgerId, note: "x", date }, "t"),
      ).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
    }
    expect(await books.auditCount("import.held_correction")).toBe(0);
  });
});

describe("undo", () => {
  it("undo restores the books", async () => {
    await createSourceAccount(
      db,
      books.companyId,
      { name: "Savings", kind: "savings", openingBalance: { date: "2026-01-01", amountCents: 70000n } },
      "test",
    );
    const before = await booksSnapshot(db, books.companyId);
    const batchId = await books.stage(checking.id, THREE);
    await postBatch(db, books.companyId, batchId, "test");
    expect(await booksSnapshot(db, books.companyId)).not.toBe(before);
    await undoBatch(db, books.companyId, batchId, "test");
    expect(await booksSnapshot(db, books.companyId)).toBe(before);
    expect(await db.$count(bankTransactions)).toBe(0);
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.batch.status).toBe("undone");
    expect(await books.auditCount("import.undo")).toBe(1);
    await expect(undoBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({ code: "BATCH_NOT_POSTED" });
  });

  it("a batch the close date has passed can't be undone (UNDO_LOCKED)", async () => {
    const batchId = await books.stage(checking.id, THREE);
    await postBatch(db, books.companyId, batchId, "test");
    await setCloseDate(db, books.companyId, "2026-03-31", "test");
    await expect(undoBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({ code: "UNDO_LOCKED" });
    expect(await entriesOf(batchId)).toHaveLength(3);
  });

  it("a file batch with an owner's correction pointing at it can't be undone (UNDO_BLOCKED_BY_CORRECTION)", async () => {
    const batchId = await books.stage(checking.id, THREE);
    await postBatch(db, books.companyId, batchId, "test");
    const [first] = await entriesOf(batchId);
    const lines = [
      { ledgerId: checking.ledgerId, amountCents: -100000n },
      { ledgerId: await books.ledger("43600"), amountCents: 100000n },
    ];
    const input = { date: "2026-03-02", description: "Fix", creationSource: "correction", lines };
    await postEntry(db, books.companyId, { ...input, correctsEntryId: first?.id ?? "" }, "test");
    await expect(undoBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({
      code: "UNDO_BLOCKED_BY_CORRECTION",
    });
    expect(await entriesOf(batchId)).toHaveLength(3);
  });
});
