import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { classicShowsPeriod } from "../src/components/shell/classicNav";
import { showsPeriod } from "../src/components/shell/nav";
import {
  COMPANY_STORAGE_KEY,
  type Dashboard,
  HomeScreen,
  type NeedsYou,
  STYLE_STORAGE_KEY,
  type TaxMoney,
} from "../src/index";
import {
  apiError,
  defaultRoutes,
  ESTIMATED_2026,
  MIRROR,
  NOT_CONNECTED,
  renderInShell,
  requestedUrls,
  stubPhone,
  WORKING,
} from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-12-20";
const NOVEMBER = "from=2026-11-01&to=2026-11-30";

/** November 2026 against October: two expense categories, one revenue category, one bank account. */
const DASHBOARD: Dashboard = {
  period: { from: "2026-11-01", to: "2026-11-30" },
  prior: { from: "2026-10-01", to: "2026-10-31" },
  cash: {
    netCents: "1186684",
    inCents: "2236294",
    outCents: "1049610",
    netChangePct: 5.8,
    endingCents: "12337515",
    coverageMonths: null,
    monthlyBuildCents: "1186684",
    weekly: [
      { weekStart: "2026-10-26", netCents: "100000", inCents: "200000", outCents: "100000" },
      { weekStart: "2026-11-30", netCents: "-5000", inCents: "0", outCents: "5000" },
    ],
    byAccount: [{ ledgerId: "l-chk", name: "Everyday Checking", balanceCents: "12337515" }],
  },
  expenses: {
    totalCents: "1446855",
    changePct: -26.9,
    netMarginPct: 35.3,
    expenseRatioPct: 64.7,
    byLedger: [
      { ledgerId: "l-soft", name: "Software and Subscriptions", cents: "495214", sharePct: 34.2 },
      { ledgerId: "l-travel", name: "Travel", cents: "121108", sharePct: 8.4 },
    ],
  },
  revenue: {
    totalCents: "2236294",
    changePct: -20.3,
    weekly: [{ weekStart: "2026-10-26", cents: "2236294" }],
    byLedger: [{ ledgerId: "l-rev", name: "Services Revenue", cents: "2236294", sharePct: 100 }],
  },
  attention: { unreviewed: 0, openTasks: 0, uncategorizedCents: "0", bankMismatch: 0, noStatement: 0 },
};

/** The 2026 dates: the first marked paid, the second with an amount, the next one (Jan 15) with none. */
const TAX_MONEY: TaxMoney = (() => {
  const dates = ESTIMATED_2026.dates.map((d, i) => ({
    ...d,
    installment: (i + 1) as 1 | 2 | 3 | 4,
    amountCents: i === 1 ? "120000" : null,
    enteredOn: i === 1 ? "2026-05-02" : null,
    paidOn: i === 0 ? "2026-04-14" : null,
    next: i === 3,
    progress: null,
  }));
  const { taxYear, who, source, note } = ESTIMATED_2026;
  return {
    taxYear,
    who,
    source,
    note,
    tracked: true,
    accountantName: "Priya",
    personalNote: null,
    account: null,
    dates,
    rate: null,
  };
})();

const READY: NeedsYou = {
  items: [{ kind: "readyToLock", month: "2026-08", through: "2026-08-31" }],
  count: 1,
  syncedAt: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

const HOME = [{ index: true, element: <HomeScreen today={TODAY} /> }];

function renderHome(extra: Record<string, unknown> = {}, path = "/") {
  return renderInShell(
    path,
    {
      ...defaultRoutes(),
      [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
      [`GET ${co}/source-accounts`]: [],
      [`GET ${co}/dashboard`]: DASHBOARD,
      [`GET ${co}/tax/money`]: TAX_MONEY,
      [`GET ${co}/needs-you`]: READY,
      // Getting started stays loading, so it shows nothing.
      [`GET ${co}/business-profile`]: () => new Promise(() => {}),
      ...extra,
    },
    HOME,
  );
}

const classic = () => localStorage.setItem(STYLE_STORAGE_KEY, "classic");
const region = (name: string) => screen.findByRole("region", { name });
const dashboardReads = (calls: { method: string; path: string }[]) => calls.filter((c) => c.path === `${co}/dashboard`);
/** The dashboard reads, as URLs, in order. */
const dashboardUrls = (fetch: typeof globalThis.fetch): URL[] =>
  requestedUrls(fetch)
    .map((u) => new URL(u, "http://localhost"))
    .filter((u) => u.pathname === `${co}/dashboard`);

describe("Classic Home: the 2026-11-27 dashboard (D3, F4)", () => {
  test("Home in the top bar with the compared dates, then Needs you, the three cards and the tax dates", async () => {
    classic();
    renderHome();
    const banner = screen.getByRole("banner");
    expect(await within(banner).findByRole("heading", { level: 1, name: "Home" })).toBeInTheDocument();
    expect(
      await within(banner).findByText("Nov 1, 2026 – Nov 30, 2026, compared with Oct 1, 2026 – Oct 31, 2026"),
    ).toBeInTheDocument();
    const main = screen.getByRole("main");
    const titles = within(main)
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    await waitFor(() =>
      expect(
        within(main)
          .getAllByRole("heading", { level: 2 })
          .map((h) => h.textContent),
      ).toEqual(["Needs you", "Cash", "Expenses", "Revenue", "Estimated tax dates"]),
    );
    expect(titles).not.toContain("Coming up");
    // Not the Coach letter.
    expect(document.querySelector(".mb-letter")).toBeNull();
  });

  test("Getting started, when not dismissed, comes first: before Needs you and the cards", async () => {
    classic();
    renderHome({
      [`GET ${co}/business-profile`]: { legalName: null, ein: null, taxClassification: null, registeredStates: [] },
      [`GET ${co}/transactions`]: { rows: [], total: 0 },
      [`GET ${co}/rules`]: [],
    });
    const main = screen.getByRole("main");
    await waitFor(() =>
      expect(
        within(main)
          .getAllByRole("heading", { level: 2 })
          .map((h) => h.textContent),
      ).toEqual(["Getting started", "Needs you", "Cash", "Expenses", "Revenue", "Estimated tax dates"]),
    );
  });

  test("Needs you keeps the month to lock as a line, as the original did", async () => {
    classic();
    renderHome();
    const needs = await region("Needs you");
    expect(await within(needs).findByText(/August is ready to lock/)).toBeInTheDocument();
  });

  test("Cash: net cash flow with its change, money in and out, coverage, build, the weekly line and each account", async () => {
    classic();
    renderHome();
    const cash = await region("Cash");
    expect(within(cash).getByText("+11,866.84", { selector: ".mb-home__figure" })).toBeVisible();
    expect(within(cash).getByText("+5.8% vs October")).toBeInTheDocument();
    const row = (label: string) => within(cash).getByText(label).closest(".mb-home-facts__row");
    expect(row("Money in")).toHaveTextContent("22,362.94");
    expect(row("Money out")).toHaveTextContent("10,496.10");
    expect(row("Cash coverage")).toHaveTextContent("Not burning");
    expect(row("Monthly build")).toHaveTextContent("+11,866.84");
    expect(within(cash).getByRole("img", { name: /^Weekly net cash flow, 2 weeks/ })).toBeInTheDocument();
    const byAccount = within(cash).getByLabelText("Cash by account");
    expect(within(byAccount).getByText("Everyday Checking").nextElementSibling).toHaveTextContent("123,375.15");
    expect(within(byAccount).getByText("Total cash").nextElementSibling).toHaveTextContent("123,375.15");
  });

  test("Expenses: the total with its change, margin and ratio, and top categories that open the general ledger", async () => {
    classic();
    renderHome();
    const expenses = await region("Expenses");
    expect(within(expenses).getByText("14,468.55", { selector: ".mb-home__figure" })).toBeVisible();
    expect(within(expenses).getByText("-26.9% vs October")).toBeInTheDocument();
    expect(within(expenses).getByText("Net margin").nextElementSibling).toHaveTextContent("35.3%");
    expect(within(expenses).getByText("Expense ratio").nextElementSibling).toHaveTextContent("64.7%");
    const software = within(expenses).getByRole("link", { name: /Software and Subscriptions/ });
    expect(software).toHaveTextContent("4,952.14");
    expect(software).toHaveTextContent("34.2%");
    expect(software).toHaveAttribute("href", `/reports/general-ledger?ledger=l-soft&${NOVEMBER}`);
  });

  test("Revenue: the total with its change, the weekly line and the top categories", async () => {
    classic();
    renderHome();
    const revenue = await region("Revenue");
    expect(within(revenue).getByText("22,362.94", { selector: ".mb-home__figure" })).toBeVisible();
    expect(within(revenue).getByText("-20.3% vs October")).toBeInTheDocument();
    expect(within(revenue).getByRole("img", { name: /^Weekly revenue, 1 week/ })).toBeInTheDocument();
    expect(within(revenue).getByRole("link", { name: /Services Revenue/ })).toHaveAttribute(
      "href",
      `/reports/general-ledger?ledger=l-rev&${NOVEMBER}`,
    );
  });

  test("empty categories say so in words", async () => {
    classic();
    const quiet = {
      ...DASHBOARD,
      expenses: { ...DASHBOARD.expenses, byLedger: [] },
      revenue: { ...DASHBOARD.revenue, byLedger: [] },
    };
    renderHome({ [`GET ${co}/dashboard`]: quiet });
    expect(within(await region("Expenses")).getByText("No expenses in this period")).toBeInTheDocument();
    expect(within(await region("Revenue")).getByText("No revenue in this period")).toBeInTheDocument();
  });

  test("defaults to last month in the address and the period bar, compared with the same days before", async () => {
    classic();
    const { calls } = renderHome();
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(`/?${NOVEMBER}`));
    const bar = (await screen.findByRole("button", { name: "Last month" })).closest(".mb-period-bar");
    expect(bar).not.toBeNull();
    expect(screen.getByRole("main").contains(bar)).toBe(false);
    await waitFor(() => expect(dashboardReads(calls).length).toBeGreaterThan(0));
  });

  test("below 800px the header and the period picker stay on the page", async () => {
    stubPhone();
    classic();
    renderHome();
    const main = screen.getByRole("main");
    expect(await within(main).findByRole("heading", { level: 1, name: "Home" })).toBeInTheDocument();
    expect(await within(main).findByRole("button", { name: "Last month" })).toBeInTheDocument();
    expect(document.querySelector(".mb-period-bar")).toBeNull();
  });

  test("a period in the address is the one read, and an equal-length range is compared plainly", async () => {
    classic();
    const { fetch } = renderHome({}, "/?from=2026-09-01&to=2026-11-30");
    await region("Cash");
    const asked = dashboardUrls(fetch);
    expect(asked.at(-1)?.searchParams.get("from")).toBe("2026-09-01");
    expect(asked.at(-1)?.searchParams.get("to")).toBe("2026-11-30");
    expect(asked.at(-1)?.searchParams.get("compare")).toBeNull();
  });

  test("a whole month asks for the same days of the month before", async () => {
    classic();
    const { fetch } = renderHome({}, `/?${NOVEMBER}`);
    await region("Cash");
    const asked = dashboardUrls(fetch);
    expect(asked.at(-1)?.searchParams.get("compare")).toBe("sameDays");
  });

  test("a failed dashboard read says so; the tax dates still show", async () => {
    classic();
    renderHome({ [`GET ${co}/dashboard`]: apiError(500, "INTERNAL", "Boom") });
    expect(await screen.findByText("Could not load the dashboard: Boom")).toBeInTheDocument();
    expect(await region("Estimated tax dates")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Cash" })).toBeNull();
  });

  test("the read-only mirror has no Needs you", async () => {
    classic();
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const m = `/api/companies/${MIRROR.id}`;
    renderHome({
      [`GET ${m}/mercury/connection`]: NOT_CONNECTED,
      [`GET ${m}/dashboard`]: DASHBOARD,
      [`GET ${m}/tax/money`]: TAX_MONEY,
      [`GET ${m}/business-profile`]: () => new Promise(() => {}),
    });
    await region("Cash");
    expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull();
  });
});

describe("Classic Home's estimated tax dates", () => {
  test("each due date with its period; paid, entered and missing amounts; the next marked in words", async () => {
    classic();
    renderHome();
    const card = await region("Estimated tax dates");
    const rows = within(card).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      "Apr 15, 2026(Jan 1–Mar 31)Paid Apr 14",
      "Jun 15, 2026(Apr 1–May 31)$1,200.00 from Priya (you entered it May 2, 2026)",
      "Sep 15, 2026(Jun 1–Aug 31)No amount entered",
      "Next: Jan 15, 2027(Sep 1–Dec 31)No amount entered",
    ]);
    expect(rows[3]).toHaveClass("mb-home-dates__row--next");
    const missing = within(rows[3] as HTMLElement).getByRole("link", { name: "No amount entered" });
    expect(missing).toHaveAttribute("href", "/taxes/tax-money");
    expect(within(card).getByRole("link", { name: "Due dates from irs.gov" })).toHaveAttribute(
      "href",
      ESTIMATED_2026.source,
    );
  });

  test("the next date against the tax account, in plain arithmetic", async () => {
    classic();
    const dates = TAX_MONEY.dates.map((d) =>
      d.next
        ? {
            ...d,
            amountCents: "200000",
            enteredOn: "2026-12-01",
            progress: { setAsideCents: "150000", toGoCents: "50000", overCents: "0" },
          }
        : d,
    );
    const account = {
      sourceAccountId: "sa-tax",
      name: "Mercury Savings",
      last4: "4410",
      balanceCents: "150000",
      dataThrough: "2026-12-18",
      archived: false,
    };
    renderHome({ [`GET ${co}/tax/money`]: { ...TAX_MONEY, dates, account } });
    const card = await region("Estimated tax dates");
    expect(within(card).getByText("$1,500.00 put aside in Mercury Savings ••4410, toward $2,000.00.")).toBeVisible();
    expect(within(card).getByText("Moving $500.00 more would match the Jan 15 amount.")).toBeVisible();
    expect(within(card).getByText("Using your books through Dec 18, 2026.")).toBeVisible();
  });

  test("an archived tax account says so, with where to choose another", async () => {
    classic();
    const account = {
      sourceAccountId: "sa-tax",
      name: "Old Savings",
      last4: null,
      balanceCents: "0",
      dataThrough: null,
      archived: true,
    };
    renderHome({ [`GET ${co}/tax/money`]: { ...TAX_MONEY, account } });
    const card = await region("Estimated tax dates");
    expect(within(card).getByText(/Your tax account, Old Savings, is archived/)).toBeVisible();
    expect(within(card).getByRole("link", { name: "Tax money" })).toHaveAttribute("href", "/taxes/tax-money");
  });

  test("with more than one owner the dates show without amounts, and say why", async () => {
    classic();
    renderHome({ [`GET ${co}/tax/money`]: { ...TAX_MONEY, tracked: false } });
    const card = await region("Estimated tax dates");
    expect(within(card).getByText(/each owner keeps their own tax money/)).toBeVisible();
    expect(within(card).queryByText("No amount entered")).toBeNull();
    expect(within(card).queryByText(/Paid/)).toBeNull();
  });

  test("a failed read keeps the card with a line and Try again", async () => {
    classic();
    renderHome({ [`GET ${co}/tax/money`]: apiError(500, "INTERNAL", "Boom") });
    const card = await region("Estimated tax dates");
    expect(within(card).getByText("Couldn't load tax dates.")).toBeVisible();
    expect(within(card).getByRole("button", { name: "Try again" })).toBeVisible();
  });
});

describe("Coach Home stays the letter", () => {
  test("no dashboard cards, no tax dates card and no period bar", async () => {
    const { calls } = renderHome();
    await waitFor(() => expect(document.querySelector(".mb-letter")).not.toBeNull());
    expect(document.querySelector(".mb-classic-home")).toBeNull();
    expect(screen.queryByRole("region", { name: "Estimated tax dates" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Expenses" })).toBeNull();
    expect(document.querySelector(".mb-period-bar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Last month" })).toBeNull();
    // Coach writes no period into Home's address.
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
    expect(calls.length).toBeGreaterThan(0);
  });
});

describe("the period picker on Home", () => {
  test("Classic shows it on Home and wherever Coach does; Coach's own rule still leaves Home out", () => {
    expect(classicShowsPeriod("/")).toBe(true);
    expect(showsPeriod("/")).toBe(false);
    for (const path of ["/transactions", "/reports/profit-and-loss", "/money", "/settings", "/questions"]) {
      expect(classicShowsPeriod(path)).toBe(showsPeriod(path));
    }
  });
});
