import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { describe, expect, test } from "vitest";
import {
  AppShell,
  BOOKS_NAV,
  BooksApiProvider,
  COMPANY_STORAGE_KEY,
  type Dashboard,
  HomeScreen,
  type NeedsYou,
  type NeedsYouItem,
} from "../src/index";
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

/** Nothing needs the owner; the last good sync finished Nov 26 at 9:02 local time. */
const CAUGHT_UP: NeedsYou = { items: [], count: 0, syncedAt: "2026-11-26T09:02:00" };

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
    [`GET ${co}/needs-you`]: CAUGHT_UP,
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
  return { urls, calls: mocked.calls };
}

const JAN = "from=2026-01-01&to=2026-01-31";
/** The tax card's answer: the 2026 dates, nothing entered. */
const TAX_MONEY = (() => {
  const dates = ESTIMATED_2026.dates.map((d, i) => ({
    ...d,
    installment: (i + 1) as 1 | 2 | 3 | 4,
    amountCents: null,
    enteredOn: null,
    next: i === 3,
    progress: null,
  }));
  const { taxYear, who, source, note } = ESTIMATED_2026;
  return { taxYear, who, source, note, tracked: true, personalNote: null, account: null, dates, rate: null };
})();
const card = (name: string) => screen.findByRole("region", { name });
/** The value of the `<dt>label</dt><dd>value</dd>` fact in `region`. */
function fact(region: HTMLElement, label: string): string {
  const term = within(region).getByText(label, { selector: "dt" });
  return term.nextElementSibling?.textContent ?? "";
}

describe("Home dashboard", () => {
  test("renders Needs you first, then the Cash, Expenses and Revenue cards", async () => {
    renderHome(`/?${JAN}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Home" })).toBeInTheDocument();
    const cash = await card("Cash");
    const regions = within(screen.getByRole("main")).getAllByRole("region");
    expect(regions.map((r) => within(r).getByRole("heading", { level: 2 }).textContent)).toEqual([
      "Needs you",
      "Cash",
      "Expenses",
      "Revenue",
    ]);

    expect(fact(cash, "Net cash flow")).toBe("-157.50");
    expect(within(cash).getByText("-12.5% vs December")).toBeInTheDocument();
    expect(fact(cash, "Money in")).toBe("120.00");
    expect(fact(cash, "Money out")).toBe("277.50");
    expect(fact(cash, "Months of cash left")).toBe("6 months");
    expect(fact(cash, "Cash added per month")).toBe("-157.50");
    expect(fact(cash, "Checking")).toBe("842.50");
    expect(fact(cash, "Total cash")).toBe("942.50");
    expect(
      within(cash).getByRole("img", {
        name: "Weekly net cash flow, 5 weeks, from -150.00 to 120.00; latest -120.00",
      }),
    ).toBeInTheDocument();

    const expenses = await card("Expenses");
    expect(fact(expenses, "Total expenses")).toBe("20.00");
    expect(within(expenses).getByText("+12% vs December")).toBeInTheDocument();
    expect(fact(expenses, "Net margin")).toBe("98.4%");
    expect(fact(expenses, "Expense ratio")).toBe("1.6%");

    const revenue = await card("Revenue");
    expect(fact(revenue, "Total revenue")).toBe("1,234.50");
    expect(within(revenue).getByText("Nothing in December to compare")).toBeInTheDocument();
    expect(
      within(revenue).getByRole("img", { name: "Weekly revenue, 5 weeks, from 0.00 to 1,234.50; latest 0.00" }),
    ).toBeInTheDocument();
    expect(within(revenue).getByRole("link", { name: /^Sales Revenue/ })).toBeInTheDocument();
  });

  test("the Estimated tax dates card comes after Revenue, with the footer that Maslow Books doesn't calculate tax", async () => {
    renderHome(`/?${JAN}`, DASHBOARD, "2026-11-22", { [`GET ${co}/tax/money`]: TAX_MONEY });
    const tax = await card("Estimated tax dates");
    const regions = within(screen.getByRole("main")).getAllByRole("region");
    expect(regions.at(-1)).toBe(tax);
    expect(within(tax).getByText("Next: Jan 15, 2027")).toBeInTheDocument();
    expect(tax.textContent).toContain("Maslow Books doesn't calculate tax");
  });

  test("months of cash left reads Cash is growing when coverageMonths is null", async () => {
    const growing = { ...DASHBOARD, cash: { ...DASHBOARD.cash, netCents: "5000", coverageMonths: null } };
    renderHome(`/?${JAN}`, growing);
    const cash = await card("Cash");
    expect(fact(cash, "Months of cash left")).toBe("Cash is growing");
  });

  test("each top expense category links to its general-ledger drill-down for the same period", async () => {
    renderHome(`/?${JAN}`);
    const expenses = await card("Expenses");
    const software = within(expenses).getByRole("link", { name: /^Software and Subscriptions/ });
    expect(software).toHaveAttribute("href", `/reports/general-ledger?ledger=software&${JAN}`);
    expect(software).toHaveTextContent("75%");
  });

  test("compares the same days for the month in progress", async () => {
    const NOV = "from=2026-11-01&to=2026-11-30";
    const inProgress: Dashboard = {
      ...DASHBOARD,
      period: { from: "2026-11-01", to: "2026-11-27" },
      prior: { from: "2026-10-01", to: "2026-10-27" },
    };
    const { urls } = renderHome(`/?${NOV}`, inProgress, "2026-11-27");
    expect(await screen.findByText("Nov 1–27 vs Oct 1–27")).toBeInTheDocument();
    const cash = await card("Cash");
    expect(within(cash).getByText("-12.5% vs Oct 1–27")).toBeInTheDocument();
    expect(screen.queryByText(/compared with/)).not.toBeInTheDocument();
    const asked = urls.filter((u) => u.pathname === `${co}/dashboard`);
    expect(asked.at(-1)?.searchParams.get("compare")).toBe("sameDays");
  });

  test("a finished month names the month it is compared with, and shows no range line", async () => {
    renderHome(`/?${JAN}`);
    await card("Cash");
    expect(screen.queryByText(/compared with/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/ vs December$/)).toHaveLength(2);
  });

  test("never shows −100%", async () => {
    const nothing: Dashboard = {
      ...DASHBOARD,
      cash: { ...DASHBOARD.cash, netChangePct: -100 },
      expenses: { ...DASHBOARD.expenses, changePct: -100 },
      revenue: { ...DASHBOARD.revenue, changePct: -100 },
    };
    renderHome(`/?${JAN}`, nothing);
    await card("Cash");
    expect(screen.getByRole("main").textContent).not.toMatch(/[-−]100%/);
    expect(screen.getAllByText("None this period, vs December")).toHaveLength(3);
  });

  test("with no period in the URL, opens on last month and writes it into the URL", async () => {
    const { urls } = renderHome("/", DASHBOARD, "2026-02-15");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(`/?${JAN}`));
    await waitFor(() => {
      const requests = urls.filter((u) => u.pathname === `${co}/dashboard`);
      expect(requests.at(-1)?.search).toBe(`?${JAN}&compare=sameDays`);
    });
  });
});
// ---------- Needs you (the list's behaviour is tested in questions.test.tsx) ----------

const TODAY = "2026-12-05";
const AI_NOTE: NeedsYouItem = { kind: "aiNote", code: "RATE_LIMITED" };
const needsYou = (items: NeedsYouItem[]): NeedsYou => ({ items, count: items.length, syncedAt: CAUGHT_UP.syncedAt });

describe("Home → Needs you (until Task 6 moves it off Home)", () => {
  test("Home still shows the list, and an empty one says All caught up", async () => {
    renderHome(`/?${JAN}`, DASHBOARD, TODAY, { [`GET ${co}/tax/money`]: TAX_MONEY });
    const region = await card("Needs you");
    expect(await within(region).findByText(/All caught up\. Synced/)).toBeInTheDocument();
  });

  test("Lock November closes through 2026-11-30", async () => {
    const ready: NeedsYouItem = { kind: "readyToLock", month: "2026-11", through: "2026-11-30" };
    const { calls } = renderHome(`/?${JAN}`, DASHBOARD, TODAY, {
      [`GET ${co}/needs-you`]: needsYou([ready]),
      [`GET ${co}/tax/money`]: TAX_MONEY,
      [`POST ${co}/close`]: { closeDate: "2026-11-30" },
    });
    const region = await card("Needs you");
    await userEvent.click(await within(region).findByRole("button", { name: "Lock November" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method !== "GET")).toEqual([
        { method: "POST", path: `${co}/close`, body: { date: "2026-11-30" } },
      ]),
    );
  });

  test("the read-only mirror shows no Needs you list", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const mirror = `/api/companies/${MIRROR.id}`;
    const { calls } = renderHome(`/?${JAN}`, DASHBOARD, TODAY, {
      [`GET ${mirror}/dashboard`]: DASHBOARD,
      [`GET ${mirror}/tax/money`]: () => new Promise(() => {}),
      [`GET ${mirror}/needs-you`]: needsYou([AI_NOTE]),
    });
    expect(await card("Cash")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Needs you" })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith("/needs-you"))).toBe(false);
  });
});
