import { strFromU8, unzipSync } from "fflate";
import { describe, expect, test, vi } from "vitest";
import type { ListResult, TransactionFilter, TransactionRow } from "../src/api/types";
import { failureText } from "../src/export/ExportXlsxButton";
import { type Cell, reportSheet, type Sheet, transactionsSheet } from "../src/export/sheet";
import { fetchAllTransactions } from "../src/export/transactions";
import { AmountTooLargeError, sheetToXlsx } from "../src/export/xlsx";
import type { ModelRow, ReportModel } from "../src/screens/reports/model";

// ---- Reading a workbook back: unzip the Blob, parse the parts ----

type Parts = Record<string, string>;

async function unzip(blob: Blob): Promise<Parts> {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

const xml = (text: string): Document => new DOMParser().parseFromString(text, "application/xml");
const byTag = (node: Document | Element, tag: string): Element[] => [...node.getElementsByTagName(tag)];

function cellAt(parts: Parts, ref: string): Element {
  const cell = byTag(xml(parts["xl/worksheets/sheet1.xml"] ?? ""), "c").find((c) => c.getAttribute("r") === ref);
  if (!cell) throw new Error(`no cell ${ref}`);
  return cell;
}

/** The `<xf>` a cell's `s` attribute points at, in `styles.xml`'s `cellXfs`. */
function cellStyle(parts: Parts, cell: Element): { doc: Document; xf: Element | undefined } {
  const doc = xml(parts["xl/styles.xml"] ?? "");
  const cellXfs = byTag(doc, "cellXfs")[0];
  const xf = cellXfs ? byTag(cellXfs, "xf")[Number(cell.getAttribute("s") ?? "0")] : undefined;
  return { doc, xf };
}

function numberFormatOf(parts: Parts, cell: Element): string | null {
  const { doc, xf } = cellStyle(parts, cell);
  const id = xf?.getAttribute("numFmtId");
  return (
    byTag(doc, "numFmt")
      .find((f) => f.getAttribute("numFmtId") === id)
      ?.getAttribute("formatCode") ?? null
  );
}

function isBold(parts: Parts, cell: Element): boolean {
  const { doc, xf } = cellStyle(parts, cell);
  const fonts = byTag(doc, "fonts")[0];
  const font = fonts ? byTag(fonts, "font")[Number(xf?.getAttribute("fontId") ?? "0")] : undefined;
  return font ? byTag(font, "b").length > 0 : false;
}

/** A string cell's text, from the shared strings or inline; anything else is not text. */
function textOf(parts: Parts, cell: Element): string {
  const type = cell.getAttribute("t");
  if (type === "inlineStr") return byTag(cell, "is")[0]?.textContent ?? "";
  if (type !== "s") throw new Error(`cell ${cell.getAttribute("r")} is not a string cell (t=${type})`);
  const index = Number(byTag(cell, "v")[0]?.textContent);
  return byTag(xml(parts["xl/sharedStrings.xml"] ?? ""), "si")[index]?.textContent ?? "";
}

// ---- Fixtures ----

const text = (value: string): Cell => ({ kind: "text", value });
const money = (cents: string): Cell => ({ kind: "money", cents });
const oneRow = (cells: Cell[]): Sheet => ({
  name: "Test",
  header: cells.map((_, i) => `Column ${i + 1}`),
  rows: [cells],
});

function txRow(over: Partial<TransactionRow> & Pick<TransactionRow, "entryId" | "description">): TransactionRow {
  return {
    bankTransactionId: `bt-${over.entryId}`,
    date: "2026-03-01",
    sourceAccountId: "sa-checking",
    sourceAccountName: "Mercury Checking",
    sourceKind: "bank",
    counterparty: null,
    amountCents: "-1000",
    categories: [],
    badge: "auto",
    reviewStatus: "unreviewed",
    locked: false,
    paidInvoice: null,
    tags: [],
    ...over,
  };
}

const modelRow = (name: string, values: string[], children: ModelRow[] = []): ModelRow => ({
  key: `/${name}`,
  name,
  kind: children.length > 0 ? "summary" : "ledger",
  values,
  drill: null,
  children,
});

// ---- Cells ----

describe("XLSX cells", () => {
  test("a money cell holds the exact decimal and the #,##0.00 format", async () => {
    const parts = await unzip(await sheetToXlsx([oneRow([text("Net Profit"), money("-123450"), money("5")])]));
    const cell = cellAt(parts, "B2");
    expect(cell.getAttribute("t") ?? "n").toBe("n");
    expect(byTag(cell, "v")[0]?.textContent).toBe("-1234.5");
    expect(numberFormatOf(parts, cell)).toBe("#,##0.00");
    expect(byTag(cellAt(parts, "C2"), "v")[0]?.textContent).toBe("0.05");
  });

  test("the header row is bold", async () => {
    const parts = await unzip(await sheetToXlsx([oneRow([text("Net Profit"), money("1")])]));
    expect(textOf(parts, cellAt(parts, "A1"))).toBe("Column 1");
    expect(isBold(parts, cellAt(parts, "A1"))).toBe(true);
    expect(isBold(parts, cellAt(parts, "A2"))).toBe(false);
  });

  test("a description starting with = is a text cell, never a formula", async () => {
    const risky = ["=SUM(A1:A9)", "+1+1", "-2+3", "@cmd"];
    const rows = risky.map((description, i) => txRow({ entryId: `e${i}`, description }));
    const parts = await unzip(await sheetToXlsx([transactionsSheet(rows)]));
    expect(parts["xl/worksheets/sheet1.xml"]).not.toMatch(/<f[\s>]/);
    // Column C is Description; row 1 is the header.
    expect(risky.map((_, i) => textOf(parts, cellAt(parts, `C${i + 2}`)))).toEqual(risky);
  });

  test("a cents value above 2^53 is refused", async () => {
    await expect(sheetToXlsx([oneRow([money("9007199254740993")])])).rejects.toThrow(AmountTooLargeError);
    await expect(sheetToXlsx([oneRow([money("9007199254740993")])])).rejects.toThrow(RangeError);
    await expect(sheetToXlsx([oneRow([money("-9007199254740992")])])).rejects.toThrow(RangeError);
    await expect(sheetToXlsx([oneRow([money("9007199254740991")])])).resolves.toBeInstanceOf(Blob);
  });

  test("only a too-large amount reads as one; any other failure keeps its own words", () => {
    expect(failureText(new AmountTooLargeError())).toBe("Could not export: an amount is too large for a spreadsheet.");
    expect(failureText(new RangeError("Invalid array length"))).toBe("Could not export: Invalid array length");
    expect(failureText(new Error("The server stopped"))).toBe("Could not export: The server stopped");
  });

  test("a date cell is text holding the ISO date", async () => {
    const parts = await unzip(await sheetToXlsx([oneRow([{ kind: "date", value: "2026-03-01" }])]));
    expect(textOf(parts, cellAt(parts, "A2"))).toBe("2026-03-01");
  });
});

// ---- Sheets ----

describe("Sheets", () => {
  test("reportSheet indents children and keeps the footer last", () => {
    const model: ReportModel = {
      columns: [
        { key: "2026-01", label: "Jan 2026", startDate: "2026-01-01", endDate: "2026-01-31" },
        { key: "2026-02", label: "Feb 2026", startDate: "2026-02-01", endDate: "2026-02-28" },
      ],
      rows: [
        modelRow("Asset", ["100", "200"], [modelRow("Cash", ["100", "200"], [modelRow("Checking", ["100", "200"])])]),
        modelRow("Liability", ["0", "-5"]),
      ],
      footer: modelRow("Check", ["0", "0"]),
    };
    const sheet = reportSheet(model, "Balance sheet");
    expect(sheet.name).toBe("Balance sheet");
    expect(sheet.header).toEqual(["Account", "Jan 2026", "Feb 2026"]);
    expect(sheet.rows).toEqual([
      [text("Asset"), money("100"), money("200")],
      [text("  Cash"), money("100"), money("200")],
      [text("    Checking"), money("100"), money("200")],
      [text("Liability"), money("0"), money("-5")],
      [text("Check"), money("0"), money("0")],
    ]);
  });

  test("a footer with children prints them under it, indented like any row", () => {
    const model: ReportModel = {
      columns: [{ key: "2026-01", label: "Jan 2026", startDate: "2026-01-01", endDate: "2026-01-31" }],
      rows: [modelRow("Asset", ["100"])],
      footer: modelRow("Check", ["0"], [modelRow("Detail", ["0"])]),
    };
    expect(reportSheet(model, "Balance sheet").rows.map((r) => r[0])).toEqual([
      text("Asset"),
      text("Check"),
      text("  Detail"),
    ]);
  });

  test("transactionsSheet includes the Tags column", () => {
    const row = txRow({
      entryId: "e1",
      description: "Flight",
      counterparty: "Sample Air",
      amountCents: "-45000",
      categories: [{ ledgerId: "travel", ledgerName: "Travel", ledgerCode: "60400", amountCents: "45000" }],
      reviewStatus: "reviewed",
      tags: [
        { id: "t1", name: "Conference" },
        { id: "t2", name: "Q1" },
      ],
    });
    const sheet = transactionsSheet([row, txRow({ entryId: "e2", description: "Unknown" })]);
    expect(sheet.header).toEqual([
      "Date",
      "Account",
      "Description",
      "Counterparty",
      "Category",
      "Tags",
      "Amount",
      "Review",
    ]);
    expect(sheet.rows).toEqual([
      [
        { kind: "date", value: "2026-03-01" },
        text("Mercury Checking"),
        text("Flight"),
        text("Sample Air"),
        text("Travel"),
        text("Conference, Q1"),
        money("-45000"),
        text("Reviewed"),
      ],
      [
        { kind: "date", value: "2026-03-01" },
        text("Mercury Checking"),
        text("Unknown"),
        text(""),
        text("Uncategorized"),
        text(""),
        money("-1000"),
        text("Unreviewed"),
      ],
    ]);
  });
});

// ---- Paging ----

/** A fake `transactions` call answering pages of `limit` from `total` rows (`served` caps what it really has). */
function fakeApi(total: number, served = total) {
  const transactions = vi.fn(
    async (_c: string, filter: TransactionFilter = {}): Promise<ListResult<TransactionRow>> => {
      const offset = filter.offset ?? 0;
      const count = Math.max(0, Math.min(filter.limit ?? 100, served - offset));
      const rows = Array.from({ length: count }, (_, i) => txRow({ entryId: `e${offset + i}`, description: "Row" }));
      return { rows, total };
    },
  );
  return { transactions };
}

describe("fetchAllTransactions", () => {
  test("fetchAllTransactions pages until total", async () => {
    const api = fakeApi(1234);
    const filter: TransactionFilter = { tab: "card", tags: ["t1"], search: "air", sort: "dateAsc" };
    const rows = await fetchAllTransactions(api, "co-1", filter);
    expect(rows).toHaveLength(1234);
    expect(api.transactions.mock.calls.map(([c, f]) => [c, f])).toEqual([
      ["co-1", { ...filter, limit: 500, offset: 0 }],
      ["co-1", { ...filter, limit: 500, offset: 500 }],
      ["co-1", { ...filter, limit: 500, offset: 1000 }],
    ]);
  });

  test("an empty page ends the export even when the total says more", async () => {
    const api = fakeApi(1234, 500);
    const rows = await fetchAllTransactions(api, "co-1", {});
    expect(rows).toHaveLength(500);
    expect(api.transactions).toHaveBeenCalledTimes(2);
  });
});
