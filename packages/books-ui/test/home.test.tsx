import { QueryClient } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { describe, expect, test } from "vitest";
import { AppShell, BOOKS_NAV, BooksApiProvider, COMPANY_STORAGE_KEY, type Dashboard, HomeScreen } from "../src/index";
import { defaultRoutes, ESTIMATED_2026, LocationProbe, MIRROR, mockFetch, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

/** January 2026 of the mini export: a 150.00 transfer and a 7.50 uncategorized outflow leave Checking. */
const DASHBOARD: Dashboard = {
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
    weekly: [
      { weekStart: "2025-12-29", netCents: "0", inCents: "0", outCents: "0" },
      { weekStart: "2026-01-05", netCents: "-15000", inCents: "0", outCents: "15000" },
      { weekStart: "2026-01-12", netCents: "12000", inCents: "12000", outCents: "0" },
      { weekStart: "2026-01-19", netCents: "-750", inCents: "0", outCents: "750" },
      { weekStart: "2026-01-26", netCents: "-12000", inCents: "0", outCents: "12000" },
    ],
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
    weekly: [
      { weekStart: "2025-12-29", cents: "0" },
      { weekStart: "2026-01-05", cents: "123450" },
      { weekStart: "2026-01-12", cents: "0" },
      { weekStart: "2026-01-19", cents: "0" },
      { weekStart: "2026-01-26", cents: "0" },
    ],
    byLedger: [{ ledgerId: "sales", name: "Sales Revenue", cents: "123450", sharePct: 100 }],
  },
  attention: { unreviewed: 3, openTasks: 2, uncategorizedCents: "750", bankMismatch: 1, noStatement: 3 },
};

function renderHome(
  path: string,
  dashboard: Dashboard = DASHBOARD,
  today = "2026-11-22",
  extra: Record<string, unknown> = {},
) {
  const mocked = mockFetch({
    ...defaultRoutes(),
    [`GET ${co}/dashboard`]: dashboard,
    // The tax card stays loading (so it shows nothing) unless a test answers it.
    [`GET ${co}/tax/money`]: () => new Promise(() => {}),
    ...extra,
  });
  const urls: URL[] = [];
  const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(new URL(String(input), "http://localhost"));
    return mocked.fetch(input, init);
  }) as typeof globalThis.fetch;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <BooksApiProvider baseUrl="/api" fetch={fetch} queryClient={queryClient}>
            <AppShell nav={BOOKS_NAV}>
              <Outlet />
            </AppShell>
            <LocationProbe />
          </BooksApiProvider>
        ),
        children: [{ index: true, element: <HomeScreen today={today} /> }],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { urls };
}

const JAN = "from=2026-01-01&to=2026-01-31";
const card = (name: string) => screen.findByRole("region", { name });
/** The value of the `<dt>label</dt><dd>value</dd>` fact in `region`. */
function fact(region: HTMLElement, label: string): string {
  const term = within(region).getByText(label, { selector: "dt" });
  return term.nextElementSibling?.textContent ?? "";
}

describe("Home dashboard", () => {
  test("renders Needs attention first, then the Cash, Expenses and Revenue cards", async () => {
    renderHome(`/?${JAN}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Home" })).toBeInTheDocument();
    const cash = await card("Cash");
    const regions = within(screen.getByRole("main")).getAllByRole("region");
    expect(regions.map((r) => within(r).getByRole("heading", { level: 2 }).textContent)).toEqual([
      "Needs attention",
      "Cash",
      "Expenses",
      "Revenue",
    ]);

    expect(fact(cash, "Net cash flow")).toBe("-157.50");
    expect(within(cash).getByText("-12.5% vs prior")).toBeInTheDocument();
    expect(fact(cash, "Money in")).toBe("120.00");
    expect(fact(cash, "Money out")).toBe("277.50");
    expect(fact(cash, "Cash coverage")).toBe("6 months");
    expect(fact(cash, "Monthly build")).toBe("-157.50");
    expect(fact(cash, "Checking")).toBe("842.50");
    expect(fact(cash, "Total cash")).toBe("942.50");
    expect(
      within(cash).getByRole("img", {
        name: "Weekly net cash flow, 5 weeks, from -150.00 to 120.00; latest -120.00",
      }),
    ).toBeInTheDocument();

    const expenses = await card("Expenses");
    expect(fact(expenses, "Total expenses")).toBe("20.00");
    expect(within(expenses).getByText("+12% vs prior")).toBeInTheDocument();
    expect(fact(expenses, "Net margin")).toBe("98.4%");
    expect(fact(expenses, "Expense ratio")).toBe("1.6%");

    const revenue = await card("Revenue");
    expect(fact(revenue, "Total revenue")).toBe("1,234.50");
    expect(within(revenue).getByText("No prior-period activity to compare")).toBeInTheDocument();
    expect(
      within(revenue).getByRole("img", { name: "Weekly revenue, 5 weeks, from 0.00 to 1,234.50; latest 0.00" }),
    ).toBeInTheDocument();
    expect(within(revenue).getByRole("link", { name: /^Sales Revenue/ })).toBeInTheDocument();
  });

  test("the Estimated tax dates card comes after Revenue, with the footer that Maslow Books doesn't calculate tax", async () => {
    const dates = ESTIMATED_2026.dates.map((d, i) => ({
      ...d,
      installment: (i + 1) as 1 | 2 | 3 | 4,
      amountCents: null,
      enteredOn: null,
      next: i === 3,
      progress: null,
    }));
    const { taxYear, who, source, note } = ESTIMATED_2026;
    const money = { taxYear, who, source, note, tracked: true, personalNote: null, account: null, dates, rate: null };
    renderHome(`/?${JAN}`, DASHBOARD, "2026-11-22", { [`GET ${co}/tax/money`]: money });
    const tax = await card("Estimated tax dates");
    const regions = within(screen.getByRole("main")).getAllByRole("region");
    expect(regions.at(-1)).toBe(tax);
    expect(within(tax).getByText("Next: Jan 15, 2027")).toBeInTheDocument();
    expect(tax.textContent).toContain("Maslow Books doesn't calculate tax");
  });

  test("coverage reads Not burning when coverageMonths is null", async () => {
    const growing = { ...DASHBOARD, cash: { ...DASHBOARD.cash, netCents: "5000", coverageMonths: null } };
    renderHome(`/?${JAN}`, growing);
    const cash = await card("Cash");
    expect(fact(cash, "Cash coverage")).toBe("Not burning");
  });

  test("Needs attention links to Transactions filtered to To review, and to Cleanup tasks", async () => {
    renderHome(`/?${JAN}`);
    const attention = await card("Needs attention");
    const review = await within(attention).findByRole("link", { name: /^Transactions to review/ });
    const target = new URL(review.getAttribute("href") ?? "", "http://localhost");
    expect(target.pathname).toBe("/transactions");
    expect(target.searchParams.get("review")).toBe("unreviewed");
    expect(target.search).toBe(`?review=unreviewed&${JAN}`);
    expect(review).toHaveTextContent("3");
    const tasks = within(attention).getByRole("link", { name: /^Open cleanup tasks/ });
    expect(tasks).toHaveAttribute("href", `/cleanup-tasks?${JAN}`);
    expect(tasks).toHaveTextContent("2");
    expect(within(attention).getByRole("link", { name: /^Uncategorized balance/ })).toHaveTextContent("7.50");
  });

  test('Home shows "Doesn\'t match your bank 1" linking to /reconciliation', async () => {
    renderHome(`/?${JAN}`);
    const attention = await card("Needs attention");
    const link = await within(attention).findByRole("link", { name: /^Doesn't match your bank\s*1$/ });
    expect(link).toHaveAttribute("href", "/reconciliation");
  });

  test('the no-statement line shows "No statement yet for 3 months" only when there are some', async () => {
    renderHome(`/?${JAN}`);
    const attention = await card("Needs attention");
    const line = await within(attention).findByText(/^No statement yet for 3 months/);
    expect(line).toHaveClass("mb-muted");
    expect(within(line).getByRole("link", { name: "Add statements" })).toHaveAttribute("href", "/reconciliation");
    cleanup();
    renderHome(`/?${JAN}`, { ...DASHBOARD, attention: { ...DASHBOARD.attention, noStatement: 1 } });
    expect(await screen.findByText(/^No statement yet for 1 month ·/)).toBeInTheDocument();
    cleanup();
    renderHome(`/?${JAN}`, { ...DASHBOARD, attention: { ...DASHBOARD.attention, noStatement: 0 } });
    await within(await card("Needs attention")).findByRole("link", { name: /^Doesn't match your bank/ });
    expect(screen.queryByText(/No statement yet/)).toBeNull();
  });

  test("the mirror shows neither", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderHome(`/?${JAN}`, DASHBOARD, "2026-11-22", {
      [`GET /api/companies/${MIRROR.id}/dashboard`]: DASHBOARD,
      [`GET /api/companies/${MIRROR.id}/tax/money`]: () => new Promise(() => {}),
    });
    const attention = await card("Needs attention");
    await within(attention).findByRole("link", { name: /^Transactions to review/ });
    expect(within(attention).queryByRole("link", { name: /^Doesn't match your bank/ })).toBeNull();
    expect(screen.queryByText(/No statement yet/)).toBeNull();
    localStorage.clear();
  });

  test("each top expense category links to its general-ledger drill-down for the same period", async () => {
    renderHome(`/?${JAN}`);
    const expenses = await card("Expenses");
    const software = within(expenses).getByRole("link", { name: /^Software and Subscriptions/ });
    expect(software).toHaveAttribute("href", `/reports/general-ledger?ledger=software&${JAN}`);
    expect(software).toHaveTextContent("75%");
  });

  test("with no period in the URL, opens on last month and writes it into the URL", async () => {
    const { urls } = renderHome("/", DASHBOARD, "2026-02-15");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(`/?${JAN}`));
    await waitFor(() => {
      const requests = urls.filter((u) => u.pathname === `${co}/dashboard`);
      expect(requests.at(-1)?.search).toBe(`?${JAN}`);
    });
  });
});

describe("Home → Needs attention → Mercury sync", () => {
  const connected = {
    connected: true,
    tokenLast4: "3456",
    org: null,
    syncStart: "2026-11-22",
    status: "connected",
    statusMessage: null,
    envFileExists: false,
    hasComparison: false,
  };
  const paused = {
    mercuryAccountId: "mx-credit",
    name: "Mercury Credit",
    status: "paused",
    fetched: 0,
    posted: 0,
    pending: 0,
    duplicates: 0,
    held: 0,
    needsReview: 0,
  };
  const status = {
    lastRun: null,
    lastOkAt: null,
    nextRunAfter: null,
    accounts: [paused],
    pendingReviewBatches: 1,
    reviewBatches: [{ batchId: "b-7", sourceAccountId: "sa-1", accountName: "Mercury Checking", rows: 3 }],
    lastInvoiceSync: null,
  };

  test("a connected business gets Mercury sync lines that link to Settings", async () => {
    renderHome(`/?${JAN}`, DASHBOARD, "2026-11-22", {
      [`GET ${co}/mercury/connection`]: connected,
      [`GET ${co}/mercury/sync/status`]: status,
    });
    const attention = await card("Needs attention");
    const sync = await within(attention).findByRole("link", { name: /^Mercury sync\s*Paused: 1 account$/ });
    expect(sync).toHaveAttribute("href", "/settings");
  });

  test("Home links straight to the batch when there is one, and to Settings when there are several", async () => {
    const routesFor = (reviewBatches: unknown[]) => ({
      [`GET ${co}/mercury/connection`]: connected,
      [`GET ${co}/mercury/sync/status`]: { ...status, pendingReviewBatches: reviewBatches.length, reviewBatches },
    });
    renderHome(`/?${JAN}`, DASHBOARD, "2026-11-22", routesFor(status.reviewBatches));
    const link = await within(await card("Needs attention")).findByRole("link", {
      name: /^Mercury transactions to review\s*3$/,
    });
    expect(link).toHaveAttribute("href", "/import/b-7");
    cleanup();
    renderHome(`/?${JAN}`, DASHBOARD, "2026-11-22", {
      ...routesFor([
        { batchId: "b-7", sourceAccountId: "sa-1", accountName: "Mercury Checking", rows: 3 },
        { batchId: "b-8", sourceAccountId: "sa-2", accountName: "Mercury Credit", rows: 2 },
      ]),
    });
    const several = await within(await card("Needs attention")).findByRole("link", {
      name: /^Mercury transactions to review\s*5$/,
    });
    expect(several).toHaveAttribute("href", "/settings#mercury-review");
  });

  test("no Mercury lines before a token is saved", async () => {
    renderHome(`/?${JAN}`);
    const attention = await card("Needs attention");
    await within(attention).findByRole("link", { name: /Transactions to review/ });
    expect(within(attention).queryByRole("link", { name: /Mercury/ })).toBeNull();
  });
});
