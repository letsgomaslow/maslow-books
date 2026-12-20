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
    "Transactions",
    [
      ["All transactions", "/transactions"],
      ["Add transactions", "/import"],
      ["Receipts", "/receipts"],
      ["Mercury comparison", "/transactions/mercury-comparison"],
    ],
  ],
  [
    "Month end",
    [
      ["Check against the bank", "/reconciliation"],
      ["To fix", "/cleanup-tasks"],
      ["Lock a month", "/month-end/lock"],
    ],
  ],
  [
    "Reports",
    [
      ["Overview", "/money"],
      ["Profit & loss", "/reports/profit-and-loss"],
      ["Balance sheet", "/reports/balance-sheet"],
      ["Cash flow", "/reports/cash-flow"],
    ],
  ],
  [
    "Accountant",
    [
      ["Journal entries", "/journal-entries"],
      ["General ledger", "/reports/general-ledger"],
      ["Trial balance", "/reports/trial-balance"],
      ["Prior-period corrections", "/reports/prior-period-corrections"],
      ["Tax categories", "/taxes/mapping"],
    ],
  ],
  [
    "Taxes",
    [
      ["Tax money", "/taxes/tax-money"],
      ["Send to your accountant", "/taxes/year-end"],
      ["1099 contractors", "/taxes/contractors"],
      ["Tax summary", "/taxes/summary"],
    ],
  ],
  [
    "Setup",
    [
      ["Bank & card accounts", "/accounts"],
      ["Chart of accounts", "/chart-of-accounts"],
      ["Rules", "/rules"],
      ["Settings", "/settings"],
    ],
  ],
];

describe("Classic nav table", () => {
  test("top-level entries in the spec's order", () => {
    expect(CLASSIC_NAV.map((e) => e.label)).toEqual([
      "Home",
      "To review",
      "Transactions",
      "Month end",
      "Reports",
      "Accountant",
      "Taxes",
      "Invoices",
      "Setup",
    ]);
  });

  test("top-level links and their paths", () => {
    const links = CLASSIC_NAV.filter((e) => !isGroup(e)).map((e) => [e.label, "to" in e ? e.to : ""]);
    expect(links).toEqual([
      ["Home", "/"],
      ["To review", "/questions"],
      ["Invoices", "/invoices"],
    ]);
  });

  test.each(GROUPS)("%s group's links and paths", (label, children) => {
    const group = CLASSIC_NAV.find((e) => e.label === label);
    expect(group && isGroup(group)).toBe(true);
    if (!group || !isGroup(group)) return;
    expect(group.children.map((c) => [c.label, c.to])).toEqual(children);
  });

  test("groups are labels: no 'to', and no fold field on the type", () => {
    for (const g of CLASSIC_NAV.filter(isGroup)) {
      expect("to" in g).toBe(false);
      expect("collapsible" in g).toBe(false);
    }
    expectTypeOf<ClassicNavGroup>().not.toHaveProperty("collapsible");
    expectTypeOf<ClassicNavGroup>().not.toHaveProperty("to");
  });

  test("only To review has a badge, and it is the questions count", () => {
    const badged = classicLinks(CLASSIC_NAV).filter((l) => l.badge !== undefined);
    expect(badged.map((l) => [l.label, l.badge])).toEqual([["To review", "questions"]]);
  });

  test("icons: groups and top-level links", () => {
    expect(CLASSIC_NAV.map((e) => e.icon)).toEqual([
      "home",
      "help",
      "transactions",
      "tasks",
      "reports",
      "journal",
      "calendar",
      "invoice",
      "settings",
    ]);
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

  test("every page Coach links to is in the Classic sidebar", () => {
    // /for-your-accountant is Coach's index of the accountant pages; in Classic the Accountant group is that index.
    const EXCEPT = ["/for-your-accountant"];
    const classic = new Set(classicLinks(CLASSIC_NAV).map((l) => l.to));
    const coach = COACH_AREAS.flatMap((a) => [a.to, ...a.pages.map((p) => p.to)]).filter((to) => !EXCEPT.includes(to));
    expect(coach.filter((to) => !classic.has(to))).toEqual([]);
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
    ["/import/b1", "Add transactions"],
    ["/import", "Add transactions"],
    ["/receipts/upload", "Receipts"],
    ["/cleanup-tasks/card-payments", "To fix"],
    ["/transactions/mercury-comparison", "Mercury comparison"],
    ["/transactions", "All transactions"],
    ["/reports/general-ledger", "General ledger"],
    ["/month-end/lock", "Lock a month"],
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
