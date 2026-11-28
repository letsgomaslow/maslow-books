import { render, screen, within } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, describe, expect, test } from "vitest";
import { COMPANY_STORAGE_KEY, type Dashboard, ForYourAccountant, MoneyOverview } from "../src/index";
import { defaultRoutes, MIRROR, mockFetch, sourceAccount, TestProviders, WORKING } from "./helpers";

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

function renderMoney(accounts: unknown, companyId: string = WORKING.id) {
  const base = `/api/companies/${companyId}`;
  const { fetch } = mockFetch({
    ...defaultRoutes(),
    [`GET ${base}/source-accounts`]: accounts,
    [`GET ${base}/dashboard`]: DASHBOARD,
  });
  return render(
    <TestProviders fetch={fetch} initialPath="/money">
      <Routes>
        <Route path="/money" element={<MoneyOverview today="2026-11-22" />} />
        <Route path="/for-your-accountant" element={<ForYourAccountant />} />
      </Routes>
    </TestProviders>,
  );
}

describe("Money overview", () => {
  afterEach(() => localStorage.clear());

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
    // The three reports, plain name first, and the charts.
    expect(screen.getByRole("link", { name: /What you earned and spent/ }).getAttribute("href")).toBe(
      "/reports/profit-and-loss",
    );
    expect(screen.getByRole("link", { name: /What you own and owe/ }).getAttribute("href")).toBe(
      "/reports/balance-sheet",
    );
    expect(screen.getByRole("link", { name: /Where cash came from and went/ }).getAttribute("href")).toBe(
      "/reports/cash-flow",
    );
    expect(await screen.findByRole("img", { name: /Weekly net cash flow/ })).toBeTruthy();
  });

  test("with no accounts it says so and shows no totals", async () => {
    renderMoney([]);
    expect(await screen.findByText(/No accounts yet/)).toBeTruthy();
    expect(screen.queryByText("$0.00")).toBeNull();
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
});
