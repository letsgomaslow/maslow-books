import { describe, expect, test } from "vitest";
import type { Dashboard } from "../src/index";
import {
  barsFrom,
  barsSummary,
  changeLine,
  keptBars,
  keptChange,
  keptOf,
  keptWords,
  lastSixMonths,
  type MonthBar,
  priorRange,
} from "../src/screens/home/monthBars";

const TODAY = "2026-11-28";

/** An otherwise empty read with `revenue` and `expenses` totals in cents. */
function read(revenue: string, expenses: string): Dashboard {
  const period = { from: "2026-11-01", to: TODAY };
  return {
    period,
    prior: period,
    cash: {
      netCents: "0",
      inCents: "0",
      outCents: "0",
      netChangePct: null,
      endingCents: "0",
      coverageMonths: null,
      monthlyBuildCents: "0",
      weekly: [],
      byAccount: [],
    },
    expenses: { totalCents: expenses, changePct: null, netMarginPct: null, expenseRatioPct: null, byLedger: [] },
    revenue: { totalCents: revenue, changePct: null, weekly: [], byLedger: [] },
    attention: { unreviewed: 0, openTasks: 0, uncategorizedCents: "0", bankMismatch: 0, noStatement: 0 },
  };
}

describe("Home's six months of bars", () => {
  test("six months end with this month and mark months before the books start as gaps", () => {
    expect(lastSixMonths(TODAY, "2025-01-01")).toEqual([
      { month: "2026-06", range: { from: "2026-06-01", to: "2026-06-30" } },
      { month: "2026-07", range: { from: "2026-07-01", to: "2026-07-31" } },
      { month: "2026-08", range: { from: "2026-08-01", to: "2026-08-31" } },
      { month: "2026-09", range: { from: "2026-09-01", to: "2026-09-30" } },
      { month: "2026-10", range: { from: "2026-10-01", to: "2026-10-31" } },
      { month: "2026-11", range: { from: "2026-11-01", to: TODAY } },
    ]);
    // Books from Aug 15: June and July are gaps; August is read from the start.
    expect(lastSixMonths(TODAY, "2026-08-15").map((m) => m.range)).toEqual([
      null,
      null,
      { from: "2026-08-15", to: "2026-08-31" },
      { from: "2026-09-01", to: "2026-09-30" },
      { from: "2026-10-01", to: "2026-10-31" },
      { from: "2026-11-01", to: TODAY },
    ]);
    // Across a year end, and books starting after today: every month is a gap.
    expect(lastSixMonths("2027-02-03", null).map((m) => m.month)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
    expect(lastSixMonths(TODAY, "2026-12-01").every((m) => m.range === null)).toBe(true);
  });

  test("bars are read from each month's read; a gap stays a gap, and a missing read means no bars at all", () => {
    const slots = lastSixMonths(TODAY, "2026-08-15");
    const reads = [
      undefined,
      undefined,
      read("30000", "0"),
      read("0", "0"),
      read("5000", "9000"),
      read("123450", "2000"),
    ];
    const revenue = barsFrom(slots, "2026-08-15", reads, (d) => d.revenue.totalCents);
    expect(revenue).toEqual([
      { month: "2026-06", cents: null },
      { month: "2026-07", cents: null },
      { month: "2026-08", cents: 30000n, from: "2026-08-15" },
      { month: "2026-09", cents: 0n },
      { month: "2026-10", cents: 5000n },
      { month: "2026-11", cents: 123450n },
    ]);
    // October still loading (or failed): no bars, never a $0 one in its place.
    const pending = [...reads.slice(0, 4), undefined, reads[5]];
    expect(barsFrom(slots, "2026-08-15", pending, (d) => d.revenue.totalCents)).toBeNull();
    // Nothing but gaps: no chart.
    expect(barsFrom(lastSixMonths(TODAY, "2026-12-01"), "2026-12-01", [], (d) => d.revenue.totalCents)).toBeNull();
  });

  test("Kept is revenue minus expenses per month and can be negative", () => {
    const revenue: MonthBar[] = [
      { month: "2026-09", cents: null },
      { month: "2026-10", cents: 30000n, from: "2026-10-03" },
      { month: "2026-11", cents: 5000n },
    ];
    const expenses: MonthBar[] = [
      { month: "2026-09", cents: null },
      { month: "2026-10", cents: 10000n, from: "2026-10-03" },
      { month: "2026-11", cents: 9000n },
    ];
    expect(keptBars(revenue, expenses)).toEqual([
      { month: "2026-09", cents: null },
      { month: "2026-10", cents: 20000n, from: "2026-10-03" },
      { month: "2026-11", cents: -4000n },
    ]);
  });

  test("the change line names the same days and never says −100%", () => {
    expect(changeLine(12, "Oct")).toBe("+12% vs the same days in Oct");
    expect(changeLine(-4.5, "Oct")).toBe("-4.5% vs the same days in Oct");
    expect(changeLine(-100, "Oct")).toBe("None this period, vs the same days in Oct");
    expect(changeLine(-100, "Oct")).not.toMatch(/100%/);
    // Nothing the same days last month to compare with: no line.
    expect(changeLine(null, "Oct")).toBeNull();
    // Kept's line is in dollars, from the two reads' totals; without the earlier read there is none.
    expect(keptChange(121450n, 95000n, "Oct")).toBe("+$264.50 vs the same days in Oct");
    expect(keptChange(-500n, 1000n, "Oct")).toBe("-$15.00 vs the same days in Oct");
    expect(keptChange(1000n, 1000n, "Oct")).toBe("No change vs the same days in Oct");
    expect(keptChange(1000n, null, "Oct")).toBeNull();
  });

  test("the same days last month are compared only when the books cover all of them (B13)", () => {
    const prior = { from: "2026-10-01", to: "2026-10-28" };
    expect(priorRange(prior, "2025-01-01")).toEqual(prior);
    expect(priorRange(prior, "2026-10-01")).toEqual(prior);
    expect(priorRange(prior, null)).toEqual(prior);
    // Books from mid-October cover only some of those days: comparing would inflate the change, so there is none.
    expect(priorRange(prior, "2026-10-15")).toBeNull();
    expect(priorRange(prior, "2026-11-25")).toBeNull();
  });

  test("Kept is money in less money out, and a loss is said in words to a screen reader (B12)", () => {
    expect(keptOf(read("123450", "2000"))).toBe(121450n);
    expect(keptOf(read("1000", "5000"))).toBe(-4000n);
    expect(keptWords(-4000n)).toBe("Lost $40.00");
    expect(keptWords(121450n)).toBe("$1,214.50");
    expect(keptWords(0n)).toBe("$0.00");
  });

  test("MiniBars' text alternative names each month, says lost for negatives and from [start] for the first month", () => {
    const bars: MonthBar[] = [
      { month: "2026-06", cents: null },
      { month: "2026-07", cents: null },
      { month: "2026-08", cents: 30000n, from: "2026-08-15" },
      { month: "2026-09", cents: 0n },
      { month: "2026-10", cents: -4000n },
      { month: "2026-11", cents: 121450n },
    ];
    expect(barsSummary("Kept", bars, true)).toBe(
      "Kept, last 6 months: Jun before the books start, Jul before the books start, Aug from Aug 15 $300.00, " +
        "Sep $0.00, Oct lost $40.00, Nov so far $1,214.50",
    );
    // Money in and out say a negative as an amount.
    expect(barsSummary("Money out", bars, false)).toContain("Oct -$40.00");
  });
});
