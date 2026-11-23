import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { csvExtractor, type ExtractResult, guessMapping, parseRecords } from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, starterBooks } from "./import-helpers.ts";

let db: BooksDb;
let books: Books;
let accountId: string;

beforeAll(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  accountId = (await books.account("Checking", "checking")).id;
});
afterAll(async () => {
  await books.close();
});

const ctx = () => ({
  companyId: books.companyId,
  sourceAccountId: accountId,
  statementKind: "bank" as const,
  fileName: "big.csv",
  mediaType: "text/csv",
});
const extract = (text: string | Uint8Array): Promise<ExtractResult> =>
  csvExtractor(db, books.companyId, accountId)(typeof text === "string" ? new TextEncoder().encode(text) : text, ctx());
const timed = async <T>(fn: () => Promise<T> | T): Promise<{ ms: number; value: T }> => {
  const started = performance.now();
  const value = await fn();
  return { ms: performance.now() - started, value };
};
const rows = (n: number): string =>
  Array.from({ length: n }, (_, i) => `01/${String((i % 28) + 1).padStart(2, "0")}/2026,Row ${i},-1.00`).join("\n");

describe("CSV size limits and linear paths", () => {
  it("a ragged 256 KB file (one wide row, thousands of short ones) is read in well under a second", async () => {
    const wide = Array.from({ length: 64 }, (_, i) => `c${i}`).join(",");
    const text = `${wide}\n${"x,y\n".repeat(64_000)}`;
    expect(text.length).toBeGreaterThan(256_000);
    const { ms } = await timed(() => guessMapping(parseRecords(text, ","), "bank"));
    expect(ms).toBeLessThan(500);
    const { ms: extractMs } = await timed(() => extract(text));
    expect(extractMs).toBeLessThan(1_000);
  });

  it("150,000 records are refused with a reason, not a stack overflow", async () => {
    const result = await extract(`Date,Description,Amount\n${rows(150_000)}\n`);
    expect(result).toEqual({ kind: "unreadable", reason: "The file has more than 100,000 rows" });
  });

  it("more than 64 columns are refused", async () => {
    const wide = Array.from({ length: 65 }, (_, i) => `c${i}`).join(",");
    expect(await extract(`${wide}\n${rows(3)}\n`)).toEqual({
      kind: "unreadable",
      reason: "A row has more than 64 columns",
    });
  });

  it("a cell over 1,000 characters is refused", async () => {
    expect(await extract(`Date,Description,Amount\n01/05/2026,${"x".repeat(1_001)},-1.00\n`)).toEqual({
      kind: "unreadable",
      reason: "A cell is longer than 1,000 characters",
    });
  });

  it("a file over 10 MB is refused before it is decoded", async () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 1).fill(0x61);
    const { ms, value } = await timed(() => extract(big));
    expect(value).toEqual({ kind: "unreadable", reason: "The file is larger than 10 MB" });
    expect(ms).toBeLessThan(100);
  });

  it("100,000 rows still read", async () => {
    const result = await extract(`Date,Description,Amount\n${rows(99_999)}\n`);
    expect(result.kind).toBe("rows");
  });
});
