import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { addDays } from "../src/format/date";
import {
  AppShell,
  BooksApiProvider,
  COMPANY_STORAGE_KEY,
  type Dashboard,
  HomeScreen,
  type MercuryAccount,
  type MercurySyncStatus,
  type NeedsYou,
  type NeedsYouItem,
  type ReconciliationAccount,
  type ReconciliationPeriod,
  type SourceAccount,
} from "../src/index";
import { resetChartRange } from "../src/screens/home/CashCard";
import {
  apiError,
  defaultRoutes,
  ESTIMATED_2026,
  LocationProbe,
  MIRROR,
  mockFetch,
  NOT_CONNECTED,
  sourceAccount,
  stubPhone,
  WORKING,
} from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-11-28";

/** November 2026 to date: revenue 1,234.50 and expenses 20.00; one statement since the lock doesn't match. */
const DASHBOARD: Dashboard = {
  period: { from: "2026-11-01", to: TODAY },
  prior: { from: "2026-10-01", to: "2026-10-28" },
  cash: {
    netCents: "-15750",
    inCents: "12000",
    outCents: "27750",
    netChangePct: -12.5,
    endingCents: "94250",
    coverageMonths: 6,
    monthlyBuildCents: "-15750",
    weekly: [{ weekStart: "2026-10-26", netCents: "-15750", inCents: "12000", outCents: "27750" }],
    byAccount: [{ ledgerId: "checking", name: "Checking", balanceCents: "84250" }],
  },
  expenses: { totalCents: "2000", changePct: 12, netMarginPct: 98.4, expenseRatioPct: 1.6, byLedger: [] },
  revenue: {
    totalCents: "123450",
    changePct: null,
    weekly: [{ weekStart: "2026-10-26", cents: "123450" }],
    byLedger: [],
  },
  attention: { unreviewed: 0, openTasks: 0, uncategorizedCents: "0", bankMismatch: 1, noStatement: 0 },
};

/** Checking, with a statement imported yesterday. */
const CHECKING: SourceAccount = sourceAccount({
  lastImport: { batchId: "b-1", date: "2026-11-27", periodEnd: "2026-11-26" },
});

/** The tax card's answer: the 2026 dates, nothing entered; the next one is Jan 15, 2027. */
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

const needsYou = (items: NeedsYouItem[]): NeedsYou => ({ items, count: items.length, syncedAt: null });
const NOTHING = needsYou([]);
const AI_NOTE: NeedsYouItem = { kind: "aiNote", code: "RATE_LIMITED" };
const READY: NeedsYouItem = { kind: "readyToLock", month: "2026-10", through: "2026-10-31" };
const CPA_READY: NeedsYouItem = { kind: "cpaReady", taxYear: 2025, stepsLeft: 3 };
const NEEDS_CATEGORY: NeedsYouItem = { kind: "needsCategory", total: 4, groups: [] };

function renderHome(extra: Record<string, unknown> = {}, path = "/") {
  const mocked = mockFetch({
    ...defaultRoutes(),
    [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
    [`GET ${co}/source-accounts`]: [CHECKING],
    [`GET ${co}/dashboard`]: DASHBOARD,
    [`GET ${co}/tax/money`]: TAX_MONEY,
    [`GET ${co}/needs-you`]: NOTHING,
    // The getting-started checklist stays loading (so it shows nothing).
    [`GET ${co}/business-profile`]: () => new Promise(() => {}),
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
            <AppShell>
              <Outlet />
            </AppShell>
            <LocationProbe />
          </BooksApiProvider>
        ),
        children: [{ index: true, element: <HomeScreen today={TODAY} /> }],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { urls, calls: mocked.calls, queryClient };
}

/** The letter's headline: the page's one h1, once the letter has loaded (it reads "Home" while loading). */
async function headline(name: string | RegExp): Promise<HTMLElement> {
  return screen.findByRole("heading", { level: 1, name });
}
const main = () => screen.getByRole("main");
/** A figure tile's text, found by its label. */
const tile = (label: string) => within(main()).getByText(label, { selector: ".mb-figure__label" }).parentElement;

const MONTH_TO_DATE = "?from=2026-11-01&to=2026-11-28";
const NINETY = "?from=2026-08-31&to=2026-11-28";
const THIRTY = "?from=2026-10-30&to=2026-11-28";
const LAST_MONTH = "?from=2026-10-01&to=2026-10-31";
const ONE_YEAR = "?from=2025-11-29&to=2026-11-28";
/** The tiles' own month-to-date read, against the same days of October (spec §10a.2), and those days for Kept. */
const TILES = "?from=2026-11-01&to=2026-11-28&compare=sameDays";
const SAME_DAYS = "?from=2026-10-01&to=2026-10-28";
const JUN = "?from=2026-06-01&to=2026-06-30";
const JUL = "?from=2026-07-01&to=2026-07-31";
const AUG = "?from=2026-08-01&to=2026-08-31";
const SEP = "?from=2026-09-01&to=2026-09-30";
/**
 * Every dashboard read Home makes by default: the letter's month to date, the cash card's 90 days and last month (which
 * is also October's bar), the tiles' month to date (also November's bar) and its same days in October, and June to
 * September for the bars.
 */
const HOME_READS = [MONTH_TO_DATE, NINETY, LAST_MONTH, TILES, SAME_DAYS, JUN, JUL, AUG, SEP].sort();

/** The query strings of the dashboard reads Home made, sorted. */
const dashboardReads = (urls: URL[]): string[] =>
  urls
    .filter((u) => u.pathname === `${co}/dashboard`)
    .map((u) => u.search)
    .sort();

/**
 * A cash read from `from` through today: one week per Monday from `firstWeek`, each losing $10.00, ending today at
 * `endingCents`, with six months of cash at that pace.
 */
function cashRead(from: string, firstWeek: string, endingCents: string): Dashboard {
  const weekly: Dashboard["cash"]["weekly"] = [];
  for (let ws = firstWeek; ws <= TODAY; ws = addDays(ws, 7)) {
    weekly.push({ weekStart: ws, netCents: "-1000", inCents: "0", outCents: "1000" });
  }
  const netCents = String(-1000 * weekly.length);
  return { ...DASHBOARD, period: { from, to: TODAY }, cash: { ...DASHBOARD.cash, endingCents, netCents, weekly } };
}

/** The read ending Oct 31, with `endingCents` of cash then. */
const lastMonth = (endingCents: string): Dashboard => ({
  ...DASHBOARD,
  period: { from: "2026-10-01", to: "2026-10-31" },
  cash: { ...DASHBOARD.cash, endingCents },
});

// The clock reads Saturday, November 28 at noon (only `Date` is faked: "synced today at …" is worded from it).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T12:00:00"));
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  resetChartRange();
});

const CONNECTED = { ...NOT_CONNECTED, connected: true, status: "connected", tokenLast4: "1234" };

/** The sync status after a good run at `at`, keeping `names` (Mercury's names, all synced). */
function syncStatus(at: string, names: string[] = []): MercurySyncStatus {
  const accounts = names.map((name, i) => ({
    mercuryAccountId: `mx-${i}`,
    name,
    status: "synced" as const,
    fetched: 0,
    posted: 0,
    pending: 0,
    duplicates: 0,
    held: 0,
    needsReview: 0,
  }));
  return {
    lastRun: { id: "r-1", startedAt: at, finishedAt: at, ok: true, message: null, errorCode: null },
    lastOkAt: at,
    nextRunAfter: null,
    accounts,
    pendingReviewBatches: 0,
    reviewBatches: [],
    lastInvoiceSync: null,
    running: null,
    lastCategorize: null,
  };
}

/** Mercury's checking account, mapped to the books' Checking (`sa-chk`). */
const MERCURY_CHECKING: MercuryAccount = {
  mercuryAccountId: "mx-0",
  source: "accounts",
  name: "Mercury Checking",
  kind: "checking",
  last4: "1111",
  status: "active",
  sourceAccountId: "sa-chk",
  mapping: "user",
  ignored: false,
  proposal: null,
  cardSign: null,
  cardSignEvidence: null,
  syncState: "ready",
  statusText: "",
};

/** An Amex card whose last uploaded statement was added Nov 3. */
const AMEX: SourceAccount = sourceAccount({
  id: "sa-amex",
  name: "Amex",
  kind: "creditCard",
  accountClass: "card",
  lastImport: { batchId: "b-2", date: "2026-11-03", periodEnd: "2026-10-31" },
});

/** A Checking account's reconciliation period ending `endDate` with `status`. */
function period(endDate: string, status: ReconciliationPeriod["status"]): ReconciliationPeriod {
  const statement = status === "ready" || status === "reconciled";
  return {
    month: endDate.slice(0, 7),
    startDate: `${endDate.slice(0, 7)}-01`,
    endDate,
    statement: statement ? { endDate, endingCents: "84250", source: "file" } : null,
    ledgerCents: statement ? "84250" : "0",
    differenceCents: statement ? "0" : null,
    status,
    reconciledAt: status === "reconciled" ? "2026-11-02T10:00:00Z" : null,
    reconciledBy: status === "reconciled" ? "sync" : null,
    locked: false,
  };
}

const recAccount = (sourceAccountId: string, over: Partial<ReconciliationAccount> = {}): ReconciliationAccount => ({
  sourceAccountId,
  name: "Checking",
  kind: "bank",
  ledgerId: `l-${sourceAccountId}`,
  archived: false,
  hasMercuryStatements: false,
  mismatchedOpen: 0,
  noStatementOpen: 0,
  ...over,
});

/** A window with nothing off and nothing missing (0 / 0), and Checking's periods for the year as `periods`. */
function bankRoutes(periods: ReconciliationPeriod[], more: ReconciliationAccount[] = []): Record<string, unknown> {
  return {
    [`GET ${co}/dashboard`]: { ...DASHBOARD, attention: { ...DASHBOARD.attention, bankMismatch: 0, noStatement: 0 } },
    [`GET ${co}/reconciliation/accounts`]: [recAccount("sa-chk"), ...more],
    [`GET ${co}/reconciliation/sa-chk`]: periods,
  };
}

/** The checks the all-clear letter lists, as text. */
async function allClearChecks(): Promise<(string | null)[]> {
  await headline("All clear.");
  const region = screen.getByRole("region", { name: "All clear." });
  return within(region)
    .getAllByRole("listitem")
    .map((li) => li.textContent);
}

describe("Coach Home", () => {
  test("Home has no Needs you list and no period picker; its charts are cash on hand and the tiles' bars", async () => {
    renderHome({
      [`GET ${co}/needs-you`]: needsYou([NEEDS_CATEGORY]),
      [`GET ${co}/dashboard${NINETY}`]: cashRead("2026-08-31", "2026-08-31", "94250"),
    });
    await headline("4 need a category");
    await waitFor(() => expect(within(main()).getAllByRole("img")).toHaveLength(4));
    expect(
      within(main())
        .getAllByRole("img")
        .map((img) => img.getAttribute("aria-label")?.split(",")[0]),
    ).toEqual(["Cash on hand", "Money in", "Money out", "Kept"]);
    expect(screen.queryByRole("region", { name: "Needs you" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Cash" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /period/i })).not.toBeInTheDocument();
    expect(within(main()).queryByRole("combobox")).not.toBeInTheDocument();
    expect(document.title).toBe("Home · Working books · Maslow Books");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  test("the date line, then three figure tiles for this month so far, with their accounting names", async () => {
    const { urls } = renderHome();
    expect(await screen.findByText("Saturday, November 28")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "November so far" })).toBeInTheDocument();
    expect(screen.getByText("Nov 1–28")).toBeInTheDocument();
    await waitFor(() => expect(tile("Money in")).toHaveTextContent("Money in$1,234.50Revenue"));
    expect(tile("Money out")).toHaveTextContent("Money out$20.00Expenses");
    expect(tile("Kept")).toHaveTextContent("Kept$1,214.50Net income");
    expect(tile("Kept")).toHaveClass("mb-figure--kept");
    // Home's reads (spec §5.3, §10a.3): nine, each once; October's bar shares the change chip's read.
    await waitFor(() => expect(dashboardReads(urls)).toEqual(HOME_READS));
    // …and no tenth read follows.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(dashboardReads(urls)).toEqual(HOME_READS);
  });

  test("an old Home link's period is ignored and left alone", async () => {
    const { urls } = renderHome({}, "/?from=2026-01-01&to=2026-01-31");
    await waitFor(() => expect(tile("Kept")).toHaveTextContent("$1,214.50"));
    await waitFor(() => expect(dashboardReads(urls)).toEqual(HOME_READS));
    // …and no tenth read follows.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(dashboardReads(urls)).toEqual(HOME_READS);
    expect(screen.getByTestId("location")).toHaveTextContent("/?from=2026-01-01&to=2026-01-31");
  });

  test("the Questions card links to Questions with the open count", async () => {
    renderHome({ [`GET ${co}/needs-you`]: needsYou([NEEDS_CATEGORY, READY]) });
    const card = await screen.findByRole("link", { name: /^2 questions waiting/ });
    expect(card).toHaveAttribute("href", "/questions");
  });

  test("when nothing waits, a mint panel says so, never 0", async () => {
    renderHome();
    expect(await screen.findByText(/^Nothing is waiting for you\. New questions appear/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /questions waiting/ })).not.toBeInTheDocument();
    expect(main().textContent).not.toMatch(/\b0 questions/);
  });

  test("Coming up shows the next tax date, linking to Tax money", async () => {
    renderHome();
    const coming = await screen.findByRole("region", { name: "Coming up" });
    const line = (await within(coming).findByText("Jan 15, 2027")).closest("li");
    expect(line).toHaveTextContent("Jan 15, 2027Estimated tax No amount entered yet.");
    expect(within(line as HTMLElement).getByRole("link", { name: "Estimated tax" })).toHaveAttribute(
      "href",
      "/taxes/tax-money",
    );
    expect(coming.textContent).not.toMatch(/\$0/);
  });

  test("Coming up says the next tax date is paid once it is marked, not what is set aside (ruling T24)", async () => {
    const paid = {
      ...TAX_MONEY,
      account: {
        sourceAccountId: "sa-savings",
        name: "Mercury Savings",
        last4: "4410",
        balanceCents: "295000",
        dataThrough: "2026-11-20",
        archived: false,
      },
      dates: TAX_MONEY.dates.map((d) =>
        d.next ? { ...d, amountCents: "420000", enteredOn: "2026-10-02", paidOn: "2027-01-10", progress: null } : d,
      ),
    };
    renderHome({ [`GET ${co}/tax/money`]: paid });
    const coming = await screen.findByRole("region", { name: "Coming up" });
    const line = (await within(coming).findByText("Jan 15, 2027")).closest("li");
    expect(line).toHaveTextContent("Jan 15, 2027Estimated tax, $4,200.00 Paid Jan 10, 2027.");
    expect(line?.textContent).not.toMatch(/set aside/);
  });

  test("Coming up lists the month to wrap up and the steps left before sending to your accountant", async () => {
    renderHome({ [`GET ${co}/needs-you`]: needsYou([AI_NOTE, READY, CPA_READY]) });
    const coming = await screen.findByRole("region", { name: "Coming up" });
    expect(await within(coming).findByRole("link", { name: "Wrap up October" })).toHaveAttribute(
      "href",
      "/month-end/lock",
    );
    expect(within(coming).getByRole("link", { name: "Send to your accountant: 3 steps left" })).toHaveAttribute(
      "href",
      "/taxes/year-end?year=2025",
    );
  });
});

/** A `matchMedia` that allows motion (the reduced-motion query does not match). */
function stubMotionAllowed(): void {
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
}

describe("Home's Cash on hand card", () => {
  const cashRegion = () => screen.findByRole("region", { name: "Cash on hand" });

  test("Home shows Cash on hand with a 90-day chart, its text alternative and the runway", async () => {
    renderHome({
      [`GET ${co}/dashboard${NINETY}`]: cashRead("2026-08-31", "2026-08-31", "94250"),
      [`GET ${co}/dashboard${LAST_MONTH}`]: lastMonth("90000"),
    });
    const cash = await cashRegion();
    // Thirteen week ends, Sep 6 to today, each $10.00 above the next.
    const chart = await within(cash).findByRole("img", {
      name: "Cash on hand, 13 weeks, from $942.50 to $1,062.50; today $942.50",
    });
    expect(within(chart.closest("figure") as HTMLElement).getByText("Sep 6")).toBeInTheDocument();
    expect(within(chart.closest("figure") as HTMLElement).getByText("Nov 28")).toBeInTheDocument();
    expect(within(cash).getByText("$942.50", { selector: ".mb-cash__figure" })).toBeInTheDocument();
    expect(await within(cash).findByText("▲ $42.50 since Oct 31")).toBeInTheDocument();
    expect(within(cash).getByText(/at the last 3 months' pace$/)).toHaveTextContent(
      "6 months of cash at the last 3 months' pace",
    );
    expect(within(cash).getByRole("radiogroup", { name: "Chart range" })).toBeInTheDocument();
    expect(within(cash).getByRole("radio", { name: "90D" })).toBeChecked();
    expect(cash).not.toHaveClass("mb-cash--phone");
    // Under reduced motion (jsdom's default here) the line is simply there: no reveal clip over it.
    expect(chart.querySelector(".mb-area__line")).not.toHaveAttribute("clip-path");
    expect(chart.querySelector(".mb-area__reveal")).toBeNull();
  });

  test("the line draws in on first data and again when a new range lands, never on a refetch", async () => {
    stubMotionAllowed();
    try {
      const { queryClient, urls } = renderHome({
        [`GET ${co}/dashboard${NINETY}`]: cashRead("2026-08-31", "2026-08-31", "94250"),
        [`GET ${co}/dashboard${THIRTY}`]: cashRead("2026-10-30", "2026-10-26", "94250"),
      });
      const cash = await cashRegion();
      const line = () => cash.querySelector(".mb-area__line");
      /** The line is drawn in by a growing clip: its clip-path names a clipPath holding the reveal rect. */
      const revealed = () => {
        const id = /^url\(#(.+)\)$/.exec(line()?.getAttribute("clip-path") ?? "")?.[1];
        return id ? cash.querySelector(`clipPath[id="${id}"] .mb-area__reveal`) : null;
      };
      await within(cash).findByRole("img", { name: /^Cash on hand, 13 weeks/ });
      const first = line();
      expect(revealed()).not.toBeNull();
      expect(cash).not.toHaveAttribute("data-switched");
      const ninetyReads = () => dashboardReads(urls).filter((q) => q === NINETY).length;
      expect(ninetyReads()).toBe(1);
      await act(() => queryClient.refetchQueries({ queryKey: ["books", "company", WORKING.id, "dashboard"] }));
      expect(ninetyReads()).toBe(2);
      expect(line()).toBe(first);
      await userEvent.click(within(cash).getByRole("radio", { name: "30D" }));
      await within(cash).findByRole("img", { name: /^Cash on hand, 5 weeks/ });
      expect(line()).not.toBe(first);
      expect(revealed()).not.toBeNull();
      // After a switch the line draws in at interaction speed (the stylesheet keys on this).
      expect(cash).toHaveAttribute("data-switched");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("switching the range keeps the old chart dimmed with Loading… until the new read lands", async () => {
    let land: (d: Dashboard) => void = () => {};
    renderHome({
      [`GET ${co}/dashboard${NINETY}`]: cashRead("2026-08-31", "2026-08-31", "94250"),
      [`GET ${co}/dashboard${THIRTY}`]: () => new Promise<Dashboard>((resolve) => (land = resolve)),
    });
    const cash = await cashRegion();
    const old = await within(cash).findByRole("img", { name: /^Cash on hand, 13 weeks/ });
    expect(within(cash).getByRole("status")).toHaveTextContent(/^$/);
    // Arrow keys move the choice, as in any radio group.
    within(cash).getByRole("radio", { name: "90D" }).focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(within(cash).getByRole("radio", { name: "30D" })).toBeChecked();
    // The 90-day line stays, dimmed, with Loading…, while the 30 days load.
    expect(await within(cash).findByRole("status")).toHaveTextContent("Loading…");
    expect(old).toBeInTheDocument();
    expect(old.closest("figure")).toHaveAttribute("data-stale");
    await act(async () => land(cashRead("2026-10-30", "2026-10-26", "94250")));
    const fresh = await within(cash).findByRole("img", {
      name: "Cash on hand, 5 weeks, from $942.50 to $982.50; today $942.50",
    });
    expect(fresh.closest("figure")).not.toHaveAttribute("data-stale");
    expect(within(cash).getByRole("status")).toHaveTextContent(/^$/);
    // The figure stays the 90-day read's: it never dims or changes with the chart.
    expect(within(cash).getByText("$942.50", { selector: ".mb-cash__figure" })).toBeInTheDocument();
  });

  test("a business whose books start this month shows no chart and no $0", async () => {
    // Books from Wednesday Nov 25: one week, and no cash recorded yet.
    const nothing = { netCents: "0", inCents: "0", outCents: "0", endingCents: "0", monthlyBuildCents: "0" };
    const fresh: Dashboard = {
      ...DASHBOARD,
      period: { from: "2026-11-25", to: TODAY },
      cash: {
        ...DASHBOARD.cash,
        ...nothing,
        coverageMonths: null,
        weekly: [{ weekStart: "2026-11-23", netCents: "0", inCents: "0", outCents: "0" }],
        byAccount: [{ ledgerId: "checking", name: "Checking", balanceCents: "0" }],
      },
    };
    const { urls } = renderHome({
      "GET /api/companies": [{ ...WORKING, closeDate: null, booksStartDate: "2026-11-25" }, MIRROR],
      [`GET ${co}/dashboard?from=2026-11-25&to=2026-11-28`]: fresh,
    });
    const cash = await cashRegion();
    expect(await within(cash).findByText("The chart starts once there are two weeks of data.")).toBeInTheDocument();
    expect(within(cash).queryByRole("img")).not.toBeInTheDocument();
    expect(cash.textContent).not.toMatch(/\$0/);
    expect(cash.textContent).not.toMatch(/Cash grew|since/);
    expect(within(cash).queryByRole("radiogroup")).not.toBeInTheDocument();
    // Every cash read starts at the books' start; there is no last month to compare with.
    const reads = dashboardReads(urls);
    expect(reads).toContain("?from=2026-11-25&to=2026-11-28");
    expect(reads).not.toContain(NINETY);
    expect(reads).not.toContain(LAST_MONTH);
    // The tiles (Review Focus 1): only November has a bar, from the start; no earlier month, and no same days in
    // October, is read, so Kept has no change line against days before the books.
    const tiles = screen.getByRole("region", { name: "November so far" });
    const bars = await within(tiles).findByRole("img", { name: /^Money in/ });
    expect(bars).toHaveAccessibleName(
      "Money in, last 6 months: Jun before the books start, Jul before the books start, Aug before the books start, " +
        "Sep before the books start, Oct before the books start, Nov so far from Nov 25 $1,234.50",
    );
    expect(bars.querySelectorAll(".mb-bars__slot[data-gap]")).toHaveLength(5);
    // No change line on any tile (B13): the same days in October are before the books, so nothing is compared.
    expect(tile("Kept")).toHaveTextContent(/^Kept\$1,214\.50Net income$/);
    for (const label of ["Money in", "Money out", "Kept"]) {
      expect((tile(label) as HTMLElement).querySelector(".mb-figure__note")).toBeNull();
    }
    for (const month of [JUN, JUL, AUG, SEP, SAME_DAYS]) expect(dashboardReads(urls)).not.toContain(month);
  });

  test("books that start mid-way through last month's same days: no change line on any tile (B13)", async () => {
    const { urls } = renderHome({
      "GET /api/companies": [{ ...WORKING, closeDate: null, booksStartDate: "2026-10-15" }, MIRROR],
    });
    const tiles = await screen.findByRole("region", { name: "November so far" });
    await waitFor(() => expect(within(tiles).getAllByRole("img")).toHaveLength(3));
    expect(tile("Money out")).toHaveTextContent(/^Money out\$20\.00Expenses$/);
    expect(tile("Kept")).toHaveTextContent(/^Kept\$1,214\.50Net income$/);
    for (const label of ["Money in", "Money out", "Kept"]) {
      expect((tile(label) as HTMLElement).querySelector(".mb-figure__note")).toBeNull();
    }
    // Kept's earlier read isn't made, clipped or whole.
    const reads = dashboardReads(urls);
    expect(reads).not.toContain(SAME_DAYS);
    expect(reads).not.toContain("?from=2026-10-15&to=2026-10-28");
  });

  test("books that start after today: the tiles show, with no bars", async () => {
    const { urls } = renderHome({
      "GET /api/companies": [{ ...WORKING, closeDate: null, booksStartDate: "2026-12-01" }, MIRROR],
    });
    await waitFor(() => expect(tile("Kept")).toHaveTextContent("Kept$1,214.50Net income"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const tiles = screen.getByRole("region", { name: "November so far" });
    expect(within(tiles).queryAllByRole("img")).toHaveLength(0);
    for (const month of [JUN, JUL, AUG, SEP, LAST_MONTH, SAME_DAYS]) expect(dashboardReads(urls)).not.toContain(month);
  });

  test("a drop in cash reads ▼ in words", async () => {
    renderHome({ [`GET ${co}/dashboard${LAST_MONTH}`]: lastMonth("100250") });
    const cash = await cashRegion();
    const shown = await within(cash).findByText("▼ $60.00 since Oct 31");
    expect(shown).toHaveAttribute("aria-hidden", "true");
    // Screen readers get the word, not the arrow.
    expect(within(cash).getByText("Down $60.00 since Oct 31")).toHaveClass("mb-sr-only");
    expect(shown.closest(".mb-cash__chip")).toHaveAttribute("data-direction", "down");
  });

  test("the range is remembered for the session: switch to 1Y, leave Home, come back to 1Y", async () => {
    const yearRoute = { [`GET ${co}/dashboard${ONE_YEAR}`]: cashRead("2025-11-29", "2025-11-24", "94250") };
    renderHome(yearRoute);
    const cash = await cashRegion();
    await userEvent.click(within(cash).getByRole("radio", { name: "1Y" }));
    await within(cash).findByRole("img", { name: /^Cash on hand, 53 weeks/ });
    cleanup();
    const { urls } = renderHome(yearRoute);
    const again = await cashRegion();
    expect(within(again).getByRole("radio", { name: "1Y" })).toBeChecked();
    expect(await within(again).findByRole("img", { name: /^Cash on hand, 53 weeks/ })).toBeInTheDocument();
    await waitFor(() => expect(dashboardReads(urls)).toContain(ONE_YEAR));
  });

  test("books from 45 days ago: the runway is worked from those days; from 10 days ago: no runway, no switch", async () => {
    // $10,000 today and $1,500 out since Oct 15 (45 days): 10,000 / (1,500 x 30.4375 / 45) = 9.9 months.
    const since = (from: string): Dashboard => ({
      ...DASHBOARD,
      period: { from, to: TODAY },
      cash: { ...DASHBOARD.cash, endingCents: "1000000", netCents: "-150000", coverageMonths: 7.4 },
    });
    const books = (start: string) => ({
      "GET /api/companies": [{ ...WORKING, closeDate: null, booksStartDate: start }, MIRROR],
      [`GET ${co}/dashboard?from=${start}&to=${TODAY}`]: since(start),
    });
    renderHome(books("2026-10-15"));
    let cash = await cashRegion();
    expect(await within(cash).findByText(/of cash at the pace since Oct 15$/)).toHaveTextContent(
      "9.9 months of cash at the pace since Oct 15",
    );
    expect(within(cash).getByRole("radiogroup", { name: "Chart range" })).toBeInTheDocument();
    cleanup();
    renderHome(books("2026-11-19"));
    cash = await cashRegion();
    await within(cash).findByText("$10,000.00", { selector: ".mb-cash__figure" });
    expect(cash.textContent).not.toMatch(/months? of cash|Cash grew/);
    // Every range is the same ten days: there is nothing to switch between.
    expect(within(cash).queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  test("books 30 to 90 days old offer 30D and 90D only (1Y would draw 90D again); a remembered 1Y shows 90D", async () => {
    const since = (from: string): Dashboard => ({ ...DASHBOARD, period: { from, to: TODAY } });
    const books = (start: string) => ({
      "GET /api/companies": [{ ...WORKING, closeDate: null, booksStartDate: start }, MIRROR],
      [`GET ${co}/dashboard?from=${start}&to=${TODAY}`]: since(start),
    });
    // 1Y picked on books that have a year of history: the session remembers it.
    renderHome({ [`GET ${co}/dashboard${ONE_YEAR}`]: cashRead("2025-11-29", "2025-11-24", "94250") });
    await userEvent.click(within(await cashRegion()).getByRole("radio", { name: "1Y" }));
    cleanup();
    renderHome(books("2026-10-15"));
    const cash = await cashRegion();
    const range = within(cash).getByRole("radiogroup", { name: "Chart range" });
    expect(
      within(range)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("value")),
    ).toEqual(["30D", "90D"]);
    expect(within(range).getByRole("radio", { name: "90D" })).toBeChecked();
    await within(cash).findByText(/of cash at the pace since Oct 15$/);
  });

  test("Home order: letter, Getting started, Cash on hand, tiles, Questions, Coming up", async () => {
    renderHome({
      [`GET ${co}/business-profile`]: { legalName: null, ein: null, taxClassification: null, registeredStates: [] },
      [`GET ${co}/transactions`]: { rows: [], total: 0 },
      [`GET ${co}/rules`]: [],
    });
    await headline("All clear.");
    const parts = [
      screen.getByRole("region", { name: "All clear." }),
      await screen.findByRole("region", { name: "Getting started" }),
      await cashRegion(),
      screen.getByRole("region", { name: "November so far" }),
      await screen.findByText(/^Nothing is waiting for you\. New questions appear/),
      await screen.findByRole("region", { name: "Coming up" }),
    ];
    for (const [i, part] of parts.entries()) {
      const next = parts[i + 1];
      if (next) expect(part.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  test("on a phone the range switch sits under the figure", async () => {
    stubPhone();
    try {
      renderHome();
      const cash = await cashRegion();
      const figure = await within(cash).findByText("$942.50", { selector: ".mb-cash__figure" });
      const range = within(cash).getByRole("radiogroup", { name: "Chart range" });
      expect(cash).toHaveClass("mb-cash--phone");
      expect(figure.compareDocumentPosition(range) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(
        within(range)
          .getAllByRole("radio")
          .map((r) => r.getAttribute("value")),
      ).toEqual(["30D", "90D", "1Y"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/** A read of `revenue` money in and `expenses` money out (cents), nothing to compare with. */
const totals = (revenue: string, expenses: string, over: Partial<Dashboard> = {}): Dashboard => ({
  ...DASHBOARD,
  revenue: { ...DASHBOARD.revenue, totalCents: revenue, changePct: null },
  expenses: { ...DASHBOARD.expenses, totalCents: expenses, changePct: null },
  ...over,
});

/** The line a tile shows in the bars' place when a month's read failed. */
const BARS_FAILED = "Couldn't load the last six months.";

describe("Home's month so far tiles", () => {
  const tiles = () => screen.findByRole("region", { name: "November so far" });
  /** A tile's bars: the image, its six slots, and the bars drawn in them. */
  const barsOf = (label: string) => {
    const img = within(tile(label) as HTMLElement).getByRole("img");
    return {
      img,
      slots: Array.from(img.querySelectorAll<HTMLElement>(".mb-bars__slot")),
      bar: (i: number) =>
        img.querySelectorAll<HTMLElement>(".mb-bars__slot")[i]?.querySelector<HTMLElement>(".mb-bars__bar"),
    };
  };

  test("tiles show this month so far with a same-days change line and six bars", async () => {
    const { urls } = renderHome({
      [`GET ${co}/dashboard${TILES}`]: {
        ...DASHBOARD,
        revenue: { ...DASHBOARD.revenue, changePct: 12 },
        expenses: { ...DASHBOARD.expenses, changePct: -5 },
      },
      [`GET ${co}/dashboard${SAME_DAYS}`]: totals("100000", "5000"),
      [`GET ${co}/dashboard${JUN}`]: totals("50000", "10000"),
      [`GET ${co}/dashboard${JUL}`]: totals("60000", "20000"),
      [`GET ${co}/dashboard${AUG}`]: totals("0", "0"),
      [`GET ${co}/dashboard${SEP}`]: totals("80000", "30000"),
      [`GET ${co}/dashboard${LAST_MONTH}`]: totals("90000", "40000", { cash: lastMonth("90000").cash }),
    });
    await tiles();
    await waitFor(() => expect(within(tile("Kept") as HTMLElement).queryByRole("img")).toBeInTheDocument());
    expect(tile("Money in")).toHaveTextContent("Money in$1,234.50Revenue+12% vs the same days in Oct");
    expect(tile("Money out")).toHaveTextContent("Money out$20.00Expenses-5% vs the same days in Oct");
    // Kept's change is in dollars: $1,214.50 now against $950.00 the same days in October.
    await waitFor(() =>
      expect(tile("Kept")).toHaveTextContent("Kept$1,214.50Net income+$264.50 vs the same days in Oct"),
    );
    expect(barsOf("Money in").img).toHaveAccessibleName(
      "Money in, last 6 months: Jun $500.00, Jul $600.00, Aug $0.00, Sep $800.00, Oct $900.00, Nov so far $1,234.50",
    );
    expect(barsOf("Money out").img).toHaveAccessibleName(
      "Money out, last 6 months: Jun $100.00, Jul $200.00, Aug $0.00, Sep $300.00, Oct $400.00, Nov so far $20.00",
    );
    expect(barsOf("Kept").img).toHaveAccessibleName(
      "Kept, last 6 months: Jun $400.00, Jul $400.00, Aug $0.00, Sep $500.00, Oct $500.00, Nov so far $1,214.50",
    );
    const kept = barsOf("Kept");
    expect(kept.img).toHaveClass("mb-bars--kept");
    expect(barsOf("Money in").img).toHaveClass("mb-bars--teal");
    expect(barsOf("Money out").img).toHaveClass("mb-bars--slate");
    expect(kept.slots).toHaveLength(6);
    // This month is the solid one; a month with nothing in or out is a hairline, not a gap.
    expect(kept.bar(5)).toHaveAttribute("data-current");
    expect(kept.slots.filter((s) => s.querySelector("[data-current]"))).toHaveLength(1);
    expect(kept.bar(2)).toHaveAttribute("data-zero");
    expect(kept.slots.some((s) => s.hasAttribute("data-gap"))).toBe(false);
    // Under reduced motion (jsdom's default here) the bars are simply there.
    expect(kept.img).not.toHaveAttribute("data-grow");
    // Nine reads, each once: October's bar is the change chip's read, November's the tiles' own.
    expect(dashboardReads(urls)).toEqual(HOME_READS);
  });

  test("a month before the books start is a gap, not a zero bar", async () => {
    const { urls } = renderHome({
      "GET /api/companies": [{ ...WORKING, closeDate: null, booksStartDate: "2026-08-15" }, MIRROR],
      [`GET ${co}/dashboard?from=2026-08-15&to=2026-08-31`]: totals("30000", "0"),
      [`GET ${co}/dashboard${SEP}`]: totals("0", "0"),
    });
    await tiles();
    await waitFor(() => expect(within(tile("Money in") as HTMLElement).queryByRole("img")).toBeInTheDocument());
    const money = barsOf("Money in");
    expect(money.img).toHaveAccessibleName(
      "Money in, last 6 months: Jun before the books start, Jul before the books start, Aug from Aug 15 $300.00, " +
        "Sep $0.00, Oct $1,234.50, Nov so far $1,234.50",
    );
    // June and July keep their places, empty; August (the books' first month) is drawn; September's $0 is real.
    expect(money.slots).toHaveLength(6);
    expect(money.slots[0]).toHaveAttribute("data-gap");
    expect(money.slots[1]).toHaveAttribute("data-gap");
    expect(money.bar(0)).toBeNull();
    expect(money.bar(1)).toBeNull();
    expect(money.bar(2)).not.toHaveAttribute("data-zero");
    expect(money.bar(3)).toHaveAttribute("data-zero");
    // No month before the start is read; August is read from the start.
    const reads = dashboardReads(urls);
    expect(reads).toContain("?from=2026-08-15&to=2026-08-31");
    expect(reads).not.toContain(JUN);
    expect(reads).not.toContain(JUL);
    expect(reads).not.toContain(AUG);
  });

  test("a losing month shows below the baseline and says lost in words", async () => {
    renderHome({
      [`GET ${co}/dashboard${TILES}`]: totals("1000", "5000"),
      [`GET ${co}/dashboard${SAME_DAYS}`]: totals("1000", "1000"),
      [`GET ${co}/dashboard${LAST_MONTH}`]: totals("10000", "50000", { cash: lastMonth("90000").cash }),
    });
    await tiles();
    await waitFor(() => expect(within(tile("Kept") as HTMLElement).queryByRole("img")).toBeInTheDocument());
    // The figure shows "-$40.00" and a screen reader hears "Lost $40.00" (B12); the change line is a difference, so
    // it never says lost.
    const figure = (tile("Kept") as HTMLElement).querySelector<HTMLElement>(".mb-figure__value");
    await waitFor(() => expect(figure?.querySelector(".mb-sr-only")).toHaveTextContent(/^Lost \$40\.00$/));
    expect(figure?.querySelector('[aria-hidden="true"]')).toHaveTextContent(/^-\$40\.00$/);
    const note = (tile("Kept") as HTMLElement).querySelector(".mb-figure__note");
    await waitFor(() => expect(note).toHaveTextContent(/^-\$40\.00 vs the same days in Oct$/));
    expect(note?.textContent).not.toMatch(/lost/i);
    const kept = barsOf("Kept");
    expect(kept.img).toHaveAccessibleName(
      "Kept, last 6 months: Jun $1,214.50, Jul $1,214.50, Aug $1,214.50, Sep $1,214.50, Oct lost $400.00, " +
        "Nov so far lost $40.00",
    );
    // October and November hang from the baseline; the months that kept money stand on it.
    const base = kept.img.querySelector<HTMLElement>(".mb-bars__base");
    expect(base).not.toBeNull();
    for (const i of [4, 5]) {
      expect(kept.bar(i)).toHaveAttribute("data-negative");
      expect(kept.bar(i)?.style.top).toBe(base?.style.top);
    }
    expect(kept.bar(0)).not.toHaveAttribute("data-negative");
    expect(Number.parseFloat(kept.bar(0)?.style.top ?? "")).toBeLessThan(Number.parseFloat(base?.style.top ?? ""));
    // Money out never lost anything: no baseline drawn there, and no "lost".
    expect(barsOf("Money out").img.querySelector(".mb-bars__base")).toBeNull();
    expect(barsOf("Money out").img.getAttribute("aria-label")).not.toMatch(/lost/);
  });

  test("the bars grow in once on the visit's first data, never on a refetch", async () => {
    stubMotionAllowed();
    try {
      const { queryClient } = renderHome();
      await tiles();
      await waitFor(() => expect(within(tile("Kept") as HTMLElement).queryByRole("img")).toBeInTheDocument());
      const first = barsOf("Kept").bar(5);
      expect(barsOf("Kept").img).toHaveAttribute("data-grow");
      await act(() => queryClient.refetchQueries({ queryKey: ["books", "company", WORKING.id, "dashboard"] }));
      expect(barsOf("Kept").bar(5)).toBe(first);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("a remount on the same visit shows the bars at once, without growing again", async () => {
    stubMotionAllowed();
    // The tiles' read answers at once, until `held` holds it in flight.
    let held: Promise<void> | null = null;
    try {
      const { queryClient } = renderHome({
        [`GET ${co}/dashboard${TILES}`]: () => (held ? held.then(() => DASHBOARD) : DASHBOARD),
      });
      const region = await tiles();
      await waitFor(() => expect(within(tile("Kept") as HTMLElement).queryByRole("img")).toBeInTheDocument());
      const first = barsOf("Kept").bar(5);
      expect(barsOf("Kept").img).toHaveAttribute("data-grow");
      // Resetting the reads drops their data, so the tiles unmount, and mount again when the held read lands.
      let release = () => {};
      held = new Promise((resolve) => {
        release = resolve;
      });
      act(() => {
        void queryClient.resetQueries({ queryKey: ["books", "company", WORKING.id, "dashboard"] });
      });
      await waitFor(() => expect(within(region).queryAllByRole("img")).toHaveLength(0));
      expect(region.querySelector(".mb-figure")).toBeNull();
      release();
      await waitFor(() => expect(within(tile("Kept") as HTMLElement).queryByRole("img")).toBeInTheDocument());
      expect(barsOf("Kept").bar(5)).not.toBe(first);
      expect(barsOf("Kept").img).not.toHaveAttribute("data-grow");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("while the earlier months load, each tile keeps the bars' place with an empty box", async () => {
    renderHome({ [`GET ${co}/dashboard${JUL}`]: () => new Promise(() => {}) });
    const region = await tiles();
    await waitFor(() => expect(tile("Kept")).toHaveTextContent("$1,214.50"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(within(region).queryAllByRole("img")).toHaveLength(0);
    for (const label of ["Money in", "Money out", "Kept"]) {
      const box = (tile(label) as HTMLElement).querySelector(".mb-bars");
      expect(box).not.toBeNull();
      expect(box).not.toHaveAttribute("role");
      expect(box?.childElementCount).toBe(0);
    }
  });

  test("a failed month read says the bars couldn't load, and a failed same-days read leaves out Kept's change", async () => {
    renderHome({
      [`GET ${co}/dashboard${JUL}`]: apiError(500, "INTERNAL", "boom"),
      [`GET ${co}/dashboard${SAME_DAYS}`]: apiError(500, "INTERNAL", "boom"),
    });
    const region = await tiles();
    await waitFor(() => expect(tile("Money out")).toHaveTextContent("+12% vs the same days in Oct"));
    await waitFor(() => expect(within(region).getAllByText(BARS_FAILED)).toHaveLength(3));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(tile("Kept")).toHaveTextContent(new RegExp(`^Kept\\$1,214\\.50Net income${BARS_FAILED}$`));
    expect(within(region).queryAllByRole("img")).toHaveLength(0);
  });
});

describe("Home's letter", () => {
  test("one thing: the first item that asks the owner to act, in the list's words, with a button to it", async () => {
    renderHome({ [`GET ${co}/needs-you`]: needsYou([AI_NOTE, READY, NEEDS_CATEGORY]) });
    await headline("4 need a category");
    // What else waits is counted as the Questions card counts it, in questions.
    expect(screen.getByText("This needs you first. 2 other questions are waiting.")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /^3 questions waiting/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Questions" })).toHaveAttribute("href", "/questions");
    expect(screen.getByText("Based on Checking, statement added Nov 27.")).toBeInTheDocument();
  });

  test("one thing counts the receipts waiting on Questions too", async () => {
    renderHome({
      [`GET ${co}/needs-you`]: needsYou([NEEDS_CATEGORY]),
      [`GET ${co}/receipts`]: [{ id: "r-1" }, { id: "r-2" }],
    });
    await headline("4 need a category");
    expect(screen.getByText("This needs you first. 2 other questions are waiting.")).toBeInTheDocument();
    expect(screen.queryByText("This is the only thing waiting for you.")).not.toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /^3 questions waiting/ })).toBeInTheDocument();
  });

  test("the headline counts transactions, the lead counts questions: one count, named units (R24)", async () => {
    const approve: NeedsYouItem = { kind: "checkAndApprove", total: 10, groups: [] };
    renderHome({
      [`GET ${co}/needs-you`]: needsYou([approve, NEEDS_CATEGORY, AI_NOTE, READY]),
      [`GET ${co}/receipts`]: [{ id: "r-1" }],
    });
    await headline("10 waiting for your OK: check and approve");
    expect(screen.getByText("This needs you first. 4 other questions are waiting.")).toBeInTheDocument();
    // The Questions card and the badge count the same five.
    expect(await screen.findByRole("link", { name: /^5 questions waiting/ })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Questions, 5 waiting" })).toBeInTheDocument();
  });

  test("one other question is named in the singular", async () => {
    renderHome({ [`GET ${co}/needs-you`]: needsYou([NEEDS_CATEGORY, AI_NOTE]) });
    await headline("4 need a category");
    expect(screen.getByText("This needs you first. 1 other question is waiting.")).toBeInTheDocument();
  });

  test("ready to wrap up names the month, and its button opens Wrap up", async () => {
    renderHome({ [`GET ${co}/needs-you`]: needsYou([AI_NOTE, READY, CPA_READY]) });
    await headline("October is ready to wrap up.");
    const letterRegion = screen.getByRole("region", { name: "October is ready to wrap up." });
    expect(within(letterRegion).getByRole("link", { name: "Wrap up October" })).toHaveAttribute(
      "href",
      "/month-end/lock",
    );
    // No write: nothing on Home locks, approves or syncs.
    expect(within(main()).queryByRole("button", { name: /Lock|Approve|Sync/ })).not.toBeInTheDocument();
  });

  test("all clear lists only the checks that ran: no bank-match claim while a statement doesn't match", async () => {
    renderHome();
    expect(await allClearChecks()).toEqual(["✓DoneStatements added for Checking, the newest on Nov 27"]);
  });

  test("all clear lists last month as locked, and claims no bank match over an empty window", async () => {
    const matched = { ...DASHBOARD, attention: { ...DASHBOARD.attention, bankMismatch: 0 } };
    renderHome({
      "GET /api/companies": [{ ...WORKING, closeDate: "2026-10-31" }, MIRROR],
      [`GET ${co}/dashboard`]: matched,
    });
    expect(await allClearChecks()).toEqual([
      "✓DoneStatements added for Checking, the newest on Nov 27",
      "✓DoneOctober is locked",
    ]);
  });

  test("a business whose books start this month claims no bank match: nothing was compared", async () => {
    const zero = { ...DASHBOARD, attention: { ...DASHBOARD.attention, bankMismatch: 0, noStatement: 0 } };
    renderHome({
      "GET /api/companies": [{ ...WORKING, closeDate: null, booksStartDate: "2026-11-01" }, MIRROR],
      [`GET ${co}/dashboard`]: zero,
    });
    expect(await allClearChecks()).toEqual(["✓DoneStatements added for Checking, the newest on Nov 27"]);
    expect(screen.queryByText(/match the bank statements/)).not.toBeInTheDocument();
  });

  test("Mercury and an uploaded card: the sync time for synced accounts, the upload date for the card", async () => {
    renderHome({
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/sync/status`]: syncStatus("2026-11-28T07:42:00", ["Mercury Checking"]),
      [`GET ${co}/mercury/accounts`]: [MERCURY_CHECKING],
      [`GET ${co}/source-accounts`]: [CHECKING, AMEX],
    });
    // The card's statement is 25 days old: only the sync is listed as checked.
    expect(await allClearChecks()).toEqual(["✓DoneMercury Checking synced today at 7:42 AM"]);
    expect(
      screen.getByText("Based on Checking, synced today at 7:42 AM, and Amex, statement added Nov 3."),
    ).toBeInTheDocument();
  });

  test("all clear claims the bank match once a statement in the window was compared and matched", async () => {
    const { urls } = renderHome(bankRoutes([period("2026-09-30", "ready"), period("2026-10-31", "ready")]));
    await headline("All clear.");
    expect(screen.getByText("Your books match the bank statements through Oct 31")).toBeInTheDocument();
    // The periods of the year the window ends in, for the live account only.
    const asked = urls.filter((u) => u.pathname.startsWith(`${co}/reconciliation/`)).map((u) => u.pathname + u.search);
    expect(asked).toEqual([`${co}/reconciliation/accounts`, `${co}/reconciliation/sa-chk?year=2026`]);
  });

  test("a window where nothing was compared (0 of 0) claims no bank match, even with a statement after it", async () => {
    // Checking's latest statement ends Nov 26, after the window: it says nothing about October (R26).
    renderHome(bankRoutes([period("2026-09-30", "nothingToReconcile"), period("2026-10-31", "nothingToReconcile")]));
    expect(await allClearChecks()).toEqual(["✓DoneStatements added for Checking, the newest on Nov 27"]);
    expect(screen.queryByText(/match the bank statements/)).not.toBeInTheDocument();
  });

  test("a match before the lock, or on an archived account, is not a match in the window", async () => {
    renderHome({
      ...bankRoutes(
        [period("2026-09-30", "ready"), period("2026-10-31", "nothingToReconcile")],
        [recAccount("sa-old", { archived: true })],
      ),
      "GET /api/companies": [{ ...WORKING, closeDate: "2026-09-30" }, MIRROR],
      [`GET ${co}/reconciliation/sa-old`]: [period("2026-10-31", "reconciled")],
    });
    await headline("All clear.");
    expect(screen.queryByText(/match the bank statements/)).not.toBeInTheDocument();
  });

  test("a failed read of the periods claims no bank match, and still writes the letter", async () => {
    renderHome({ ...bankRoutes([]), [`GET ${co}/reconciliation/sa-chk`]: apiError(500, "INTERNAL", "Boom") });
    expect(await allClearChecks()).toEqual(["✓DoneStatements added for Checking, the newest on Nov 27"]);
  });

  test("with a statement that doesn't match, the periods are never read", async () => {
    const { urls } = renderHome();
    await headline("All clear.");
    expect(urls.some((u) => u.pathname.startsWith(`${co}/reconciliation`))).toBe(false);
  });

  test("no data at all: can't tell yet, naming what's missing, with a way to upload (Review Focus 1)", async () => {
    renderHome({ [`GET ${co}/source-accounts`]: [sourceAccount()] });
    await headline("Can't tell yet.");
    // The no-data text already asks for a statement, so the lead says it once (no "Upload your latest statement").
    expect(
      screen.getByText(
        "Nothing has been synced or imported yet. Connect your bank or upload a statement so the app has something to check.",
        { exact: true },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Upload your latest statement/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Upload a statement" })).toHaveAttribute("href", "/import");
    expect(screen.getByText("No bank data yet: nothing has been synced or imported.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sync" })).not.toBeInTheDocument();
  });

  test("a statement older than 7 days, no Mercury: can't tell yet, and the lead asks for the latest statement", async () => {
    renderHome({ [`GET ${co}/source-accounts`]: [AMEX] });
    await headline("Can't tell yet.");
    expect(
      screen.getByText("Your bank data was last updated Nov 3. Upload your latest statement to catch up."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Upload a statement" })).toHaveAttribute("href", "/import");
  });

  test("Mercury synced more than 7 days ago: can't tell yet, and Sync catches up", async () => {
    const status = syncStatus("2026-11-20T09:02:00");
    renderHome({
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/sync/status`]: status,
      [`GET ${co}/mercury/accounts`]: [],
      [`GET ${co}/source-accounts`]: [sourceAccount()],
    });
    await headline("Can't tell yet.");
    expect(
      screen.getByText("Your bank data was last updated Nov 20. Press Sync at the top to catch up."),
    ).toBeInTheDocument();
    expect(screen.getByText("Based on Mercury, synced Nov 20 at 9:02 AM.")).toBeInTheDocument();
  });

  test("a sync problem says can't tell yet and leads to Questions", async () => {
    const problem: NeedsYouItem = {
      kind: "syncProblem",
      code: "NETWORK_ERROR",
      message: "Couldn't reach Mercury.",
      fix: "tryAgain",
      mercuryAccountId: null,
    };
    renderHome({ [`GET ${co}/needs-you`]: needsYou([problem, NEEDS_CATEGORY]) });
    await headline("Can't tell yet.");
    expect(screen.getByRole("link", { name: "See how to fix it" })).toHaveAttribute("href", "/questions");
  });

  test("a failed Needs you load never reads as all clear", async () => {
    renderHome({ [`GET ${co}/needs-you`]: apiError(500, "INTERNAL", "Boom") });
    await headline("Can't tell yet.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("All clear.")).not.toBeInTheDocument();
    // Nor does the Questions card reassure: it says it couldn't load, and links to Questions.
    expect(await screen.findByText(/^Couldn't load what's waiting for you\./)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is waiting for you/)).not.toBeInTheDocument();
  });

  test("a failed receipts load never reads as nothing waiting", async () => {
    renderHome({ [`GET ${co}/receipts`]: apiError(500, "INTERNAL", "Boom") });
    await headline("All clear.");
    expect(await screen.findByText(/^Couldn't load what's waiting for you\./)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing is waiting for you/)).not.toBeInTheDocument();
    expect(screen.getByText(/^Receipts to match may also wait on Questions\./)).toBeInTheDocument();
  });
});

describe("Home on the read-only mirror", () => {
  test("reads no Needs you, offers nothing to do, and says nothing needs you", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const mirror = `/api/companies/${MIRROR.id}`;
    const { calls } = renderHome({
      [`GET ${mirror}/source-accounts`]: [CHECKING],
      [`GET ${mirror}/dashboard`]: DASHBOARD,
      [`GET ${mirror}/tax/money`]: TAX_MONEY,
      [`GET ${mirror}/needs-you`]: needsYou([NEEDS_CATEGORY]),
      [`GET ${mirror}/business-profile`]: () => new Promise(() => {}),
    });
    await headline("A read-only copy of the books.");
    expect(screen.getByText("This is a read-only copy of the books. Nothing here needs you.")).toBeInTheDocument();
    const letterRegion = screen.getByRole("region", { name: "A read-only copy of the books." });
    expect(within(letterRegion).queryByRole("link")).not.toBeInTheDocument();
    expect(within(main()).queryByRole("button")).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith("/needs-you"))).toBe(false);
  });
});
