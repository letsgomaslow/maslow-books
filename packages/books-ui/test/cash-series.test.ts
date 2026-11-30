import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import type { Dashboard } from "../src/index";
import { cashPoints, changeChip, chipRange, offeredRanges, rangeFor, runwayText } from "../src/screens/home/cashSeries";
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

  test("runway names its basis, says cash grew when it went up, and says since when clipped", () => {
    const text = (d: Dashboard | undefined, clipped: string | null) => runwayText(d, clipped)?.text ?? null;
    expect(runwayText(dashboard({ coverageMonths: 7.4 }), null)).toEqual({
      months: "7.4 months",
      rest: "of cash at the last 3 months' pace",
      text: "7.4 months of cash at the last 3 months' pace",
    });
    expect(text(dashboard({ coverageMonths: 1 }), null)).toBe("1 month of cash at the last 3 months' pace");
    // Cash went up: past tense, with its basis (never a claim about now).
    const grew = { coverageMonths: null, netCents: "4000" };
    expect(runwayText(dashboard(grew), null)).toEqual({
      months: null,
      rest: "Cash grew over the last 3 months",
      text: "Cash grew over the last 3 months",
    });
    expect(text(dashboard(grew, { from: "2026-10-15", to: TODAY }), "2026-10-15")).toBe("Cash grew since Oct 15");
    expect(text(undefined, null)).toBeNull();
    // Nothing moved: there is no pace to speak of, so neither a runway nor "grew" (ruling B10).
    expect(text(dashboard({ coverageMonths: null, netCents: "0" }), null)).toBeNull();
    // No cash recorded at all says nothing.
    const empty = { endingCents: "0", netCents: "0", inCents: "0", outCents: "0", byAccount: [] };
    expect(text(dashboard({ ...empty, coverageMonths: null }), "2026-11-25")).toBeNull();
  });

  test("a clipped runway is worked from the read's own days, and omitted under 30 days (ruling B11)", () => {
    // $10,000 today, $1,500 out over the 45 days since Oct 15: 10,000 / (1,500 x 30.4375 / 45) = 9.86 months. The
    // dashboard's own coverage (7.4, from whole months) is not used.
    const young = { endingCents: "1000000", netCents: "-150000", coverageMonths: 7.4 };
    expect(text45(dashboard(young, { from: "2026-10-15", to: TODAY }))).toBe(
      "9.9 months of cash at the pace since Oct 15",
    );
    // Sep 3 to Nov 28 is 87 days: 10,000 / (3,000 x 30.4375 / 87) = 9.53.
    const older = { ...young, netCents: "-300000" };
    expect(runwayText(dashboard(older, { from: "2026-09-03", to: TODAY }), "2026-09-03")?.text).toBe(
      "9.5 months of cash at the pace since Sep 3",
    );
    // Books from Nov 19: ten days say too little about a pace, whichever way cash went.
    expect(runwayText(dashboard(young, { from: "2026-11-19", to: TODAY }), "2026-11-19")).toBeNull();
    const grew = { coverageMonths: null, netCents: "4000" };
    expect(runwayText(dashboard(grew, { from: "2026-11-19", to: TODAY }), "2026-11-19")).toBeNull();
  });

  test("the switch offers a range only when it draws other days than the shorter one before it", () => {
    // Today is Nov 28. Books from Oct 30 cover exactly 30 days: 30D and 90D would read the same days.
    expect(offeredRanges(TODAY, "2026-10-30")).toEqual(["30D"]);
    expect(offeredRanges(TODAY, "2026-10-29")).toEqual(["30D", "90D"]);
    // Books from Aug 31 cover exactly 90 days: 1Y would draw 90D again.
    expect(offeredRanges(TODAY, "2026-08-31")).toEqual(["30D", "90D"]);
    expect(offeredRanges(TODAY, "2026-08-30")).toEqual(["30D", "90D", "1Y"]);
    expect(offeredRanges(TODAY, null)).toEqual(["30D", "90D", "1Y"]);
    // Books that start after today have nothing to draw.
    expect(offeredRanges(TODAY, "2026-12-01")).toEqual([]);
  });

  test("cash already below zero and still falling has no runway (never negative months)", () => {
    const overdrawn = { endingCents: "-50000", netCents: "-150000", coverageMonths: -1 };
    expect(runwayText(dashboard(overdrawn), null)).toBeNull();
    expect(runwayText(dashboard(overdrawn, { from: "2026-10-15", to: TODAY }), "2026-10-15")).toBeNull();
    // A tiny overdraft would round to "0 months" or "-0 months": still nothing.
    const barely = { endingCents: "-1", netCents: "-150000", coverageMonths: -0 };
    expect(runwayText(dashboard(barely, { from: "2026-10-15", to: TODAY }), "2026-10-15")).toBeNull();
    // Below zero but climbing back still says it grew: that is true and has its basis.
    const climbing = { endingCents: "-50000", netCents: "20000", coverageMonths: null };
    expect(runwayText(dashboard(climbing), null)?.text).toBe("Cash grew over the last 3 months");
  });

  test("the change chip says up or down in words and is omitted when a value is missing", () => {
    expect(changeChip(4821000n, 4479000n, "2026-10-31")).toEqual({
      direction: "up",
      text: "▲ $3,420.00 since Oct 31",
      spoken: "Up $3,420.00 since Oct 31",
    });
    expect(changeChip(4479000n, 4599000n, "2026-10-31")).toEqual({
      direction: "down",
      text: "▼ $1,200.00 since Oct 31",
      spoken: "Down $1,200.00 since Oct 31",
    });
    expect(changeChip(4479000n, 4479000n, "2026-10-31")).toEqual({
      direction: "none",
      text: "No change since Oct 31",
      spoken: "No change since Oct 31",
    });
    // Each direction has its own chip colour in the stylesheet (down amber, none grey; up is the mint default).
    const css = readFileSync(resolve(process.cwd(), "src/theme/home.css"), "utf8");
    expect(css).toContain('.mb-cash__chip[data-direction="down"]');
    expect(css).toContain('.mb-cash__chip[data-direction="none"]');
    expect(changeChip(null, 4479000n, "2026-10-31")).toBeNull();
    expect(changeChip(4479000n, null, "2026-10-31")).toBeNull();
  });
});

const text45 = (d: Dashboard): string | null => runwayText(d, "2026-10-15")?.text ?? null;
