import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import {
  bankMatch,
  createCompany,
  dashboardMetrics,
  getCloseDate,
  importMercuryExport,
  listReconciliationAccounts,
  setTypedStatementBalance,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));
const FEB = { from: "2026-02-01", to: "2026-02-28" };

describe("dashboardMetrics (mini fixture, February 2026)", () => {
  let db: BooksDb;
  let companyId: string;
  beforeAll(async () => {
    db = await newTestDb();
    ({ id: companyId } = await createCompany(db, {
      name: "Mini working",
      booksStartDate: "2025-01-01",
      kind: "working",
    }));
    await importMercuryExport(db, { exportDir: FIXTURE, companyId, mode: "working", actor: "test" });
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  it("computes cash figures", async () => {
    const d = await dashboardMetrics(db, companyId, FEB);
    expect(d.period).toEqual(FEB);
    expect(d.prior).toEqual({ from: "2026-01-04", to: "2026-01-31" });
    expect(d.cash.netCents).toBe(-15750n);
    expect(d.cash.inCents).toBe(0n);
    expect(d.cash.outCents).toBe(15750n);
    expect(d.cash.endingCents).toBe(94250n);
    expect(d.cash.monthlyBuildCents).toBe(-15750n);
    expect(d.cash.coverageMonths).toBe(6.0);
    expect(d.cash.netChangePct).toBeNull();
    expect(d.cash.byAccount.map((a) => [a.name, a.balanceCents])).toEqual([["Checking", 94250n]]);
  });

  it("compare sameDays: the month in progress against the same days of the month before", async () => {
    const d = await dashboardMetrics(db, companyId, FEB, "2026-02-20", { compare: "sameDays" });
    expect(d.period).toEqual({ from: "2026-02-01", to: "2026-02-20" });
    expect(d.prior).toEqual({ from: "2026-01-01", to: "2026-01-20" });
  });

  it("compare sameDays: a finished month against the whole month before; no option keeps equal length", async () => {
    const done = await dashboardMetrics(db, companyId, FEB, "2026-03-05", { compare: "sameDays" });
    expect(done.period).toEqual(FEB);
    expect(done.prior).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    const plain = await dashboardMetrics(db, companyId, FEB, "2026-02-20");
    expect(plain.period).toEqual(FEB);
    expect(plain.prior).toEqual({ from: "2026-01-04", to: "2026-01-31" });
  });

  it("compare sameDays: a day the month before lacks lands on its last day", async () => {
    const mar = { from: "2026-03-01", to: "2026-03-31" };
    const d = await dashboardMetrics(db, companyId, mar, "2026-03-30", { compare: "sameDays" });
    expect(d.period).toEqual({ from: "2026-03-01", to: "2026-03-30" });
    expect(d.prior).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("computes expenses and revenue", async () => {
    const d = await dashboardMetrics(db, companyId, FEB);
    expect(d.expenses.totalCents).toBe(750n);
    expect(d.expenses.changePct).toBe(-62.5);
    expect(d.expenses.byLedger.map((l) => [l.name, l.cents, l.sharePct])).toEqual([
      ["Uncategorized Cash Outflow", 750n, 100],
    ]);
    expect(d.revenue.totalCents).toBe(0n);
    expect(d.revenue.changePct).toBeNull();
    expect(d.revenue.byLedger).toEqual([]);
    expect(d.expenses.netMarginPct).toBeNull();
    expect(d.expenses.expenseRatioPct).toBeNull();
  });

  it("counts attention items", async () => {
    const d = await dashboardMetrics(db, companyId, FEB);
    expect(d.attention.unreviewed).toBe(2);
    expect(typeof d.attention.openTasks).toBe("number");
    expect(d.attention.uncategorizedCents).toBe(750n);
  });

  it("attention splits doesn't match from no statement", async () => {
    // Through the end of the month before "today", and only after the close date (2025-12-31 in the fixture).
    expect(await getCloseDate(db, companyId)).toBe("2025-12-31");
    const window = { after: "2025-12-31", through: "2026-02-28" };
    const before = await bankMatch(db, companyId, window);
    expect(before.noStatement).toBeGreaterThan(0);
    const march = await dashboardMetrics(db, companyId, FEB, "2026-03-15");
    expect(march.attention).toMatchObject({ bankMismatch: before.mismatched, noStatement: before.noStatement });
    // A typed balance the books don't match is a mismatch; the month it covers stops being "no statement".
    const account = (await listReconciliationAccounts(db, companyId, "2026-03-15")).find((a) => a.noStatementOpen > 0);
    if (!account) throw new Error("the fixture has no account with a month lacking a statement");
    const at = { sourceAccountId: account.sourceAccountId, endDate: "2026-02-28" };
    await setTypedStatementBalance(db, companyId, { ...at, endingCents: 123_456_789n }, "t");
    try {
      const after = (await dashboardMetrics(db, companyId, FEB, "2026-03-15")).attention;
      const match = await bankMatch(db, companyId, window);
      // Home shows bankMatch's counts: distinct calendar months, so February now doesn't match.
      expect(after).toMatchObject({ bankMismatch: match.mismatched, noStatement: match.noStatement });
      expect(after.bankMismatch).toBe(1);
      const moved = match.accounts.find((a) => a.sourceAccountId === account.sourceAccountId);
      expect(moved?.mismatchedEnds).toEqual(["2026-02-28"]);
      expect(moved?.noStatementEnds).not.toContain("2026-02-28");
    } finally {
      await setTypedStatementBalance(db, companyId, { ...at, endingCents: null }, "t");
    }
    // In January nothing after the close date has ended yet.
    expect((await dashboardMetrics(db, companyId, FEB, "2026-01-15")).attention).toMatchObject({
      bankMismatch: 0,
      noStatement: 0,
    });
  });

  it("builds Monday-based weekly series covering every overlapping week", async () => {
    const d = await dashboardMetrics(db, companyId, FEB);
    expect(d.cash.weekly.map((w) => w.weekStart)).toEqual([
      "2026-01-26",
      "2026-02-02",
      "2026-02-09",
      "2026-02-16",
      "2026-02-23",
    ]);
    expect(d.cash.weekly.map((w) => w.netCents)).toEqual([-15000n, 0n, -750n, 0n, 0n]);
    expect(d.cash.weekly.map((w) => w.outCents)).toEqual([15000n, 0n, 750n, 0n, 0n]);
    expect(d.revenue.weekly).toHaveLength(5);
    expect(d.revenue.weekly.every((w) => w.cents === 0n)).toBe(true);
  });

  it("computes revenue, margin and growth in a revenue period", async () => {
    const d = await dashboardMetrics(db, companyId, { from: "2025-06-01", to: "2025-06-30" });
    expect(d.revenue.totalCents).toBe(50000n);
    expect(d.revenue.byLedger[0]?.sharePct).toBe(100);
    expect(d.expenses.netMarginPct).toBe(100);
    expect(d.expenses.expenseRatioPct).toBe(0);
    expect(d.cash.inCents).toBe(50000n);
    expect(d.cash.coverageMonths).toBeNull();
  });

  it("divides by months = round(days / 30.4375), not calendar months touched", async () => {
    const mid = await dashboardMetrics(db, companyId, { from: "2026-02-15", to: "2026-03-15" });
    expect(mid.cash.netCents).toBe(25000n);
    expect(mid.cash.monthlyBuildCents).toBe(25000n);
    const quarter = await dashboardMetrics(db, companyId, { from: "2026-01-01", to: "2026-03-31" });
    expect(quarter.cash.netCents).toBe(9250n);
    expect(quarter.cash.monthlyBuildCents).toBe(3083n);
  });
});
