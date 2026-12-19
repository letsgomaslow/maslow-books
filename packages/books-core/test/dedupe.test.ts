import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { bankTransactions, importBatches, mercuryTransactions, sourceAccounts } from "../src/db/schema.ts";
import { readOfx } from "../src/import/ofx/read.ts";
import {
  createCompany,
  discardBatch,
  editRow,
  fingerprint,
  getBatchReview,
  importMercuryExport,
  type NormalizedRow,
  normalizeDescription,
  postBatch,
  similarity,
  stageStatement,
  undoBatch,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";
import { type Books, booksFor, extractRows, row, starterBooks } from "./import-helpers.ts";
import { ofxFile, type TxnSpec } from "./ofx-fixtures.ts";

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

const review = (batchId: string) => getBatchReview(db, books.companyId, batchId);
const statuses = async (batchId: string) => (await review(batchId)).rows.map((r) => r.status);

describe("normalizeDescription, fingerprint, similarity", () => {
  it("normalizes card masks, long digit runs, punctuation and bank noise words", () => {
    expect(normalizeDescription("POS DEBIT Card Purchase - BLUEBIRD OFFICE SUPPLY #4411 xxxx1234")).toBe(
      "BLUEBIRD OFFICE SUPPLY",
    );
    expect(normalizeDescription("ACH  corner-bistro*12   ")).toBe("CORNER BISTRO 12");
    expect(normalizeDescription("AMZN Mktp US*2K4AB1234")).toBe("AMZN MKTP US 2K4AB");
  });

  it("fingerprints by account, date, amount and normalized description", () => {
    const a = fingerprint("acct", "2026-03-03", -450n, "POS CORNER BISTRO #1234567");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint("acct", "2026-03-03", -450n, "corner bistro")).toBe(a);
    expect(fingerprint("other", "2026-03-03", -450n, "corner bistro")).not.toBe(a);
    expect(fingerprint("acct", "2026-03-04", -450n, "corner bistro")).not.toBe(a);
  });

  it("similarity is the token Jaccard of normalized descriptions", () => {
    expect(similarity("CORNER BISTRO", "corner bistro #12")).toBeCloseTo(2 / 3);
    expect(similarity("AMAZON", "AMZN MKTP")).toBe(0);
    expect(similarity("NORTHWIND CLOUD", "NORTHWIND CLOUD")).toBe(1);
  });
});

const TEN = Array.from({ length: 10 }, (_, i) =>
  row(`2026-03-${String(i + 2).padStart(2, "0")}`, `VENDOR ${String.fromCharCode(65 + i)}`, -1000n * BigInt(i + 1)),
);

describe("dedupe", () => {
  it("re-uploading a file stages nothing: the earlier batch is the answer", async () => {
    const batches = () => db.$count(importBatches, eq(importBatches.companyId, books.companyId));
    const first = await books.upload(checking.id, "march.csv bytes", TEN);
    // Still waiting: the second upload opens that batch.
    expect(await books.upload(checking.id, "march.csv bytes", TEN)).toBe(first);
    expect(await batches()).toBe(1);
    expect((await postBatch(db, books.companyId, first, "test")).posted).toBe(10);
    // Added: the second and the third upload both answer with it, and no batch appears.
    expect(await books.upload(checking.id, "march.csv bytes", TEN)).toBe(first);
    expect(await books.upload(checking.id, "march.csv bytes", TEN)).toBe(first);
    expect(await batches()).toBe(1);
    const other = await books.upload(checking.id, "april.csv bytes", [row("2026-04-02", "VENDOR Z", -5n)]);
    expect(other).not.toBe(first);
    expect(await batches()).toBe(2);
  });

  it("says whether the earlier batch was added or is still waiting", async () => {
    const input = (bytes: string) => ({
      sourceAccountId: checking.id,
      statementKind: "bank" as const,
      fileName: "statement.csv",
      mediaType: "text/csv",
      bytes: new TextEncoder().encode(bytes),
    });
    const extract = extractRows(TEN, "bank");
    const stage = (bytes: string) => stageStatement(db, books.store, books.companyId, input(bytes), extract, "test");
    const first = await stage("june.csv bytes");
    expect(first.sameFile).toBeUndefined();
    expect(await stage("june.csv bytes")).toEqual({ batchId: first.batchId, sameFile: "waiting" });
    await postBatch(db, books.companyId, first.batchId, "test");
    expect(await stage("june.csv bytes")).toEqual({ batchId: first.batchId, sameFile: "posted" });
  });

  it("a discarded or undone batch doesn't count: the file can come in again", async () => {
    const first = await books.upload(checking.id, "may.csv bytes", TEN);
    await discardBatch(db, books.companyId, first, "test");
    const second = await books.upload(checking.id, "may.csv bytes", TEN);
    expect(second).not.toBe(first);
    await postBatch(db, books.companyId, second, "test");
    await undoBatch(db, books.companyId, second, "test");
    expect(await books.upload(checking.id, "may.csv bytes", TEN)).not.toBe(second);
  });

  it("identical same-day rows are two rows, and both are caught on re-upload", async () => {
    const coffees = [row("2026-03-03", "CORNER BISTRO", -450n), row("2026-03-03", "CORNER BISTRO", -450n)];
    const first = await books.stage(checking.id, coffees);
    expect(await statuses(first)).toEqual(["new", "new"]);
    expect((await postBatch(db, books.companyId, first, "test")).posted).toBe(2);
    const stored = await db
      .select({ fp: bankTransactions.fingerprint, occ: bankTransactions.fingerprintOccurrence })
      .from(bankTransactions)
      .where(eq(bankTransactions.importBatchId, first));
    expect(stored.map((s) => s.occ).sort()).toEqual([1, 2]);
    expect(new Set(stored.map((s) => s.fp)).size).toBe(1);

    const again = await books.stage(checking.id, coffees);
    const r = await review(again);
    expect(r.rows.map((x) => x.status)).toEqual(["duplicate", "duplicate"]);
    expect(new Set(r.rows.map((x) => x.duplicateOf?.bankTransactionId)).size).toBe(2);
    const three = await books.stage(checking.id, [...coffees, row("2026-03-03", "CORNER BISTRO", -450n)]);
    expect(await statuses(three)).toEqual(["duplicate", "duplicate", "new"]);
  });

  it("same month, different wording: every row is a duplicate or a probable one", async () => {
    const csv = [
      row("2026-03-02", "AMZN MKTP US*2K4AB1234", -2599n),
      row("2026-03-05", "NORTHWIND CLOUD 8812", -12000n),
      row("2026-03-09", "CORNER BISTRO #12", -1875n),
    ];
    await postBatch(db, books.companyId, await books.stage(checking.id, csv), "test");
    const pdf = [
      row("2026-03-02", "Amazon Marketplace", -2599n),
      row("2026-03-06", "Northwind Cloud Services", -12000n),
      row("2026-03-09", "CORNER BISTRO", -1875n),
    ];
    const r = await review(await books.stage(checking.id, pdf, { format: "pdf" }));
    expect(r.rows.map((x) => x.status)).toEqual(["probableDuplicate", "probableDuplicate", "probableDuplicate"]);
    expect(r.rows.every((x) => x.decision === null && x.duplicateOf !== null)).toBe(true);
  });

  it("banking id beats fingerprints, but only for Mercury API rows", async () => {
    const api = [row("2026-03-02", "VENDOR A", -700n, { bankRef: "mt-1" })];
    await postBatch(db, books.companyId, await books.stage(checking.id, api, { format: "mercuryApi" }), "test");
    const changed = [row("2026-03-20", "Vendor A, settled", -725n, { bankRef: "mt-1" })];
    const resynced = await review(await books.stage(checking.id, changed, { format: "mercuryApi" }));
    expect(resynced.rows[0]).toMatchObject({ status: "duplicate", decision: "skip" });
    // A CSV reference (a check number, say) is never a banking id, even when it happens to equal one.
    const csv = await review(await books.stage(checking.id, changed));
    expect(csv.rows[0]).toMatchObject({ status: "new", duplicateOf: null });
  });

  it("overlapping statements: only the overlap is flagged", async () => {
    const jan = [
      row("2026-01-05", "RENT", -100000n),
      row("2026-01-16", "CLIENT A", 50000n),
      row("2026-01-28", "FEE", -500n),
    ];
    await postBatch(db, books.companyId, await books.stage(checking.id, jan), "test");
    const midJan = [
      row("2026-01-16", "CLIENT A", 50000n),
      row("2026-01-28", "FEE", -500n),
      row("2026-02-03", "CLIENT B", 70000n),
      row("2026-02-10", "FEE", -500n),
    ];
    expect(await statuses(await books.stage(checking.id, midJan))).toEqual(["duplicate", "duplicate", "new", "new"]);
  });

  it("probable duplicates block posting until decided", async () => {
    await postBatch(
      db,
      books.companyId,
      await books.stage(checking.id, [row("2026-03-10", "SQ *BLUE BOTTLE", -650n)]),
      "t",
    );
    const probable = [row("2026-03-11", "Blue Bottle Coffee", -650n), row("2026-03-12", "NEW VENDOR", -100n)];
    const kept = await books.stage(checking.id, probable);
    const rows = (await review(kept)).rows;
    expect(rows.map((x) => x.status)).toEqual(["probableDuplicate", "new"]);
    expect((await review(kept)).blockers).toEqual(["UNDECIDED_ROWS"]);
    await expect(postBatch(db, books.companyId, kept, "test")).rejects.toMatchObject({ code: "UNDECIDED_ROWS" });
    await editRow(db, books.companyId, kept, rows[0]?.id ?? "", { decision: "post" }, "test");
    expect(await postBatch(db, books.companyId, kept, "test")).toMatchObject({ posted: 2, skipped: 0 });

    const skipped = await books.stage(checking.id, [row("2026-03-13", "Blue Bottle Coffee", -650n)]);
    const [only] = (await review(skipped)).rows;
    expect(only?.status).toBe("probableDuplicate");
    await editRow(db, books.companyId, skipped, only?.id ?? "", { decision: "skip" }, "test");
    expect(await postBatch(db, books.companyId, skipped, "test")).toMatchObject({ posted: 0, skipped: 1 });
    expect((await review(skipped)).rows[0]).toMatchObject({ status: "probableDuplicate", decision: "skip" });
  });

  it("rows staged in another open batch of the same account are candidates", async () => {
    const rows = [row("2026-03-02", "VENDOR A", -700n), row("2026-03-03", "VENDOR B", -800n)];
    const first = await books.stage(checking.id, rows);
    const second = await review(await books.stage(checking.id, rows));
    expect(second.rows.map((x) => x.status)).toEqual(["duplicate", "duplicate"]);
    expect(second.rows.every((x) => x.duplicateOf?.batchId === first && x.duplicateOf.importRowId)).toBe(true);
    expect(await statuses(first)).toEqual(["new", "new"]);
  });
});

describe("flags follow the batch they point at", () => {
  const rows = () => [row("2026-03-02", "VENDOR A", -700n), row("2026-03-03", "VENDOR B", -800n)];

  it("undoing the posted batch a copy repeats makes the copy's rows new again, and they post", async () => {
    const first = await books.stage(checking.id, rows());
    await postBatch(db, books.companyId, first, "test");
    const copy = await books.stage(checking.id, rows());
    expect(await statuses(copy)).toEqual(["duplicate", "duplicate"]);
    await undoBatch(db, books.companyId, first, "test");
    const r = await review(copy);
    expect(r.rows.map((x) => [x.status, x.decision, x.duplicateOf])).toEqual([
      ["new", "post", null],
      ["new", "post", null],
    ]);
    expect((await postBatch(db, books.companyId, copy, "test")).posted).toBe(2);
  });

  it("undo is refused while a later posted batch skipped rows as duplicates of it (final A C1)", async () => {
    const a = await books.stage(checking.id, rows());
    await postBatch(db, books.companyId, a, "test");
    const later = await books.stage(checking.id, [row("2026-03-03", "VENDOR B", -800n), row("2026-03-04", "C", -900n)]);
    expect(await statuses(later)).toEqual(["duplicate", "new"]);
    expect(await postBatch(db, books.companyId, later, "test")).toMatchObject({ posted: 1, skipped: 1 });
    const bankBefore = await db.$count(bankTransactions, eq(bankTransactions.companyId, books.companyId));
    const refused = undoBatch(db, books.companyId, a, "test");
    await expect(refused).rejects.toMatchObject({ code: "UNDO_BLOCKED_BY_LATER_BATCH" });
    await expect(refused).rejects.toThrow(
      "Undo the Checking import for Mar 3, 2026 to Mar 4, 2026 first: it left out transactions as duplicates of this one",
    );
    expect(await db.$count(bankTransactions, eq(bankTransactions.companyId, books.companyId))).toBe(bankBefore);
    await undoBatch(db, books.companyId, later, "test");
    await undoBatch(db, books.companyId, a, "test");
    expect(await db.$count(bankTransactions, eq(bankTransactions.companyId, books.companyId))).toBe(0);
  });

  it("a probable duplicate the owner posted anyway doesn't block undoing the batch it resembles", async () => {
    const a = await books.stage(checking.id, [row("2026-03-02", "VENDOR A", -700n)]);
    await postBatch(db, books.companyId, a, "test");
    const later = await books.stage(checking.id, [row("2026-03-03", "VENDOR A STORE", -700n)]);
    const [only] = (await review(later)).rows;
    expect(only?.status).toBe("probableDuplicate");
    await editRow(db, books.companyId, later, only?.id ?? "", { decision: "post" }, "test");
    expect(await postBatch(db, books.companyId, later, "test")).toMatchObject({ posted: 1 });
    await expect(undoBatch(db, books.companyId, a, "test")).resolves.toMatchObject({ removed: 1 });
  });

  it("undo is refused while a synced Mercury transaction was recognized as a duplicate of it", async () => {
    const a = await books.stage(checking.id, rows());
    await postBatch(db, books.companyId, a, "test");
    const [bt] = await db.select().from(bankTransactions).where(eq(bankTransactions.importBatchId, a));
    await db.insert(mercuryTransactions).values({
      companyId: books.companyId,
      mercuryId: "m-dup",
      mercuryAccountId: "acct",
      amountCents: -700n,
      contentHash: "h",
      state: "duplicate",
      bankTransactionId: bt?.id ?? "",
    });
    await expect(undoBatch(db, books.companyId, a, "test")).rejects.toThrow(
      "Undo the Mercury sync first: it left out transactions as duplicates of this one",
    );
  });

  it("discarding a staged statement frees exactly one of its staged copies", async () => {
    const first = await books.stage(checking.id, rows());
    const b = await books.stage(checking.id, rows());
    const c = await books.stage(checking.id, rows());
    expect([await statuses(b), await statuses(c)]).toEqual([
      ["duplicate", "duplicate"],
      ["duplicate", "duplicate"],
    ]);
    await discardBatch(db, books.companyId, first, "test");
    const after = [await statuses(b), await statuses(c)].map((s) => s.join(",")).sort();
    expect(after).toEqual(["duplicate,duplicate", "new,new"]);
    expect(await books.auditCount("import.discard")).toBe(1);
    await expect(discardBatch(db, books.companyId, first, "test")).rejects.toMatchObject({ code: "BATCH_NOT_STAGED" });
  });
});

describe("flags follow edits to the row they point at", () => {
  const rows = () => [row("2026-03-02", "CLIENT DEPOSIT", 100000n), row("2026-03-03", "CORNER BISTRO", -4500n)];

  it.each([
    ["decided skip", { decision: "skip" as const }],
    ["excluded", { excluded: true }],
    ["moved to another date", { date: "2026-03-20" }],
    ["given another amount", { amountCents: 99999n }],
  ])("a copy's duplicate becomes new when the row it repeats is %s, so the deposit posts once", async (_how, patch) => {
    const a = await books.stage(checking.id, rows());
    const copy = await books.stage(checking.id, rows());
    expect(await statuses(copy)).toEqual(["duplicate", "duplicate"]);
    const [deposit] = (await review(a)).rows;
    await editRow(db, books.companyId, a, deposit?.id ?? "", patch, "test");
    expect((await review(copy)).rows.map((x) => [x.status, x.decision])).toEqual([
      ["new", "post"],
      ["duplicate", "skip"],
    ]);
    const posted = await db.select().from(bankTransactions).where(eq(bankTransactions.description, "CLIENT DEPOSIT"));
    expect(posted).toEqual([]);
    await postBatch(db, books.companyId, copy, "test");
    const deposits = await db.select().from(bankTransactions).where(eq(bankTransactions.amountCents, 100000n));
    expect(deposits).toHaveLength(1);
  });
});

describe("Mercury-export rows are candidates", () => {
  it("a CSV for Mercury Checking containing E8 flags E8's row", async () => {
    const mercury = await newTestDb();
    const { id } = await createCompany(mercury, { name: "Working books", booksStartDate: "2025-01-01" });
    await importMercuryExport(mercury, { exportDir: MINI_EXPORT, companyId: id, mode: "working", actor: "test" });
    const working = await booksFor(mercury, id);
    try {
      const [account] = await mercury
        .select({ id: sourceAccounts.id })
        .from(sourceAccounts)
        .where(and(eq(sourceAccounts.companyId, id), eq(sourceAccounts.name, "Mercury Checking")));
      const batchId = await working.stage(account?.id ?? "", [
        row("2026-02-10", "UNKNOWN MERCHANT", -750n),
        row("2026-02-12", "SOMETHING NEW", -1200n),
      ]);
      const r = await getBatchReview(mercury, id, batchId);
      expect(r.rows.map((x) => x.status)).toEqual(["duplicate", "new"]);
      expect(r.rows[0]?.duplicateOf).toMatchObject({
        date: "2026-02-10",
        description: "Unknown Merchant",
        batchId: null,
      });
    } finally {
      await working.close();
    }
  });
});

describe("bank file ids (OFX)", () => {
  type StageOpts = Parameters<Books["stage"]>[2];
  const ofx: StageOpts = { format: "ofx" };
  const withId = (date: string, description: string, cents: bigint, id: string) =>
    row(date, description, cents, { bankRef: `ofx:${id}` });
  const posted = async (accountId: string, rows: NormalizedRow[], opts: StageOpts = ofx) => {
    const id = await books.stage(accountId, rows, opts);
    await postBatch(db, books.companyId, id, "test");
    return id;
  };
  /** One row read from a made-up bank file by the real reader (dates as R9 reads them). */
  const readRow = (kind: "bank" | "card", txn: TxnSpec): NormalizedRow => {
    const file = readOfx(ofxFile({ statements: [{ kind, txns: [txn] }] }));
    if (file.kind !== "ok") throw new Error(file.reason);
    const [only] = file.blocks[0]?.rows ?? [];
    if (!only) throw new Error("no row");
    return only;
  };

  it("a real repeat under other words is a duplicate by its id, and skips", async () => {
    await posted(checking.id, [
      withId("2026-03-02", "Amazon Marketplace", -2599n, "A1"),
      withId("2026-03-04", "Amazon Marketplace", -1250n, "A2"),
      withId("2026-03-06", "Northwind Cloud", -12000n, "A3"),
    ]);
    const again = [withId("2026-03-04", "AMZN MKTP", -1250n, "A2"), withId("2026-03-06", "NW CLD SVCS", -12000n, "A3")];
    const r = await review(await books.stage(checking.id, again, ofx));
    expect(r.rows.map((x) => [x.status, x.decision])).toEqual([
      ["duplicate", "skip"],
      ["duplicate", "skip"],
    ]);
  });

  it("per-file numbering on recurring charges never skips the new charge (R8)", async () => {
    await posted(checking.id, [
      withId("2026-01-28", "COFFEE CLUB", -500n, "1"),
      withId("2026-01-29", "COFFEE CLUB", -500n, "2"),
    ]);
    const next = [withId("2026-01-29", "COFFEE CLUB", -500n, "1"), withId("2026-01-30", "COFFEE CLUB", -500n, "2")];
    const [jan29, jan30] = (await review(await books.stage(checking.id, next, ofx))).rows;
    expect(jan29).toMatchObject({ status: "duplicate", decision: "skip", duplicateOf: { date: "2026-01-29" } });
    // FITID 2 is Jan 29 in the first file, so there is no id match. The fingerprint matcher still calls the Jan 30
    // charge probable (Jan 28's $5.00, two days back, same words): the owner decides; it is never a skipped duplicate.
    expect(jan30).toMatchObject({ status: "probableDuplicate", decision: null, duplicateOf: { date: "2026-01-28" } });
  });

  it("the same id on the same date with another amount is not a duplicate", async () => {
    await posted(checking.id, [withId("2026-03-05", "CORNER BISTRO", -450n, "A1")]);
    const r = await review(await books.stage(checking.id, [withId("2026-03-05", "CORNER BISTRO", -475n, "A1")], ofx));
    expect(r.rows[0]).toMatchObject({ status: "new", duplicateOf: null });
  });

  it("one posted transaction is claimed by one row only", async () => {
    const first = await posted(checking.id, [withId("2026-03-02", "VENDOR A", -700n, "A1")]);
    const two = [withId("2026-03-02", "Something else", -700n, "A1"), row("2026-03-02", "VENDOR A", -700n)];
    const r = await review(await books.stage(checking.id, two, ofx));
    const dupes = r.rows.filter((x) => x.status === "duplicate");
    expect(dupes).toHaveLength(1);
    expect(dupes[0]?.duplicateOf?.batchId).toBe(first);
    expect(r.rows.find((x) => x.status !== "duplicate")?.decision).not.toBe("skip");
  });

  it("the same id far apart, or a day apart, is not an id match", async () => {
    await posted(checking.id, [withId("2026-03-05", "VENDOR A", -450n, "A1")]);
    const far = await review(await books.stage(checking.id, [withId("2026-03-15", "Other words", -450n, "A1")], ofx));
    expect(far.rows[0]).toMatchObject({ status: "new", duplicateOf: null });
    const near = await review(await books.stage(checking.id, [withId("2026-03-06", "Other words", -450n, "A1")], ofx));
    expect(near.rows[0]?.status).toBe("probableDuplicate");
  });

  it("a real GMT time near a month end lands on the next day and is only a probable repeat (R9)", async () => {
    await posted(checking.id, [row("2026-01-31", "COFFEE", -4200n)], { format: "csv" });
    const gmt = readRow("bank", { posted: "20260201033000[0:GMT]", amount: "-42.00", name: "COFFEE", fitid: "G1" });
    expect(gmt.date).toBe("2026-02-01");
    const r = await review(await books.stage(checking.id, [gmt], ofx));
    expect(r.rows[0]?.status).toBe("probableDuplicate");
  });

  it("DTUSER is ignored: a card's file dates by DTPOSTED (R9)", async () => {
    const card = await books.account("Card", "creditCard");
    await posted(card.id, [row("2026-01-14", "BOOKSHOP", -3000n)], { kind: "card", format: "csv" });
    const txn = { posted: "20260115", amount: "-30.00", name: "BOOKSHOP", fitid: "C1", extra: "<DTUSER>20260114" };
    const ofxRow = readRow("card", txn);
    expect(ofxRow.date).toBe("2026-01-15");
    const r = await review(await books.stage(card.id, [ofxRow], { kind: "card", format: "ofx" }));
    expect(r.rows[0]?.status).toBe("probableDuplicate");
  });

  it("several earlier files share an id: the one on the same date and amount is the match", async () => {
    await posted(checking.id, [withId("2026-03-05", "VENDOR A", -100n, "1")]);
    const second = await posted(checking.id, [withId("2026-03-12", "VENDOR B", -200n, "1")]);
    const r = await review(await books.stage(checking.id, [withId("2026-03-12", "Other words", -200n, "1")], ofx));
    expect(r.rows[0]).toMatchObject({ status: "duplicate", duplicateOf: { batchId: second } });
  });

  it("only the same account's earlier bank files count", async () => {
    const savings = await books.account("Savings", "savings");
    await posted(savings.id, [withId("2026-03-05", "VENDOR A", -450n, "A1")]);
    const other = await review(await books.stage(checking.id, [withId("2026-03-05", "Other words", -450n, "A1")], ofx));
    expect(other.rows[0]).toMatchObject({ status: "new", duplicateOf: null });
  });

  it("a CSV row carrying the same reference is never an id match", async () => {
    await posted(checking.id, [withId("2026-03-05", "VENDOR A", -450n, "A1")], { format: "csv" });
    const r = await review(await books.stage(checking.id, [withId("2026-03-05", "Other words", -450n, "A1")], ofx));
    expect(r.rows[0]?.status).toBe("probableDuplicate");
  });

  it("a staged earlier bank file still matches, as rows that may still be added", async () => {
    const first = await books.stage(checking.id, [withId("2026-03-05", "VENDOR A", -450n, "A1")], ofx);
    const r = await review(await books.stage(checking.id, [withId("2026-03-05", "Other words", -450n, "A1")], ofx));
    expect(r.rows[0]).toMatchObject({ status: "duplicate", decision: "skip", duplicateOf: { batchId: first } });
    expect(r.rows[0]?.duplicateOf?.importRowId).toBeTruthy();
  });

  it("Citi-style renumbering is caught by fingerprint, so re-importing adds nothing", async () => {
    const three = (ids: string[]) => [
      withId("2026-03-05", "RENT", -100000n, ids[0] ?? ""),
      withId("2026-03-06", "CLIENT A", 50000n, ids[1] ?? ""),
      withId("2026-03-07", "FEE", -500n, ids[2] ?? ""),
    ];
    await posted(checking.id, three(["1", "2", "3"]));
    const again = await books.stage(checking.id, three(["2", "3", "4"]), ofx);
    expect(await statuses(again)).toEqual(["duplicate", "duplicate", "duplicate"]);
    expect(await postBatch(db, books.companyId, again, "test")).toMatchObject({ posted: 0, skipped: 3 });
  });

  it("after the earlier file is undone, its rows no longer match", async () => {
    const first = await posted(checking.id, [withId("2026-03-05", "VENDOR A", -450n, "A1")]);
    const copy = await books.stage(checking.id, [withId("2026-03-05", "Other words", -450n, "A1")], ofx);
    expect(await statuses(copy)).toEqual(["duplicate"]);
    await undoBatch(db, books.companyId, first, "test");
    expect((await review(copy)).rows[0]).toMatchObject({ status: "new", decision: "post", duplicateOf: null });
  });
});
