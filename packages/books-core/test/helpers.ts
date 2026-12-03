import { randomBytes } from "node:crypto";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { type BooksDb, closeDatabase, openDatabase, wrapCloser } from "../src/db/client.ts";
import { migratePostgres, openPostgres } from "../src/db/postgres.ts";
import { ledgers } from "../src/db/schema.ts";
import { readMercuryExport } from "../src/import/mercury-export/read.ts";
import { type LedgerInput, upsertLedgers } from "../src/ledger/chart.ts";
import { createCompany } from "../src/ledger/company.ts";
import { postEntry } from "../src/ledger/post.ts";
import { balanceSheet, incomeStatement, trialBalance } from "../src/reports/index.ts";
import { trackTestDb } from "./open-dbs.ts";
import { startPgServer } from "./pg-server.ts";
import { admin, safe, TEMPLATE_DB, withDatabase } from "./pg-url.ts";

/** The synthetic mini Mercury export (E1–E9); tests edit copies of it, never the fixture itself. */
export const MINI_EXPORT = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));

/**
 * A fresh, migrated, empty books database for one test; `closeDatabase` releases it, and `open-dbs.ts` closes it after
 * the test (or the file, when opened in `beforeAll`) if the test doesn't. The driver, by precedence:
 * 1. `BOOKS_TEST_DATABASE_URL` and `BOOKS_TEST_DATABASE_URL_DIRECT` both set: a real Postgres database copied from
 *    `books_test_template` (see `pg-global-setup.ts`), opened through the pooled URL. URLs are never printed.
 * 2. `BOOKS_TEST_DRIVER=pg`: node-postgres against an in-memory PGlite behind a socket (`startPgServer`).
 * 3. Otherwise: PGlite in memory.
 *
 * `max` is the real server's pool size (default 1); the other two have one session, so they ignore it.
 *
 * PGlite-only by design (they open PGlite or a data directory directly, so `test:pg` runs them on PGlite again):
 * db.test.ts, db-backup.test.ts, migrations.test.ts, tax-money.test.ts, cli.test.ts, and support/mirror-backfill.ts
 * (seedSyncedWithMirror opens a data dir; used by cli.test.ts). The harness itself (pg-server.ts) also runs PGlite,
 * behind the socket.
 */
export async function newTestDb(opts: { max?: number } = {}): Promise<BooksDb> {
  return trackTestDb(await openTestDb(opts.max ?? 1));
}

async function openTestDb(max: number): Promise<BooksDb> {
  const { BOOKS_TEST_DATABASE_URL: pooled, BOOKS_TEST_DATABASE_URL_DIRECT: direct } = process.env;
  if (pooled && direct) return realTestDb(pooled, direct, max);
  if (process.env.BOOKS_TEST_DRIVER === "pg") return socketTestDb();
  return openDatabase();
}

/** node-postgres over a fresh in-memory PGlite socket server; closing ends the pool, then stops the server. */
async function socketTestDb(): Promise<BooksDb> {
  const server = await startPgServer();
  try {
    await migratePostgres({ url: server.url, log: () => {} });
    const db = await openPostgres({ url: server.url, max: 1 });
    wrapCloser(db, async (endPool) => {
      try {
        await endPool();
      } finally {
        await server.stop();
      }
    });
    return db;
  } catch (e) {
    await server.stop();
    throw e;
  }
}

let realDbCount = 0;

/**
 * A new database copied from the template on the real server. Every setup and teardown error is reduced to
 * `describeDbError`'s text (no URL, host or password); closing ends the pool, then drops the database.
 */
async function realTestDb(pooledUrl: string, directUrl: string, max: number): Promise<BooksDb> {
  const worker = process.env.VITEST_POOL_ID ?? "0";
  // Unique across files and runs (pool ids repeat, the counter restarts per file); well under Postgres's 63 bytes.
  const name = `books_test_${worker}_${process.pid}_${realDbCount++}_${randomBytes(4).toString("hex")}`;
  const drop = () => safe(() => admin(directUrl, `drop database if exists ${name} with (force)`));
  await safe(() => admin(directUrl, `create database ${name} template ${TEMPLATE_DB}`));
  let db: BooksDb;
  try {
    db = await safe(() => openPostgres({ url: withDatabase(pooledUrl, name), max }));
  } catch (e) {
    await drop();
    throw e;
  }
  wrapCloser(db, async (endPool) => {
    try {
      await safe(endPool);
    } finally {
      await drop();
    }
  });
  // openPostgres is lazy: connect now, inside the sanitizer, so a wrong or suspended endpoint (ENOTFOUND,
  // ECONNREFUSED, ETIMEDOUT, whose errors name the host) never reaches a test. A connection that drops mid-run is not
  // sanitized: drizzle's error then carries the raw network error on `cause`.
  try {
    await safe(() => db.execute(sql`select 1`));
  } catch (e) {
    await closeDatabase(db).catch(() => {});
    throw e;
  }
  return db;
}

/** A company with Cash (10000), Revenue (40000) and Office Expense (54000); returns ids by sort code. */
export async function seedBasicCompany(db: BooksDb, opts: { name?: string; booksStartDate?: string } = {}) {
  const { id: companyId } = await createCompany(db, {
    name: opts.name ?? "Acme",
    booksStartDate: opts.booksStartDate ?? "2025-01-01",
  });
  const ids = await upsertLedgers(db, companyId, [
    { sortCode: "10000", name: "Cash", type: "asset", subType: "cash", normalSide: "debit" },
    { sortCode: "40000", name: "Revenue", type: "revenue", subType: "sales", normalSide: "credit" },
    { sortCode: "54000", name: "Office Expense", type: "expense", subType: "operating", normalSide: "debit" },
  ]);
  const ledger = (code: string): string => {
    const id = ids.get(code);
    if (!id) throw new Error(`No ledger ${code}`);
    return id;
  };
  return { companyId, cash: ledger("10000"), revenue: ledger("40000"), expense: ledger("54000"), ids };
}

/**
 * The Task 4 / Task 5 mini scenario (E1–E9): a Mercury-like chart and nine entries posted through postEntry.
 * Returns the company id and ledger ids keyed by sort code.
 */
export async function seedMiniCompany(db: BooksDb) {
  const { id: companyId } = await createCompany(db, { name: "Mini Co", booksStartDate: "2025-01-01" });
  const ids = await upsertLedgers(db, companyId, MINI_LEDGERS);
  const ledger = (code: string): string => {
    const id = ids.get(code);
    if (!id) throw new Error(`No ledger ${code}`);
    return id;
  };
  for (const e of MINI_ENTRIES) {
    await postEntry(
      db,
      companyId,
      {
        date: e.at.slice(0, 10),
        at: e.at,
        description: e.label,
        creationSource: e.openingBalance ? "manual" : "transaction",
        isOpeningBalance: e.openingBalance ?? false,
        categorizationMethod: e.method,
        lines: [
          { ledgerId: ledger(e.debit), amountCents: e.cents },
          { ledgerId: ledger(e.credit), amountCents: -e.cents },
        ],
      },
      "test",
    );
  }
  return { companyId, ids, ledger };
}

export const MINI_LEDGERS: LedgerInput[] = [
  {
    sortCode: "10000",
    name: "Cash and Cash Equivalents",
    type: "asset",
    subType: "currentAssets",
    normalSide: "debit",
    reportCashFlow: true,
  },
  {
    sortCode: "1101",
    name: "Checking",
    type: "asset",
    subType: "currentAssets",
    normalSide: "debit",
    parentKey: "10000",
    reportCashFlow: true,
    financialAccountType: "bankAccount",
  },
  {
    sortCode: "19000",
    name: "Transfers Between Accounts",
    type: "asset",
    subType: "transfersBetweenAccounts",
    normalSide: "debit",
    requiredPurpose: "accountTransfers",
  },
  {
    sortCode: "21000",
    name: "Credit Cards Payable",
    type: "liability",
    subType: "currentLiabilities",
    normalSide: "credit",
  },
  {
    sortCode: "2101",
    name: "Card",
    type: "liability",
    subType: "currentLiabilities",
    normalSide: "credit",
    parentKey: "21000",
    financialAccountType: "creditCard",
  },
  {
    sortCode: "24500",
    name: "Short Term Debt",
    type: "liability",
    subType: "currentLiabilities",
    normalSide: "credit",
  },
  { sortCode: "32200", name: "Owner Contributions", type: "equity", subType: "equity", normalSide: "credit" },
  {
    sortCode: "80100",
    name: "Opening Balance RE",
    type: "equity",
    subType: "retainedEarnings",
    normalSide: "credit",
    requiredPurpose: "openingBalances",
  },
  {
    sortCode: "80200",
    name: "Retained Earnings",
    type: "equity",
    subType: "retainedEarnings",
    normalSide: "credit",
    requiredPurpose: "retainedEarnings",
  },
  {
    sortCode: "80300",
    name: "Current Year Earnings",
    type: "equity",
    subType: "retainedEarnings",
    normalSide: "credit",
    requiredPurpose: "currentYearEarnings",
  },
  { sortCode: "41000", name: "Sales Revenue", type: "revenue", subType: "operatingRevenues", normalSide: "credit" },
  { sortCode: "54000", name: "Technology", type: "expense", subType: "operatingExpenses", normalSide: "debit" },
  {
    sortCode: "54020",
    name: "Software and Subscriptions",
    type: "expense",
    subType: "operatingExpenses",
    normalSide: "debit",
    parentKey: "54000",
  },
  { sortCode: "55500", name: "Meals", type: "expense", subType: "operatingExpenses", normalSide: "debit" },
  {
    sortCode: "59900",
    name: "Uncategorized Cash Outflow",
    type: "expense",
    subType: "otherExpenses",
    normalSide: "debit",
    requiredPurpose: "uncatOutflow",
  },
];

interface MiniEntry {
  label: string;
  at: string;
  debit: string;
  credit: string;
  cents: bigint;
  method?: string;
  openingBalance?: boolean;
}

export const MINI_ENTRIES: MiniEntry[] = [
  { label: "E1", at: "2025-01-01T00:00:00Z", debit: "1101", credit: "80100", cents: 100000n, openingBalance: true },
  { label: "E2", at: "2025-06-10T15:00:00Z", debit: "1101", credit: "41000", cents: 50000n, method: "llmClassifier" },
  { label: "E3", at: "2025-07-05T12:00:00Z", debit: "55500", credit: "2101", cents: 4025n, method: "llmClassifier" },
  { label: "E4", at: "2025-08-01T12:00:00Z", debit: "21000", credit: "1101", cents: 30000n, method: "llmClassifier" },
  { label: "E5", at: "2025-09-01T12:00:00Z", debit: "24500", credit: "1101", cents: 10000n, method: "llmClassifier" },
  { label: "E6", at: "2026-01-15T03:30:00Z", debit: "54020", credit: "2101", cents: 2000n, method: "embedding" },
  {
    label: "E7",
    at: "2026-02-01T12:00:00Z",
    debit: "19000",
    credit: "1101",
    cents: 15000n,
    method: "transfersBetweenAccounts",
  },
  { label: "E8", at: "2026-02-10T12:00:00Z", debit: "59900", credit: "1101", cents: 750n },
  { label: "E9", at: "2026-03-01T02:00:00Z", debit: "1101", credit: "32200", cents: 25000n, method: "llmClassifier" },
];

/** A temp copy of the fixture; `edit` may change it before the test uses it. */
export async function withFixtureCopy(
  edit: (dir: string) => Promise<void>,
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "mercury-export-"));
  try {
    await cp(MINI_EXPORT, dir, { recursive: true });
    await edit(dir);
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Adds "E10", a manual entry dated 2025-10-15 (inside the working books' locked period). */
export async function addLocked2025Entry(dir: string): Promise<void> {
  const [l1, l2] = ["e10-line-1", "e10-line-2"];
  const line = (id: string, side: string, ledgerId: string | undefined) => ({
    id,
    amount: 12.34,
    debitCredit: side,
    description: "E10 Late adjustment",
    ledgerId,
    transactionId: null,
    tags: [],
  });
  const data = await readMercuryExport(dir);
  const ledgerId = (code: string) => data.ledgers.find((l) => l.sortCode === code)?.id;
  const e10 = {
    id: "e10-entry",
    description: "E10 Late adjustment",
    datetime: "2025-10-15T12:00:00Z",
    creationSource: "manual",
    reviewStatus: "reviewed",
    lineEntries: [line(l1, "debit", ledgerId("55500")), line(l2, "credit", ledgerId("1101"))],
  };
  await writeFile(join(dir, "journal-entries/2025-10.jsonl"), `${JSON.stringify(e10)}\n`);
}

type NullableLedgerField = "parentId" | "requiredLedgerPurpose" | "financialAccountType" | "isRequired";

/** Rewrites the copy's `ledgers.json`, setting the given fields of ledger `sortCode` to null (as Mercury sends them). */
export async function editLedger(
  dir: string,
  sortCode: string,
  patch: Partial<Record<NullableLedgerField, null>>,
): Promise<void> {
  const file = join(dir, "ledgers.json");
  const list = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>[];
  const ledger = list.find((l) => l.sortCode === sortCode);
  if (!ledger) throw new Error(`fixture changed: no ledger ${sortCode}`);
  Object.assign(ledger, patch);
  await writeFile(file, JSON.stringify(list, null, 2));
}

interface ExportLedger {
  id: string;
  sortCode: string;
  name: string;
}

async function exportLedger(dir: string, sortCode: string): Promise<ExportLedger> {
  const list = JSON.parse(await readFile(join(dir, "ledgers.json"), "utf8")) as ExportLedger[];
  const ledger = list.find((l) => l.sortCode === sortCode);
  if (!ledger) throw new Error(`fixture changed: no ledger ${sortCode}`);
  return ledger;
}

interface ExportLine {
  ledgerId: string;
  ledgerName?: string;
}

/** Moves export entry `label`'s line(s) on ledger `fromCode` to `toCode` (Mercury recategorized it). */
export async function recategorizeExportEntry(
  dir: string,
  label: string,
  fromCode: string,
  toCode: string,
): Promise<void> {
  const [from, to] = [await exportLedger(dir, fromCode), await exportLedger(dir, toCode)];
  const entriesDir = join(dir, "journal-entries");
  for (const name of await readdir(entriesDir)) {
    const file = join(entriesDir, name);
    const records = (await readFile(file, "utf8")).split("\n").filter((l) => l.trim() !== "");
    const entries = records.map((r) => JSON.parse(r) as { description?: string; lineEntries: ExportLine[] });
    const target = entries.find((e) => (e.description ?? "").split(" ")[0] === label);
    if (!target) continue;
    const moved = target.lineEntries.filter((l) => l.ledgerId === from.id);
    if (moved.length === 0) throw new Error(`fixture changed: ${label} has no line on ${fromCode}`);
    for (const line of moved) Object.assign(line, { ledgerId: to.id, ledgerName: to.name });
    await writeFile(file, `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`);
    return;
  }
  throw new Error(`fixture changed: no entry ${label}`);
}

/** Appends a manual entry `label` dated `date` to the copy (Mercury activity the working books lack). */
export async function addExportEntry(
  dir: string,
  entry: { label: string; date: string; lines: [code: string, debitCredit: "debit" | "credit", amount: number][] },
): Promise<void> {
  const description = `${entry.label} New in this export`;
  const lineEntries = [];
  for (const [i, [code, debitCredit, amount]] of entry.lines.entries()) {
    const ledgerId = (await exportLedger(dir, code)).id;
    const id = `${entry.label.toLowerCase()}-line-${i + 1}`;
    lineEntries.push({ id, amount, debitCredit, description, ledgerId, transactionId: null, tags: [] });
  }
  const record = {
    id: `${entry.label.toLowerCase()}-entry`,
    description,
    datetime: `${entry.date}T12:00:00Z`,
    creationSource: "manual",
    reviewStatus: "unreviewed",
    lineEntries,
  };
  const file = join(dir, "journal-entries", `${entry.date.slice(0, 7)}.jsonl`);
  const existing = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return "";
    throw e;
  });
  const kept = existing.trimEnd();
  await writeFile(file, `${kept === "" ? "" : `${kept}\n`}${JSON.stringify(record)}\n`);
}

/** Trial balance, P&L and balance sheet with ledger ids swapped for sort codes, to compare two companies. */
export async function booksSnapshot(db: BooksDb, companyId: string): Promise<string> {
  const rows = await db.select().from(ledgers).where(eq(ledgers.companyId, companyId));
  const sortCodes = new Map(rows.map((l) => [l.id, l.sortCode]));
  const all = { startDate: "2025-01-01", endDate: "2026-03-31", period: "monthly" } as const;
  const books = {
    trialBalance: await trialBalance(db, companyId, { asOf: "2026-03-31" }),
    profitAndLoss: await incomeStatement(db, companyId, all),
    balanceSheet: await balanceSheet(db, companyId, all),
  };
  return JSON.stringify(books, (key, value: unknown) => {
    if (key === "ledgerId" && typeof value === "string") return sortCodes.get(value);
    return typeof value === "bigint" ? value.toString() : value;
  });
}
