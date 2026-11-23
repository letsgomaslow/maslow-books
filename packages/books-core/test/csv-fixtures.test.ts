import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import {
  applyMapping,
  csvExtractor,
  getBatchReview,
  type ReviewRow,
  type SourceAccountKind,
  setBalances,
  stageStatement,
} from "../src/index.ts";
import { CSV_LAYOUTS, type CsvLayout, renderCsv } from "../src/synth/csv.ts";
import { generateActivity, generateStatement, type SynthStatement } from "../src/synth/ledger.ts";
import { createRng } from "../src/synth/rng.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, starterBooks } from "./import-helpers.ts";

const ledger = generateActivity({
  seed: 2026,
  start: "2026-01-01",
  months: 1,
  accounts: [
    { key: "checking", kind: "checking", openingCents: 1_840_000n },
    { key: "card", kind: "creditCard", openingCents: 123_456n },
  ],
});
const first = (key: string): SynthStatement => {
  const s = ledger.accounts.find((a) => a.key === key)?.statements[0];
  if (!s) throw new Error(`no ${key} statement`);
  return s;
};

/** The canonical statement for each layout: `ambiguous-ddmm` needs every day to be 12 or less. */
function truthFor(layout: CsvLayout): SynthStatement {
  if (layout === "card-positive") return first("card");
  if (layout !== "ambiguous-ddmm") return first("checking");
  const options = { kind: "bank" as const, periodStart: "2026-02-01", periodEnd: "2026-02-12", rowCount: 14 };
  return generateStatement(createRng(5), { ...options, beginningCents: 77_000n });
}

const truthOf = (rows: readonly Pick<ReviewRow, "date" | "description" | "amountCents">[]) =>
  rows.map((r) => ({ date: r.date, description: r.description, amountCents: r.amountCents }));

let db: BooksDb;
let books: Books;
const accounts = new Map<SourceAccountKind, string>();
const results: string[] = [];

beforeAll(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  for (const kind of ["checking", "creditCard"] as const) accounts.set(kind, (await books.account(kind, kind)).id);
});
afterAll(async () => {
  expect(results).toHaveLength(CSV_LAYOUTS.length);
  await books.close();
});

/** Stages the file through the CSV extractor; a file that needs mapping gets the user's DD/MM choice. */
async function stage(layout: CsvLayout, s: SynthStatement): Promise<string> {
  const accountId = accounts.get(s.kind === "card" ? "creditCard" : "checking") ?? "";
  const input = {
    sourceAccountId: accountId,
    statementKind: s.kind,
    fileName: `${layout}.csv`,
    mediaType: "text/csv",
    bytes: renderCsv(s, layout),
  };
  const extract = csvExtractor(db, books.companyId, accountId);
  const { batchId } = await stageStatement(db, books.store, books.companyId, input, extract, "test");
  const review = await getBatchReview(db, books.companyId, batchId);
  if (review.parse.ok) return batchId;
  expect(layout).toBe("ambiguous-ddmm");
  const mapping = review.csv?.mapping;
  if (!mapping) throw new Error("no mapping preview");
  const ddmm = { ...mapping, dateFormat: "DD/MM/YYYY" as const };
  await applyMapping(db, books.store, books.companyId, batchId, ddmm, { saveProfile: false }, "test");
  return batchId;
}

describe("canonical CSV layouts", () => {
  it.each(CSV_LAYOUTS)("%s ties out against the generator's truth", async (layout) => {
    const s = truthFor(layout);
    const batchId = await stage(layout, s);
    let review = await getBatchReview(db, books.companyId, batchId);
    if (layout === "card-positive") {
      // No balance column: the owner types the statement's balances, as the review asks.
      expect(review.tieOut.status).toBe("needsBalances");
      const { beginningCents, endingCents } = s;
      await setBalances(db, books.companyId, batchId, { beginningCents, endingCents }, "test");
      review = await getBatchReview(db, books.companyId, batchId);
    } else {
      expect(review.balances).toMatchObject({ beginningCents: s.beginningCents, endingCents: s.endingCents });
    }
    expect(truthOf(review.rows)).toEqual(truthOf(s.rows));
    expect(review.tieOut.status).toBe("tiesOut");
    results.push(layout);
  });
});
