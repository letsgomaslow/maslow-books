import { cleanup, screen, within } from "@testing-library/react";
import { createElement } from "react";
import type { RouteObject } from "react-router";
import { afterEach, describe, expect, test } from "vitest";
import {
  type AreaId,
  activeArea,
  activeNavItem,
  areaPages,
  COACH_AREAS,
  type NavItem,
  showsPeriod,
} from "../src/components/shell/nav";
import { PageHeader } from "../src/index";
import { defaultRoutes, NOT_CONNECTED, renderInShell, WORKING } from "./helpers";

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

const co = `/api/companies/${WORKING.id}`;
const CONNECTED = { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" } as const;

/** `path` in the shell, with a page that has only its PageHeader (titled `title`). */
function renderPage(path: string, routes: Record<string, unknown> = defaultRoutes(), title = "The page") {
  const route: RouteObject =
    path === "/"
      ? { index: true, element: createElement(PageHeader, { title }) }
      : { path: path.slice(1).split("?")[0], element: createElement(PageHeader, { title }) };
  return renderInShell(path, routes, [route]);
}

const pills = () => screen.queryByRole("navigation", { name: "In this section" });
const pillLabels = () =>
  within(pills() as HTMLElement)
    .getAllByRole("link")
    .map((a) => a.textContent);
const currentPills = () =>
  within(pills() as HTMLElement)
    .getAllByRole("link")
    .filter((a) => a.getAttribute("aria-current") === "page")
    .map((a) => a.textContent);
const picker = () => screen.queryByRole("group", { name: "Period" });
/** Resolves once the business has loaded (the picker needs its books start), so an absent picker is really absent. */
const loaded = async () => {
  await screen.findByRole("heading", { level: 1 });
  await within(screen.getByRole("banner")).findByText("Working books");
};

describe("the in-area pills", () => {
  afterEach(cleanup);

  test("Money pages show the Money pills with Transactions current", async () => {
    renderPage("/transactions", defaultRoutes(), "Transactions");
    const title = await screen.findByRole("heading", { level: 1, name: "Transactions" });
    expect(pillLabels()).toEqual(["Overview", "Transactions", "Reports", "Accounts", "For your accountant"]);
    expect(currentPills()).toEqual(["Transactions"]);
    // Under the page title (spec §6.4), not in the header.
    expect(title.compareDocumentPosition(pills() as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByRole("banner")).queryByRole("navigation", { name: "In this section" })).toBeNull();
  });

  test("the period picker shows on Money's Overview, Transactions and Reports and not on Home", async () => {
    for (const path of ["/money", "/transactions", "/reports/profit-and-loss"]) {
      renderPage(path);
      await loaded();
      expect(picker()).toBeInTheDocument();
      cleanup();
    }
    renderPage("/");
    await loaded();
    expect(picker()).toBeNull();
  });

  test("Balance sheet and Cash flow light Reports with the period; the import flow lights Transactions without it", async () => {
    for (const path of ["/reports/balance-sheet", "/reports/cash-flow"]) {
      renderPage(path);
      await loaded();
      expect(currentPills()).toEqual(["Reports"]);
      expect(picker()).toBeInTheDocument();
      cleanup();
    }
    for (const path of ["/import", "/import/b-1"]) {
      renderPage(path);
      await loaded();
      expect(currentPills()).toEqual(["Transactions"]);
      expect(picker()).toBeNull();
      cleanup();
    }
  });

  test("Journal entries and General ledger keep the period; the other accountant pages have none", async () => {
    for (const path of ["/journal-entries", "/reports/general-ledger"]) {
      renderPage(path);
      await loaded();
      expect(currentPills()).toEqual(["For your accountant"]);
      expect(picker()).toBeInTheDocument();
      cleanup();
    }
    for (const path of ["/for-your-accountant", "/reports/trial-balance", "/reports/prior-period-corrections"]) {
      renderPage(path);
      await loaded();
      expect(currentPills()).toEqual(["For your accountant"]);
      expect(picker()).toBeNull();
      cleanup();
    }
  });

  test("the Overview pill keeps the period picked on Transactions, and Overview shows it in its own picker", async () => {
    renderPage("/transactions?from=2026-01-01&to=2026-03-31");
    await loaded();
    const overview = within(pills() as HTMLElement).getByRole("link", { name: "Overview" });
    expect(overview).toHaveAttribute("href", "/money?from=2026-01-01&to=2026-03-31");
    cleanup();
    renderPage("/money?from=2026-01-01&to=2026-03-31");
    await loaded();
    expect(currentPills()).toEqual(["Overview"]);
    expect(picker()).toBeInTheDocument();
  });

  test("Home and Questions show no pills", async () => {
    for (const path of ["/", "/questions", "/month-end/lock"]) {
      renderPage(path);
      await loaded();
      expect(pills()).toBeNull();
      cleanup();
    }
  });

  test("Taxes and Settings show their own pills", async () => {
    renderPage("/taxes/year-end");
    await loaded();
    expect(pillLabels()).toEqual([
      "Tax money",
      "Send to your accountant",
      "1099 contractors",
      "Tax summary",
      "Tax categories",
    ]);
    expect(currentPills()).toEqual(["Send to your accountant"]);
    expect(picker()).toBeNull();
    cleanup();
    renderPage("/rules");
    await screen.findByRole("heading", { level: 1 });
    expect(pillLabels()).toEqual(["Settings", "Categories", "Rules"]);
    expect(currentPills()).toEqual(["Rules"]);
  });

  test("Money shows Invoices only with an invoice or a Mercury connection", async () => {
    renderPage("/money");
    await screen.findByRole("heading", { level: 1 });
    expect(pillLabels()).not.toContain("Invoices");
    cleanup();
    renderPage("/money", { ...defaultRoutes(), [`GET ${co}/invoices`]: [{}] });
    expect(await within(pills() as HTMLElement).findByRole("link", { name: "Invoices" })).toHaveAttribute(
      "href",
      "/invoices",
    );
  });

  test("Money shows Mercury comparison once connected", async () => {
    renderPage("/money", {
      ...defaultRoutes(),
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/needs-you`]: { items: [], count: 0, syncedAt: null },
    });
    await within(pills() as HTMLElement).findByRole("link", { name: "Mercury comparison" });
    expect(pillLabels()).toEqual([
      "Overview",
      "Transactions",
      "Reports",
      "Accounts",
      "Invoices",
      "Mercury comparison",
      "For your accountant",
    ]);
  });
});

describe("where the period picker shows (ruling R12)", () => {
  test.each([
    ["/transactions", true],
    ["/reports/profit-and-loss", true],
    ["/reports/balance-sheet", true],
    ["/reports/cash-flow", true],
    ["/journal-entries", true],
    ["/reports/general-ledger", true],
    ["/import", false],
    ["/import/b1", false],
    ["/transactions/mercury-comparison", false],
    ["/reports/trial-balance", false],
    ["/reports/prior-period-corrections", false],
    ["/for-your-accountant", false],
    ["/money", true],
    ["/", false],
    ["/taxes/summary", false],
  ])("%s: %s", (path, shown) => {
    expect(showsPeriod(path)).toBe(shown);
  });
});
