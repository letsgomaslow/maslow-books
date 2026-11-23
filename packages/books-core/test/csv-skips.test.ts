import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import {
  acknowledgeSkipped,
  csvExtractor,
  getBatchReview,
  guessMapping,
  headerSignature,
  parseRecords,
  postBatch,
  saveProfile,
  stageStatement,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, starterBooks } from "./import-helpers.ts";

/** A 15-row chase-like export with running balances, from $1,000.00; `edit` rewrites one line (1-based, after the header). */
function export15(edit: (line: string, n: number) => string = (l) => l): string {
  const lines = ["Posting Date,Description,Amount,Balance"];
  let balance = 100_000;
  for (let n = 1; n <= 15; n++) {
    const amount = n % 4 === 0 ? 25_000 : -(1_000 + n * 37);
    balance += amount;
    const money = (c: number) => (c / 100).toFixed(2);
    const day = String(n + 10).padStart(2, "0");
    lines.push(edit(`01/${day}/2026,Purchase ${n} Old Mill Hardware,${money(amount)},${money(balance)}`, n));
  }
  return `${lines.join("\n")}\n`;
}

describe("RFC 4180 quotes", () => {
  it("a quote opens a quoted field only at the field's start", () => {
    expect(parseRecords('a,b"c,d\n"x""y",z\n', ",")).toEqual([
      ["a", 'b"c', "d"],
      ['x"y', "z"],
    ]);
  });
});

describe("skipped lines that may be transactions block posting until acknowledged", () => {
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

  const upload = async (text: string, fileName = "export.csv") => {
    const input = {
      sourceAccountId: checking.id,
      statementKind: "bank" as const,
      fileName,
      mediaType: "text/csv",
      bytes: new TextEncoder().encode(text),
    };
    const extract = csvExtractor(db, books.companyId, checking.id);
    const { batchId } = await stageStatement(db, books.store, books.companyId, input, extract, "test");
    return { batchId, review: await getBatchReview(db, books.companyId, batchId) };
  };

  it('probe 1: a bare quote in 24" Monitor no longer swallows the last rows', async () => {
    const text = export15((l, n) => (n === 12 ? l.replace("Old Mill Hardware", 'Office Depot Dell 24" Monitor') : l));
    const { review } = await upload(text);
    expect(review.rows).toHaveLength(15);
    expect(review.rows[11]?.description).toBe('Purchase 12 Office Depot Dell 24" Monitor');
    expect(review.warnings).toEqual([]);
    expect(review.tieOut.status).toBe("tiesOut");
    expect(review.blockers).toEqual([]);
  });

  it("probe 2: an unreadable amount on the last row blocks until acknowledged", async () => {
    const text = export15((l, n) => (n === 15 ? l.replace(/,-[\d.]+,/, ",-1O.00,") : l));
    const { batchId, review } = await upload(text);
    expect(review.rows).toHaveLength(14);
    expect(review.tieOut.status).toBe("tiesOut");
    expect(review.acknowledge).toEqual({
      items: ['Line 16 skipped: unreadable amount "-1O.00"'],
      acknowledgedAt: null,
    });
    expect(review.blockers).toEqual(["UNACKNOWLEDGED_SKIPS"]);
    await expect(postBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({
      code: "UNACKNOWLEDGED_SKIPS",
    });
    await acknowledgeSkipped(db, books.companyId, batchId, "test");
    const after = await getBatchReview(db, books.companyId, batchId);
    expect(after.blockers).toEqual([]);
    expect(after.acknowledge.acknowledgedAt).toBeInstanceOf(Date);
    expect(await books.auditCount("import.acknowledge_skipped")).toBe(1);
    expect(await postBatch(db, books.companyId, batchId, "test")).toMatchObject({ posted: 14 });
  });

  it("a saved profile doesn't bypass the acknowledgement", async () => {
    const text = export15((l, n) => (n === 15 ? l.replace(/,-[\d.]+,/, ",-1O.00,") : l));
    const records = parseRecords(text, ",");
    const { mapping } = guessMapping(records, "bank");
    const signature = headerSignature(records[0] ?? []);
    await saveProfile(
      db,
      books.companyId,
      { sourceAccountId: checking.id, headerSignature: signature, mapping },
      "test",
    );
    const { review } = await upload(text);
    expect(review.blockers).toEqual(["UNACKNOWLEDGED_SKIPS"]);
  });

  it("skips past either end of the rows read block, whatever they hold", async () => {
    const text = `${export15()}End of statement\n`;
    const { review } = await upload(text);
    expect(review.acknowledge.items).toEqual(['Line 17 skipped: unreadable date "End of statement"']);
    expect(review.blockers).toEqual(["UNACKNOWLEDGED_SKIPS"]);
  });

  it("a dated line in the middle blocks; a note in the middle without a date or amount doesn't", async () => {
    const dated = export15((l, n) => (n === 7 ? `${l}\n01/17/2026,Pending card hold,,` : l));
    expect((await upload(dated, "dated.csv")).review.blockers).toEqual(["UNACKNOWLEDGED_SKIPS"]);
    const note = export15((l, n) => (n === 7 ? `${l}\nPending transactions follow,,,` : l));
    const { review } = await upload(note, "note.csv");
    expect(review.warnings).toEqual(['Line 9 skipped: unreadable date "Pending transactions follow"']);
    expect(review.acknowledge.items).toEqual([]);
    expect(review.blockers).toEqual([]);
  });
});
