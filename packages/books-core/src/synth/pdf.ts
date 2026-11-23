// Renders a synthetic statement as a PDF in one of the fictional layouts (text drawn at exact x/y with pdf-lib).
import { PDFDocument, type PDFFont, StandardFonts } from "pdf-lib";
import type { Cents } from "../money.ts";
import { type ColumnSpec, formatDate, formatMoney, type LayoutSpec } from "./banks.ts";
import { blankBitmap, drawBitmapText, GLYPH_ADVANCE } from "./font5x7.ts";
import type { SynthRow, SynthStatement } from "./ledger.ts";
import { encodePng } from "./png.ts";
import { createRng, type Rng } from "./rng.ts";

export const PAGE_WIDTH = 612;
export const PAGE_HEIGHT = 792;
const BOTTOM_LIMIT = 80;
const LATER_PAGE_HEADER_Y = 700;
/** A fixed timestamp keeps the bytes stable for a seed. */
const FIXED_DATE = new Date(Date.UTC(2026, 0, 1));

export interface DrawOp {
  x: number;
  y: number;
  text: string;
  align: "left" | "right";
  size: number;
}

type Cell = { key: ColumnSpec["key"]; text: string };
/** What flows down the table: a transaction (one or two lines), a section heading, or a trailer line. */
type Item = { kind: "row"; rowIndex: number; lines: Cell[][] } | { kind: "text"; cells: Cell[] };

const slotsOf = (item: Item): number => (item.kind === "row" ? item.lines.length : 1);

/** Splits at the last space at or before `wrapAt`; a description that fits stays whole. */
export function wrapDescription(text: string, wrapAt: number | null): string[] {
  if (wrapAt === null || text.length <= wrapAt) return [text];
  const at = text.lastIndexOf(" ", wrapAt);
  return at <= 0 ? [text] : [text.slice(0, at), text.slice(at + 1)];
}

function moneyCells(layout: LayoutSpec, amount: Cents, balance: Cents): Cell[] {
  const has = (key: ColumnSpec["key"]) => layout.columns.some((c) => c.key === key);
  const cells: Cell[] = [];
  const abs = amount < 0n ? -amount : amount;
  if (has("withdrawals"))
    cells.push({ key: amount < 0n ? "withdrawals" : "deposits", text: formatMoney(abs, "minus") });
  else if (layout.cardSections) cells.push({ key: "amount", text: formatMoney(abs, "minus") });
  else cells.push({ key: "amount", text: formatMoney(amount, layout.negativeStyle) });
  if (has("balance")) cells.push({ key: "balance", text: formatMoney(balance, layout.negativeStyle) });
  return cells;
}

function rowItem(layout: LayoutSpec, row: SynthRow, rowIndex: number, balance: Cents): Item {
  const [first = "", second] = wrapDescription(row.description, layout.wrapAt);
  const head: Cell[] = [
    { key: "date", text: formatDate(row.date, layout.dateStyle) },
    { key: "description", text: first },
    ...moneyCells(layout, row.amountCents, balance),
  ];
  return { kind: "row", rowIndex, lines: second ? [head, [{ key: "description", text: second }]] : [head] };
}

const textItem = (description: string, amount?: string): Item => ({
  kind: "text",
  cells: [{ key: "description", text: description }, ...(amount ? [{ key: "amount" as const, text: amount }] : [])],
});

/** The card trailer: fee and interest summaries that are not transactions (one even carries a date). */
function cardTrailer(s: SynthStatement): Item[] {
  const interestDay: Item = {
    kind: "text",
    cells: [
      { key: "date", text: formatDate(s.periodEnd, "MM/DD") },
      { key: "description", text: "Interest charge on purchases" },
      { key: "amount", text: "0.00" },
    ],
  };
  return [
    textItem("Fees Charged"),
    textItem("Total fees charged in this period", "$0.00"),
    textItem("Interest Charged"),
    interestDay,
    textItem("Total interest charged in this period", "$0.00"),
  ];
}

/** The table's items in print order: card rows by section (payments first), bank rows by date with balances. */
export function tableItems(s: SynthStatement, layout: LayoutSpec): Item[] {
  if (layout.cardSections) {
    const indexed = s.rows.map((r, i) => ({ r, i }));
    const credits = indexed.filter((x) => x.r.amountCents > 0n);
    const charges = indexed.filter((x) => x.r.amountCents <= 0n);
    return [
      textItem("Payments and Credits"),
      ...credits.map((x) => rowItem(layout, x.r, x.i, 0n)),
      textItem("Purchases and Adjustments"),
      ...charges.map((x) => rowItem(layout, x.r, x.i, 0n)),
      ...cardTrailer(s),
    ];
  }
  let balance = s.beginningCents;
  return s.rows.map((r, i) => {
    balance += r.amountCents;
    return rowItem(layout, r, i, balance);
  });
}

/** Splits items into pages: a page ends when full, or before a row listed in `pageBreaks`. */
export function paginate(items: Item[], layout: LayoutSpec, firstPageSlots: number): Item[][] {
  const laterSlots = Math.floor((LATER_PAGE_HEADER_Y - BOTTOM_LIMIT) / layout.rowHeight) - 2;
  const capacity = (page: number) => Math.min(page === 0 ? firstPageSlots : laterSlots, layout.rowsPerPage);
  const pages: Item[][] = [[]];
  let used = 0;
  for (const item of items) {
    const forced = item.kind === "row" && (layout.pageBreaks?.includes(item.rowIndex) ?? false);
    const full = used + slotsOf(item) > capacity(pages.length - 1);
    const current = pages.at(-1) ?? [];
    if ((forced || full) && current.length > 0) {
      pages.push([]);
      used = 0;
    }
    pages.at(-1)?.push(item);
    used += slotsOf(item);
  }
  return pages;
}

function headerOps(s: SynthStatement, layout: LayoutSpec): DrawOp[] {
  const period = layout.cardSections ? "MM/DD/YY" : "MM/DD/YYYY";
  const left = (y: number, text: string, size = 10): DrawOp => ({ x: 40, y, text, align: "left", size });
  const money = (c: Cents): string => `$${formatMoney(c, layout.negativeStyle)}`;
  const ops = [
    left(750, layout.bankName, 14),
    left(734, layout.title),
    left(720, `Account Number ${layout.accountMask}`),
    left(706, `${layout.periodLabel}: ${formatDate(s.periodStart, period)} - ${formatDate(s.periodEnd, period)}`),
  ];
  const summary: [string, string][] = [[layout.balanceLabels.beginning, money(s.beginningCents)]];
  if (layout.cardSections) {
    const credits = s.rows.filter((r) => r.amountCents > 0n).reduce((a, r) => a + r.amountCents, 0n);
    const charges = s.rows.filter((r) => r.amountCents < 0n).reduce((a, r) => a - r.amountCents, 0n);
    summary.push(["Payments and Credits", `-${money(credits)}`], ["Purchases and Adjustments", `+${money(charges)}`]);
    summary.push(["Fees Charged", "$0.00"], ["Interest Charged", "$0.00"]);
  }
  summary.push([layout.balanceLabels.ending, money(s.endingCents)]);
  for (const [i, [label, value]] of summary.entries()) {
    ops.push(left(680 - i * 14, label), { x: 300, y: 680 - i * 14, text: value, align: "right", size: 10 });
  }
  return ops;
}

const columnOf = (layout: LayoutSpec, key: ColumnSpec["key"]): ColumnSpec => {
  const column = layout.columns.find((c) => c.key === key) ?? layout.columns.find((c) => c.key === "amount");
  if (!column) throw new Error(`layout ${layout.id} has no ${key} column`);
  return column;
};

function cellOps(layout: LayoutSpec, cells: Cell[], y: number, rng: Rng | null): DrawOp[] {
  const jitter = (): number => (rng && layout.jitter ? (rng.next() * 2 - 1) * layout.jitter.px : 0);
  return cells.map((c) => {
    const column = columnOf(layout, c.key);
    return { x: column.x + jitter(), y, text: c.text, align: column.align, size: layout.fontSize };
  });
}

function pageOps(layout: LayoutSpec, items: Item[], top: number, rng: Rng | null): DrawOp[] {
  const header = layout.columns.map((c): Cell => ({ key: c.key, text: c.header }));
  const ops = cellOps(layout, header, top, null);
  let slot = 1;
  for (const item of items) {
    const lines = item.kind === "row" ? item.lines : [item.cells];
    const dy = rng && layout.jitter ? (rng.next() * 2 - 1) * layout.jitter.px : 0;
    for (const line of lines) {
      ops.push(...cellOps(layout, line, top - slot * layout.rowHeight + dy, rng));
      slot++;
    }
  }
  return ops;
}

/** Every page's draw operations: header and summary on page 1, the table, furniture and "continued" lines. */
export function statementOps(s: SynthStatement, layout: LayoutSpec): DrawOp[][] {
  const rng = layout.jitter ? createRng(layout.jitter.seed) : null;
  const header = headerOps(s, layout);
  const firstTop = (header.at(-1)?.y ?? 680) - 28;
  const firstSlots = Math.floor((firstTop - BOTTOM_LIMIT) / layout.rowHeight) - 2;
  const pages = paginate(tableItems(s, layout), layout, firstSlots);
  return pages.map((items, n) => {
    const top = n === 0 ? firstTop : LATER_PAGE_HEADER_Y;
    const ops = [...(n === 0 ? header : []), ...pageOps(layout, items, top, rng)];
    const used = items.reduce((acc, it) => acc + slotsOf(it), 0);
    const descX = columnOf(layout, "description").x;
    if (layout.continuedRows && n < pages.length - 1) {
      const y = top - (used + 1) * layout.rowHeight;
      ops.push({ x: descX, y, text: "continued on next page", align: "left", size: layout.fontSize });
    }
    if (layout.pageFurniture) {
      if (n > 0) ops.push({ x: 40, y: 750, text: layout.bankName, align: "left", size: 14 });
      const footer = `Account ${layout.accountMask}   Page ${n + 1} of ${pages.length}`;
      ops.push({ x: 40, y: 28, text: footer, align: "left", size: 8 });
    }
    return ops;
  });
}

function drawText(doc: PDFDocument, font: PDFFont, ops: DrawOp[]): void {
  const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  for (const op of ops) {
    const x = op.align === "right" ? op.x - font.widthOfTextAtSize(op.text, op.size) : op.x;
    page.drawText(op.text, { x, y: op.y, size: op.size, font });
  }
}

/** The page as a raster: the 5×7 font at scale 1, PDF y (bottom-up) turned into image rows. */
export function rasterPage(ops: DrawOp[]): Uint8Array {
  const bmp = blankBitmap(PAGE_WIDTH, PAGE_HEIGHT);
  for (const op of ops) {
    const width = op.text.length * GLYPH_ADVANCE;
    const x = Math.round(op.align === "right" ? op.x - width : op.x);
    drawBitmapText(bmp, x, Math.round(PAGE_HEIGHT - op.y - 7), op.text, 1);
  }
  return encodePng(PAGE_WIDTH, PAGE_HEIGHT, bmp.gray);
}

/** A new pdf-lib document with fixed metadata (byte-stable output). */
export async function fixedDocument(): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  doc.setCreationDate(FIXED_DATE);
  doc.setModificationDate(FIXED_DATE);
  doc.setProducer("Synthetic statement generator");
  doc.setCreator("Synthetic statement generator");
  return doc;
}

/** The statement as a PDF in `layout`; a scanned layout is one image a page with no text layer. */
export async function renderPdf(statement: SynthStatement, layout: LayoutSpec): Promise<Uint8Array> {
  const doc = await fixedDocument();
  const pages = statementOps(statement, layout);
  if (layout.scanned) {
    for (const ops of pages) {
      const image = await doc.embedPng(rasterPage(ops));
      doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]).drawImage(image, { x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT });
    }
  } else {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const ops of pages) drawText(doc, font, ops);
  }
  return doc.save();
}
