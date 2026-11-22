import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { autocatResults, journalEntries, ledgers, lineTags, paymentApplications } from "../src/db/schema.ts";
import {
  balanceSheet,
  cashFlowAnalysis,
  createCompany,
  getCloseDate,
  type ImportSummary,
  importMercuryExport,
  incomeStatement,
  listCompanies,
  postEntry,
  postPriorPeriodCorrection,
  type ReportRow,
  readMercuryExport,
  setCloseDate,
  trialBalance,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));
const Q1 = { startDate: "2026-01-01", endDate: "2026-03-31", period: "monthly" } as const;
const DOMAIN_TABLES = [
  "ledgers",
  "source_accounts",
  "bank_transactions",
  "journal_entries",
  "journal_lines",
  "autocat_results",
  "tag_groups",
  "tags",
  "line_tags",
  "customers",
  "invoices",
  "invoice_lines",
  "payment_applications",
  "audit_log",
];

async function tableCounts(db: BooksDb, companyId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of DOMAIN_TABLES) {
    const result = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${sql.identifier(table)} where company_id = ${companyId}`,
    );
    counts[table] = result.rows[0]?.n ?? -1;
  }
  return counts;
}

/** Entries keyed by their fixture label ("E1" … "E9"), the first word of the description. */
async function entriesByLabel(db: BooksDb, companyId: string) {
  const rows = await db.select().from(journalEntries).where(eq(journalEntries.companyId, companyId));
  return new Map(rows.map((r) => [(r.description ?? "").split(" ")[0] ?? "", r]));
}

function entry<T>(map: Map<string, T>, label: string): T {
  const row = map.get(label);
  if (!row) throw new Error(`No entry ${label}`);
  return row;
}

function findRowOrNull(rows: ReportRow[], name: string): ReportRow | null {
  for (const row of rows) {
    if (row.name === name) return row;
    const hit = findRowOrNull(row.children, name);
    if (hit) return hit;
  }
  return null;
}
function findRow(rows: ReportRow[], name: string): ReportRow {
  const row = findRowOrNull(rows, name);
  if (!row) throw new Error(`Row "${name}" not found`);
  return row;
}

async function importInto(db: BooksDb, mode: "mirror" | "working", exportDir = FIXTURE) {
  const { id: companyId } = await createCompany(db, { name: `Mini ${mode}`, booksStartDate: "2025-01-01", kind: mode });
  const summary = await importMercuryExport(db, { exportDir, companyId, mode, actor: "test" });
  return { companyId, summary };
}

/** Trial balance, P&L and balance sheet with ledger ids swapped for sort codes, to compare two companies. */
async function booksSnapshot(db: BooksDb, companyId: string): Promise<string> {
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

describe("readMercuryExport", () => {
  it("reads every record type from the fixture", async () => {
    const data = await readMercuryExport(FIXTURE);
    expect(data.manifest.range).toEqual({ start: "2025-01-01", end: "2026-03-31" });
    expect(data.ledgers).toHaveLength(15);
    expect(data.sourceAccounts).toHaveLength(2);
    expect(data.journalEntries.map((e) => e.description?.split(" ")[0])).toEqual([
      "E1",
      "E2",
      "E3",
      "E4",
      "E5",
      "E6",
      "E7",
      "E8",
      "E9",
    ]);
    expect(data.transactions).toHaveLength(8);
    expect(data.invoices).toHaveLength(1);
    expect(data.tagGroups).toHaveLength(1);
    expect(data.tags).toHaveLength(0);
  });

  it("names the file when a required field is missing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mercury-export-"));
    try {
      await cp(FIXTURE, dir, { recursive: true });
      const list = JSON.parse(await readFile(join(dir, "ledgers.json"), "utf8")) as Record<string, unknown>[];
      delete list[0]?.debitCredit;
      await writeFile(join(dir, "ledgers.json"), JSON.stringify(list));
      await expect(readMercuryExport(dir)).rejects.toThrow(/ledgers\.json/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("mirror import", () => {
  let db: BooksDb;
  let companyId: string;
  let summary: ImportSummary;
  beforeAll(async () => {
    db = await newTestDb();
    ({ companyId, summary } = await importInto(db, "mirror"));
  });
  afterAll(async () => {
    await db.$client.close();
  });

  it("mirror import loads everything", async () => {
    expect(summary).toEqual({
      ledgers: 15,
      sourceAccounts: 2,
      entries: 9,
      lines: 18,
      bankTransactions: 8,
      invoices: 1,
      skippedExisting: 0,
      insertedIntoLockedPeriod: 0,
      closeDate: "2026-03-31",
      skipped: { paymentApplications: 0, lineTags: 0, invoiceLines: 0, unlinkedBankLines: 0 },
      replacedExisting: false,
    });
    const counts = await tableCounts(db, companyId);
    expect(counts).toMatchObject({
      ledgers: 15,
      journal_entries: 9,
      journal_lines: 18,
      bank_transactions: 8,
      invoices: 1,
      tag_groups: 1,
    });

    const unbalanced = await db.execute(sql`
      select journal_entry_id from journal_lines where company_id = ${companyId}
      group by journal_entry_id having sum(amount_cents) <> 0 or count(*) < 2`);
    expect(unbalanced.rows).toHaveLength(0);

    for (const table of ["ledgers", "journal_entries", "journal_lines"]) {
      const missing = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from ${sql.identifier(table)} where company_id = ${companyId} and ext_books_id is null`,
      );
      expect(missing.rows[0]?.n, table).toBe(0);
    }
  });

  it("links bank transactions by Mercury's externalMetadataId", async () => {
    const data = await readMercuryExport(FIXTURE);
    const expected = new Map<string, string>();
    for (const e of data.journalEntries) {
      for (const l of e.lineEntries) {
        if (l.transaction?.externalMetadataId) expected.set(l.transaction.id, l.transaction.externalMetadataId);
      }
    }
    const rows = await db.execute<{ ext_books_id: string; ext_bank_id: string; linked: number }>(sql`
      select b.ext_books_id, b.ext_bank_id,
        (select count(*)::int from journal_lines l where l.bank_transaction_id = b.id) as linked
      from bank_transactions b where b.company_id = ${companyId}`);
    expect(rows.rows).toHaveLength(8);
    for (const row of rows.rows) {
      expect(row.ext_bank_id).toBe(expected.get(row.ext_books_id));
      expect(row.linked).toBe(1);
    }
  });

  it("stores signed bank amounts and debit-positive lines", async () => {
    const amounts = await db.execute<{ ext_bank_id: string; amount_cents: string }>(sql`
      select b.amount_cents::text as amount_cents, e.description as ext_bank_id
      from bank_transactions b join journal_lines l on l.bank_transaction_id = b.id
      join journal_entries e on e.id = l.journal_entry_id where b.company_id = ${companyId}
      order by e.entry_date`);
    expect(amounts.rows.map((r) => [r.ext_bank_id.split(" ")[0], BigInt(r.amount_cents)])).toEqual([
      ["E2", 50000n],
      ["E3", -4025n],
      ["E4", -30000n],
      ["E5", -10000n],
      ["E6", -2000n],
      ["E7", -15000n],
      ["E8", -750n],
      ["E9", 25000n],
    ]);
  });

  it("keeps the ledger opening balance informational and reproduces the Task 4 reports", async () => {
    const [checking] = await db.select().from(ledgers).where(eq(ledgers.name, "Checking"));
    expect(checking?.openingBalanceCents).toBe(100000n);

    const bs = await balanceSheet(db, companyId, Q1);
    expect(findRow(bs.rows, "Checking").amounts).toEqual([110000n, 94250n, 119250n]);
    expect(findRow(bs.rows, "Card").amounts).toEqual([6025n, 6025n, 6025n]);
    expect(findRow(bs.rows, "Credit Cards Payable").totalAmounts).toEqual([-23975n, -23975n, -23975n]);
    expect(bs.retainedEarnings.calculatedRetainedEarnings).toEqual([45975n, 45975n, 45975n]);
    expect(findRow(bs.rows, "Equity").totalAmounts).toEqual([143975n, 143225n, 168225n]);

    const pl = await incomeStatement(db, companyId, Q1);
    expect(findRow(pl.rows, "Technology").totalAmounts).toEqual([2000n, 0n, 0n]);
    expect(findRow(pl.rows, "Net Profit").amounts).toEqual([-2000n, -750n, 0n]);

    const cf = await cashFlowAnalysis(db, companyId, Q1);
    expect(cf.startingBalances.map((r) => r.name)).toEqual(["Cash and Cash Equivalents"]);
    expect(cf.startingBalances[0]?.totalBalances).toEqual([110000n, 110000n, 94250n]);
    expect(cf.endingBalances[0]?.totalBalances).toEqual([110000n, 94250n, 119250n]);
  });

  it("mirror close date", async () => {
    expect(await getCloseDate(db, companyId)).toBe("2026-03-31");
  });

  it("keeps Mercury's review status in mirror mode", async () => {
    const byLabel = await entriesByLabel(db, companyId);
    expect(entry(byLabel, "E2").reviewStatus).toBe("unreviewed");
    expect(entry(byLabel, "E6").reviewStatus).toBe("reviewed");
  });

  it("stores UTC entry dates and the original timestamp", async () => {
    const byLabel = await entriesByLabel(db, companyId);
    const e9 = entry(byLabel, "E9");
    expect(e9.entryDate).toBe("2026-03-01");
    expect(e9.entryAt?.toISOString()).toBe("2026-03-01T02:00:00.000Z");
    expect(entry(byLabel, "E1")).toMatchObject({ creationSource: "manual", isOpeningBalance: true });
  });

  it("cash ledgers", async () => {
    const report = JSON.parse(await readFile(join(FIXTURE, "reports/cash-flow_2026.json"), "utf8")) as {
      startingBalances: { ledgerId: string; children: unknown[] }[];
    };
    const listed = new Set<string>();
    const walk = (rows: { ledgerId: string; children: unknown[] }[]) => {
      for (const r of rows) {
        listed.add(r.ledgerId);
        walk(r.children as { ledgerId: string; children: unknown[] }[]);
      }
    };
    walk(report.startingBalances);
    const data = await readMercuryExport(FIXTURE);
    for (const l of data.ledgers) {
      if (l.financialAccountType === "bankAccount" || l.financialAccountType === "treasury") listed.add(l.id);
    }

    const rows = await db.select().from(ledgers).where(eq(ledgers.companyId, companyId));
    const cash = rows.filter((r) => r.reportCashFlow);
    expect(new Set(cash.map((r) => r.extBooksId))).toEqual(listed);
    expect(cash.map((r) => r.sortCode).sort()).toEqual(["10000", "1101"]);
  });

  it("autocat recorded", async () => {
    const byLabel = await entriesByLabel(db, companyId);
    const e2 = entry(byLabel, "E2");
    const rows = await db.select().from(autocatResults).where(eq(autocatResults.journalEntryId, e2.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "mercury", method: "llmClassifier" });
    expect(Number(rows[0]?.confidence)).toBe(0.97);
    const [revenue] = await db.select().from(ledgers).where(eq(ledgers.name, "Sales Revenue"));
    expect(rows[0]?.ledgerId).toBe(revenue?.id);

    expect(e2.categorizationMethod).toBe("ai");
    expect(entry(byLabel, "E6").categorizationMethod).toBe("similarity");
    expect(entry(byLabel, "E7").categorizationMethod).toBe("transferBetweenAccounts");
    expect(entry(byLabel, "E8").categorizationMethod).toBe("uncategorized");
    expect(entry(byLabel, "E1").categorizationMethod).toBeNull();
    const all = await db.select().from(autocatResults).where(eq(autocatResults.companyId, companyId));
    expect(all).toHaveLength(7);
  });

  it("applies the paid invoice to E2's bank line", async () => {
    const rows = await db.execute<{ matched: string; ledger: string; label: string; remaining: string }>(sql`
      select p.matched_cents::text as matched, lg.name as ledger, e.description as label,
        i.remaining_cents::text as remaining
      from payment_applications p
      join invoices i on i.id = p.invoice_id
      join journal_lines l on l.id = p.journal_line_id
      join ledgers lg on lg.id = l.ledger_id
      join journal_entries e on e.id = l.journal_entry_id
      where p.company_id = ${companyId}`);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ matched: "50000", ledger: "Checking", remaining: "0" });
    expect(rows.rows[0]?.label.startsWith("E2 ")).toBe(true);
    expect(await tableCounts(db, companyId)).toMatchObject({ customers: 1, invoice_lines: 1 });
  });

  it("re-importing the same export replaces the mirror with identical books", async () => {
    const before = await tableCounts(db, companyId);
    const snapshot = await booksSnapshot(db, companyId);
    const ledgerIds = await db.select({ id: ledgers.id }).from(ledgers).where(eq(ledgers.companyId, companyId));
    const again = await importMercuryExport(db, { exportDir: FIXTURE, companyId, mode: "mirror", actor: "test" });
    expect(again).toMatchObject({
      replacedExisting: true,
      ledgers: 0,
      entries: 9,
      lines: 18,
      skippedExisting: 0,
      insertedIntoLockedPeriod: 0,
    });
    // Same rows (fresh ids for everything but ledgers), plus the one import audit row.
    expect(await tableCounts(db, companyId)).toEqual({ ...before, audit_log: (before.audit_log ?? 0) + 1 });
    expect(await booksSnapshot(db, companyId)).toBe(snapshot);
    expect(await db.select({ id: ledgers.id }).from(ledgers).where(eq(ledgers.companyId, companyId))).toEqual(
      ledgerIds,
    );
    expect(await getCloseDate(db, companyId)).toBe("2026-03-31");
  });
});

describe("working import", () => {
  let db: BooksDb;
  let companyId: string;
  let summary: ImportSummary;
  beforeAll(async () => {
    db = await newTestDb();
    ({ companyId, summary } = await importInto(db, "working"));
  });
  afterAll(async () => {
    await db.$client.close();
  });

  it("working import locks 2025 and sets review status", async () => {
    expect(summary.closeDate).toBe("2025-12-31");
    expect(await getCloseDate(db, companyId)).toBe("2025-12-31");

    const byLabel = await entriesByLabel(db, companyId);
    for (const label of ["E1", "E2", "E3", "E4", "E5"])
      expect(entry(byLabel, label).reviewStatus, label).toBe("reviewed");
    for (const label of ["E6", "E7", "E8", "E9"]) expect(entry(byLabel, label).reviewStatus, label).toBe("unreviewed");

    const [cash] = await db.select().from(ledgers).where(eq(ledgers.name, "Checking"));
    const [revenue] = await db.select().from(ledgers).where(eq(ledgers.name, "Sales Revenue"));
    if (!cash || !revenue) throw new Error("ledgers missing");
    await expect(
      postEntry(
        db,
        companyId,
        {
          date: "2025-11-01",
          description: "late 2025 sale",
          creationSource: "manual",
          lines: [
            { ledgerId: cash.id, amountCents: 100n },
            { ledgerId: revenue.id, amountCents: -100n },
          ],
        },
        "test",
      ),
    ).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
  });

  it("re-running the working import changes nothing, even with 2025 locked", async () => {
    const before = await tableCounts(db, companyId);
    const again = await importMercuryExport(db, { exportDir: FIXTURE, companyId, mode: "working", actor: "test" });
    expect(again).toMatchObject({ entries: 0, skippedExisting: 9 });
    expect(await tableCounts(db, companyId)).toEqual(before);
  });

  it("never moves an advanced close date backwards", async () => {
    await setCloseDate(db, companyId, "2026-03-31", "test");
    const again = await importMercuryExport(db, { exportDir: FIXTURE, companyId, mode: "working", actor: "test" });
    expect(again.closeDate).toBe("2026-03-31");
    expect(await getCloseDate(db, companyId)).toBe("2026-03-31");
  });
});

/** A temp copy of the fixture; `edit` may change it before the test uses it. */
async function withFixtureCopy(edit: (dir: string) => Promise<void>, run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "mercury-export-"));
  try {
    await cp(FIXTURE, dir, { recursive: true });
    await edit(dir);
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Adds "E10", a manual entry dated 2025-10-15 (inside the working books' locked period). */
async function addLocked2025Entry(dir: string): Promise<void> {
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

describe("mirror is read-only and import modes match company kinds", () => {
  let db: BooksDb;
  let mirrorId: string;
  beforeAll(async () => {
    db = await newTestDb();
    ({ companyId: mirrorId } = await importInto(db, "mirror"));
  });
  afterAll(async () => {
    await db.$client.close();
  });

  async function rejection(run: Promise<unknown>): Promise<unknown> {
    return run.then(
      () => undefined,
      (e: unknown) => e,
    );
  }

  it("refuses a mirror import into a working company and a working import into a mirror", async () => {
    const { id: workingId } = await createCompany(db, { name: "W", booksStartDate: "2025-01-01", kind: "working" });
    const intoWorking = importMercuryExport(db, {
      exportDir: FIXTURE,
      companyId: workingId,
      mode: "mirror",
      actor: "t",
    });
    expect(await rejection(intoWorking)).toMatchObject({ name: "ImportError", code: "COMPANY_KIND_MISMATCH" });
    const intoMirror = importMercuryExport(db, {
      exportDir: FIXTURE,
      companyId: mirrorId,
      mode: "working",
      actor: "t",
    });
    expect(await rejection(intoMirror)).toMatchObject({ name: "ImportError", code: "COMPANY_KIND_MISMATCH" });
    expect(await getCloseDate(db, workingId)).toBeNull();
    expect(await getCloseDate(db, mirrorId)).toBe("2026-03-31");
  });

  it("refuses manual entries, close-date changes and corrections in the mirror", async () => {
    const before = await tableCounts(db, mirrorId);
    const [cash] = await db
      .select()
      .from(ledgers)
      .where(and(eq(ledgers.companyId, mirrorId), eq(ledgers.name, "Checking")));
    const [sales] = await db
      .select()
      .from(ledgers)
      .where(and(eq(ledgers.companyId, mirrorId), eq(ledgers.name, "Sales Revenue")));
    if (!cash || !sales) throw new Error("ledgers missing");
    const lines = [
      { ledgerId: cash.id, amountCents: 100n },
      { ledgerId: sales.id, amountCents: -100n },
    ];
    const post = postEntry(
      db,
      mirrorId,
      { date: "2026-04-15", description: "x", creationSource: "manual", lines },
      "t",
    );
    expect(await rejection(post)).toMatchObject({ name: "EntryValidationError", code: "READ_ONLY_COMPANY" });
    expect(await rejection(setCloseDate(db, mirrorId, "2026-01-31", "t"))).toMatchObject({ code: "READ_ONLY_COMPANY" });
    const e2 = entry(await entriesByLabel(db, mirrorId), "E2");
    const fix = postPriorPeriodCorrection(db, mirrorId, { correctsEntryId: e2.id, lines, note: "n" }, "t");
    expect(await rejection(fix)).toMatchObject({ code: "READ_ONLY_COMPANY" });
    expect(await tableCounts(db, mirrorId)).toEqual(before);
    expect(await getCloseDate(db, mirrorId)).toBe("2026-03-31");
  });
});

describe("re-imports into a locked period", () => {
  it("refuses a working re-run that would add an entry on or before the close date", async () => {
    const db = await newTestDb();
    try {
      const { companyId } = await importInto(db, "working");
      const before = await tableCounts(db, companyId);
      await withFixtureCopy(addLocked2025Entry, async (dir) => {
        await expect(
          importMercuryExport(db, { exportDir: dir, companyId, mode: "working", actor: "test" }),
        ).rejects.toMatchObject({ code: "WORKING_REIMPORT_WOULD_CHANGE" });
      });
      expect(await tableCounts(db, companyId)).toEqual(before);
      expect(await getCloseDate(db, companyId)).toBe("2025-12-31");
    } finally {
      await db.$client.close();
    }
  });

  it("lets a mirror refresh add it and counts it as new in the locked period", async () => {
    const db = await newTestDb();
    try {
      const { companyId } = await importInto(db, "mirror");
      await withFixtureCopy(addLocked2025Entry, async (dir) => {
        const again = await importMercuryExport(db, { exportDir: dir, companyId, mode: "mirror", actor: "test" });
        expect(again).toMatchObject({
          replacedExisting: true,
          entries: 10,
          lines: 20,
          skippedExisting: 0,
          insertedIntoLockedPeriod: 1,
        });
      });
    } finally {
      await db.$client.close();
    }
  });
});

/** Appends "E11", a manual 2026 entry (after the working books' close date), to the February file. */
async function addOpen2026Entry(dir: string): Promise<void> {
  const data = await readMercuryExport(dir);
  const ledgerId = (code: string) => data.ledgers.find((l) => l.sortCode === code)?.id;
  const line = (id: string, side: string, code: string) => ({
    id,
    amount: 5.67,
    debitCredit: side,
    description: "E11 New in this export",
    ledgerId: ledgerId(code),
    transactionId: null,
    tags: [],
  });
  const e11 = {
    id: "e11-entry",
    description: "E11 New in this export",
    datetime: "2026-02-20T12:00:00Z",
    creationSource: "manual",
    reviewStatus: "unreviewed",
    lineEntries: [line("e11-line-1", "debit", "55500"), line("e11-line-2", "credit", "1101")],
  };
  const file = join(dir, "journal-entries/2026-02.jsonl");
  await writeFile(file, `${(await readFile(file, "utf8")).trimEnd()}\n${JSON.stringify(e11)}\n`);
}

describe("a working re-run never changes the working books", () => {
  let db: BooksDb;
  let companyId: string;
  beforeAll(async () => {
    db = await newTestDb();
    ({ companyId } = await importInto(db, "working"));
  });
  afterAll(async () => {
    await db.$client.close();
  });

  const rerun = (exportDir = FIXTURE) => importMercuryExport(db, { exportDir, companyId, mode: "working", actor: "t" });
  const ledgerNamed = async (name: string) => {
    const [row] = await db
      .select()
      .from(ledgers)
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.name, name)));
    if (!row) throw new Error(`No ledger ${name}`);
    return row;
  };

  it("refuses a re-run that would revert an edited ledger, keeping the edit", async () => {
    const meals = await ledgerNamed("Meals");
    await db.update(ledgers).set({ name: "Team meals" }).where(eq(ledgers.id, meals.id));
    const before = await tableCounts(db, companyId);
    await expect(rerun()).rejects.toMatchObject({ name: "ImportError", code: "WORKING_REIMPORT_WOULD_CHANGE" });
    expect((await ledgerNamed("Team meals")).id).toBe(meals.id);
    expect(await tableCounts(db, companyId)).toEqual(before);
    await db.update(ledgers).set({ name: "Meals" }).where(eq(ledgers.id, meals.id));
  });

  it("refuses a re-run that would revert a re-typed open-period ledger", async () => {
    const software = await ledgerNamed("Software and Subscriptions");
    await db.update(ledgers).set({ subType: "otherExpenses" }).where(eq(ledgers.id, software.id));
    await expect(rerun()).rejects.toMatchObject({ code: "WORKING_REIMPORT_WOULD_CHANGE" });
    expect((await ledgerNamed("Software and Subscriptions")).subType).toBe("otherExpenses");
    await db.update(ledgers).set({ subType: software.subType }).where(eq(ledgers.id, software.id));
  });

  it("refuses a later export that would add a 2026 entry", async () => {
    const before = await tableCounts(db, companyId);
    await withFixtureCopy(addOpen2026Entry, async (dir) => {
      await expect(rerun(dir)).rejects.toMatchObject({ code: "WORKING_REIMPORT_WOULD_CHANGE" });
    });
    expect(await tableCounts(db, companyId)).toEqual(before);
  });

  it("an identical re-run is a no-op: no rows, no audit rows", async () => {
    const before = await tableCounts(db, companyId);
    expect(await rerun()).toMatchObject({ entries: 0, ledgers: 0, skippedExisting: 9 });
    expect(await tableCounts(db, companyId)).toEqual(before);
  });
});

/** Moves E3 (Meals) to Software and Subscriptions, and drops E8 and its now-unused ledger 59900. */
async function recategorizeAndRemove(dir: string): Promise<void> {
  const data = await readMercuryExport(dir);
  const idOf = (code: string) => data.ledgers.find((l) => l.sortCode === code)?.id ?? "";
  const july = join(dir, "journal-entries/2025-07.jsonl");
  const e3 = await readFile(july, "utf8");
  if (!e3.includes(idOf("55500"))) throw new Error("fixture changed: E3 not on Meals");
  await writeFile(july, e3.replaceAll(idOf("55500"), idOf("54020")));
  const feb = join(dir, "journal-entries/2026-02.jsonl");
  const kept = (await readFile(feb, "utf8")).split("\n").filter((l) => l && !l.includes('"description":"E8'));
  if (kept.length !== 1) throw new Error("fixture changed: expected E7 and E8 in February");
  await writeFile(feb, `${kept.join("\n")}\n`);
  const ledgerFile = join(dir, "ledgers.json");
  const list = JSON.parse(await readFile(ledgerFile, "utf8")) as { sortCode: string }[];
  await writeFile(ledgerFile, JSON.stringify(list.filter((l) => l.sortCode !== "59900")));
}

describe("refreshing the mirror", () => {
  it("replaces the stored mirror so it matches the new export exactly", async () => {
    const db = await newTestDb();
    try {
      const { companyId: mirror } = await importInto(db, "mirror");
      await withFixtureCopy(recategorizeAndRemove, async (dir) => {
        const refreshed = await importMercuryExport(db, {
          exportDir: dir,
          companyId: mirror,
          mode: "mirror",
          actor: "t",
        });
        expect(refreshed).toMatchObject({ replacedExisting: true, entries: 8, skippedExisting: 0 });
        const { companyId: fresh } = await importInto(db, "mirror", dir);
        expect(await booksSnapshot(db, mirror)).toBe(await booksSnapshot(db, fresh));
        const { audit_log: _refreshedAudit, ...refreshedCounts } = await tableCounts(db, mirror);
        const { audit_log: _freshAudit, ...freshCounts } = await tableCounts(db, fresh);
        expect(refreshedCounts).toEqual(freshCounts);
        const codes = await db.select({ code: ledgers.sortCode }).from(ledgers).where(eq(ledgers.companyId, mirror));
        expect(codes.map((r) => r.code)).not.toContain("59900");
        const e3 = entry(await entriesByLabel(db, mirror), "E3");
        const lines = await db.execute<{ code: string }>(sql`
          select lg.sort_code as code from journal_lines l join ledgers lg on lg.id = l.ledger_id
          where l.journal_entry_id = ${e3.id} order by l.amount_cents desc`);
        expect(lines.rows.map((r) => r.code)).toEqual(["54020", "2101"]);
      });
    } finally {
      await db.$client.close();
    }
  });
});

describe("payment applications", () => {
  it("falls back to the line's own paymentApplications when lineEntryId is absent", async () => {
    const db = await newTestDb();
    try {
      const strip = async (dir: string) => {
        const file = join(dir, "invoices.json");
        const list = JSON.parse(await readFile(file, "utf8")) as { paymentApplications: Record<string, unknown>[] }[];
        for (const inv of list) for (const app of inv.paymentApplications) delete app.lineEntryId;
        await writeFile(file, JSON.stringify(list));
      };
      await withFixtureCopy(strip, async (dir) => {
        const { companyId, summary } = await importInto(db, "mirror", dir);
        expect(summary.skipped.paymentApplications).toBe(0);
        const rows = await db.execute<{ label: string; ledger: string }>(sql`
          select e.description as label, lg.name as ledger from payment_applications p
          join journal_lines l on l.id = p.journal_line_id
          join journal_entries e on e.id = l.journal_entry_id
          join ledgers lg on lg.id = l.ledger_id
          where p.company_id = ${companyId}`);
        expect(rows.rows).toHaveLength(1);
        expect(rows.rows[0]?.ledger).toBe("Checking");
        expect(rows.rows[0]?.label.startsWith("E2 ")).toBe(true);
      });
    } finally {
      await db.$client.close();
    }
  });
});

describe("payment applications in the real export's shape", () => {
  /** Real exports: invoice applications carry no `id`; line applications name it `paymentApplicationId`. */
  const realShape = (opts: { dropInvoiceAppId: boolean; dropLineEntryId: boolean }) => async (dir: string) => {
    const file = join(dir, "invoices.json");
    const list = JSON.parse(await readFile(file, "utf8")) as { paymentApplications: Record<string, unknown>[] }[];
    for (const inv of list) {
      for (const app of inv.paymentApplications) {
        if (opts.dropInvoiceAppId) delete app.id;
        if (opts.dropLineEntryId) delete app.lineEntryId;
      }
    }
    await writeFile(file, JSON.stringify(list));
    const rel = "journal-entries/2025-06.jsonl";
    const text = await readFile(join(dir, rel), "utf8");
    if (!text.includes('"paymentApplications":[{"id":')) throw new Error("fixture changed: no line application");
    const renamed = text.replaceAll('"paymentApplications":[{"id":', '"paymentApplications":[{"paymentApplicationId":');
    await writeFile(join(dir, rel), renamed);
  };

  async function appliedLedgers(db: BooksDb, companyId: string) {
    const rows = await db.execute<{ ledger: string }>(sql`
      select lg.name as ledger from payment_applications p
      join journal_lines l on l.id = p.journal_line_id
      join ledgers lg on lg.id = l.ledger_id
      where p.company_id = ${companyId}`);
    return rows.rows.map((r) => r.ledger);
  }

  it("imports invoice applications without an id, linked by lineEntryId", async () => {
    const db = await newTestDb();
    try {
      await withFixtureCopy(realShape({ dropInvoiceAppId: true, dropLineEntryId: false }), async (dir) => {
        const { companyId, summary } = await importInto(db, "mirror", dir);
        expect(summary.skipped.paymentApplications).toBe(0);
        expect(await appliedLedgers(db, companyId)).toEqual(["Checking"]);
      });
    } finally {
      await db.$client.close();
    }
  });

  it("falls back to the line's paymentApplicationId when lineEntryId is absent", async () => {
    const db = await newTestDb();
    try {
      await withFixtureCopy(realShape({ dropInvoiceAppId: false, dropLineEntryId: true }), async (dir) => {
        const { companyId, summary } = await importInto(db, "mirror", dir);
        expect(summary.skipped.paymentApplications).toBe(0);
        expect(await appliedLedgers(db, companyId)).toEqual(["Checking"]);
      });
    } finally {
      await db.$client.close();
    }
  });
});

describe("line tags", () => {
  it("links line tags to imported tags", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mercury-export-"));
    const db = await newTestDb();
    try {
      await cp(FIXTURE, dir, { recursive: true });
      const groups = JSON.parse(await readFile(join(dir, "tag-groups.json"), "utf8")) as { id: string }[];
      const tag = {
        id: "tag-ops",
        name: "Operations",
        tagGroupId: groups[0]?.id,
        tagGroupName: "Department",
        enabled: true,
      };
      await writeFile(join(dir, "tags.json"), JSON.stringify([tag]));
      const file = join(dir, "journal-entries/2025-07.jsonl");
      const e3 = JSON.parse((await readFile(file, "utf8")).trim()) as {
        lineEntries: { debitCredit: string; tags: unknown[] }[];
      };
      for (const l of e3.lineEntries) if (l.debitCredit === "debit") l.tags = [tag, { id: "tag-not-exported" }];
      await writeFile(file, `${JSON.stringify(e3)}\n`);

      const { companyId, summary } = await importInto(db, "mirror", dir);
      expect(summary.skipped).toEqual({ paymentApplications: 0, lineTags: 1, invoiceLines: 0, unlinkedBankLines: 0 });
      const rows = await db.select().from(lineTags).where(eq(lineTags.companyId, companyId));
      expect(rows).toHaveLength(1);
      const apps = await db.select().from(paymentApplications).where(eq(paymentApplications.companyId, companyId));
      expect(apps).toHaveLength(1);
    } finally {
      await db.$client.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("real-format timestamps", () => {
  it("accepts microsecond timestamps and buckets them by UTC date", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mercury-export-"));
    const db = await newTestDb();
    try {
      await cp(FIXTURE, dir, { recursive: true });
      const micro = "2026-02-10T12:00:00.534588Z";
      const data = await readMercuryExport(FIXTURE);
      const checkingTx = data.transactions.find((t) => t.datetime === "2026-02-10T12:00:00Z");
      if (!checkingTx) throw new Error("E8 transaction missing");
      for (const rel of ["journal-entries/2026-02.jsonl", `transactions/${checkingTx.sourceAccountId}/2026.jsonl`]) {
        const text = await readFile(join(dir, rel), "utf8");
        await writeFile(join(dir, rel), text.replaceAll("2026-02-10T12:00:00Z", micro));
      }
      expect((await readMercuryExport(dir)).journalEntries.find((e) => e.datetime === micro)).toBeDefined();

      const { companyId, summary } = await importInto(db, "mirror", dir);
      expect(summary.entries).toBe(9);
      const e8 = entry(await entriesByLabel(db, companyId), "E8");
      expect(e8.entryDate).toBe("2026-02-10");
      expect(e8.entryAt?.toISOString()).toBe("2026-02-10T12:00:00.534Z");
    } finally {
      await db.$client.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("seeded earnings ledgers and imports", () => {
  it("earnings ledgers are never duplicated", async () => {
    const db = await newTestDb();
    const mirror = await importInto(db, "mirror");
    const working = await importInto(db, "working");
    for (const { companyId } of [mirror, working]) {
      const rows = await db.select().from(ledgers).where(eq(ledgers.companyId, companyId));
      for (const [code, purpose] of [
        ["80200", "retainedEarnings"],
        ["80300", "currentYearEarnings"],
      ] as const) {
        expect(rows.filter((r) => r.sortCode === code)).toHaveLength(1);
        const holders = rows.filter((r) => r.requiredPurpose === purpose);
        expect(holders).toHaveLength(1);
        expect(holders[0]?.extBooksId).not.toBeNull();
      }
      await expect(balanceSheet(db, companyId, Q1)).resolves.toBeDefined();
    }
    await db.$client.close();
  });

  it("adopts a seeded earnings ledger whose sort code differs from Mercury's", async () => {
    const db = await newTestDb();
    const { id: companyId } = await createCompany(db, { name: "X", booksStartDate: "2025-01-01", kind: "mirror" });
    await db
      .update(ledgers)
      .set({ sortCode: "89999" })
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, "80200")));
    await importMercuryExport(db, { exportDir: FIXTURE, companyId, mode: "mirror", actor: "test" });
    const mercury = (await readMercuryExport(FIXTURE)).ledgers.find(
      (l) => l.requiredLedgerPurpose === "retainedEarnings",
    );
    if (!mercury) throw new Error("fixture has no retainedEarnings ledger");
    const rows = await db.select().from(ledgers).where(eq(ledgers.companyId, companyId));
    const holders = rows.filter((r) => r.requiredPurpose === "retainedEarnings");
    expect(holders).toHaveLength(1);
    expect(holders[0]).toMatchObject({ extBooksId: mercury.id, name: mercury.name, sortCode: mercury.sortCode });
    expect(rows.filter((r) => r.sortCode === "89999")).toHaveLength(0);
    expect(rows).toHaveLength(15);
    await db.$client.close();
  });

  it("listCompanies returns both companies after both imports", async () => {
    const db = await newTestDb();
    await importInto(db, "mirror");
    await importInto(db, "working");
    const list = await listCompanies(db);
    expect(list.map((c) => [c.name, c.kind])).toEqual([
      ["Mini working", "working"],
      ["Mini mirror", "mirror"],
    ]);
    expect(list.map((c) => c.closeDate)).toEqual(["2025-12-31", "2026-03-31"]);
    await db.$client.close();
  });
});
