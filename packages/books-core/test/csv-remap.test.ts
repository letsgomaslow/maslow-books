import { and, eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { journalEntries } from "../src/db/schema.ts";
import {
  applyMapping,
  type CsvMapping,
  csvExtractor,
  dismissHeldRow,
  editRow,
  getBatchReview,
  guessMapping,
  parseRecords,
  postHeldRowAsCorrection,
  setCloseDate,
  stageStatement,
} from "../src/index.ts";
import { renderCsv } from "../src/synth/csv.ts";
import { generateActivity, type SynthStatement } from "../src/synth/ledger.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, starterBooks } from "./import-helpers.ts";

const january: SynthStatement = (() => {
  const ledger = generateActivity({
    seed: 21,
    start: "2026-01-01",
    months: 1,
    accounts: [{ key: "checking", kind: "checking", openingCents: 2_500_000n }],
  });
  const s = ledger.accounts[0]?.statements[0];
  if (!s) throw new Error("no statement");
  return s;
})();

let db: BooksDb;
let books: Books;
let checking: { id: string; ledgerId: string };
let batchId: string;
let mapping: CsvMapping;

beforeEach(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  checking = await books.account("Checking", "checking");
  // The statement straddles the close date: its first half is held.
  await setCloseDate(db, books.companyId, "2026-01-15", "test");
  const bytes = renderCsv(january, "chase-like");
  const input = {
    sourceAccountId: checking.id,
    statementKind: "bank" as const,
    fileName: "jan.csv",
    mediaType: "text/csv",
    bytes,
  };
  const extract = csvExtractor(db, books.companyId, checking.id);
  batchId = (await stageStatement(db, books.store, books.companyId, input, extract, "test")).batchId;
  const text = new TextDecoder().decode(bytes);
  mapping = guessMapping(parseRecords(text, ","), "bank").mapping;
});
afterEach(async () => {
  await books.close();
});

const review = () => getBatchReview(db, books.companyId, batchId);
const firstHeld = async () => {
  const held = (await review()).rows.find((r) => r.status === "held");
  if (!held) throw new Error("no held row");
  return held;
};
const corrections = () =>
  db
    .select()
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, books.companyId), like(journalEntries.description, "Correction:%")));
const remap = () => applyMapping(db, books.store, books.companyId, batchId, mapping, { saveProfile: false }, "test");

describe("remapping never loses the user's work on a batch", () => {
  it("a held row's posted correction blocks the remap, so the transaction can't be corrected twice", async () => {
    const held = await firstHeld();
    const correction = { ledgerId: await books.ledger("53910"), note: "booked late" };
    await postHeldRowAsCorrection(db, books.companyId, batchId, held.id, correction, "test");
    await expect(remap()).rejects.toMatchObject({ code: "REMAP_WOULD_DROP_WORK" });
    expect(await corrections()).toHaveLength(1);
    expect(await firstHeld()).toMatchObject({ id: held.id, correctionEntryId: expect.any(String) });
    await expect(
      postHeldRowAsCorrection(db, books.companyId, batchId, held.id, correction, "test"),
    ).rejects.toMatchObject({ code: "ALREADY_CORRECTED" });
    expect(await corrections()).toHaveLength(1);
  });

  it("a dismissed held row blocks the remap", async () => {
    const held = await firstHeld();
    await dismissHeldRow(db, books.companyId, batchId, held.id, "test");
    await expect(remap()).rejects.toMatchObject({ code: "REMAP_WOULD_DROP_WORK" });
    expect((await review()).rows.find((r) => r.id === held.id)).toMatchObject({ decision: "skip" });
  });

  it.each([
    ["excluded", { excluded: true }],
    ["edited", { description: "Typed by the owner" }],
  ] as const)("a row the user %s blocks the remap", async (_, patch) => {
    const open = (await review()).rows.find((r) => r.status !== "held");
    if (!open) throw new Error("no open row");
    await editRow(db, books.companyId, batchId, open.id, patch, "test");
    await expect(remap()).rejects.toMatchObject({ code: "REMAP_WOULD_DROP_WORK" });
  });

  it("a batch nobody has touched still remaps", async () => {
    expect(await remap()).toMatchObject({ batchId, rows: january.rows.length });
    expect(await corrections()).toHaveLength(0);
  });
});
