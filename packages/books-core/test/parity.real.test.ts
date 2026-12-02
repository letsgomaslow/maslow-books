import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { createCompany, importMercuryExport } from "../src/index.ts";
import { compareWithMercury, type ParityMismatch } from "../src/parity/compare.ts";
import { newTestDb } from "./helpers.ts";

/**
 * Parity against the owner's real Mercury Books export. Skipped unless `BOOKS_EXPORT_DIR` is set:
 *   BOOKS_EXPORT_DIR=../../.data/mercury-books-export/<date> npm test -w packages/books-core -- parity.real
 * Real values never leave this run: nothing here is snapshotted or committed.
 */
const exportDir = process.env.BOOKS_EXPORT_DIR;
const TIMEOUT = 10 * 60_000;

/** Counts by report / column / field, then each report's first `limit` mismatches grouped by report and column. */
function describeMismatches(mismatches: ParityMismatch[], limit = 20): string {
  const counts = new Map<string, number>();
  for (const m of mismatches) {
    const key = `${m.report} ${m.column} ${m.field}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const groups = new Map<string, string[]>();
  const shown = new Map<string, number>();
  for (const m of mismatches) {
    const n = shown.get(m.report) ?? 0;
    if (n >= limit) continue;
    shown.set(m.report, n + 1);
    const key = `${m.report} ${m.column}`;
    const line = `  ${m.row} [${m.field}${m.ledgerExtId ? ` ${m.ledgerExtId}` : ""}] mercury=${m.mercury} ours=${m.ours}`;
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  return [
    `${mismatches.length} mismatches; counts by report/column/field:`,
    ...[...counts].map(([k, n]) => `  ${k}: ${n}`),
    `first ${limit} per report:`,
    ...[...groups].flatMap(([k, lines]) => [k, ...lines]),
  ].join("\n");
}

describe.skipIf(!exportDir)("parity with the real Mercury export", () => {
  let db: BooksDb | undefined;
  afterAll(async () => {
    if (db) await closeDatabase(db);
  });

  it(
    "reproduces every Mercury report column to the cent",
    async () => {
      const dir = resolve(exportDir ?? "");
      const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as { range: { start: string } };
      db = await newTestDb();
      const { id: companyId } = await createCompany(db, {
        name: "Real mirror",
        booksStartDate: manifest.range.start,
        kind: "mirror",
      });
      await importMercuryExport(db, { exportDir: dir, companyId, mode: "mirror", actor: "parity" });
      const result = await compareWithMercury(db, companyId, dir);
      console.log(`parity: checked ${result.checked}`, JSON.stringify(result.byReport));
      if (result.mismatches.length > 0) console.log(describeMismatches(result.mismatches));
      expect(result.checked).toBeGreaterThan(0);
      for (const [report, tally] of Object.entries(result.byReport)) expect(tally.checked, report).toBeGreaterThan(0);
      expect(result.mismatches.length).toBe(0);
    },
    TIMEOUT,
  );
});
