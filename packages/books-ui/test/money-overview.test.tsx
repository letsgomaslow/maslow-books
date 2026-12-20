import { render, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, describe, expect, test, vi } from "vitest";
import { COMPANY_STORAGE_KEY, type Dashboard, ForYourAccountant, MoneyOverview } from "../src/index";
import {
  apiError,
  defaultRoutes,
  MIRROR,
  mockFetch,
  requestedUrls,
  sourceAccount,
  TestProviders,
  WORKING,
} from "./helpers";

const DASHBOARD: Dashboard = {
  period: { from: "2026-10-01", to: "2026-10-31" },
  prior: { from: "2026-09-01", to: "2026-09-30" },
  cash: {
    netCents: "5000",
    inCents: "9000",
    outCents: "4000",
    netChangePct: 10,
    endingCents: "94250",
    coverageMonths: 6,
    monthlyBuildCents: "5000",
    weekly: [
      { weekStart: "2026-10-05", netCents: "2000", inCents: "3000", outCents: "1000" },
      { weekStart: "2026-10-12", netCents: "3000", inCents: "6000", outCents: "3000" },
    ],
    byAccount: [],
  },
  expenses: { totalCents: "4000", changePct: null, netMarginPct: null, expenseRatioPct: null, byLedger: [] },
  revenue: {
    totalCents: "9000",
    changePct: null,
    weekly: [
      { weekStart: "2026-10-05", cents: "3000" },
      { weekStart: "2026-10-12", cents: "6000" },
    ],
    byLedger: [],
  },
  attention: { unreviewed: 0, openTasks: 0, uncategorizedCents: "0", bankMismatch: 0, noStatement: 0 },
};

const ACCOUNTS = [
  sourceAccount({ id: "a1", name: "Main checking", kind: "checking", balanceCents: "100000" }),
  sourceAccount({ id: "a2", name: "Rainy day", kind: "savings", balanceCents: "50000" }),
  sourceAccount({ id: "a3", name: "Visa", kind: "creditCard", accountClass: "card", balanceCents: "30000" }),
];

/** January 2026 of the mini export (the old Home test's figures), compared with December. */
const JANUARY: Dashboard = {
  period: { from: "2026-01-01", to: "2026-01-31" },
  prior: { from: "2025-12-01", to: "2025-12-31" },
  cash: {
    netCents: "-15750",
    inCents: "12000",
    outCents: "27750",
    netChangePct: -12.5,
    endingCents: "94250",
    coverageMonths: 6,
    monthlyBuildCents: "-15750",
    weekly: [{ weekStart: "2026-01-05", netCents: "-15750", inCents: "12000", outCents: "27750" }],
    byAccount: [
      { ledgerId: "checking", name: "Checking", balanceCents: "84250" },
      { ledgerId: "savings", name: "Savings", balanceCents: "10000" },
    ],
  },
  expenses: {
    totalCents: "2000",
    changePct: 12,
    netMarginPct: 98.4,
    expenseRatioPct: 1.6,
    byLedger: [
      { ledgerId: "software", name: "Software and Subscriptions", cents: "1500", sharePct: 75 },
      { ledgerId: "meals", name: "Meals", cents: "500", sharePct: 25 },
    ],
  },
  revenue: {
    totalCents: "123450",
    changePct: null,
    weekly: [{ weekStart: "2026-01-05", cents: "123450" }],
    byLedger: [{ ledgerId: "sales", name: "Sales Revenue", cents: "123450", sharePct: 100 }],
  },
  attention: { unreviewed: 0, openTasks: 0, uncategorizedCents: "0", bankMismatch: 0, noStatement: 0 },
};
const JAN = "from=2026-01-01&to=2026-01-31";

function renderMoney(
  accounts: unknown,
  companyId: string = WORKING.id,
  opts: { path?: string; dashboard?: Dashboard; today?: string } = {},
) {
  const base = `/api/companies/${companyId}`;
  const { fetch } = mockFetch({
    ...defaultRoutes(),
    [`GET ${base}/source-accounts`]: accounts,
    [`GET ${base}/dashboard`]: opts.dashboard ?? DASHBOARD,
  });
  const view = render(
    <TestProviders fetch={fetch} initialPath={opts.path ?? "/money"}>
      <Routes>
        <Route path="/money" element={<MoneyOverview today={opts.today ?? "2026-11-22"} />} />
        <Route path="/for-your-accountant" element={<ForYourAccountant />} />
      </Routes>
    </TestProviders>,
  );
  /** The dashboard reads made so far, as `?from=…` query strings. */
  const asked = () =>
    requestedUrls(fetch)
      .map((u) => new URL(u, "http://localhost"))
      .filter((u) => u.pathname === `${base}/dashboard`)
      .map((u) => u.search);
  return { ...view, asked };
}

/** The period's figures, once they have loaded (or failed). */
async function howItWent(): Promise<HTMLElement> {
  const region = await screen.findByRole("region", { name: "How the business did" });
  await waitFor(() => expect(within(region).queryByText("Loading…")).toBeNull());
  return region;
}
/** A figure tile's text, found by its label. */
const tile = (region: HTMLElement, label: string) =>
  within(region).getByText(label, { selector: ".mb-figure__label" }).parentElement;

describe("Money overview", () => {
  afterEach(() => localStorage.clear());

  test("Cash today's accessible text is the exact formatted total immediately", async () => {
    vi.stubGlobal(
      "matchMedia",
      (query: string): MediaQueryList =>
        ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    try {
      renderMoney(ACCOUNTS);
      const cash = await screen.findByRole("region", { name: "Cash today" });
      const total = await within(cash).findByText("$1,500.00", { selector: ".mb-sr-only" });
      expect(total.parentElement?.className).toContain("mb-money__total");
      expect(total.parentElement?.querySelector("[aria-hidden='true']")?.textContent).toBe("$0.00");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("Money overview totals cash in checking and savings and names what's owed on cards", async () => {
    renderMoney(ACCOUNTS);
    await screen.findByText("$1,500.00");
    const cash = screen.getByRole("region", { name: "Cash today" });
    expect(within(cash).getByText("$1,500.00")).toBeTruthy();
    expect(within(cash).getByText("You owe $300.00 on cards")).toBeTruthy();
    const table = within(cash).getByRole("table");
    expect(within(table).getByText("Main checking")).toBeTruthy();
    expect(within(table).getByText("Credit card")).toBeTruthy();
    expect(within(table).getByText("$300.00")).toBeTruthy();
    // The three reports, plain name first, each keeping the page's period (R16: last month here), and the charts.
    const period = "?from=2026-10-01&to=2026-10-31";
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /What you earned and spent/ }).getAttribute("href")).toBe(
        `/reports/profit-and-loss${period}`,
      ),
    );
    expect(screen.getByRole("link", { name: /What you own and owe/ }).getAttribute("href")).toBe(
      `/reports/balance-sheet${period}`,
    );
    expect(screen.getByRole("link", { name: /Where cash came from and went/ }).getAttribute("href")).toBe(
      `/reports/cash-flow${period}`,
    );
    expect(await screen.findByRole("img", { name: /Weekly net cash flow/ })).toBeTruthy();
  });

  test("with no accounts it says so and shows no totals", async () => {
    renderMoney([]);
    expect(await screen.findByText(/No accounts yet/)).toBeTruthy();
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  test("Mercury accounts (no kind) count by their class: bank in the total, card in what's owed", async () => {
    renderMoney([
      sourceAccount({ id: "m1", name: "Mercury Checking", kind: null, accountClass: "bank", balanceCents: "250000" }),
      sourceAccount({ id: "m2", name: "Mercury Card", kind: null, accountClass: "card", balanceCents: "4000" }),
    ]);
    expect(await screen.findByText("You owe $40.00 on cards")).toBeTruthy();
    expect(document.querySelector(".mb-money__total")?.textContent).toBe("$2,500.00");
    expect(screen.getByText("You owe $40.00 on cards")).toBeTruthy();
  });

  test("an overpaid card says it is in credit", async () => {
    renderMoney([
      sourceAccount({ id: "a1", balanceCents: "100000" }),
      sourceAccount({ id: "a3", name: "Visa", kind: "creditCard", accountClass: "card", balanceCents: "-2500" }),
    ]);
    expect(await screen.findByText("Your cards are in credit by $25.00")).toBeTruthy();
  });

  test("with only loans, or brand-new accounts, no $0.00 total is shown", async () => {
    const { unmount } = renderMoney([sourceAccount({ id: "l1", name: "Loan", kind: "loan", balanceCents: "900000" })]);
    expect(await screen.findByText(/No balances yet/)).toBeTruthy();
    expect(document.querySelector(".mb-money__total")).toBeNull();
    unmount();
    renderMoney([sourceAccount({ id: "n1", name: "New account", balanceCents: "0", lastImport: null })]);
    expect(await screen.findByText(/No balances yet/)).toBeTruthy();
    expect(document.querySelector(".mb-money__total")).toBeNull();
    expect(screen.getByText("New account")).toBeTruthy();
  });

  test("an archived account is not shown", async () => {
    renderMoney([...ACCOUNTS, sourceAccount({ id: "z", name: "Old closed account", archived: true })]);
    await screen.findByText("$1,500.00");
    expect(screen.queryByText("Old closed account")).toBeNull();
  });

  test("the statement date reads as a date, not as ISO", async () => {
    renderMoney([
      sourceAccount({
        balanceCents: "1000",
        lastImport: { batchId: "b", date: "2026-11-05", periodEnd: "2026-11-03" },
      }),
    ]);
    expect(await screen.findByText("Statement through Nov 3, 2026")).toBeTruthy();
  });

  test("the Coming later block is shown and is not a link or button", async () => {
    renderMoney(ACCOUNTS);
    const later = await screen.findByRole("region", { name: "Coming later: next 6 weeks, and Check a purchase" });
    expect(within(later).getByText(/They'll arrive once forecasts are accurate enough to trust/)).toBeTruthy();
    expect(within(later).queryAllByRole("link")).toHaveLength(0);
    expect(within(later).queryAllByRole("button")).toHaveLength(0);
  });

  test("on the read-only mirror nothing on the page offers a write", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderMoney(ACCOUNTS, MIRROR.id);
    await screen.findByText("$1,500.00");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});

describe("Money overview: how the business did (ruling R23)", () => {
  test("the old Home figures, plain words first with the accounting name under, each change against December", async () => {
    renderMoney(ACCOUNTS, WORKING.id, { path: `/money?${JAN}`, dashboard: JANUARY });
    const region = await howItWent();
    expect(within(region).getByText("Jan 1–31")).toBeTruthy();
    expect(tile(region, "Money in")).toHaveTextContent("Money in$1,234.50RevenueNothing in December to compare");
    expect(tile(region, "Money out")).toHaveTextContent("Money out$20.00Expenses+12% vs December");
    expect(tile(region, "Kept, of money in")).toHaveTextContent("98.4%Net margin");
    expect(tile(region, "Spent, of money in")).toHaveTextContent("1.6%Expense ratio");
    expect(tile(region, "Cash added")).toHaveTextContent("Cash added-$157.50Net cash flow-12.5% vs December");
    expect(tile(region, "Cash in")).toHaveTextContent("$120.00");
    expect(tile(region, "Cash out")).toHaveTextContent("$277.50");
    expect(tile(region, "Months of cash left")).toHaveTextContent("6 months");
    expect(tile(region, "Cash added per month")).toHaveTextContent("-$157.50");
    // Revenue's top category, and its drill-down for the same period.
    expect(within(region).getByRole("link", { name: /^Sales Revenue/ })).toHaveAttribute(
      "href",
      `/reports/general-ledger?ledger=sales&${JAN}`,
    );
  });

  test("cash per account is Cash today's alone: one table, one cash total", async () => {
    renderMoney(ACCOUNTS, WORKING.id, { path: `/money?${JAN}`, dashboard: JANUARY });
    await howItWent();
    expect(screen.getAllByRole("table")).toHaveLength(1);
    // The period's own per-account list (Checking 842.50, Savings 100.00, total 942.50) is not repeated.
    expect(screen.queryByText(/942\.50/)).toBeNull();
    expect(screen.queryByText(/Total cash/)).toBeNull();
    expect(document.querySelectorAll(".mb-money__total")).toHaveLength(1);
  });

  test("months of cash left reads Cash is growing when coverageMonths is null", async () => {
    const growing = { ...JANUARY, cash: { ...JANUARY.cash, netCents: "5000", coverageMonths: null } };
    renderMoney(ACCOUNTS, WORKING.id, { path: `/money?${JAN}`, dashboard: growing });
    const region = await howItWent();
    expect(tile(region, "Months of cash left")).toHaveTextContent("Months of cash leftCash is growing");
    expect(tile(region, "Cash added")).toHaveTextContent("+$50.00");
  });

  test("each top expense category links to its general-ledger drill-down for the same period", async () => {
    renderMoney(ACCOUNTS, WORKING.id, { path: `/money?${JAN}`, dashboard: JANUARY });
    const region = await howItWent();
    const went = within(region).getByRole("heading", { level: 3, name: "Where money went" }).parentElement;
    const software = within(went as HTMLElement).getByRole("link", { name: /^Software and Subscriptions/ });
    expect(software).toHaveAttribute("href", `/reports/general-ledger?ledger=software&${JAN}`);
    expect(software).toHaveTextContent("$15.00");
    expect(software).toHaveTextContent("75%");
  });

  test("with nothing in or out, each side says so instead of an empty list", async () => {
    const quiet = {
      ...JANUARY,
      expenses: { ...JANUARY.expenses, byLedger: [] },
      revenue: { ...JANUARY.revenue, byLedger: [] },
    };
    renderMoney(ACCOUNTS, WORKING.id, { path: `/money?${JAN}`, dashboard: quiet });
    const region = await howItWent();
    expect(within(region).getByText("No money in this period.")).toBeTruthy();
    expect(within(region).getByText("No money out this period.")).toBeTruthy();
  });

  test("compares the same days for the month in progress", async () => {
    const inProgress: Dashboard = {
      ...JANUARY,
      period: { from: "2026-11-01", to: "2026-11-27" },
      prior: { from: "2026-10-01", to: "2026-10-27" },
    };
    const { asked } = renderMoney(ACCOUNTS, WORKING.id, {
      path: "/money?from=2026-11-01&to=2026-11-30",
      dashboard: inProgress,
      today: "2026-11-27",
    });
    const region = await howItWent();
    expect(within(region).getByText("Nov 1–27 vs Oct 1–27")).toBeTruthy();
    expect(tile(region, "Cash added")).toHaveTextContent("-12.5% vs Oct 1–27");
    expect(screen.queryByText(/compared with/)).toBeNull();
    expect(asked().at(-1)).toBe("?from=2026-11-01&to=2026-11-30&compare=sameDays");
  });

  test("a finished month names the month it is compared with, and shows no range line", async () => {
    renderMoney(ACCOUNTS, WORKING.id, { path: `/money?${JAN}`, dashboard: JANUARY });
    const region = await howItWent();
    expect(within(region).queryByText(/ vs Dec 1/)).toBeNull();
    expect(screen.queryByText(/compared with/)).toBeNull();
    expect(within(region).getAllByText(/ vs December$/)).toHaveLength(2);
  });

  test("never shows −100%", async () => {
    const nothing: Dashboard = {
      ...JANUARY,
      cash: { ...JANUARY.cash, netChangePct: -100 },
      expenses: { ...JANUARY.expenses, changePct: -100 },
      revenue: { ...JANUARY.revenue, changePct: -100 },
    };
    renderMoney(ACCOUNTS, WORKING.id, { path: `/money?${JAN}`, dashboard: nothing });
    const region = await howItWent();
    expect(region.textContent).not.toMatch(/[-−]100%/);
    expect(within(region).getAllByText("None this period, vs December")).toHaveLength(3);
  });

  test("with no period in the URL, opens on last month and writes it into the URL", async () => {
    const { asked } = renderMoney(ACCOUNTS, WORKING.id, { dashboard: JANUARY, today: "2026-02-15" });
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(`/money?${JAN}`));
    await waitFor(() => expect(asked().at(-1)).toBe(`?${JAN}&compare=sameDays`));
    // One read serves the figures and the charts.
    await howItWent();
    expect(new Set(asked())).toEqual(new Set([`?${JAN}&compare=sameDays`]));
  });

  test("a failed read says so, never $0", async () => {
    const base = `/api/companies/${WORKING.id}`;
    const { fetch } = mockFetch({
      ...defaultRoutes(),
      [`GET ${base}/source-accounts`]: ACCOUNTS,
      [`GET ${base}/dashboard`]: apiError(500, "INTERNAL", "Boom"),
    });
    render(
      <TestProviders fetch={fetch} initialPath={`/money?${JAN}`}>
        <Routes>
          <Route path="/money" element={<MoneyOverview today="2026-11-22" />} />
        </Routes>
      </TestProviders>,
    );
    const region = await howItWent();
    expect(await within(region).findByText("Could not load these figures.")).toBeTruthy();
    expect(region.textContent).not.toMatch(/\$0/);
  });
});

describe("For your accountant", () => {
  test("For your accountant folds link to the four existing pages", async () => {
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch} initialPath="/for-your-accountant">
        <ForYourAccountant />
      </TestProviders>,
    );
    const expected: Record<string, string> = {
      "Open Journal entries": "/journal-entries",
      "Open General ledger": "/reports/general-ledger",
      "Open Trial balance": "/reports/trial-balance",
      "Open Fixes in a later month": "/reports/prior-period-corrections",
    };
    for (const [name, href] of Object.entries(expected)) {
      const link = await screen.findByText(name, { selector: "a" });
      expect(link.getAttribute("href")).toBe(href);
    }
  });

  test("the fold links keep the selected period", async () => {
    const { fetch } = mockFetch(defaultRoutes());
    const period = "?from=2026-01-01&to=2026-03-31";
    render(
      <TestProviders fetch={fetch} initialPath={`/for-your-accountant${period}`}>
        <ForYourAccountant />
      </TestProviders>,
    );
    for (const [name, path] of [
      ["Open Journal entries", "/journal-entries"],
      ["Open General ledger", "/reports/general-ledger"],
      ["Open Trial balance", "/reports/trial-balance"],
      ["Open Fixes in a later month", "/reports/prior-period-corrections"],
    ]) {
      const link = await screen.findByText(name as string, { selector: "a" });
      expect(link.getAttribute("href")).toBe(`${path}${period}`);
    }
  });

  test("a fifth fold offers the files for QuickBooks, with the tax year", async () => {
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch} initialPath="/for-your-accountant">
        <ForYourAccountant />
      </TestProviders>,
    );
    const title = await screen.findByText("Files for QuickBooks", { selector: ".mb-fold__title" });
    const fold = title.closest("details") as HTMLElement;
    expect(within(fold).getByText("IIF and journal-entry CSV")).toBeTruthy();
    expect(within(fold).getByLabelText("Tax year")).toBeTruthy();
    expect(within(fold).getByRole("button", { name: "Download files for QuickBooks", hidden: true })).toBeTruthy();
  });
});
