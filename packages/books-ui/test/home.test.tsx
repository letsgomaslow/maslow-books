import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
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
import {
  apiError,
  defaultRoutes,
  ESTIMATED_2026,
  LocationProbe,
  MIRROR,
  mockFetch,
  NOT_CONNECTED,
  sourceAccount,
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
  return { urls, calls: mocked.calls };
}

/** The letter's headline: the page's one h1, once the letter has loaded (it reads "Home" while loading). */
async function headline(name: string | RegExp): Promise<HTMLElement> {
  return screen.findByRole("heading", { level: 1, name });
}
const main = () => screen.getByRole("main");
/** A figure tile's text, found by its label. */
const tile = (label: string) => within(main()).getByText(label, { selector: ".mb-figure__label" }).parentElement;

// The clock reads Saturday, November 28 at noon (only `Date` is faked: "synced today at …" is worded from it).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-28T12:00:00"));
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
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
  test("Home has no Needs you list, no charts and no period picker", async () => {
    renderHome({ [`GET ${co}/needs-you`]: needsYou([NEEDS_CATEGORY]) });
    await headline("4 need a category");
    expect(screen.queryByRole("region", { name: "Needs you" })).not.toBeInTheDocument();
    expect(within(main()).queryByRole("img")).not.toBeInTheDocument();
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
    const asked = urls.filter((u) => u.pathname === `${co}/dashboard`);
    expect(asked.map((u) => u.search)).toEqual(["?from=2026-11-01&to=2026-11-28"]);
  });

  test("an old Home link's period is ignored and left alone", async () => {
    const { urls } = renderHome({}, "/?from=2026-01-01&to=2026-01-31");
    await waitFor(() => expect(tile("Kept")).toHaveTextContent("$1,214.50"));
    const asked = urls.filter((u) => u.pathname === `${co}/dashboard`);
    expect(asked.map((u) => u.search)).toEqual(["?from=2026-11-01&to=2026-11-28"]);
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
