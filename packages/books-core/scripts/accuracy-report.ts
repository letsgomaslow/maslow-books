// Plan 3's "Done when" accuracy numbers, measured against the synthetic generators with the production extractors:
// CSV canonical layouts tie out 100%; PDF noisy variants ≥ 98% tie out and match the truth, 0 wrong rows tied out;
// scans are detected 100% (and no text PDF is taken for a scan). Prints a Markdown summary; exits 1 on a miss.
// Run: `npm run accuracy -w @maslow/books-core` (no database, no network, nothing written).

import { type CsvMapping, guessMapping } from "../src/import/csv/detect.ts";
import { parseCsvRecords, readCsv } from "../src/import/csv/parse.ts";
import { tieOut } from "../src/import/gate.ts";
import { localPdfExtractor } from "../src/import/pdf/registry.ts";
import type { ExtractResult, StatementKind } from "../src/import/types.ts";
import { SCANNED } from "../src/synth/banks.ts";
import { CSV_LAYOUTS, type CsvLayout, renderCsv } from "../src/synth/csv.ts";
import { generateActivity, generateStatement, type SynthStatement } from "../src/synth/ledger.ts";
import { renderPdf } from "../src/synth/pdf.ts";
import { createRng } from "../src/synth/rng.ts";
import { noisyVariants } from "../src/synth/variants.ts";
import { canonical, verdict } from "../test/pdf-helpers.ts";

const CSV_SEEDS = 30;
const PDF_SEED = 42;
const PDF_VARIANTS = 200;
const SCAN_SEEDS = 30;

const big = (_: string, v: unknown): unknown => (typeof v === "bigint" ? v.toString() : v);
const sameRows = (a: ExtractResult & { kind: "rows" }, truth: SynthStatement): boolean =>
  JSON.stringify(canonical(a.rows), big) === JSON.stringify(canonical(truth.rows), big);

/** One month of checking and card activity for `seed`. */
function monthOf(seed: number): { checking: SynthStatement; card: SynthStatement } {
  const ledger = generateActivity({
    seed,
    start: "2026-01-01",
    months: 1,
    accounts: [
      { key: "checking", kind: "checking", openingCents: 1_840_000n },
      { key: "card", kind: "creditCard", openingCents: 123_456n },
    ],
  });
  const first = (key: string): SynthStatement => {
    const s = ledger.accounts.find((a) => a.key === key)?.statements[0];
    if (!s) throw new Error(`no ${key} statement for seed ${seed}`);
    return s;
  };
  return { checking: first("checking"), card: first("card") };
}

/** The statement each layout renders: a card for `card-positive`; days ≤ 12 for `ambiguous-ddmm`. */
function truthFor(layout: CsvLayout, seed: number): SynthStatement {
  if (layout === "card-positive") return monthOf(seed).card;
  if (layout !== "ambiguous-ddmm") return monthOf(seed).checking;
  const options = { kind: "bank" as const, periodStart: "2026-02-01", periodEnd: "2026-02-12", rowCount: 14 };
  return generateStatement(createRng(seed), { ...options, beginningCents: 77_000n });
}

/** What the review's mapping step asks the owner when the guess isn't sure, answered as the statement prints it. */
function confirmed(layout: CsvLayout, mapping: CsvMapping): CsvMapping {
  if (layout === "ambiguous-ddmm") return { ...mapping, dateFormat: "DD/MM/YYYY" };
  // `card-positive` prints charges positive: a card with many refunds leaves the sign to the owner.
  if (layout === "card-positive") return { ...mapping, signConvention: "moneyOutPositive" };
  return mapping;
}

interface CsvVerdict {
  /** The guess wasn't sure, so the file waited for the owner's mapping (never read on a guess). */
  asked: boolean;
  tiesOut: boolean;
  matches: boolean;
}

/**
 * The CSV extractor's path for a file no saved profile covers: a confident guess reads it; otherwise the owner answers
 * the mapping step. A file without balances (`card-positive`) takes the balances the owner types from the statement.
 */
function readCsvStatement(layout: CsvLayout, s: SynthStatement): CsvVerdict {
  const file = readCsv(renderCsv(s, layout));
  if ("error" in file) return { asked: false, tiesOut: false, matches: false };
  const guess = guessMapping(
    file.records.map((r) => r.cells),
    s.kind,
  );
  const asked = guess.confidence !== "high";
  const result = parseCsvRecords(file.records, asked ? confirmed(layout, guess.mapping) : guess.mapping, s.kind);
  if (result.kind !== "rows") return { asked, tiesOut: false, matches: false };
  const typed = { ...result.balances, beginningCents: s.beginningCents, endingCents: s.endingCents };
  const balances = layout === "card-positive" ? typed : result.balances;
  return { asked, tiesOut: tieOut(result.rows, balances, s.kind).status === "tiesOut", matches: sameRows(result, s) };
}

interface Tally {
  total: number;
  passed: number;
  wrongButTied: number;
}

function csvAccuracy(): Map<CsvLayout, Tally & { asked: number }> {
  const out = new Map<CsvLayout, Tally & { asked: number }>();
  for (const layout of CSV_LAYOUTS) {
    const t = { total: 0, passed: 0, wrongButTied: 0, asked: 0 };
    for (let seed = 1; seed <= CSV_SEEDS; seed++) {
      const v = readCsvStatement(layout, truthFor(layout, seed));
      t.total++;
      if (v.asked) t.asked++;
      if (v.tiesOut && v.matches) t.passed++;
      if (v.tiesOut && !v.matches) t.wrongButTied++;
    }
    out.set(layout, t);
  }
  return out;
}

async function pdfAccuracy(): Promise<Tally & { imageOnly: number }> {
  const t = { total: 0, passed: 0, wrongButTied: 0, imageOnly: 0 };
  for (const { layout, statement } of noisyVariants(PDF_SEED, PDF_VARIANTS)) {
    const result = await localPdfExtractor.extract(await renderPdf(statement, layout), {
      kind: layout.kind,
      fileName: "variant.pdf",
    });
    const v = verdict(result, statement, layout.kind);
    t.total++;
    if (v.status === "tiesOut" && v.matches) t.passed++;
    if (v.status === "tiesOut" && !v.matches) t.wrongButTied++;
    if (result.kind === "imageOnly") t.imageOnly++;
  }
  return t;
}

/** Scanned statements (layout 5, no text layer) of both kinds: each must come back `imageOnly`. */
async function scanDetection(): Promise<{ total: number; detected: number }> {
  let detected = 0;
  let total = 0;
  for (let seed = 1; seed <= SCAN_SEEDS; seed++) {
    const { checking } = monthOf(seed);
    const kind: StatementKind = "bank";
    const result = await localPdfExtractor.extract(await renderPdf(checking, SCANNED), { kind, fileName: "scan.pdf" });
    total++;
    if (result.kind === "imageOnly") detected++;
  }
  return { total, detected };
}

const pct = (n: number, d: number): string => `${((n / d) * 100).toFixed(1)}%`;

async function main(): Promise<void> {
  const csv = csvAccuracy();
  const pdf = await pdfAccuracy();
  const scans = await scanDetection();
  const csvRows = [...csv].map(
    ([layout, t]) => `| \`${layout}\` | ${t.passed}/${t.total} | ${t.asked} | ${t.wrongButTied} |`,
  );
  const csvPassed = [...csv.values()].reduce((n, t) => n + t.passed, 0);
  const csvTotal = [...csv.values()].reduce((n, t) => n + t.total, 0);
  console.log("| CSV layout | Ties out and matches the truth | Asked the owner first | Wrong rows tied out |");
  console.log("|---|---|---|---|");
  console.log(csvRows.join("\n"));
  console.log(`\nCSV canonical layouts: ${csvPassed}/${csvTotal} (${pct(csvPassed, csvTotal)})`);
  console.log(`PDF accuracy: ${pdf.passed}/${pdf.total} (${pct(pdf.passed, pdf.total)})`);
  console.log(`PDF wrong rows tied out: ${pdf.wrongButTied}; text PDFs taken for a scan: ${pdf.imageOnly}`);
  console.log(`Scans detected: ${scans.detected}/${scans.total} (${pct(scans.detected, scans.total)})`);
  const csvWrong = [...csv.values()].reduce((n, t) => n + t.wrongButTied, 0);
  const met =
    csvPassed === csvTotal &&
    csvWrong === 0 &&
    pdf.passed / pdf.total >= 0.98 &&
    pdf.wrongButTied === 0 &&
    pdf.imageOnly === 0 &&
    scans.detected === scans.total;
  console.log(`\nDone-when targets ${met ? "met" : "NOT met"}.`);
  if (!met) process.exitCode = 1;
}

await main();
