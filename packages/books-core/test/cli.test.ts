import { execFile } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { closeDatabase, openDatabase, schema } from "../src/index.ts";
import { recategorizeExportEntry } from "./helpers.ts";

const run = promisify(execFile);
const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));
const KINDS = [
  "cardPaymentToCardPayable",
  "clearingBalanceNonZero",
  "uncategorizedBalance",
  "debtWithoutOrigination",
  "automatedEquityCategorization",
];

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

const books = (...args: string[]): Promise<Result> => booksAt(CLI, ...args);

async function booksAt(script: string, ...args: string[]): Promise<Result> {
  try {
    const { stdout, stderr } = await run("node", [script, ...args]);
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? -1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

describe("books CLI", () => {
  const dirs: string[] = [];
  afterAll(async () => {
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });
  async function tmp(): Promise<string> {
    const d = await mkdtemp(join(tmpdir(), "books-cli-"));
    dirs.push(d);
    return d;
  }

  it("parity on the fixture exits 0 and reports 0 mismatches", async () => {
    const r = await books("parity", "--export", FIXTURE);
    expect(r.stderr).toBe("");
    expect(r.stdout).toContain("0 mismatches");
    expect(r.code).toBe(0);
  }, 60_000);

  it("parity exits 1 and lists the mismatch when a Mercury report disagrees", async () => {
    const exp = join(await tmp(), "export");
    await cp(FIXTURE, exp, { recursive: true });
    const file = join(exp, "reports/profit-and-loss_2026.json");
    const report = JSON.parse(await readFile(file, "utf8")) as { rows: JsonRow[] };
    const row = findJsonRow(report.rows, "Uncategorized Cash Outflow");
    if (row?.amounts[1] !== 7.5) throw new Error("fixture changed: expected 7.5 in 2026-02");
    row.amounts[1] = 7.51;
    await writeFile(file, JSON.stringify(report));
    const r = await books("parity", "--export", exp);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("1 mismatches");
    expect(r.stdout).toContain("Uncategorized Cash Outflow");
  }, 60_000);

  it("import (working) then tasks lists all 5 task kinds", async () => {
    const dir = join(await tmp(), "books.db");
    const imp = await books("import", "--mode", "working", "--export", FIXTURE, "--data-dir", dir);
    expect(imp.code).toBe(0);
    expect(imp.stdout).toContain("entries");
    const again = await books("import", "--mode", "working", "--export", FIXTURE, "--data-dir", dir);
    expect(again.code).toBe(0);
    const t = await books("tasks", "--data-dir", dir, "--as-of", "2026-03-31");
    expect(t.code).toBe(0);
    for (const kind of KINDS) expect(t.stdout).toContain(kind);
  }, 120_000);

  it("changes reports Mercury's 2026 recategorizations; a working re-run refuses with the same report", async () => {
    const root = await tmp();
    const data = join(root, "books.db");
    expect((await books("import", "--mode", "working", "--export", FIXTURE, "--data-dir", data)).code).toBe(0);
    const same = await books("changes", "--export", FIXTURE, "--data-dir", data);
    expect(same.code).toBe(0);
    expect(same.stdout).toContain("0 changes");
    const exp = join(root, "export");
    await cp(FIXTURE, exp, { recursive: true });
    await recategorizeExportEntry(exp, "E8", "59900", "55500");
    const report = await books("changes", "--export", exp, "--data-dir", data);
    expect(report.code).toBe(0);
    const line = report.stdout.split("\n").find((l) => l.includes("E8"));
    expect(line).toContain("recategorized");
    expect(report.stdout).toContain("1 changes");
    const rerun = await books("import", "--mode", "working", "--export", exp, "--data-dir", data);
    expect(rerun.code).toBe(1);
    expect(rerun.stderr).toContain("Nothing was written");
    expect(rerun.stderr).toContain(line);
  }, 120_000);

  it("refuses a data directory another process has open", async () => {
    const dir = join(await tmp(), "books.db");
    const db = await openDatabase({ dataDir: dir });
    try {
      const r = await books("tasks", "--data-dir", dir);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(`in use by process ${process.pid}`);
    } finally {
      await closeDatabase(db);
    }
  }, 60_000);

  it("tasks without a working company fails with a one-line error", async () => {
    const dir = join(await tmp(), "books.db");
    const r = await books("tasks", "--data-dir", dir);
    expect(r.code).toBe(1);
    expect(r.stderr.trim().split("\n")).toHaveLength(1);
    expect(r.stderr).toContain("Working books");
  }, 60_000);

  it("rejects unknown commands and bad modes", async () => {
    expect((await books("bogus")).code).toBe(1);
    expect((await books("import", "--mode", "x", "--export", FIXTURE)).code).toBe(1);
  }, 60_000);

  it("runs when launched through a symlink (npm .bin style)", async () => {
    const link = join(await tmp(), "books");
    await symlink(CLI, link);
    const r = await booksAt(link, "parity", "--export", FIXTURE);
    expect(r.stdout).toContain("0 mismatches");
    expect(r.code).toBe(0);
  }, 60_000);

  it("sets books_start_date to the earliest entry even when the export files are out of order", async () => {
    const root = await tmp();
    const exp = join(root, "export");
    await cp(FIXTURE, exp, { recursive: true });
    const dir = join(exp, "journal-entries");
    const files = (await readdir(dir)).sort();
    const first = files[0];
    if (!first) throw new Error("fixture has no journal-entries files");
    const lines = (await readFile(join(dir, first), "utf8")).trimEnd().split("\n");
    await writeFile(join(dir, first), `${lines.reverse().join("\n")}\n`);
    await rename(join(dir, first), join(dir, "zz-earliest.jsonl"));
    const expected = await earliest(join(FIXTURE, "journal-entries", first));
    const data = join(root, "books.db");
    expect((await books("import", "--mode", "working", "--export", exp, "--data-dir", data)).code).toBe(0);
    const db = await openDatabase({ dataDir: data });
    try {
      const rows = await db.select({ d: schema.companies.booksStartDate }).from(schema.companies);
      expect(rows.map((r) => r.d)).toEqual([expected]);
    } finally {
      await closeDatabase(db);
    }
  }, 120_000);
});

async function earliest(file: string): Promise<string> {
  const dates = (await readFile(file, "utf8"))
    .trim()
    .split("\n")
    .map((l) => new Date((JSON.parse(l) as { datetime: string }).datetime).toISOString().slice(0, 10));
  // biome-ignore lint/complexity/useMathMinMax: ISO date strings, not numbers (Math.min would give NaN)
  return dates.reduce((a, b) => (b < a ? b : a));
}

interface JsonRow {
  name: string;
  amounts: number[];
  children?: JsonRow[];
}

function findJsonRow(rows: JsonRow[], name: string): JsonRow | undefined {
  for (const row of rows) {
    if (row.name === name) return row;
    const hit = findJsonRow(row.children ?? [], name);
    if (hit) return hit;
  }
  return undefined;
}
