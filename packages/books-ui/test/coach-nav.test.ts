import { describe, expect, test } from "vitest";
import {
  type AreaId,
  activeArea,
  activeNavItem,
  areaPages,
  COACH_AREAS,
  type NavItem,
} from "../src/components/shell/nav";

const ALL = { mercuryComparison: true, invoices: true };

const PATHS: [string, AreaId][] = [
  ["/", "home"],
  ["/questions", "questions"],
  ["/cleanup-tasks", "questions"],
  ["/cleanup-tasks/card-payments", "questions"],
  ["/receipts", "questions"],
  ["/receipts/upload", "questions"],
  ["/reconciliation", "questions"],
  ["/month-end/lock", "questions"],
  ["/money", "money"],
  ["/transactions", "money"],
  ["/transactions/mercury-comparison", "money"],
  ["/import", "money"],
  ["/import/b1", "money"],
  ["/reports/profit-and-loss", "money"],
  ["/reports/balance-sheet", "money"],
  ["/reports/cash-flow", "money"],
  ["/reports/general-ledger", "money"],
  ["/reports/trial-balance", "money"],
  ["/reports/prior-period-corrections", "money"],
  ["/accounts", "money"],
  ["/invoices", "money"],
  ["/journal-entries", "money"],
  ["/for-your-accountant", "money"],
  ["/taxes/tax-money", "taxes"],
  ["/taxes/year-end", "taxes"],
  ["/taxes/contractors", "taxes"],
  ["/taxes/summary", "taxes"],
  ["/taxes/mapping", "taxes"],
  ["/settings", "settings"],
  ["/chart-of-accounts", "settings"],
  ["/rules", "settings"],
  ["/help", "home"],
];

describe("Coach navigation", () => {
  test("five areas in the owner's order", () => {
    expect(COACH_AREAS.map((a) => a.label)).toEqual(["Home", "Questions", "Money", "Taxes", "Settings"]);
  });

  test.each(PATHS)("%s belongs to %s", (path, area) => {
    expect(activeArea(path)).toBe(area);
  });

  test("Money hides Invoices and Mercury comparison unless their condition holds", () => {
    const off = areaPages("money", { mercuryComparison: false, invoices: false }).map((p) => p.to);
    expect(off).not.toContain("/invoices");
    expect(off).not.toContain("/transactions/mercury-comparison");
    const on = areaPages("money", ALL).map((p) => p.to);
    expect(on).toContain("/invoices");
    expect(on).toContain("/transactions/mercury-comparison");
  });

  test("Home and Questions have no pills", () => {
    expect(areaPages("home", ALL)).toEqual([]);
    expect(areaPages("questions", ALL)).toEqual([]);
  });

  test("the accountant pages light the For your accountant pill", () => {
    const pages = areaPages("money", ALL);
    expect(activeNavItem(pages, "/reports/general-ledger")?.to).toBe("/for-your-accountant");
    expect(activeNavItem(pages, "/journal-entries")?.to).toBe("/for-your-accountant");
    expect(activeNavItem(pages, "/reports/profit-and-loss")?.to).toBe("/reports/profit-and-loss");
  });

  test("a more specific item still beats a matches entry", () => {
    const items: NavItem[] = [
      { label: "A", to: "/a", matches: ["/x"] },
      { label: "B", to: "/x/deep" },
    ];
    expect(activeNavItem(items, "/x/deep/1")?.to).toBe("/x/deep");
    expect(activeNavItem(items, "/x/other")?.to).toBe("/a");
  });

  test("Taxes says Send to your accountant, and nothing says CPA", () => {
    expect(areaPages("taxes", ALL).map((p) => p.label)).toContain("Send to your accountant");
    const labels = COACH_AREAS.flatMap((a) => [a.label, ...a.pages.map((p) => p.label)]);
    expect(labels.some((l) => l.includes("CPA"))).toBe(false);
  });
});
