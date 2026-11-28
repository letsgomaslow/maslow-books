import { execFile } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { legacyTitle, main } from "../src/cli.ts";
import { auditLog, companies, journalEntries, mercuryBooksCategorizations } from "../src/db/schema.ts";
import { closeDatabase, createCompany, listCompanies, openDatabase, renameCompany, schema } from "../src/index.ts";
import { MINI_EXPORT, recategorizeExportEntry } from "./helpers.ts";
import { seedSyncedWithMirror } from "./support/mirror-backfill.ts";

const run = promisify(execFile);
const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));
const KINDS = [
  "cardPaymentToCardPayable",
  "clearingBalanceNonZero",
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

  it("import (working) then tasks lists all 4 task kinds", async () => {
    const dir = join(await tmp(), "books.db");
    const imp = await books("import", "--mode", "working", "--export", FIXTURE, "--data-dir", dir);
    expect(imp.code).toBe(0);
    expect(imp.stdout).toContain("entries");
    const again = await books("import", "--mode", "working", "--export", FIXTURE, "--data-dir", dir);
    expect(again.code).toBe(0);
    const t = await books("tasks", "--data-dir", dir, "--as-of", "2026-03-31");
    expect(t.code).toBe(0);
    for (const kind of KINDS) expect(t.stdout).toContain(kind);
    // CLI output keeps the pre-Wave-2 words (R31); the stored titles carry the owner words.
    expect(t.stdout).toContain("Clearing balance not zero: ");
    expect(t.stdout).toContain("Card payment posted to card liability: ");
    expect(t.stdout).toContain("Debt with no origination: ");
    expect(t.stdout).toContain("Equity categorized automatically: ");
    expect(t.stdout).not.toMatch(
      /Transfers that don't match up|Card payment added to the card's balance|recorded borrowing|Owner money/,
    );
  }, 120_000);

  it("prints each task kind's pre-Wave-2 title (R31)", () => {
    const cases: [string, string, string][] = [
      [
        "cardPaymentToCardPayable",
        "Card payment added to the card's balance: Pay",
        "Card payment posted to card liability: Pay",
      ],
      ["clearingBalanceNonZero", "Transfers that don't match up: Transfers", "Clearing balance not zero: Transfers"],
      ["debtWithoutOrigination", "Debt with no recorded borrowing: Loan", "Debt with no origination: Loan"],
      [
        "automatedEquityCategorization",
        "Owner money categorized automatically: E9",
        "Equity categorized automatically: E9",
      ],
      [
        "mercuryChangedAfterPost",
        "Mercury changed a transaction you already have: amount",
        "Mercury changed a transaction you already have: amount",
      ],
      [
        "mercuryStatementMismatch",
        "Doesn't match the bank: Checking on 2026-02-28",
        "Mercury's statement doesn't match the books: Checking on 2026-02-28",
      ],
    ];
    for (const [kind, stored, old] of cases) expect(legacyTitle(kind, stored)).toBe(old);
  });

  it("leaves a title alone when its kind has no old lead, even a key on Object's prototype", () => {
    expect(legacyTitle("constructor", "Anything: x")).toBe("Anything: x");
    expect(legacyTitle("toString", "Anything: x")).toBe("Anything: x");
    expect(legacyTitle("clearingBalanceNonZero", "Some other words: x")).toBe("Some other words: x");
  });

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
    expect(r.stderr).toContain("no working books yet");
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

  it("books backfill fills the comparison from the mirror", async () => {
    const dir = join(await tmp(), "books.db");
    await seedSyncedWithMirror(dir);
    const r = await books("backfill", "--data-dir", dir);
    expect(r.stderr).toBe("");
    expect(r.stdout).toContain("Filled 1 Mercury categorizations from the mirror");
    expect(r.code).toBe(0);
    const db = await openDatabase({ dataDir: dir });
    try {
      const rows = await db.select().from(mercuryBooksCategorizations);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ source: "mirror", mercuryTxnId: "m-2", booksEntryId: "books-m-2" });
    } finally {
      await closeDatabase(db);
    }
  }, 120_000);

  it("books backfill twice fills nothing the second time", async () => {
    const dir = join(await tmp(), "books.db");
    await seedSyncedWithMirror(dir);
    expect((await books("backfill", "--data-dir", dir)).stdout).toContain("Filled 1 ");
    const again = await books("backfill", "--data-dir", dir);
    expect(again.stdout).toContain("Filled 0 Mercury categorizations from the mirror");
    expect(again.code).toBe(0);
  }, 120_000);

  it("books backfill without a mirror exits 1", async () => {
    const dir = join(await tmp(), "books.db");
    expect((await books("import", "--mode", "working", "--export", FIXTURE, "--data-dir", dir)).code).toBe(0);
    const r = await books("backfill", "--data-dir", dir);
    expect(r.code).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr.trim()).toBe("books: no Mercury mirror in this data folder");
  }, 120_000);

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

describe("rename keeps the CLI working", () => {
  const dirs: string[] = [];
  afterAll(async () => {
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });

  async function cli(...args: string[]): Promise<number> {
    const log = console.log;
    const error = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      return await main(args);
    } finally {
      console.log = log;
      console.error = error;
    }
  }

  it("re-running the working import after a rename targets the renamed company (a no-op)", async () => {
    const root = await mkdtemp(join(tmpdir(), "books-rename-"));
    dirs.push(root);
    const dataDir = join(root, "books.db");
    expect(await cli("import", "--mode", "working", "--export", MINI_EXPORT, "--data-dir", dataDir)).toBe(0);
    expect(await cli("import", "--mode", "mirror", "--export", MINI_EXPORT, "--data-dir", dataDir)).toBe(0);

    let db = await openDatabase({ dataDir });
    const [working, mirror] = await listCompanies(db);
    if (!working || !mirror) throw new Error("expected two companies");
    // A fresh database: the CLI's Mercury companies are set up already, never sent into the onboarding wizard.
    expect(working.onboardedAt).not.toBeNull();
    expect(mirror.onboardedAt).not.toBeNull();
    const roles = await db.select({ name: companies.name, role: companies.mercuryRole }).from(companies);
    expect(roles).toEqual(
      expect.arrayContaining([
        { name: "Working books", role: "working" },
        { name: "Mercury mirror", role: "mirror" },
      ]),
    );
    await renameCompany(db, working.id, "Fictional Studio LLC", "test");
    await expect(renameCompany(db, mirror.id, "Renamed mirror", "test")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
    const entriesBefore = await db.$count(journalEntries, eq(journalEntries.companyId, working.id));
    await closeDatabase(db);

    expect(await cli("import", "--mode", "working", "--export", MINI_EXPORT, "--data-dir", dataDir)).toBe(0);
    expect(await cli("tasks", "--data-dir", dataDir, "--as-of", "2026-03-31")).toBe(0);

    db = await openDatabase({ dataDir });
    try {
      const after = await listCompanies(db);
      expect(after.map((c) => c.name)).toEqual(["Fictional Studio LLC", "Mercury mirror"]);
      expect(await db.$count(journalEntries, eq(journalEntries.companyId, working.id))).toBe(entriesBefore);
      const renames = await db.select().from(auditLog).where(eq(auditLog.action, "company.rename"));
      expect(renames).toHaveLength(1);
    } finally {
      await closeDatabase(db);
    }
  }, 60_000);

  it("an old database without roles is found by name, and the role is set", async () => {
    const root = await mkdtemp(join(tmpdir(), "books-legacy-"));
    dirs.push(root);
    const dataDir = join(root, "books.db");
    let db = await openDatabase({ dataDir });
    const { id } = await createCompany(db, { name: "Working books", booksStartDate: "2025-01-01" });
    await closeDatabase(db);
    expect(await cli("import", "--mode", "working", "--export", MINI_EXPORT, "--data-dir", dataDir)).toBe(0);
    db = await openDatabase({ dataDir });
    try {
      const rows = await db.select({ id: companies.id, role: companies.mercuryRole }).from(companies);
      expect(rows).toEqual([{ id, role: "working" }]);
    } finally {
      await closeDatabase(db);
    }
  }, 60_000);
});
