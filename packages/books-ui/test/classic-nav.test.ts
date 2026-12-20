import { matchRoutes } from "react-router";
import { describe, expect, expectTypeOf, test } from "vitest";
import { routes as appRoutes } from "../../../apps/books-local/src/routes";
import {
  activeClassicLink,
  CLASSIC_FOOTER_HELP,
  CLASSIC_NAV,
  type ClassicNavEntry,
  type ClassicNavGroup,
  classicLinks,
  classicNav,
} from "../src/components/shell/classicNav";
import { COACH_AREAS } from "../src/components/shell/nav";

const ALL = { mercuryComparison: true, invoices: true };
const NONE = { mercuryComparison: false, invoices: false };

const isGroup = (e: ClassicNavEntry): e is ClassicNavGroup => "children" in e;

const GROUPS: [string, [string, string][]][] = [
  [
    "Reports",
    [
      ["Balance sheet", "/reports/balance-sheet"],
      ["Profit & loss", "/reports/profit-and-loss"],
      ["Cash flow", "/reports/cash-flow"],
      ["General ledger", "/reports/general-ledger"],
      ["Trial balance", "/reports/trial-balance"],
      ["Prior-period corrections", "/reports/prior-period-corrections"],
      ["Files for QuickBooks", "/reports/quickbooks-files"],
    ],
  ],
  [
    "Taxes",
    [
      ["Tax money", "/taxes/tax-money"],
      ["Tax summary", "/taxes/summary"],
      ["Tax mapping", "/taxes/mapping"],
      ["1099 contractors", "/taxes/contractors"],
      ["Year end", "/taxes/year-end"],
    ],
  ],
];

describe("Classic nav table (owner decision D3: the 2026-11-27 flat list)", () => {
  test("top-level entries in the 2026-11-27 order, with To review right after Home", () => {
    expect(CLASSIC_NAV.map((e) => e.label)).toEqual([
      "Home",
      "To review",
      "Transactions",
      "Mercury comparison",
      "Accounts",
      "Reconciliation",
      "Import",
      "Receipts",
      "Cleanup tasks",
      "Journal entries",
      "Invoices",
      "Reports",
      "Taxes",
      "Chart of accounts",
      "Rules",
      "Settings",
    ]);
  });

  test("top-level links and their paths", () => {
    const links = CLASSIC_NAV.filter((e) => !isGroup(e)).map((e) => [e.label, "to" in e ? e.to : ""]);
    expect(links).toEqual([
      ["Home", "/"],
      ["To review", "/questions"],
      ["Transactions", "/transactions"],
      ["Mercury comparison", "/transactions/mercury-comparison"],
      ["Accounts", "/accounts"],
      ["Reconciliation", "/reconciliation"],
      ["Import", "/import"],
      ["Receipts", "/receipts"],
      ["Cleanup tasks", "/cleanup-tasks"],
      ["Journal entries", "/journal-entries"],
      ["Invoices", "/invoices"],
      ["Chart of accounts", "/chart-of-accounts"],
      ["Rules", "/rules"],
      ["Settings", "/settings"],
    ]);
  });

  test.each(GROUPS)("%s group's links and paths", (label, children) => {
    const group = CLASSIC_NAV.find((e) => e.label === label);
    expect(group && isGroup(group)).toBe(true);
    if (!group || !isGroup(group)) return;
    expect(group.children.map((c) => [c.label, c.to])).toEqual(children);
  });

  test("only Reports and Taxes are groups", () => {
    expect(CLASSIC_NAV.filter(isGroup).map((g) => g.label)).toEqual(["Reports", "Taxes"]);
  });

  test("groups are labels: no 'to', and no fold field on the type (always open)", () => {
    for (const g of CLASSIC_NAV.filter(isGroup)) {
      expect("to" in g).toBe(false);
      expect("collapsible" in g).toBe(false);
    }
    expectTypeOf<ClassicNavGroup>().not.toHaveProperty("collapsible");
    expectTypeOf<ClassicNavGroup>().not.toHaveProperty("to");
  });

  test("badges: To review has the questions count, Receipts the receipts to match", () => {
    const badged = classicLinks(CLASSIC_NAV).filter((l) => l.badge !== undefined);
    expect(badged.map((l) => [l.label, l.badge])).toEqual([
      ["To review", "questions"],
      ["Receipts", "receipts"],
    ]);
  });

  test("conditions: Mercury comparison and Invoices, as in Coach", () => {
    const when = classicLinks(CLASSIC_NAV).filter((l) => l.when !== undefined);
    expect(when.map((l) => [l.label, l.when])).toEqual([
      ["Mercury comparison", "mercuryComparison"],
      ["Invoices", "invoices"],
    ]);
  });

  test("icons: every top-level entry has the 2026-11-27 icon; links inside a group have none", () => {
    expect(CLASSIC_NAV.map((e) => e.icon)).toEqual([
      "home",
      "help",
      "transactions",
      "transactions",
      "bank",
      "bank",
      "upload",
      "receipt",
      "tasks",
      "journal",
      "invoice",
      "reports",
      "calendar",
      "chart",
      "rules",
      "settings",
    ]);
    for (const g of CLASSIC_NAV.filter(isGroup)) expect(g.children.every((c) => c.icon === undefined)).toBe(true);
    expect(CLASSIC_FOOTER_HELP).toEqual({ label: "Help", to: "/help", icon: "help" });
  });

  test.each([...classicLinks(CLASSIC_NAV), CLASSIC_FOOTER_HELP].map((l) => [l.label, l.to]))(
    "%s (%s) is a route in the app",
    (_label, to) => {
      const route = matchRoutes(appRoutes, to)?.at(-1)?.route;
      expect(route).toBeDefined();
      expect(route?.path).not.toBe("*");
    },
  );

  // Coach pages with no line in the Classic sidebar, each with its reason. Both addresses still work.
  const NOT_LISTED: Record<string, string> = {
    "/money": "Classic Home is the dashboard (D3), so the Money overview needs no line of its own",
    "/for-your-accountant": "Coach's index of the accountant pages; Classic lists each of those pages itself",
  };

  test("every page Coach links to is in the Classic sidebar, except the ones with a reason", () => {
    const classic = new Set(classicLinks(CLASSIC_NAV).map((l) => l.to));
    const coach = COACH_AREAS.flatMap((a) => [a.to, ...a.pages.map((p) => p.to)]);
    expect([...new Set(coach.filter((to) => !classic.has(to)))].sort()).toEqual(Object.keys(NOT_LISTED).sort());
  });

  test.each(Object.entries(NOT_LISTED))("%s is not listed (%s) but is still a route", (to) => {
    const route = matchRoutes(appRoutes, to)?.at(-1)?.route;
    expect(route).toBeDefined();
    expect(route?.path).not.toBe("*");
  });
});

describe("classicNav conditions", () => {
  const labels = (entries: ClassicNavEntry[]) => classicLinks(entries).map((l) => l.label);

  test("without the conditions: no Mercury comparison and no Invoices", () => {
    const nav = classicNav(NONE);
    expect(labels(nav)).not.toContain("Mercury comparison");
    expect(nav.map((e) => e.label)).not.toContain("Invoices");
    expect(nav.find((e) => e.label === "Transactions")).toBeDefined();
  });

  test("with both conditions: both show", () => {
    const nav = classicNav(ALL);
    expect(labels(nav)).toContain("Mercury comparison");
    expect(nav.map((e) => e.label)).toContain("Invoices");
    expect(classicLinks(nav)).toHaveLength(classicLinks(CLASSIC_NAV).length);
  });

  test("each condition alone", () => {
    expect(labels(classicNav({ mercuryComparison: true, invoices: false }))).toContain("Mercury comparison");
    expect(labels(classicNav({ mercuryComparison: true, invoices: false }))).not.toContain("Invoices");
    expect(labels(classicNav({ mercuryComparison: false, invoices: true }))).toContain("Invoices");
    expect(labels(classicNav({ mercuryComparison: false, invoices: true }))).not.toContain("Mercury comparison");
  });

  test("no group in the real table is left empty", () => {
    const nav = classicNav(NONE);
    expect(nav.filter(isGroup).every((g) => g.children.length > 0)).toBe(true);
  });

  test("a group whose links all fail their condition is dropped", () => {
    const entries: ClassicNavEntry[] = [
      { label: "Home", to: "/" },
      { label: "Only Mercury", icon: "bank", children: [{ label: "Compare", to: "/c", when: "mercuryComparison" }] },
    ];
    expect(classicNav(NONE, entries).map((e) => e.label)).toEqual(["Home"]);
    expect(classicNav(ALL, entries).map((e) => e.label)).toEqual(["Home", "Only Mercury"]);
  });
});

describe("activeClassicLink", () => {
  const nav = classicNav(ALL);
  test.each([
    ["/import/b1", "Import"],
    ["/import", "Import"],
    ["/receipts/upload", "Receipts"],
    ["/cleanup-tasks/card-payments", "Cleanup tasks"],
    ["/transactions/mercury-comparison", "Mercury comparison"],
    ["/transactions", "Transactions"],
    ["/reports/general-ledger", "General ledger"],
    ["/taxes/year-end", "Year end"],
    // Lock a month has no line of its own (2026-11-27 had none); as in Coach, it sits under To review.
    ["/month-end/lock", "To review"],
    ["/questions", "To review"],
    ["/", "Home"],
  ])("%s lights %s", (path, label) => {
    expect(activeClassicLink(nav, path)?.label).toBe(label);
  });

  test("/help is the footer, not in the table", () => {
    expect(activeClassicLink(nav, "/help")).toBeUndefined();
    expect(activeClassicLink([...nav, CLASSIC_FOOTER_HELP], "/help")?.label).toBe("Help");
  });

  test("an unknown page lights nothing", () => {
    expect(activeClassicLink(nav, "/nope")).toBeUndefined();
  });
});
