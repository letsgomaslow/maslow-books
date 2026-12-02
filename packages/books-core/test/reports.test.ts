import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { ledgers } from "../src/db/schema.ts";
import {
  balanceSheet,
  buildPeriods,
  type CashBalanceRow,
  type CashFlowLedgerRow,
  cashFlowAnalysis,
  incomeStatement,
  postEntry,
  type ReportRow,
  trialBalance,
  upsertLedgers,
} from "../src/index.ts";
import { newTestDb, seedBasicCompany, seedMiniCompany } from "./helpers.ts";

const Q1 = { startDate: "2026-01-01", endDate: "2026-03-31", period: "monthly" } as const;

let db: BooksDb;
let companyId: string;
beforeAll(async () => {
  db = await newTestDb();
  ({ companyId } = await seedMiniCompany(db));
});
afterAll(async () => {
  await closeDatabase(db);
});

type Named<T> = { name: string; children: T[] };
/** Depth-first search by name (a row before its descendants). */
function findOrNull<T extends Named<T>>(rows: T[], name: string): T | null {
  for (const row of rows) {
    if (row.name === name) return row;
    const hit = findOrNull(row.children, name);
    if (hit) return hit;
  }
  return null;
}
function find<T extends Named<T>>(rows: T[], name: string): T {
  const row = findOrNull(rows, name);
  if (!row) throw new Error(`Row "${name}" not found`);
  return row;
}
const top = (rows: ReportRow[], name: string): ReportRow => {
  const row = rows.find((r) => r.name === name);
  if (!row) throw new Error(`Top-level row "${name}" not found`);
  return row;
};

describe("buildPeriods", () => {
  it("builds monthly columns with a partial current month", () => {
    const cols = buildPeriods("2026-01-01", "2026-11-21", "monthly", "2026-11-21");
    expect(cols).toHaveLength(11);
    expect(cols[0]).toEqual({ label: "2026-01", startDate: "2026-01-01", endDate: "2026-01-31", isPartial: false });
    expect(cols[10]).toMatchObject({ label: "2026-11", endDate: "2026-11-21", isPartial: true });
  });

  it("labels quarters and years", () => {
    expect(buildPeriods("2026-01-01", "2026-06-30", "quarterly").map((c) => c.label)).toEqual(["2026-Q1", "2026-Q2"]);
    expect(buildPeriods("2025-01-01", "2026-12-31", "yearly").map((c) => [c.label, c.endDate])).toEqual([
      ["2025", "2025-12-31"],
      ["2026", "2026-12-31"],
    ]);
    expect(buildPeriods("2026-01-01", "2026-03-31", "total")).toHaveLength(1);
  });
});

describe("balanceSheet", () => {
  it("reports cumulative balances on each ledger's natural side", async () => {
    const { rows } = await balanceSheet(db, companyId, Q1);
    expect(find(rows, "Checking").amounts).toEqual([110000n, 94250n, 119250n]);
    expect(find(rows, "Transfers Between Accounts").rowKind).toBe("summary");
    expect(find(find(rows, "Transfers Between Accounts").children, "Transfers Between Accounts").amounts).toEqual([
      0n,
      15000n,
      15000n,
    ]);
    expect(find(rows, "Card").amounts).toEqual([6025n, 6025n, 6025n]);
    expect(find(rows, "Credit Cards Payable").amounts).toEqual([-30000n, -30000n, -30000n]);
    expect(find(rows, "Credit Cards Payable").totalAmounts).toEqual([-23975n, -23975n, -23975n]);
    expect(find(rows, "Short Term Debt").amounts).toEqual([-10000n, -10000n, -10000n]);
  });

  it("computes retained earnings and current year earnings", async () => {
    const { rows, retainedEarnings } = await balanceSheet(db, companyId, Q1);
    expect(find(rows, "Owner Contributions").amounts).toEqual([0n, 0n, 25000n]);
    const reSummary = find(top(rows, "Equity").children, "Retained Earnings");
    expect(find(reSummary.children, "Retained Earnings").amounts).toEqual([45975n, 45975n, 45975n]);
    expect(find(rows, "Current Year Earnings").amounts).toEqual([-2000n, -2750n, -2750n]);
    expect(retainedEarnings.calculatedRetainedEarnings).toEqual([45975n, 45975n, 45975n]);
    expect(retainedEarnings.calculatedCurrentYearEarnings).toEqual([-2000n, -2750n, -2750n]);
  });

  it("has Mercury's top-level structure and balances", async () => {
    const { rows, columns } = await balanceSheet(db, companyId, Q1);
    expect(columns.map((c) => c.label)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(rows.map((r) => r.name)).toEqual(["Asset", "Liability", "Equity"]);
    expect(top(rows, "Asset").children.map((r) => r.name)).toEqual([
      "Current Assets",
      "Non-Current Assets",
      "Transfers Between Accounts",
    ]);
    expect(top(rows, "Liability").children.map((r) => r.name)).toEqual([
      "Current Liabilities",
      "Non-Current Liabilities",
    ]);
    expect(top(rows, "Equity").children.map((r) => r.name)).toEqual(["Equity", "Retained Earnings"]);
    const assets = top(rows, "Asset").totalAmounts;
    const liabilities = top(rows, "Liability").totalAmounts;
    const equity = top(rows, "Equity").totalAmounts;
    expect(assets).toEqual([110000n, 109250n, 134250n]);
    expect(liabilities).toEqual([-33975n, -33975n, -33975n]);
    expect(equity).toEqual([143975n, 143225n, 168225n]);
    for (const [i, a] of assets.entries()) expect(a).toBe((liabilities[i] ?? 0n) + (equity[i] ?? 0n));
  });

  it("buckets by UTC date: E9 at 2026-03-01T02:00Z lands in March", async () => {
    const { rows } = await balanceSheet(db, companyId, Q1);
    const owner = find(rows, "Owner Contributions").amounts;
    expect(owner[1]).toBe(0n);
    expect(owner[2]).toBe(25000n);
  });
});

describe("incomeStatement", () => {
  it("reports per-period activity with parent/child totals", async () => {
    const { rows } = await incomeStatement(db, companyId, Q1);
    expect(find(rows, "Software and Subscriptions").amounts).toEqual([2000n, 0n, 0n]);
    expect(find(rows, "Technology").amounts).toEqual([0n, 0n, 0n]);
    expect(find(rows, "Technology").totalAmounts).toEqual([2000n, 0n, 0n]);
    expect(find(rows, "Uncategorized Cash Outflow").amounts).toEqual([0n, 750n, 0n]);
    expect(top(rows, "Net Profit").amounts).toEqual([-2000n, -750n, 0n]);
    expect(top(rows, "Net Profit").rowKind).toBe("computed");
  });

  it("gives summary rows no own amount (Mercury: amounts all zero, totals in totalAmounts)", async () => {
    const pl = await incomeStatement(db, companyId, Q1);
    expect(top(pl.rows, "Operating Expenses").amounts).toEqual([0n, 0n, 0n]);
    expect(top(pl.rows, "Operating Expenses").totalAmounts).toEqual([2000n, 0n, 0n]);
    expect(top(pl.rows, "Gross Profit").amounts).toEqual(top(pl.rows, "Gross Profit").totalAmounts);
    const bs = await balanceSheet(db, companyId, Q1);
    expect(top(bs.rows, "Asset").amounts).toEqual([0n, 0n, 0n]);
    expect(find(bs.rows, "Current Assets").amounts).toEqual([0n, 0n, 0n]);
    expect(find(bs.rows, "Current Assets").totalAmounts).toEqual([110000n, 94250n, 119250n]);
  });

  it("parent totals include children once", async () => {
    const { rows } = await incomeStatement(db, companyId, Q1);
    expect(top(rows, "Operating Expenses").totalAmounts).toEqual([2000n, 0n, 0n]);
  });

  it("has Mercury's top-level order", async () => {
    const { rows } = await incomeStatement(db, companyId, Q1);
    expect(rows.map((r) => [r.name, r.rowKind])).toEqual([
      ["Operating Revenues", "summary"],
      ["Cost Of Goods Sold", "summary"],
      ["Gross Profit", "computed"],
      ["Operating Expenses", "summary"],
      ["Total Operating Profit", "computed"],
      ["Other Expenses", "summary"],
      ["Other Income", "summary"],
      ["Net Profit", "computed"],
    ]);
  });

  it("nets revenue against expenses for 2025", async () => {
    const { rows } = await incomeStatement(db, companyId, {
      startDate: "2025-01-01",
      endDate: "2025-12-31",
      period: "yearly",
    });
    expect(top(rows, "Operating Revenues").totalAmounts).toEqual([50000n]);
    expect(top(rows, "Gross Profit").amounts).toEqual([50000n]);
    expect(top(rows, "Total Operating Profit").amounts).toEqual([45975n]);
    expect(top(rows, "Net Profit").amounts).toEqual([45975n]);
  });
});

describe("cashFlowAnalysis", () => {
  it("reports starting/ending cash balances and net flows per counter-ledger", async () => {
    const cf = await cashFlowAnalysis(db, companyId, Q1);
    const balance = (rows: CashBalanceRow[], name: string) => find(rows, name);
    expect(balance(cf.startingBalances, "Checking").balances).toEqual([110000n, 110000n, 94250n]);
    expect(balance(cf.endingBalances, "Checking").balances).toEqual([110000n, 94250n, 119250n]);
    expect(balance(cf.endingBalances, "Cash and Cash Equivalents").totalBalances).toEqual([110000n, 94250n, 119250n]);
    const flow = (name: string) => find<CashFlowLedgerRow>(cf.ledgers, name);
    expect(flow("Transfers Between Accounts").netCashFlows).toEqual([0n, -15000n, 0n]);
    expect(flow("Uncategorized Cash Outflow").netCashFlows).toEqual([0n, -750n, 0n]);
    expect(flow("Owner Contributions").netCashFlows).toEqual([0n, 0n, 25000n]);
    expect(findOrNull<CashFlowLedgerRow>(cf.ledgers, "Software and Subscriptions")).toBeNull();
  });

  it("nests counter-ledgers by parent with totals", async () => {
    const cf = await cashFlowAnalysis(db, companyId, {
      startDate: "2025-01-01",
      endDate: "2025-12-31",
      period: "yearly",
    });
    const ccp = find<CashFlowLedgerRow>(cf.ledgers, "Credit Cards Payable");
    expect(ccp.netCashFlows).toEqual([-30000n]);
    expect(ccp.totalNetCashFlows).toEqual([-30000n]);
    expect(find<CashFlowLedgerRow>(cf.ledgers, "Sales Revenue").netCashFlows).toEqual([50000n]);
    expect(findOrNull<CashFlowLedgerRow>(cf.ledgers, "Meals")).toBeNull();
  });

  it("lists a child in place of a parent with no cash flow of its own (as Mercury does)", async () => {
    const own = await newTestDb();
    try {
      const mini = await seedMiniCompany(own);
      await postEntry(
        own,
        mini.companyId,
        {
          date: "2026-05-04",
          description: "Pay card from checking",
          creationSource: "transaction",
          lines: [
            { ledgerId: mini.ledger("2101"), amountCents: 1000n },
            { ledgerId: mini.ledger("1101"), amountCents: -1000n },
          ],
        },
        "test",
      );
      const may = { startDate: "2026-05-01", endDate: "2026-05-31", period: "monthly" } as const;
      const cf = await cashFlowAnalysis(own, mini.companyId, may);
      expect(cf.ledgers.map((r) => [r.name, r.netCashFlows, r.children.length])).toEqual([["Card", [-1000n], 0]]);
    } finally {
      await closeDatabase(own);
    }
  });

  it("leaves opening-balance entries out of net cash flows but in the balances (as Mercury does)", async () => {
    const cf = await cashFlowAnalysis(db, companyId, {
      startDate: "2025-01-01",
      endDate: "2025-01-31",
      period: "monthly",
    });
    expect(find(cf.startingBalances, "Checking").balances).toEqual([0n]);
    expect(find(cf.endingBalances, "Checking").balances).toEqual([100000n]);
    expect(findOrNull<CashFlowLedgerRow>(cf.ledgers, "Opening Balance RE")).toBeNull();
  });
});

describe("trialBalance", () => {
  it("balances as of 2026-03-31", async () => {
    const tb = await trialBalance(db, companyId, { asOf: "2026-03-31" });
    expect(tb.totalDebits).toBe(tb.totalCredits);
    expect(tb.totalDebits).toBeGreaterThan(0n);
    const checking = tb.rows.find((r) => r.name === "Checking");
    expect(checking).toMatchObject({ debitCents: 119250n, creditCents: 0n });
    const card = tb.rows.find((r) => r.name === "Card");
    expect(card).toMatchObject({ debitCents: 0n, creditCents: 6025n });
  });
});

const EARNINGS_PURPOSES = ["retainedEarnings", "currentYearEarnings"];

describe("balanceSheet without the system equity ledgers", () => {
  it("names the missing retained-earnings or current-year-earnings ledger instead of going out of balance", async () => {
    const s = await seedBasicCompany(db, { name: "No RE" });
    // createCompany seeds both earnings ledgers; drop them to model a chart that lacks them.
    await db
      .delete(ledgers)
      .where(and(eq(ledgers.companyId, s.companyId), inArray(ledgers.requiredPurpose, EARNINGS_PURPOSES)));
    await expect(balanceSheet(db, s.companyId, Q1)).rejects.toThrow(/retainedEarnings/);
    await upsertLedgers(db, s.companyId, [
      {
        sortCode: "80200",
        name: "RE",
        type: "equity",
        subType: "retainedEarnings",
        normalSide: "credit",
        requiredPurpose: "retainedEarnings",
      },
    ]);
    await expect(balanceSheet(db, s.companyId, Q1)).rejects.toThrow(/currentYearEarnings/);
  });
});
