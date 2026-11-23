import { createDeflate } from "node:zlib";
import {
  concatTransformationMatrix,
  drawObject,
  PDFDocument,
  PDFName,
  popGraphicsState,
  pushGraphicsState,
  StandardFonts,
} from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import type { Line } from "../src/import/pdf/extract.ts";
import { type PageLines, readStatement } from "../src/import/pdf/layout.ts";
import { localPdfExtractor } from "../src/import/pdf/registry.ts";

const extract = (bytes: Uint8Array) => localPdfExtractor.extract(bytes, { kind: "bank", fileName: "x.pdf" });

/** Deflated zeros for a `width × height` 8-bit gray image, streamed (never the whole raw image in memory). */
async function deflatedZeros(width: number, height: number): Promise<Uint8Array> {
  const deflate = createDeflate({ level: 9 });
  const chunks: Buffer[] = [];
  deflate.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise((resolve) => deflate.on("end", resolve));
  const row = Buffer.alloc(width * 100);
  for (let y = 0; y < height; y += 100) deflate.write(row);
  deflate.end();
  await done;
  return new Uint8Array(Buffer.concat(chunks));
}

/** One blank page painting `count` distinct `side × side` gray Flate images (one compressed stream, many objects). */
async function imagePage(count: number, side: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const zeros = await deflatedZeros(side, side);
  const page = doc.addPage([612, 792]);
  for (let i = 0; i < count; i++) {
    const image = doc.context.stream(zeros, {
      Type: "XObject",
      Subtype: "Image",
      Width: side,
      Height: side,
      ColorSpace: "DeviceGray",
      BitsPerComponent: 8,
      Filter: "FlateDecode",
    });
    page.node.setXObject(PDFName.of(`Im${i}`), doc.context.register(image));
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(612, 0, 0, 792, 0, 0),
      drawObject(`Im${i}`),
      popGraphicsState(),
    );
  }
  return doc.save();
}

/** Peak RSS growth (MB) over the call and `settleMs` after it: decoding queued inside pdf.js shows up after return. */
async function peakGrowth<T>(fn: () => Promise<T>, settleMs = 1_500): Promise<{ value: T; peakMb: number }> {
  const before = process.memoryUsage().rss;
  let peak = before;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 10);
  try {
    const value = await fn();
    await new Promise((resolve) => setTimeout(resolve, settleMs));
    return { value, peakMb: (Math.max(peak, process.memoryUsage().rss) - before) / 1024 / 1024 };
  } finally {
    clearInterval(timer);
  }
}

/**
 * The re-review's NB1 probe: a blank page plus one unreferenced Flate object stream of zeros, about 400 KB on disk
 * and 400 MB inflated. A parser that inflates every object stream (pdf-lib's load) grows by about 1000:1.
 */
async function objectStreamBomb(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const zeros = await deflatedZeros(4_000, 100_000);
  doc.context.register(doc.context.stream(zeros, { Type: "ObjStm", N: 1, First: 10, Filter: "FlateDecode" }));
  return doc.save();
}

describe("PDF limits", () => {
  // pdf.js's first document loads its worker code (about 200 MB of RSS, once): warm it up so the memory checks
  // measure only the file under test.
  beforeAll(async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    await extract(await doc.save());
  });

  it("48 large images on a text-less page are never decoded, and the page is imageOnly", async () => {
    const bytes = await imagePage(48, 4_000);
    expect(bytes.length).toBeLessThan(1_000_000);
    const { value, peakMb } = await peakGrowth(() => extract(bytes));
    expect(value).toEqual({ kind: "imageOnly", pages: 1 });
    expect(peakMb).toBeLessThan(100);
  });

  it("a 144-megapixel scan is still a scan (imageOnly), and is not decoded", async () => {
    const { value, peakMb } = await peakGrowth(async () => extract(await imagePage(1, 12_000)));
    expect(value).toEqual({ kind: "imageOnly", pages: 1 });
    expect(peakMb).toBeLessThan(100);
  });

  it("a 400 MB object-stream bomb with no text is never inflated: it is imageOnly, in bounded memory", async () => {
    const bytes = await objectStreamBomb();
    expect(bytes.length).toBeLessThan(500_000);
    const { value, peakMb } = await peakGrowth(() => extract(bytes));
    expect(peakMb).toBeLessThan(200);
    expect(value.kind).not.toBe("rows");
    expect(value).toEqual({ kind: "imageOnly", pages: 1 });
  });

  it("a document over 50 pages is refused cleanly", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 51; i++) doc.addPage([612, 792]).drawText(`Page ${i + 1}`, { x: 40, y: 700, size: 10, font });
    expect(await extract(await doc.save())).toEqual({
      kind: "unreadable",
      reason: "This PDF has 51 pages; statements over 50 pages can't be read here",
    });
  });

  it("a file over 20 MB is refused before pdf.js opens it", async () => {
    const big = new Uint8Array(20 * 1024 * 1024 + 1);
    const started = performance.now();
    expect(await extract(big)).toEqual({ kind: "unreadable", reason: "The file is larger than 20 MB" });
    expect(performance.now() - started).toBeLessThan(100);
  });

  it("100 text-heavy pages go through the layout heuristics in well under a second", () => {
    const text = (y: number, t: string): Line => ({ y, cells: [{ text: t, x0: 40, x1: 40 + t.length * 4.5 }] });
    const header: Line = {
      y: 740,
      cells: [
        { text: "Date", x0: 40, x1: 58 },
        { text: "Description", x0: 110, x1: 160 },
        { text: "Amount", x0: 440, x1: 470 },
      ],
    };
    const pages: PageLines[] = Array.from({ length: 100 }, (_, p) => ({
      number: p + 1,
      height: 792,
      lines: [
        header,
        ...Array.from({ length: 60 }, (_, i) => text(720 - i * 11, `Clause ${(i * 7 + p) % 13} of the agreement`)),
        text(28, `Page ${p + 1} of 100`),
      ],
    }));
    const started = performance.now();
    const result = readStatement(pages, "bank");
    expect(performance.now() - started).toBeLessThan(500);
    expect(result.kind).toBe("unrecognized");
  });
});
