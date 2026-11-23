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
import { describe, expect, it } from "vitest";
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

/** One page painting a huge Flate image: about 140 KB on disk, 144 megapixels decoded. */
async function imageBomb(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const side = 12_000;
  const image = doc.context.stream(await deflatedZeros(side, side), {
    Type: "XObject",
    Subtype: "Image",
    Width: side,
    Height: side,
    ColorSpace: "DeviceGray",
    BitsPerComponent: 8,
    Filter: "FlateDecode",
  });
  const page = doc.addPage([612, 792]);
  page.node.setXObject(PDFName.of("Im0"), doc.context.register(image));
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(612, 0, 0, 792, 0, 0),
    drawObject("Im0"),
    popGraphicsState(),
  );
  return doc.save();
}

describe("PDF limits", () => {
  it("a 140 KB image bomb is not decoded", async () => {
    const bytes = await imageBomb();
    expect(bytes.length).toBeLessThan(400_000);
    const before = process.memoryUsage().rss;
    const result = await extract(bytes);
    const grownMb = (process.memoryUsage().rss - before) / 1024 / 1024;
    expect(grownMb).toBeLessThan(150);
    expect(result.kind).toBe("unrecognized");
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
