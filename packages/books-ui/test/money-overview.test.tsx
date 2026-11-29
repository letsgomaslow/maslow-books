import { render, screen, waitFor, within } from "@testing-library/react";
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
});
