import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { type Line, readPdfText, toLines } from "../src/import/pdf/extract.ts";
import { isImageOnly } from "../src/import/pdf/image-only.ts";
import { type PageLines, readStatement } from "../src/import/pdf/layout.ts";
import { localPdfExtract, localPdfExtractor, statementExtractors } from "../src/import/pdf/registry.ts";
import type { ExtractResult } from "../src/import/types.ts";
import { csvExtractor, getBatchReview, postBatch, stageStatement } from "../src/index.ts";
import {
  HARBOR_POINT,
  type LayoutSpec,
  LEDGERLINE,
  PRAIRIE,
  PRAIRIE_TRAILING_MINUS,
  SCANNED,
  SUMMIT,
} from "../src/synth/banks.ts";
import { renderCsv } from "../src/synth/csv.ts";
import { generateActivity, type SynthStatement } from "../src/synth/ledger.ts";
import { renderPdf } from "../src/synth/pdf.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, starterBooks } from "./import-helpers.ts";
import { canonical, verdict } from "./pdf-helpers.ts";

const activity = (start: string) =>
  generateActivity({
    seed: 314,
    start,
    months: 1,
    accounts: [
      { key: "checking", kind: "checking", openingCents: 3_215_077n },
      { key: "card", kind: "creditCard", openingCents: 98_812n },
    ],
  });
const statementOf = (ledger: ReturnType<typeof activity>, key: string): SynthStatement => {
  const s = ledger.accounts.find((a) => a.key === key)?.statements[0];
  if (!s) throw new Error(`no ${key}`);
  return s;
};
const january = activity("2026-01-01");
const checking = statementOf(january, "checking");
const card = statementOf(january, "card");
/** A Dec 15 – Jan 14 statement, long enough for Harbor Point's 2–3 pages. */
const decJan = statementOf(activity("2025-12-15"), "checking");

async function extract(s: SynthStatement, layout: LayoutSpec): Promise<ExtractResult> {
  return localPdfExtractor.extract(await renderPdf(s, layout), { kind: layout.kind, fileName: `${layout.id}.pdf` });
}
async function rowsOf(s: SynthStatement, layout: LayoutSpec) {
  const result = await extract(s, layout);
  if (result.kind !== "rows") throw new Error(`${layout.id}: ${JSON.stringify(result)}`);
  return result;
}

describe("canonical layouts", () => {
  it.each([
    ["Ledgerline", LEDGERLINE, checking],
    ["Harbor Point", HARBOR_POINT, decJan],
    ["Summit", SUMMIT, card],
    ["Prairie", PRAIRIE, checking],
    ["Prairie (trailing minus)", PRAIRIE_TRAILING_MINUS, checking],
  ] as const)("%s: rows equal the truth, balances are found, and it ties out", async (_, layout, s) => {
    const result = await rowsOf(s, layout);
    expect(canonical(result.rows)).toEqual(canonical(s.rows));
    expect(result.balances).toEqual({
      periodStart: s.periodStart,
      periodEnd: s.periodEnd,
      beginningCents: s.beginningCents,
      endingCents: s.endingCents,
      source: "file",
    });
    expect(verdict(result, s, layout.kind)).toEqual({ status: "tiesOut", matches: true });
    expect(result.extractor).toBe("pdfLocal");
    expect(result.rows.map((r) => r.index)).toEqual(result.rows.map((_, i) => i));
    expect(result.rows.every((r) => r.bankRef === null && r.page !== null)).toBe(true);
  });

  it("bank rows keep the statement's order and running balances", async () => {
    const result = await rowsOf(checking, LEDGERLINE);
    expect(result.rows.map((r) => r.description)).toEqual(checking.rows.map((r) => r.description));
    let balance = checking.beginningCents;
    for (const r of result.rows) {
      balance += r.amountCents;
      expect(r.runningBalanceCents).toBe(balance);
    }
  });

  it("wrapped descriptions are joined", async () => {
    const wrapped = decJan.rows.filter((r) => r.description.length > (HARBOR_POINT.wrapAt ?? 0));
    expect(wrapped.length).toBeGreaterThan(0);
    const result = await rowsOf(decJan, HARBOR_POINT);
    const descriptions = result.rows.map((r) => r.description);
    for (const r of wrapped) expect(descriptions).toContain(r.description);
  });

  it("repeated headers and page footers are dropped", async () => {
    const pages = (await readPdfText(await renderPdf(decJan, HARBOR_POINT))).pages;
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(pages.length).toBeLessThanOrEqual(3);
    const result = await rowsOf(decJan, HARBOR_POINT);
    expect(result.rows).toHaveLength(decJan.rows.length);
    const text = result.rows.map((r) => r.description).join("\n");
    expect(text).not.toMatch(/Page \d|Harbor Point|Withdrawals|Description|••1234/);
    expect(new Set(result.rows.map((r) => r.page)).size).toBe(pages.length);
  });

  it("continued rows are dropped", async () => {
    const result = await rowsOf(decJan, HARBOR_POINT);
    expect(result.rows.some((r) => /continued/i.test(r.description))).toBe(false);
  });

  it("Dec→Jan years are right", async () => {
    const result = await rowsOf(decJan, HARBOR_POINT);
    const years = new Set(result.rows.map((r) => r.date.slice(0, 4)));
    expect(years).toEqual(new Set(["2025", "2026"]));
    expect(result.rows.filter((r) => r.date.startsWith("2025-")).every((r) => r.date.slice(5, 7) === "12")).toBe(true);
    expect(canonical(result.rows)).toEqual(canonical(decJan.rows));
  });

  it("card sections set signs; fee summaries are not rows", async () => {
    const result = await rowsOf(card, SUMMIT);
    expect(result.rows).toHaveLength(card.rows.length);
    expect(result.rows.some((r) => /interest|fees/i.test(r.description))).toBe(false);
    const payment = result.rows.find((r) => r.description === "PAYMENT - THANK YOU");
    expect(payment?.amountCents).toBeGreaterThan(0n);
    expect(result.rows.filter((r) => r.amountCents < 0n).length).toBe(
      card.rows.filter((r) => r.amountCents < 0n).length,
    );
  });

  it("parenthesized negatives", async () => {
    const result = await rowsOf(checking, PRAIRIE);
    const outflows = checking.rows.filter((r) => r.amountCents < 0n);
    expect(result.rows.filter((r) => r.amountCents < 0n).map((r) => r.amountCents)).toEqual(
      outflows.map((r) => r.amountCents),
    );
    expect(outflows.some((r) => r.amountCents <= -100_000n)).toBe(true);
  });

  it("image-only PDF is detected", async () => {
    const bytes = await renderPdf(checking, SCANNED);
    expect(await localPdfExtractor.extract(bytes, { kind: "bank", fileName: "scan.pdf" })).toEqual({
      kind: "imageOnly",
      pages: 1,
    });
    expect(isImageOnly((await readPdfText(bytes)).pages)).toBe(true);
    expect(isImageOnly((await readPdfText(await renderPdf(checking, LEDGERLINE))).pages)).toBe(false);
  });

  it("a PDF with no table is unrecognized, not an empty rows result", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const lines = ["Dear member,", "Your new card is on its way.", "Thank you for banking with us."];
    for (const [i, line] of lines.entries()) page.drawText(line, { x: 60, y: 700 - i * 16, size: 11, font });
    const result = await localPdfExtractor.extract(await doc.save(), { kind: "bank", fileName: "letter.pdf" });
    expect(result).toEqual({ kind: "unrecognized", reason: "No column header found" });
  });

  it("an unreadable file is unreadable", async () => {
    const result = await localPdfExtractor.extract(new TextEncoder().encode("not a pdf"), {
      kind: "bank",
      fileName: "x.pdf",
    });
    expect(result.kind).toBe("unreadable");
  });
});

describe("text lines", () => {
  it("groups items by y within the tolerance and sorts them by x", async () => {
    const [page] = (await readPdfText(await renderPdf(checking, LEDGERLINE))).pages;
    if (!page) throw new Error("no page");
    expect(page.items.every((i) => i.str.trim() !== "")).toBe(true);
    const lines = toLines(page);
    const header = lines.find((l) => l.cells.some((c) => c.text === "Description"));
    expect(header?.cells.map((c) => c.text)).toEqual(["Date", "Description", "Amount", "Balance"]);
    for (const l of lines) {
      const xs = l.cells.map((c) => c.x0);
      expect(xs).toEqual([...xs].sort((a, b) => a - b));
    }
    for (let i = 1; i < lines.length; i++) expect((lines[i - 1]?.y ?? 0) - (lines[i]?.y ?? 0)).toBeGreaterThan(2.5);
  });
});

describe("layout heuristics on hand-placed lines", () => {
  const left = (text: string, x0: number) => ({ text, x0, x1: x0 + text.length * 4.5 });
  const right = (text: string, x1: number) => ({ text, x0: x1 - text.length * 4.5, x1 });
  const header = (y: number): Line => ({
    y,
    cells: [left("Date", 40), left("Description", 110), right("Amount", 470), right("Balance", 570)],
  });
  const row = (y: number, date: string, description: string, amount: string, balance: string): Line => ({
    y,
    cells: [left(date, 40), left(description, 110), right(amount, 470), right(balance, 570)],
  });
  const text = (y: number, t: string, x0 = 110): Line => ({ y, cells: [left(t, x0)] });
  const top = [
    text(750, "Statement Period: 01/01/2026 - 01/31/2026", 40),
    { y: 720, cells: [left("Beginning Balance", 40), right("$100.00", 300)] },
    { y: 706, cells: [left("Ending Balance", 40), right("$70.00", 300)] },
  ];
  const descriptions = (pages: PageLines[]) => {
    const result = readStatement(pages, "bank");
    if (result.kind !== "rows") throw new Error(result.kind);
    return result.rows.map((r) => r.description);
  };

  it("a footer in the bottom margin is furniture, even right under the last row", () => {
    const page = (n: number, rows: Line[]): PageLines => ({
      number: n,
      height: 792,
      lines: [...(n === 1 ? top : []), header(114), ...rows, text(70, `Member Services Page ${n} of 2`)],
    });
    const pages = [
      page(1, [row(100, "01/05/2026", "Coffee", "-10.00", "90.00"), row(86, "01/06/2026", "Lunch", "-10.00", "80.00")]),
      page(2, [row(100, "01/20/2026", "Parking", "-5.00", "75.00"), row(86, "01/21/2026", "Paper", "-5.00", "70.00")]),
    ];
    expect(descriptions(pages)).toEqual(["Coffee", "Lunch", "Parking", "Paper"]);
    // On one page nothing repeats, so the same footer would be read as wrapped text: furniture is what drops it.
    expect(descriptions([page(1, pages[0]?.lines.slice(4, 6) ?? [])])).toEqual([
      "Coffee",
      "Lunch Member Services Page 1 of 2",
    ]);
  });

  it("wrapped text that happens to repeat mid-page on every page is kept", () => {
    const page = (n: number, date: string, balance: string): PageLines => ({
      number: n,
      height: 792,
      lines: [
        ...(n === 1 ? top : []),
        header(600),
        row(586, date, "Bluebird Office", "-15.00", balance),
        text(575, "Supply Online"),
        text(28, `Page ${n} of 2`, 40),
      ],
    });
    expect(descriptions([page(1, "01/05/2026", "85.00"), page(2, "01/20/2026", "70.00")])).toEqual([
      "Bluebird Office Supply Online",
      "Bluebird Office Supply Online",
    ]);
  });

  it("a footer at the page margin is never wrapped text", () => {
    const lines = [
      ...top,
      header(600),
      row(586, "01/05/2026", "Coffee", "-30.00", "70.00"),
      text(570, "Page 1 of 1", 40),
    ];
    expect(descriptions([{ number: 1, height: 792, lines }])).toEqual(["Coffee"]);
  });
});

describe("the registry", () => {
  it("offers the local extractor, which never uses AI", () => {
    expect(statementExtractors().map((e) => ({ id: e.id, usesAi: e.usesAi }))).toEqual([
      { id: "pdfLocal", usesAi: false },
    ]);
  });
});

describe("with the books", () => {
  let db: BooksDb;
  let books: Books;
  let account: { id: string; ledgerId: string };

  beforeEach(async () => {
    db = await newTestDb();
    books = await starterBooks(db);
    account = await books.account("Checking", "checking");
  });
  afterEach(async () => {
    await books.close();
  });

  const upload = (bytes: Uint8Array, fileName: string, mediaType: string, extract = localPdfExtract) =>
    stageStatement(
      db,
      books.store,
      books.companyId,
      { sourceAccountId: account.id, statementKind: "bank", fileName, mediaType, bytes },
      extract,
      "test",
    );

  it("CSV and PDF of the same month", async () => {
    const csv = await upload(
      renderCsv(checking, "chase-like"),
      "january.csv",
      "text/csv",
      csvExtractor(db, books.companyId, account.id),
    );
    const posted = await postBatch(db, books.companyId, csv.batchId, "test");
    expect(posted.posted).toBe(checking.rows.length);
    const pdf = await upload(await renderPdf(checking, LEDGERLINE), "january.pdf", "application/pdf");
    const review = await getBatchReview(db, books.companyId, pdf.batchId);
    expect(review.batch).toMatchObject({ format: "pdf", extractor: "pdfLocal" });
    expect(review.tieOut.status).toBe("tiesOut");
    expect(review.rows).toHaveLength(checking.rows.length);
    for (const r of review.rows) expect(["duplicate", "probableDuplicate"]).toContain(r.status);
    expect(review.counts.toPost).toBe(0);
  });

  it("a scanned statement stages as a parse failure that can't post", async () => {
    const { batchId } = await upload(await renderPdf(checking, SCANNED), "scan.pdf", "application/pdf");
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.parse).toMatchObject({ ok: false, reason: "imageOnly" });
    expect(review.canPost).toBe(false);
  });
});
