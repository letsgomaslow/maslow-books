// Reads a PDF's text with pdf.js, locally: no network, no AI.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { getDocument, OPS, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ExtractResult, StatementKind } from "../types.ts";
import { isImageOnly } from "./image-only.ts";
import { readStatement } from "./layout.ts";

/** pdf.js's own standard-font data (no warning about missing font data, nothing fetched). */
const STANDARD_FONTS = `${join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts")}/`;

export interface PdfItem {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfPage {
  number: number;
  width: number;
  height: number;
  /** Text items with any visible text (whitespace-only items are dropped). */
  items: PdfItem[];
  /** How many images the page paints. */
  imageOps: number;
}

/** What a statement PDF may be: bigger files and longer documents are refused before any page is read. */
export const PDF_LIMITS = { bytes: 20 * 1024 * 1024, pages: 50, imagePixels: 4096 * 4096 } as const;

/** A PDF over a limit: `extractStatementPdf` reports it as `unreadable` with the message. */
export class PdfLimitError extends Error {}

const textChars = (items: readonly PdfItem[]): number => items.reduce((n, i) => n + i.str.replace(/\s/g, "").length, 0);

/**
 * Every page's text items (PDF coordinates: y grows upward) and image paint count. pdf.js decodes every image it puts
 * in an operator list, so the list is built only for near-empty pages (all a scan check needs), and images over
 * `PDF_LIMITS.imagePixels` are dropped by pdf.js before decoding.
 */
export async function readPdfText(bytes: Uint8Array): Promise<{ pages: PdfPage[] }> {
  if (bytes.length > PDF_LIMITS.bytes) throw new PdfLimitError("The file is larger than 20 MB");
  const task = getDocument({
    data: bytes.slice(),
    disableFontFace: true,
    standardFontDataUrl: STANDARD_FONTS,
    verbosity: VerbosityLevel.ERRORS,
    maxImageSize: PDF_LIMITS.imagePixels,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > PDF_LIMITS.pages) {
      throw new PdfLimitError(`This PDF has ${pdf.numPages} pages; statements over 50 pages can't be read here`);
    }
    const pages: PdfPage[] = [];
    for (let number = 1; number <= pdf.numPages; number++)
      pages.push(await readPage(await pdf.getPage(number), number));
    return { pages };
  } finally {
    await task.destroy();
  }
}

type PdfJsPage = Awaited<ReturnType<Awaited<ReturnType<typeof getDocument>["promise"]>["getPage"]>>;

async function readPage(page: PdfJsPage, number: number): Promise<PdfPage> {
  const [, , width, height] = page.view;
  const content = await page.getTextContent();
  const items = content.items.flatMap((item) =>
    "str" in item && item.str.trim() !== ""
      ? [{ str: item.str, x: item.transform[4], y: item.transform[5], w: item.width, h: item.height }]
      : [],
  );
  let imageOps = 0;
  if (textChars(items) < 20) {
    const ops = await page.getOperatorList();
    imageOps = ops.fnArray.filter((f) => f === OPS.paintImageXObject).length;
  }
  return { number, width: width ?? 0, height: height ?? 0, items, imageOps };
}

export interface Cell {
  text: string;
  x0: number;
  x1: number;
}

export interface Line {
  y: number;
  cells: Cell[];
}

/** The page's items grouped into lines (by y, within `yTolerance`), top to bottom, each line's cells left to right. */
export function toLines(page: PdfPage, yTolerance = 2.5): Line[] {
  const items = [...page.items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const item of items) {
    const cell = { text: item.str.trim(), x0: item.x, x1: item.x + item.w };
    const line = lines.at(-1);
    if (line && Math.abs(line.y - item.y) <= yTolerance) line.cells.push(cell);
    else lines.push({ y: item.y, cells: [cell] });
  }
  for (const line of lines) line.cells.sort((a, b) => a.x0 - b.x0);
  return lines;
}

/**
 * A statement PDF read locally: a scan with no text is `imageOnly`; a file pdf.js can't open is `unreadable`; one
 * whose table the layout heuristics can't find is `unrecognized` (never an empty list of rows).
 */
export async function extractStatementPdf(bytes: Uint8Array, kind: StatementKind): Promise<ExtractResult> {
  let pages: PdfPage[];
  try {
    pages = (await readPdfText(bytes)).pages;
  } catch (e) {
    if (e instanceof PdfLimitError) return { kind: "unreadable", reason: e.message };
    return { kind: "unreadable", reason: `This PDF can't be opened: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (isImageOnly(pages)) return { kind: "imageOnly", pages: pages.length };
  return readStatement(
    pages.map((p) => ({ number: p.number, height: p.height, lines: toLines(p) })),
    kind,
  );
}
