import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import {
  auditLog,
  companies,
  estimatedTaxAmounts,
  journalEntries,
  journalLines,
  ledgers,
  reconciliations,
  taxMoneySettings,
} from "../src/db/schema.ts";
import {
  closeBooks,
  createCompany,
  createDemoBusiness,
  createFileStore,
  createSourceAccount,
  DEMO_COMPANY_TABLES,
  DemoError,
  dashboardMetrics,
  type FileStore,
  getBusinessProfile,
  importMercuryExport,
  listCompanies,
  listReceipts,
  listRules,
  listSourceAccounts,
  markReconciled,
  resetDemo,
  setTypedStatementBalance,
  trialBalance,
  updateTaxMoneySettings,
} from "../src/index.ts";
import { addDays } from "../src/reports/periods.ts";
import { addMonths } from "../src/synth/ledger.ts";
import { booksSnapshot, MINI_EXPORT, newTestDb } from "./helpers.ts";

const TODAY = "2026-11-23";
// One demo build over the network to a real server takes ~155s from a laptop, and one test builds two.
const SLOW = process.env.BOOKS_TEST_DATABASE_URL_DIRECT ? 600_000 : 180_000;

interface Fixture {
  db: BooksDb;
  store: FileStore;
  dir: string;
}

async function fixture(): Promise<Fixture> {
  const db = await newTestDb();
  const dir = await mkdtemp(join(tmpdir(), "books-demo-files-"));
  return { db, store: createFileStore(dir, db), dir };
}

async function dispose(f: Fixture): Promise<void> {
  await closeDatabase(f.db);
  await rm(f.dir, { recursive: true, force: true });
}

const auditCount = (db: BooksDb, companyId: string) => db.$count(auditLog, eq(auditLog.companyId, companyId));

async function ledgerBalance(db: BooksDb, companyId: string, code: string): Promise<bigint> {
  const [row] = await db
    .select({ total: sql<string | null>`sum(${journalLines.amountCents})` })
    .from(journalLines)
    .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, code)));
  return BigInt(row?.total ?? "0");
}

/** The demo without ids or timestamps: every line (date, text, ledger code, amount, review) and each receipt. */
async function projection(db: BooksDb, companyId: string): Promise<string> {
  const lines = await db
    .select({
      date: journalEntries.entryDate,
      description: journalEntries.description,
      review: journalEntries.reviewStatus,
      code: ledgers.sortCode,
      cents: journalLines.amountCents,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
    .where(eq(journalEntries.companyId, companyId));
  const receipts = (await listReceipts(db, companyId, {})).map((r) => [r.merchant, r.date, r.totalCents, r.status]);
  const text = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x));
  return text([lines.map(text).sort(), receipts.map(text).sort()]);
}

describe("demo business", () => {
  let f: Fixture;
  let workingId: string;
  let demoId: string;
  let before: { snapshot: string; audits: number };

  beforeAll(async () => {
    f = await fixture();
    const mode = "working" as const;
    ({ id: workingId } = await createCompany(f.db, {
      name: "Working books",
      booksStartDate: "2025-01-01",
      mercuryRole: mode,
    }));
    await importMercuryExport(f.db, { exportDir: MINI_EXPORT, companyId: workingId, mode, actor: "test" });
    before = { snapshot: await booksSnapshot(f.db, workingId), audits: await auditCount(f.db, workingId) };
    ({ companyId: demoId } = await createDemoBusiness(f.db, f.store, { today: TODAY }, "demo-test"));
  }, SLOW);
  afterAll(() => dispose(f));

  it("demo business is complete and balanced", async () => {
    const [demo] = (await listCompanies(f.db)).filter((c) => c.id === demoId);
    expect(demo).toMatchObject({ name: "Riverbend Studio (Demo)", isDemo: true, booksStartDate: "2026-07-01" });
    expect(demo?.onboardedAt).not.toBeNull();
    const profile = await getBusinessProfile(f.db, demoId);
    expect(profile).toMatchObject({
      legalStructure: "corporation",
      taxClassification: "s_corp_1120s",
      ein: "00-0000000",
    });

    const accounts = await listSourceAccounts(f.db, demoId);
    expect(accounts.map((a) => [a.name, a.institution, a.last4]).sort()).toEqual([
      ["Everyday Checking", "Ledgerline Bank", "1111"],
      ["Summit Rewards Card", "Summit Rewards", "2222"],
    ]);
    const months = await f.db
      .selectDistinct({ m: sql<string>`to_char(${journalEntries.entryDate}, 'YYYY-MM')` })
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, demoId), isNotNull(journalEntries.importBatchId)));
    expect(months.map((r) => r.m).sort()).toEqual(["2026-07", "2026-08", "2026-09", "2026-10"]);

    const tb = await trialBalance(f.db, demoId, { asOf: TODAY });
    expect(tb.totalDebits).toBe(tb.totalCredits);
    expect(await ledgerBalance(f.db, demoId, "19300")).toBe(0n);

    const rules = await listRules(f.db, demoId);
    expect(rules.map((r) => r.ledgerName).sort()).toEqual([
      "Meals",
      "Office Supplies",
      "Services Revenue",
      "Services Revenue",
      "Services Revenue",
      "Software and Subscriptions",
    ]);
    for (const r of rules) expect(r.hitCount).toBeGreaterThan(0);

    const receipts = await listReceipts(f.db, demoId, {});
    expect(receipts.filter((r) => r.status === "matched")).toHaveLength(4);
    expect(receipts.filter((r) => r.status === "needsReview")).toHaveLength(2);
    expect(receipts.filter((r) => r.mediaType === "image/png")).toHaveLength(4);
    expect(receipts.filter((r) => r.mediaType === "application/pdf")).toHaveLength(2);
    for (const r of receipts) expect(r.extractedBy).toBe("user");

    const review = (status: "reviewed" | "unreviewed", op: "<" | ">=") =>
      f.db.$count(
        journalEntries,
        and(
          eq(journalEntries.companyId, demoId),
          isNotNull(journalEntries.importBatchId),
          eq(journalEntries.reviewStatus, status),
          sql`${journalEntries.entryDate} ${sql.raw(op)} '2026-10-01'`,
        ),
      );
    expect(await review("unreviewed", ">=")).toBeGreaterThan(0);
    expect(await review("unreviewed", "<")).toBe(0);
    expect(await review("reviewed", "<")).toBeGreaterThan(0);
  });

  it("every write is audited by the actor", async () => {
    const actors = await f.db
      .selectDistinct({ actor: auditLog.actor })
      .from(auditLog)
      .where(eq(auditLog.companyId, demoId));
    expect(actors.map((a) => a.actor)).toEqual(["demo-test"]);
  });

  it("demo never touches other companies", async () => {
    expect(await booksSnapshot(f.db, workingId)).toBe(before.snapshot);
    expect(await auditCount(f.db, workingId)).toBe(before.audits);
  });

  it("a second demo is refused with DEMO_EXISTS, naming the one there is", async () => {
    const second = createDemoBusiness(f.db, f.store, { today: TODAY }, "demo-test");
    await expect(second).rejects.toMatchObject({ code: "DEMO_EXISTS", companyId: demoId });
    await expect(second).rejects.toBeInstanceOf(DemoError);
  });

  it("reset is refused for real businesses (NOT_A_DEMO)", async () => {
    await expect(resetDemo(f.db, workingId)).rejects.toMatchObject({ code: "NOT_A_DEMO" });
    expect(await booksSnapshot(f.db, workingId)).toBe(before.snapshot);
  });

  it("reset deletes only the demo's rows, even with a closed period in the demo", async () => {
    await closeBooks(f.db, demoId, "2026-08-31", "demo-test");
    // F13: seeded tax-money rows (the settings row points at a demo account) must go before source_accounts.
    const bank = (await listSourceAccounts(f.db, demoId)).find((a) => a.accountClass === "bank" && !a.archived);
    await updateTaxMoneySettings(
      f.db,
      demoId,
      { taxYear: 2026, taxAccountId: bank?.id ?? null, amounts: [{ installment: 4, amountCents: 420_000n }] },
      "demo-test",
    );
    expect(await f.db.$count(taxMoneySettings, eq(taxMoneySettings.companyId, demoId))).toBe(1);
    expect(await f.db.$count(estimatedTaxAmounts, eq(estimatedTaxAmounts.companyId, demoId))).toBe(1);
    const tables = await companyTables(f.db);
    await resetDemo(f.db, demoId);
    for (const table of tables) {
      const left = await f.db.execute(
        sql`select count(*)::int as n from ${sql.identifier(table)} where company_id = ${demoId}`,
      );
      expect([table, left.rows[0]]).toEqual([table, { n: 0 }]);
    }
    expect(await f.db.$count(companies, eq(companies.id, demoId))).toBe(0);
    expect(await booksSnapshot(f.db, workingId)).toBe(before.snapshot);
    expect(await auditCount(f.db, workingId)).toBe(before.audits);
  });
});

/** Every table with a `company_id` column, from the database itself. */
async function companyTables(db: BooksDb): Promise<string[]> {
  const result = await db.execute(
    sql`select table_name from information_schema.columns where column_name = 'company_id' and table_schema = 'public'`,
  );
  return (result.rows as { table_name: string }[]).map((r) => r.table_name).sort();
}

describe("demo reset coverage", () => {
  it("the reset list names every table with a company_id column", async () => {
    const db = await newTestDb();
    try {
      const listed = [...DEMO_COMPANY_TABLES].sort();
      expect(listed).toEqual(await companyTables(db));
    } finally {
      await closeDatabase(db);
    }
  });
});

describe("demo reset with reconciliations", () => {
  it("a demo reset deletes reconciliations", async () => {
    const db = await newTestDb();
    try {
      const demo = { name: "Demo", booksStartDate: "2026-01-01", chart: "starter", isDemo: true } as const;
      const { id } = await createCompany(db, demo);
      const account = await createSourceAccount(db, id, { name: "Checking", kind: "checking" }, "demo-test");
      const at = { sourceAccountId: account.id, endDate: "2026-06-30" };
      await setTypedStatementBalance(db, id, { ...at, endingCents: 0n }, "demo-test");
      await markReconciled(db, id, at, "demo-test");
      expect(await db.$count(reconciliations, eq(reconciliations.companyId, id))).toBe(1);
      await resetDemo(db, id);
      expect(await db.$count(reconciliations, eq(reconciliations.companyId, id))).toBe(0);
      expect(await db.$count(companies, eq(companies.id, id))).toBe(0);
    } finally {
      await closeDatabase(db);
    }
  });
});

describe("demo determinism", () => {
  it(
    "the demo is deterministic for a given today",
    async () => {
      const [a, b] = [await fixture(), await fixture()];
      try {
        const one = await createDemoBusiness(a.db, a.store, { today: TODAY }, "demo-test");
        const two = await createDemoBusiness(b.db, b.store, { today: TODAY }, "demo-test");
        expect(await projection(a.db, one.companyId)).toBe(await projection(b.db, two.companyId));
      } finally {
        await Promise.all([dispose(a), dispose(b)]);
      }
    },
    SLOW,
  );
});

describe("the demo's Home month (final review C I4)", () => {
  /** Home opens on last month: the month before `today`'s. */
  const lastMonth = (today: string) => {
    const from = addMonths(`${today.slice(0, 7)}-01`, -1);
    return { from, to: addDays(addMonths(from, 1), -1) };
  };

  it.each(["2026-11-23", "2027-01-15"])(
    "built on %s, it earns more than it spends, with a modest uncategorized backlog left to review",
    async (today) => {
      const f = await fixture();
      try {
        const { companyId } = await createDemoBusiness(f.db, f.store, { today }, "demo-test");
        const home = await dashboardMetrics(f.db, companyId, lastMonth(today));
        expect(home.revenue.totalCents).toBeGreaterThan(0n);
        expect(home.expenses.netMarginPct).toBeGreaterThan(0);
        const uncategorized = home.attention.uncategorizedCents;
        const backlog = uncategorized < 0n ? -uncategorized : uncategorized;
        expect(backlog).toBeGreaterThan(0n);
        expect(backlog).toBeLessThan(home.revenue.totalCents / 5n);
      } finally {
        await dispose(f);
      }
    },
    SLOW,
  );
});
