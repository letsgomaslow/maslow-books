import { describe, expect, test } from "vitest";
import type { Dashboard } from "../src/index";
import { cashPoints, changeChip, chipRange, rangeFor, runwayText } from "../src/screens/home/cashSeries";
import { cashSummary } from "../src/screens/home/charts";

const TODAY = "2026-11-28";

/** A dashboard whose cash section is `cash` over the rest of an empty read. */
function dashboard(cash: Partial<Dashboard["cash"]>, period = { from: "2026-11-09", to: TODAY }): Dashboard {
  return {
    period,
    prior: period,
    cash: {
      netCents: "-5000",
      inCents: "10000",
      outCents: "15000",
      netChangePct: null,
      endingCents: "1000000",
      coverageMonths: 7.4,
      monthlyBuildCents: "-1667",
      weekly: [],
      byAccount: [{ ledgerId: "checking", name: "Checking", balanceCents: "1000000" }],
      ...cash,
    },
    expenses: { totalCents: "0", changePct: null, netMarginPct: null, expenseRatioPct: null, byLedger: [] },
    revenue: { totalCents: "0", changePct: null, weekly: [], byLedger: [] },
    attention: { unreviewed: 0, openTasks: 0, uncategorizedCents: "0", bankMismatch: 0, noStatement: 0 },
  };
}

const week = (weekStart: string, netCents: string) => ({ weekStart, netCents, inCents: "0", outCents: "0" });

describe("Home's cash series", () => {
  test("cash points walk back from today's balance through the weekly movements", () => {
    // Three weeks to Saturday Nov 28: +100.00, -200.00, then +50.00 in the week still running.
    const d = dashboard({
      endingCents: "1000000",
      weekly: [week("2026-11-09", "10000"), week("2026-11-16", "-20000"), week("2026-11-23", "5000")],
    });
    // Each week's end is today's balance less every later week's net: 1,000,000 + 20,000 - 5,000, then less 5,000.
    expect(cashPoints(d, TODAY)).toEqual([
      { date: "2026-11-15", cents: 1015000n },
      { date: "2026-11-22", cents: 995000n },
      { date: TODAY, cents: 1000000n },
    ]);
    expect(cashSummary("Cash on hand", cashPoints(d, TODAY))).toBe(
      "Cash on hand, 3 weeks, from $9,950.00 to $10,150.00; today $10,000.00",
    );
    expect(cashPoints(dashboard({ weekly: [] }), TODAY)).toEqual([]);
  });

  test("the range is clipped to the books' start, and null when the books start after today", () => {
    expect(rangeFor("30D", TODAY, "2025-01-01")).toEqual({ from: "2026-10-30", to: TODAY });
    expect(rangeFor("90D", TODAY, "2025-01-01")).toEqual({ from: "2026-08-31", to: TODAY });
    expect(rangeFor("1Y", TODAY, "2025-01-01")).toEqual({ from: "2025-11-29", to: TODAY });
    expect(rangeFor("90D", TODAY, null)).toEqual({ from: "2026-08-31", to: TODAY });
    expect(rangeFor("90D", TODAY, "2026-09-03")).toEqual({ from: "2026-09-03", to: TODAY });
    expect(rangeFor("90D", TODAY, TODAY)).toEqual({ from: TODAY, to: TODAY });
    expect(rangeFor("90D", TODAY, "2026-12-01")).toBeNull();
    // The chip's read ends last month end, and is not made when the books start after it (no balance to compare).
    expect(chipRange(TODAY, "2025-01-01")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(chipRange(TODAY, "2026-10-12")).toEqual({ from: "2026-10-12", to: "2026-10-31" });
    expect(chipRange(TODAY, "2026-11-02")).toBeNull();
  });

  test("runway names its basis, says Cash is growing when coverage is null, and says since when clipped", () => {
    expect(runwayText(dashboard({ coverageMonths: 7.4 }), null)).toBe("7.4 months of cash at the last 3 months' pace");
    expect(runwayText(dashboard({ coverageMonths: 1 }), null)).toBe("1 month of cash at the last 3 months' pace");
    expect(runwayText(dashboard({ coverageMonths: 7.4 }), "2026-09-03")).toBe(
      "7.4 months of cash at the pace since Sep 3",
    );
    expect(runwayText(dashboard({ coverageMonths: null, netCents: "4000" }), null)).toBe("Cash is growing");
    expect(runwayText(undefined, null)).toBeNull();
    // Nothing moved: there is no pace to speak of, so neither a runway nor "growing".
    expect(runwayText(dashboard({ coverageMonths: null, netCents: "0" }), null)).toBeNull();
    // No cash recorded at all says nothing.
    const empty = { endingCents: "0", netCents: "0", inCents: "0", outCents: "0", byAccount: [] };
    expect(runwayText(dashboard({ ...empty, coverageMonths: null }), "2026-11-25")).toBeNull();
  });

  test("the change chip says up or down in words and is omitted when a value is missing", () => {
    expect(changeChip(4821000n, 4479000n, "2026-10-31")).toBe("▲ $3,420.00 since Oct 31");
    expect(changeChip(4479000n, 4599000n, "2026-10-31")).toBe("▼ $1,200.00 since Oct 31");
    expect(changeChip(4479000n, 4479000n, "2026-10-31")).toBe("No change since Oct 31");
    expect(changeChip(null, 4479000n, "2026-10-31")).toBeNull();
    expect(changeChip(4479000n, null, "2026-10-31")).toBeNull();
  });
});
