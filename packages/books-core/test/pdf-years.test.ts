import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import type { Line } from "../src/import/pdf/extract.ts";
import { readStatement } from "../src/import/pdf/layout.ts";
import { localPdfExtract, localPdfExtractor } from "../src/import/pdf/registry.ts";
import type { ExtractResult } from "../src/import/types.ts";
import { csvExtractor, getBatchReview, postBatch, setBalances, stageStatement } from "../src/index.ts";
import { HARBOR_POINT, SUMMIT } from "../src/synth/banks.ts";
import { renderCsv } from "../src/synth/csv.ts";
import { endingOf, generateActivity, type SynthRow, type SynthStatement } from "../src/synth/ledger.ts";
import { renderPdf } from "../src/synth/pdf.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, starterBooks } from "./import-helpers.ts";
import { canonical } from "./pdf-helpers.ts";

const card = (periodStart: string, periodEnd: string, rows: SynthRow[]): SynthStatement => ({
  kind: "card",
  periodStart,
  periodEnd,
  beginningCents: 50_000n,
  endingCents: endingOf("card", 50_000n, rows),
  rows,
});
const COFFEE: SynthRow = { date: "2025-12-31", description: "Corner Bistro", amountCents: -3000n };
const januaryCard = card("2026-01-01", "2026-01-31", [
  COFFEE,
  { date: "2026-01-08", description: "Bluebird Office Supply", amountCents: -4500n },
  { date: "2026-01-20", description: "PAYMENT - THANK YOU", amountCents: 10_000n },
]);

async function rows(s: SynthStatement, layout = SUMMIT): Promise<Extract<ExtractResult, { kind: "rows" }>> {
  const result = await localPdfExtractor.extract(await renderPdf(s, layout), { kind: s.kind, fileName: "s.pdf" });
  if (result.kind !== "rows") throw new Error(JSON.stringify(result));
  return result;
}

describe("MM/DD years come from the statement period", () => {
  it("a 12/31 transaction on a January statement is in the year before", async () => {
    const result = await rows(januaryCard);
    expect(canonical(result.rows)).toEqual(canonical(januaryCard.rows));
    expect(result.rows.find((r) => r.description === "Corner Bistro")?.date).toBe("2025-12-31");
    expect(result.mustAcknowledge ?? []).toEqual([]);
  });

  it("a 01/02 transaction on a December statement is in the year after", async () => {
    const december = card("2025-12-01", "2025-12-31", [
      { date: "2025-12-10", description: "Northwind Cloud", amountCents: -1299n },
      { date: "2026-01-02", description: "Riverbend Coworking", amountCents: -25_000n },
    ]);
    const result = await rows(december);
    expect(canonical(result.rows)).toEqual(canonical(december.rows));
  });

  it("a Dec→Jan statement dates each side in its own year", async () => {
    const ledger = generateActivity({
      seed: 77,
      start: "2025-12-15",
      months: 1,
      accounts: [{ key: "checking", kind: "checking", openingCents: 900_000n }],
    });
    const s = ledger.accounts[0]?.statements[0];
    if (!s) throw new Error("no statement");
    const result = await rows(s, HARBOR_POINT);
    expect(canonical(result.rows)).toEqual(canonical(s.rows));
    expect(new Set(result.rows.map((r) => r.date.slice(0, 7)))).toEqual(new Set(["2025-12", "2026-01"]));
  });

  it("a date that can't fall near the period is never a row: it blocks until acknowledged, and the total breaks", async () => {
    const odd = card("2026-01-01", "2026-01-31", [
      { date: "2026-01-05", description: "Northwind Cloud", amountCents: -1299n },
      { date: "2026-06-15", description: "Kestrel Analytics", amountCents: -8800n },
    ]);
    const result = await rows(odd);
    expect(result.rows.map((r) => r.description)).toEqual(["Northwind Cloud"]);
    expect(result.mustAcknowledge).toEqual([
      'Page 1: skipped "Kestrel Analytics" (06/15 is outside the statement period 2026-01-01 to 2026-01-31)',
    ]);
  });
});

describe("every row skipped", () => {
  it("MM/DD rows with no statement period are unrecognized, not an empty list", () => {
    const left = (text: string, x0: number) => ({ text, x0, x1: x0 + text.length * 4.5 });
    const right = (text: string, x1: number) => ({ text, x0: x1 - text.length * 4.5, x1 });
    const line = (y: number, ...cells: ReturnType<typeof left>[]): Line => ({ y, cells });
    const lines = [
      line(600, left("Date", 40), left("Description", 110), right("Amount", 470)),
      line(586, left("01/05", 40), left("Coffee", 110), right("-4.50", 470)),
      line(572, left("01/06", 40), left("Lunch", 110), right("-12.00", 470)),
    ];
    expect(readStatement([{ number: 1, height: 792, lines }], "bank")).toEqual({
      kind: "unrecognized",
      reason: "No transaction could be read: 2 dated lines were skipped",
    });
  });
});

describe("re-importing a month a CSV already posted", () => {
  let db: BooksDb;
  let books: Books;
  let account: { id: string; ledgerId: string };

  beforeEach(async () => {
    db = await newTestDb();
    books = await starterBooks(db);
    account = await books.account("Summit Card", "creditCard");
  });
  afterEach(async () => {
    await books.close();
  });

  const stage = async (bytes: Uint8Array, fileName: string, mediaType: string) => {
    const extract = mediaType === "text/csv" ? csvExtractor(db, books.companyId, account.id) : localPdfExtract;
    const input = { sourceAccountId: account.id, statementKind: "card" as const, fileName, mediaType, bytes };
    return (await stageStatement(db, books.store, books.companyId, input, extract, "test")).batchId;
  };

  it("the January PDF's 12/31 row is the December CSV's row, so it doesn't post twice", async () => {
    const december = card("2025-12-01", "2025-12-31", [
      { date: "2025-12-05", description: "PAYMENT - THANK YOU", amountCents: 20_000n },
      { date: "2025-12-12", description: "Northwind Cloud", amountCents: -1299n },
      COFFEE,
    ]);
    const csv = await stage(renderCsv(december, "card-positive"), "december.csv", "text/csv");
    const { beginningCents, endingCents } = december;
    await setBalances(db, books.companyId, csv, { beginningCents, endingCents }, "test");
    expect(await postBatch(db, books.companyId, csv, "test")).toMatchObject({ posted: 3 });
    const pdf = await stage(await renderPdf(januaryCard, SUMMIT), "january.pdf", "application/pdf");
    const review = await getBatchReview(db, books.companyId, pdf);
    const coffee = review.rows.find((r) => r.description === "Corner Bistro");
    expect(coffee).toMatchObject({ date: "2025-12-31", status: "duplicate", decision: "skip" });
    expect(review.rows.filter((r) => r.status === "new")).toHaveLength(2);
    expect(review.tieOut.status).toBe("tiesOut");
  });
});
