import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { inflateSync } from "node:zlib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { daysBetween } from "../src/dates.ts";
import { parseAmount } from "../src/import/csv/amounts.ts";
import { tieOut } from "../src/import/gate.ts";
import { CANONICAL_LAYOUTS, HARBOR_POINT, LEDGERLINE, PRAIRIE, SCANNED, SUMMIT } from "../src/synth/banks.ts";
import { CSV_LAYOUTS, renderCsv } from "../src/synth/csv.ts";
import {
  CARD_PAYMENT_IN,
  CARD_PAYMENT_OUT,
  generateActivity,
  type SynthLedger,
  type SynthStatement,
} from "../src/synth/ledger.ts";
import { renderPdf } from "../src/synth/pdf.ts";
import { encodePng } from "../src/synth/png.ts";
import { receiptLines, renderReceipt, type SynthReceipt } from "../src/synth/receipts.ts";
import { createRng } from "../src/synth/rng.ts";
import { fakeAiResponses, noisyVariants } from "../src/synth/variants.ts";

const FONTS = `${join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts")}/`;

const activity = (seed = 7, start = "2026-01-01"): SynthLedger =>
  generateActivity({
    seed,
    start,
    months: 3,
    accounts: [
      { key: "checking", kind: "checking", openingCents: 1_250_000n },
      { key: "card", kind: "creditCard", openingCents: 84_210n },
    ],
  });

const statementsOf = (ledger: SynthLedger, key: string): SynthStatement[] =>
  ledger.accounts.find((a) => a.key === key)?.statements ?? [];

const RECEIPT: SynthReceipt = {
  merchant: "Corner Bistro",
  date: "2026-02-03",
  lineItems: [
    { label: "Flat white", amountCents: 450n },
    { label: "Almond croissant", amountCents: 395n },
  ],
  taxCents: 76n,
  tipCents: 150n,
  totalCents: 1071n,
};

/** Every page's text items and image paint operations, through pdf.js. */
async function pdfText(bytes: Uint8Array): Promise<{ text: string; images: number }> {
  const task = getDocument({ data: bytes.slice(), disableFontFace: true, standardFontDataUrl: FONTS });
  const pdf = await task.promise;
  let text = "";
  let images = 0;
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    for (const item of content.items) if ("str" in item) text += `${item.str}\n`;
    images += (await page.getOperatorList()).fnArray.filter((f) => f === OPS.paintImageXObject).length;
  }
  await task.destroy();
  return { text, images };
}

describe("synthetic activity", () => {
  it("activity ties out", () => {
    for (const ledger of [activity(), activity(11, "2025-12-15")]) {
      for (const account of ledger.accounts) {
        for (const s of account.statements) {
          const rows = s.rows.map((r) => ({ amountCents: r.amountCents, runningBalanceCents: null }));
          const balances = { ...s, source: "file" as const };
          expect(tieOut(rows, balances, s.kind).status).toBe("tiesOut");
        }
      }
    }
  });

  it("statements chain: each begins where the last ended, and the cycle follows the start day", () => {
    const checking = statementsOf(activity(11, "2025-12-15"), "checking");
    expect(checking.map((s) => [s.periodStart, s.periodEnd])).toEqual([
      ["2025-12-15", "2026-01-14"],
      ["2026-01-15", "2026-02-14"],
      ["2026-02-15", "2026-03-14"],
    ]);
    for (let i = 1; i < checking.length; i++) expect(checking[i]?.beginningCents).toBe(checking[i - 1]?.endingCents);
  });

  it("card payments appear on both sides", () => {
    const ledger = activity();
    const checking = statementsOf(ledger, "checking");
    const card = statementsOf(ledger, "card");
    for (const [n, s] of checking.entries()) {
      const out = s.rows.filter((r) => r.description === CARD_PAYMENT_OUT);
      const into = card[n]?.rows.filter((r) => r.description === CARD_PAYMENT_IN) ?? [];
      expect(out).toHaveLength(1);
      expect(into).toHaveLength(1);
      expect(into[0]?.amountCents).toBe(-(out[0]?.amountCents ?? 0n));
      const lag = daysBetween(out[0]?.date ?? "", into[0]?.date ?? "");
      expect(lag).toBeGreaterThanOrEqual(1);
      expect(lag).toBeLessThanOrEqual(3);
    }
  });

  it("two identical same-day coffees and a refund", () => {
    const [first] = statementsOf(activity(), "checking");
    const coffees = first?.rows.filter((r) => r.description === "Corner Bistro") ?? [];
    expect(coffees).toHaveLength(2);
    expect(coffees[0]).toEqual(coffees[1]);
    expect(first?.rows.some((r) => r.description.startsWith("Refund") && r.amountCents > 0n)).toBe(true);
  });

  it("noisy variants span 5–120 rows and every text layout", () => {
    const variants = noisyVariants(42, 200);
    const counts = variants.map((v) => v.statement.rows.length);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(5);
    expect(Math.max(...counts)).toBeLessThanOrEqual(120);
    expect(new Set(variants.map((v) => v.layout.id))).toEqual(
      new Set(["ledgerline", "harborPoint", "summit", "prairie"]),
    );
    expect(variants.every((v) => v.layout.jitter?.px === 2)).toBe(true);
  });
});

describe("renderers", () => {
  it("same seed, same bytes", async () => {
    const [a, b] = [statementsOf(activity(), "checking")[0], statementsOf(activity(), "checking")[0]];
    if (!a || !b) throw new Error("no statement");
    for (const layout of CSV_LAYOUTS) expect(renderCsv(a, layout)).toEqual(renderCsv(b, layout));
    for (const layout of CANONICAL_LAYOUTS) expect(await renderPdf(a, layout)).toEqual(await renderPdf(b, layout));
    expect(await renderReceipt(RECEIPT, "pdf")).toEqual(await renderReceipt(RECEIPT, "pdf"));
    const other = statementsOf(activity(8), "checking")[0];
    if (!other) throw new Error("no statement");
    expect(await renderPdf(other, LEDGERLINE)).not.toEqual(await renderPdf(a, LEDGERLINE));
  });

  it("generated PDFs have text, the scanned one has none", async () => {
    const [checking] = statementsOf(activity(), "checking");
    const [card] = statementsOf(activity(), "card");
    if (!checking || !card) throw new Error("no statement");
    for (const layout of [LEDGERLINE, HARBOR_POINT, PRAIRIE]) {
      const { text, images } = await pdfText(await renderPdf(checking, layout));
      expect(text.length, layout.id).toBeGreaterThan(200);
      expect(images).toBe(0);
    }
    expect((await pdfText(await renderPdf(card, SUMMIT))).text).toContain("Purchases and Adjustments");
    const scanned = await pdfText(await renderPdf(checking, SCANNED));
    expect(scanned.text.trim()).toBe("");
    expect(scanned.images).toBeGreaterThan(0);
  });

  it("Harbor Point runs to 2–3 pages with wrapped descriptions and page footers", async () => {
    const [checking] = statementsOf(activity(11, "2025-12-15"), "checking");
    if (!checking) throw new Error("no statement");
    const { text } = await pdfText(await renderPdf(checking, HARBOR_POINT));
    expect(text).toMatch(/Page 2 of [23]/);
    expect(text).toContain("continued on next page");
    expect(text).toContain("12/");
  });

  it("PNG is valid", async () => {
    const gray = Uint8Array.from({ length: 30 * 20 }, (_, i) => (i * 7) % 256);
    for (const [png, width, height] of [
      [encodePng(30, 20, gray), 30, 20],
      [await renderReceipt(RECEIPT, "png"), 816, 48 + receiptLines(RECEIPT).length * 40],
    ] as const) {
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const view = new DataView(png.buffer, png.byteOffset);
      expect(new TextDecoder().decode(png.subarray(12, 16))).toBe("IHDR");
      expect([view.getUint32(16), view.getUint32(20)]).toEqual([width, height]);
      const idatLength = view.getUint32(33);
      expect(new TextDecoder().decode(png.subarray(37, 41))).toBe("IDAT");
      const raw = inflateSync(png.subarray(41, 41 + idatLength));
      expect(raw.length).toBe(height * (width + 1));
    }
  });

  it("windows-1252 carries the é as one byte; the preamble file starts with a BOM", () => {
    const [s] = statementsOf(activity(), "checking");
    if (!s) throw new Error("no statement");
    const cp1252 = renderCsv(s, "windows-1252");
    expect(cp1252.includes(0xe9)).toBe(true);
    expect(() => new TextDecoder("utf-8", { fatal: true }).decode(cp1252)).toThrow();
    expect([...renderCsv(s, "preamble").subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("no real names", async () => {
    const ledger = activity();
    const texts: string[] = [receiptLines(RECEIPT).join("\n")];
    for (const account of ledger.accounts) {
      for (const s of account.statements) {
        for (const layout of CSV_LAYOUTS) texts.push(new TextDecoder("windows-1252").decode(renderCsv(s, layout)));
      }
    }
    const [checking] = statementsOf(ledger, "checking");
    const [card] = statementsOf(ledger, "card");
    if (!checking || !card) throw new Error("no statement");
    for (const layout of [LEDGERLINE, HARBOR_POINT, PRAIRIE])
      texts.push((await pdfText(await renderPdf(checking, layout))).text);
    texts.push((await pdfText(await renderPdf(card, SUMMIT))).text);
    const real = /\b(Chase|Wells Fargo|Bank of America|Citi|American Express|Mercury|Capital One|US Bank)\b/i;
    for (const text of texts) expect(text).not.toMatch(real);
  });

  it("fake AI responses are keyed by the file's sha256", async () => {
    const [s] = statementsOf(activity(), "checking");
    if (!s) throw new Error("no statement");
    const pdf = await renderPdf(s, SCANNED);
    const png = await renderReceipt(RECEIPT, "png");
    const answers = fakeAiResponses([
      { bytes: pdf, statement: s },
      { bytes: png, receipt: RECEIPT },
    ]);
    const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
    const statement = answers.get(sha(pdf)) as { endingBalance: string; transactions: unknown[] };
    expect(parseAmount(statement.endingBalance, ".")).toBe(s.endingCents);
    expect(statement.transactions).toHaveLength(s.rows.length);
    expect(answers.get(sha(png))).toMatchObject({ total: "10.71", currency: "USD", suggestedCategory: null });
  });

  it("rng is deterministic and in range", () => {
    const a = createRng(5);
    const b = createRng(5);
    const draws = Array.from({ length: 50 }, () => a.int(3, 9));
    expect(draws).toEqual(Array.from({ length: 50 }, () => b.int(3, 9)));
    expect(Math.min(...draws)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...draws)).toBeLessThanOrEqual(9);
  });
});
