// Renders a synthetic receipt as a PDF or a PNG (the PNG drawn with the 5×7 bitmap font; no image dependency).
import { StandardFonts } from "pdf-lib";
import { type Cents, formatCents } from "../money.ts";
import { formatDate } from "./banks.ts";
import { blankBitmap, drawBitmapText, GLYPH_ADVANCE } from "./font5x7.ts";
import { fixedDocument } from "./pdf.ts";
import { encodePng } from "./png.ts";

export interface SynthReceipt {
  merchant: string;
  date: string;
  lineItems: { label: string; amountCents: Cents }[];
  taxCents: Cents;
  tipCents?: Cents;
  totalCents: Cents;
}

const WIDTH_CHARS = 32;
const PNG_SCALE = 4;
const MARGIN = 24;
const LINE_PX = 7 * PNG_SCALE + 12;

/** One line: the label on the left, the amount right-aligned to `WIDTH_CHARS`. */
const priced = (label: string, cents: Cents): string => {
  const amount = `$${formatCents(cents)}`;
  const room = WIDTH_CHARS - amount.length - 1;
  return `${label.slice(0, room).padEnd(room)} ${amount}`;
};

/** The receipt's printed lines, top to bottom. */
export function receiptLines(r: SynthReceipt): string[] {
  const lines = [r.merchant.toUpperCase(), `DATE: ${formatDate(r.date, "MM/DD/YYYY")}`, ""];
  for (const item of r.lineItems) lines.push(priced(item.label.toUpperCase(), item.amountCents));
  lines.push("", priced("TAX", r.taxCents));
  if (r.tipCents !== undefined) lines.push(priced("TIP", r.tipCents));
  lines.push(priced("TOTAL", r.totalCents));
  return lines;
}

function receiptPng(lines: string[]): Uint8Array {
  const width = MARGIN * 2 + WIDTH_CHARS * GLYPH_ADVANCE * PNG_SCALE;
  const height = MARGIN * 2 + lines.length * LINE_PX;
  const bmp = blankBitmap(width, height);
  for (const [i, line] of lines.entries()) drawBitmapText(bmp, MARGIN, MARGIN + i * LINE_PX, line, PNG_SCALE);
  return encodePng(width, height, bmp.gray);
}

async function receiptPdf(lines: string[]): Promise<Uint8Array> {
  const doc = await fixedDocument();
  const font = await doc.embedFont(StandardFonts.Courier);
  const height = 60 + lines.length * 14;
  const page = doc.addPage([260, height]);
  for (const [i, line] of lines.entries()) page.drawText(line, { x: 20, y: height - 30 - i * 14, size: 9, font });
  return doc.save();
}

/** The receipt as a PDF (Courier text) or a PNG (5×7 font at ×4). */
export async function renderReceipt(receipt: SynthReceipt, as: "pdf" | "png"): Promise<Uint8Array> {
  const lines = receiptLines(receipt);
  return as === "png" ? receiptPng(lines) : receiptPdf(lines);
}
