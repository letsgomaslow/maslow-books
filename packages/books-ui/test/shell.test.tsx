import { useQueryClient } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { matchRoutes, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, test, vi } from "vitest";
import { routes as appRoutes } from "../../../apps/books-local/src/routes";
import { useHashTarget } from "../src/components/useHashTarget";
import {
  AppShell,
  COMPANY_STORAGE_KEY,
  type MercurySyncResult,
  type MercurySyncStatus,
  NotFoundScreen,
  PageHeader,
  pickCompany,
  syncStatusPollMs,
  useCompany,
  useSetReview,
  withoutCompanyIds,
} from "../src/index";
import {
  apiError,
  defaultRoutes,
  MIRROR,
  mockFetch,
  NOT_CONNECTED,
  renderInShell,
  stubPhone,
  TestProviders,
  WORKING,
} from "./helpers";

const BANNER = "Mercury mirror — read-only copy for comparison";

function Probe() {
  const { company, readOnly } = useCompany();
  const setReview = useSetReview();
  const [error, setError] = useState("");
  const tryWrite = () =>
    setReview.mutateAsync({ entryIds: ["e1"], status: "reviewed" }).catch((e: { code?: string }) => {
      setError(e.code ?? "unknown");
    });
  return (
    <div>
      <p>{`company:${company?.name ?? "none"} readOnly:${String(readOnly)}`}</p>
      <button type="button" onClick={tryWrite}>
        Try write
      </button>
      <p>{`error:${error}`}</p>
    </div>
  );
}

function renderShell(fetchImpl: typeof fetch) {
  return render(
    <TestProviders fetch={fetchImpl}>
      <AppShell>
        <Probe />
      </AppShell>
    </TestProviders>,
  );
}

describe("AppShell and company selection", () => {
  test("opens on Working books with no banner, the five tabs and no sidebar", async () => {
    renderShell(mockFetch(defaultRoutes()).fetch);
    expect(await screen.findByText("company:Working books readOnly:false")).toBeInTheDocument();
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument();
    const nav = within(header()).getByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link")).toHaveLength(5);
    expect(screen.queryByRole("navigation", { name: "Books" })).not.toBeInTheDocument();
    expect(document.querySelector(".mb-sidebar")).toBeNull();
  });

  test("mirror banner and disabled writes", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const { fetch, calls } = mockFetch({ ...defaultRoutes(), "GET /api/companies": [MIRROR] });
    renderShell(fetch);
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    expect(screen.getByText("company:Mercury mirror readOnly:true")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try write" }));
    expect(await screen.findByText("error:READ_ONLY_COMPANY")).toBeInTheDocument();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  test('an unknown path shows "We can\'t find that page" and Back to Home', async () => {
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch} initialPath="/no/such/page">
        <AppShell>
          <Routes>
            <Route path="*" element={<NotFoundScreen />} />
          </Routes>
        </AppShell>
      </TestProviders>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "We can't find that page" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("The link may be old, or the page may have moved.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Home" })).toHaveAttribute("href", "/");
    expect(screen.queryByText(/not built yet/)).not.toBeInTheDocument();
  });

  test("nav links keep the selected period", async () => {
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch} initialPath="/transactions?from=2026-03-01&to=2026-03-31&entry=e1">
        <AppShell>
          <PageHeader title="Transactions" />
        </AppShell>
      </TestProviders>,
    );
    const pills = await screen.findByRole("navigation", { name: "In this section" });
    expect(within(pills).getByRole("link", { name: "Reports" })).toHaveAttribute(
      "href",
      "/reports/profit-and-loss?from=2026-03-01&to=2026-03-31",
    );
    expect(within(pills).getByRole("link", { name: "Transactions" })).toHaveAttribute("aria-current", "page");
    const tabs = screen.getByRole("navigation", { name: "Main" });
    expect(within(tabs).getByRole("link", { name: "Taxes" })).toHaveAttribute(
      "href",
      "/taxes/tax-money?from=2026-03-01&to=2026-03-31",
    );
    expect(within(tabs).getByRole("link", { name: "Money" })).toHaveAttribute("aria-current", "page");
  });

  test("an unknown stored company falls back to Working books", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, "gone");
    const { fetch } = mockFetch(defaultRoutes());
    renderShell(fetch);
    await waitFor(() => expect(screen.getByText("company:Working books readOnly:false")).toBeInTheDocument());
  });
});

const tabNames = (nav: HTMLElement): string[] =>
  within(nav)
    .getAllByRole("link")
    .map((a) => a.textContent ?? "");
const mainNav = () => screen.getByRole("navigation", { name: "Main" });
const questionsTab = () => within(mainNav()).getByRole("link", { name: /^Questions/ });

describe("the header tabs", () => {
  test("the header shows five tabs in order and marks the current area", async () => {
    render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath="/reports/balance-sheet">
        <AppShell />
      </TestProviders>,
    );
    const nav = within(header()).getByRole("navigation", { name: "Main" });
    expect(tabNames(nav)).toEqual(["Home", "Questions", "Money", "Taxes", "Settings"]);
    const current = within(nav)
      .getAllByRole("link")
      .filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.textContent)).toEqual(["Money"]);
  });

  test("the Questions tab is current on /reconciliation, /cleanup-tasks and /month-end/lock", async () => {
    for (const path of ["/reconciliation", "/cleanup-tasks/card-payments", "/month-end/lock"]) {
      const { unmount } = render(
        <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath={path}>
          <AppShell />
        </TestProviders>,
      );
      expect(questionsTab()).toHaveAttribute("aria-current", "page");
      expect(within(mainNav()).getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
      unmount();
    }
  });

  test("the Questions badge adds Needs you and receipts waiting", async () => {
    renderShell(
      mockFetch({
        ...defaultRoutes(),
        [`GET ${co}/needs-you`]: { items: [], count: 3, syncedAt: null },
        [`GET ${co}/receipts`]: [{}, {}],
      }).fetch,
    );
    const tab = await within(mainNav()).findByRole("link", { name: "Questions, 5 waiting" });
    expect(tab).toHaveTextContent(/^Questions5$/);
    expect(tab).toHaveAttribute("href", "/questions");
  });

  test("no badge when nothing waits, never 0", async () => {
    const routes = { ...defaultRoutes(), [`GET ${co}/needs-you`]: { items: [], count: 0, syncedAt: null } };
    const { fetch, calls } = mockFetch(routes);
    renderShell(fetch);
    await waitFor(() => expect(calls.some((c) => c.path === `${co}/needs-you`)).toBe(true));
    await waitFor(() => expect(calls.some((c) => c.path === `${co}/receipts`)).toBe(true));
    expect(questionsTab()).toHaveAccessibleName("Questions");
    expect(questionsTab()).toHaveTextContent(/^Questions$/);
    expect(within(mainNav()).queryByText("0")).toBeNull();
  });

  test("? in the header opens Help", async () => {
    renderInShell("/", defaultRoutes(), [
      { index: true, element: <p>Home screen</p> },
      { path: "help", element: <p>Help page</p> },
    ]);
    const help = await within(header()).findByRole("link", { name: "Help" });
    expect(help).toHaveAttribute("href", "/help");
    expect(help).toHaveTextContent("?");
    await userEvent.click(help);
    expect(await screen.findByText("Help page")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/help$/);
    // Help has no tab of its own: Home stays lit, as for a page outside the five areas.
    expect(within(mainNav()).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  });

  test.each(["/questions", "/money", "/for-your-accountant"])(
    "switching business on /questions, /money or /for-your-accountant stays on the page (%s)",
    async (path) => {
      const other = { ...WORKING, id: "co-other", name: "Other books" };
      renderInShell(path, { ...defaultRoutes(), "GET /api/companies": [WORKING, other, MIRROR] }, [
        { path: path.slice(1), element: <p>The page</p> },
      ]);
      const select = await within(header()).findByRole("combobox", { name: "Business" });
      await userEvent.selectOptions(select, "Other books");
      await waitFor(() => expect(select).toHaveValue("co-other"));
      expect(screen.getByTestId("location")).toHaveTextContent(new RegExp(`^${path}$`));
      expect(screen.getByText("The page")).toBeInTheDocument();
      cleanup();
    },
  );

  test("a business without a Mercury token shows no Sync and no badge when nothing waits", async () => {
    const { calls } = renderHeader(
      headerRoutes({
        [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
        [`GET ${co}/needs-you`]: { items: [], count: 0, syncedAt: null },
      }),
    );
    await screen.findByText("Home screen");
    await waitFor(() => expect(calls.some((c) => c.path === `${co}/mercury/connection`)).toBe(true));
    await waitFor(() => expect(calls.some((c) => c.path === `${co}/needs-you`)).toBe(true));
    expect(within(header()).queryByRole("button", { name: /Sync/ })).toBeNull();
    expect(questionsTab()).toHaveAccessibleName("Questions");
  });

  it("keeps every existing address", () => {
    const addresses = [
      "/",
      "/transactions",
      "/import",
      "/import/b-1",
      "/receipts",
      "/transactions/mercury-comparison",
      "/reconciliation",
      "/cleanup-tasks",
      "/cleanup-tasks/card-payments",
      "/month-end/lock",
      "/reports/profit-and-loss",
      "/reports/balance-sheet",
      "/reports/cash-flow",
      "/taxes/year-end",
      "/taxes/tax-money",
      "/taxes/contractors",
      "/taxes/summary",
      "/invoices",
      "/accounts",
      "/chart-of-accounts",
      "/rules",
      "/settings",
      "/journal-entries",
      "/reports/general-ledger",
      "/reports/trial-balance",
      "/reports/prior-period-corrections",
      "/taxes/mapping",
      "/help",
      "/money",
      "/for-your-accountant",
    ];
    for (const address of addresses) {
      const leaf = matchRoutes(appRoutes, address)?.at(-1)?.route;
      expect({ address, found: leaf !== undefined && leaf.path !== "*" }).toEqual({ address, found: true });
    }
    expect(matchRoutes(appRoutes, "/no/such/page")?.at(-1)?.route.path).toBe("*");
  });

  it("/taxes opens Tax money, keeping the period", async () => {
    vi.stubGlobal("fetch", mockFetch(defaultRoutes()).fetch);
    const { createMemoryRouter, RouterProvider } = await import("react-router");
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/taxes?from=2026-01-01&to=2026-03-31"] });
    const { unmount } = render(<RouterProvider router={router} />);
    await waitFor(() => {
      const { pathname, search } = router.state.location;
      expect(pathname + search).toBe("/taxes/tax-money?from=2026-01-01&to=2026-03-31");
    });
    unmount();
  });

  it("sends /reports to its first report", async () => {
    vi.stubGlobal("fetch", mockFetch(defaultRoutes()).fetch);
    const { createMemoryRouter, RouterProvider } = await import("react-router");
    // No period given: the period picker adds its own, so only the address is compared.
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/reports"] });
    const { unmount } = render(<RouterProvider router={router} />);
    await waitFor(() => expect(router.state.location.pathname).toBe("/reports/profit-and-loss"));
    unmount();
  });
});

function Refetcher() {
  const queryClient = useQueryClient();
  return (
    <button type="button" onClick={() => void queryClient.refetchQueries({ type: "active" })}>
      Refetch now
    </button>
  );
}

describe("unreachable banner", () => {
  it("keeps data already on screen, shows one banner, and clears it on Try again", async () => {
    let down = false;
    const gate = (answer: unknown) => () => {
      if (down) throw new TypeError("Failed to fetch");
      return answer;
    };
    const { fetch } = mockFetch({
      ...defaultRoutes(),
      [`GET /api/companies/${WORKING.id}/needs-you`]: gate({ items: [], count: 1, syncedAt: null }),
      [`GET /api/companies/${WORKING.id}/receipts`]: gate([{}, {}]),
    });
    render(
      <TestProviders fetch={fetch}>
        <AppShell>
          <Refetcher />
        </AppShell>
      </TestProviders>,
    );
    const waiting = "Questions, 3 waiting";
    expect(await within(mainNav()).findByRole("link", { name: waiting })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    down = true;
    await userEvent.click(screen.getByRole("button", { name: "Refetch now" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Can't reach Maslow Books. It may have stopped.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(within(mainNav()).getByRole("link", { name: waiting })).toBeInTheDocument();

    down = false;
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(within(mainNav()).getByRole("link", { name: waiting })).toBeInTheDocument();
  });
});

const co = `/api/companies/${WORKING.id}`;
const CONNECTED = { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" } as const;
/** 9:02 AM today, local time (so the text doesn't depend on the test machine's time zone). */
const nineToday = (() => {
  const d = new Date();
  d.setHours(9, 2, 0, 0);
  return d.toISOString();
})();
const SYNCED: MercurySyncStatus = {
  lastRun: { id: "run-1", startedAt: nineToday, finishedAt: nineToday, ok: true, message: null, errorCode: null },
  lastOkAt: nineToday,
  nextRunAfter: null,
  accounts: [],
  pendingReviewBatches: 0,
  reviewBatches: [],
  lastInvoiceSync: null,
  running: null,
  lastCategorize: null,
};
const RESULT: MercurySyncResult = { ok: true, accounts: [], errorCode: null, message: null, categorize: null };

function headerRoutes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...defaultRoutes(),
    [`GET ${co}/mercury/connection`]: CONNECTED,
    [`GET ${co}/mercury/sync/status`]: SYNCED,
    [`GET ${co}/needs-you`]: { items: [], count: 0, syncedAt: nineToday },
    ...extra,
  };
}
const renderHeader = (r: Record<string, unknown>) =>
  renderInShell("/", r, [{ index: true, element: <p>Home screen</p> }]);
const header = () => screen.getByRole("banner");

describe("the header Sync", () => {
  test("the header has one Sync button that shows Syncing… and is aria-disabled while running", async () => {
    let finish: (r: MercurySyncResult) => void = () => {};
    const { calls } = renderHeader(
      headerRoutes({
        [`POST ${co}/mercury/sync`]: () =>
          new Promise<MercurySyncResult>((resolve) => {
            finish = resolve;
          }),
      }),
    );
    const sync = await within(header()).findByRole("button", { name: "Sync" });
    expect(await within(header()).findByText("Synced today at 9:02 AM")).toBeInTheDocument();
    expect(within(header()).getAllByRole("button", { name: /Sync/ })).toHaveLength(1);
    await userEvent.click(sync);
    const running = await within(header()).findByRole("button", { name: "Syncing…" });
    expect(running).toHaveAttribute("aria-disabled", "true");
    expect(running).toBeEnabled();
    await userEvent.click(running);
    expect(calls.filter((c) => c.method === "POST" && c.path === `${co}/mercury/sync`)).toHaveLength(1);
    finish(RESULT);
    const idle = await within(header()).findByRole("button", { name: "Sync" });
    expect(idle).not.toHaveAttribute("aria-disabled");
  });

  test("a run in its categorize step reads Categorizing…, aria-disabled; a press sends nothing", async () => {
    const { calls } = renderHeader(
      headerRoutes({ [`GET ${co}/mercury/sync/status`]: { ...SYNCED, running: "categorize" } }),
    );
    const button = await within(header()).findByRole("button", { name: "Categorizing…" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(button);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  test("after a failed run: Sync stopped. See Needs you, a link to Questions", async () => {
    const failed = { ...SYNCED, lastRun: { ...SYNCED.lastRun, ok: false, message: "Couldn't reach Mercury." } };
    renderHeader(headerRoutes({ [`GET ${co}/mercury/sync/status`]: failed }));
    const link = await within(header()).findByRole("link", { name: "Sync stopped. See Needs you" });
    expect(link).toHaveAttribute("href", "/questions");
  });

  test("a run the header didn't start: when it ends, the Questions badge and Home refresh (I1)", async () => {
    let statusCalls = 0;
    const running: MercurySyncStatus = { ...SYNCED, running: "sync" };
    const ended: MercurySyncStatus = { ...SYNCED, lastRun: SYNCED.lastRun && { ...SYNCED.lastRun, id: "run-2" } };
    renderHeader(
      headerRoutes({
        [`GET ${co}/mercury/sync/status`]: () => (statusCalls++ === 0 ? running : ended),
        // The list changes only once the run has ended.
        [`GET ${co}/needs-you`]: () => ({ items: [], count: statusCalls > 1 ? 2 : 0, syncedAt: nineToday }),
      }),
    );
    expect(await within(header()).findByRole("button", { name: "Syncing…" })).toBeInTheDocument();
    // The 2 s poll sees the run end: the company's figures are read again, the count included.
    const tab = await within(mainNav()).findByRole("link", { name: "Questions, 2 waiting" }, { timeout: 4000 });
    expect(tab).toHaveAttribute("href", "/questions");
    expect(within(header()).getByRole("button", { name: "Sync" })).toBeInTheDocument();
  });

  test("a new run seen while idle (the daily schedule) refreshes the figures too (I1)", async () => {
    let statusCalls = 0;
    const later: MercurySyncStatus = { ...SYNCED, lastRun: SYNCED.lastRun && { ...SYNCED.lastRun, id: "run-2" } };
    const { queryClient } = renderHeader(
      headerRoutes({
        [`GET ${co}/mercury/sync/status`]: () => (statusCalls++ === 0 ? SYNCED : later),
        [`GET ${co}/needs-you`]: () => ({ items: [], count: statusCalls > 1 ? 4 : 0, syncedAt: nineToday }),
      }),
    );
    await within(header()).findByText("Synced today at 9:02 AM");
    expect(questionsTab()).toHaveAccessibleName("Questions");
    // The slow poll's next read, done here at once.
    await queryClient.refetchQueries({ predicate: (q) => q.queryKey.includes("sync-status") });
    expect(await within(mainNav()).findByRole("link", { name: "Questions, 4 waiting" })).toBeInTheDocument();
  });

  test("the status is read every 2 s during a run, else every minute (I1)", () => {
    expect(syncStatusPollMs(null, false)).toBe(60_000);
    expect(syncStatusPollMs("sync", false)).toBe(2000);
    expect(syncStatusPollMs("categorize", false)).toBe(2000);
    expect(syncStatusPollMs(null, true)).toBe(2000);
  });

  test("a press while a run the header hadn't seen is going shows Syncing…, never an error (#70)", async () => {
    let statusCalls = 0;
    renderHeader(
      headerRoutes({
        [`GET ${co}/mercury/sync/status`]: () => (statusCalls++ === 0 ? SYNCED : { ...SYNCED, running: "sync" }),
        [`POST ${co}/mercury/sync`]: apiError(409, "SYNC_RUNNING", "A sync is already running for this business."),
      }),
    );
    await userEvent.click(await within(header()).findByRole("button", { name: "Sync" }));
    const running = await within(header()).findByRole("button", { name: "Syncing…" });
    expect(running).toHaveAttribute("aria-disabled", "true");
    await waitFor(() => expect(statusCalls).toBeGreaterThan(1));
    expect(within(header()).getByRole("button", { name: "Syncing…" })).toBeInTheDocument();
    expect(screen.queryByText(/Could not sync/)).toBeNull();
  });

  test("a business with no Mercury token still shows the Questions badge (M4)", async () => {
    renderHeader(
      headerRoutes({
        [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
        [`GET ${co}/needs-you`]: { items: [], count: 2, syncedAt: null },
      }),
    );
    const tab = await within(mainNav()).findByRole("link", { name: "Questions, 2 waiting" });
    expect(tab).toHaveAttribute("href", "/questions");
    expect(within(header()).queryByRole("button", { name: /Sync/ })).toBeNull();
  });

  test("no Sync in the header before a token is saved", async () => {
    const { calls } = renderHeader(headerRoutes({ [`GET ${co}/mercury/connection`]: NOT_CONNECTED }));
    await screen.findByText("Home screen");
    await waitFor(() => expect(calls.some((c) => c.path === `${co}/mercury/connection`)).toBe(true));
    expect(within(header()).queryByRole("button", { name: /Sync/ })).toBeNull();
    expect(calls.some((c) => c.path === `${co}/mercury/sync/status`)).toBe(false);
  });
});

describe("withoutCompanyIds", () => {
  test("drops every id that belongs to one company and keeps the period, tabs and filters", () => {
    const params = new URLSearchParams(
      "from=2026-01-01&to=2026-03-31&entry=e1&correct=e4&category=meals&account=sa-1&ledger=l1&page=3" +
        "&tab=card&review=unreviewed&method=auto&status=resolved&freq=quarterly&q=coffee",
    );
    expect(withoutCompanyIds(params).toString()).toBe(
      "from=2026-01-01&to=2026-03-31&tab=card&review=unreviewed&method=auto&status=resolved&freq=quarterly&q=coffee",
    );
    expect(params.get("entry")).toBe("e1");
  });
});

describe("pickCompany", () => {
  const acme = { ...WORKING, id: "acme", name: "Acme" };
  const demo = { ...WORKING, id: "demo", name: "Demo", isDemo: true };
  test("a stored real business wins; a stored demo outside demo mode does not", () => {
    expect(pickCompany([acme, MIRROR, demo], "acme", false)?.id).toBe("acme");
    expect(pickCompany([demo, acme], "demo", false)?.id).toBe("acme");
  });
  test("a stored mirror falls back to the working business", () => {
    expect(pickCompany([acme, MIRROR], MIRROR.id, false)?.id).toBe("acme");
  });
  test("the mirror alone is still picked", () => {
    expect(pickCompany([MIRROR], MIRROR.id, false)?.id).toBe(MIRROR.id);
    expect(pickCompany([MIRROR, demo], MIRROR.id, false)?.id).toBe(MIRROR.id);
  });
  test("demo mode opens the stored demo, else the first demo, else falls back to real books", () => {
    expect(pickCompany([acme, demo], "acme", true)?.id).toBe("demo");
    expect(pickCompany([acme], "acme", true)?.id).toBe("acme");
  });
  test("the first non-demo working company, else the first non-demo, else null", () => {
    expect(pickCompany([MIRROR, acme], null, false)?.id).toBe("acme");
    expect(pickCompany([MIRROR, demo], null, false)?.id).toBe(MIRROR.id);
    expect(pickCompany([demo], null, false)).toBeNull();
    expect(pickCompany([], null, false)).toBeNull();
  });
});

/** A page with a page header that, on "Leave", is replaced by one without. */
function Leaving() {
  const [on, setOn] = useState(true);
  return (
    <>
      {on ? <PageHeader title="Transactions" /> : <p>No page header</p>}
      <button type="button" onClick={() => setOn(false)}>
        Leave
      </button>
    </>
  );
}

describe("the tabs at narrow widths", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("below 800px the tabs move to a bottom bar and there is no Menu button", async () => {
    stubPhone(true);
    render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath="/transactions">
        <AppShell>
          <PageHeader title="Transactions" />
        </AppShell>
      </TestProviders>,
    );
    await screen.findByRole("heading", { level: 1, name: "Transactions" });
    const navs = document.querySelectorAll('nav[aria-label="Main"]');
    expect(navs).toHaveLength(1);
    const [nav] = navs;
    const main = screen.getByRole("main");
    expect(main.compareDocumentPosition(nav as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(header()).queryByRole("navigation")).toBeNull();
    expect(tabNames(nav as HTMLElement)).toEqual(["Home", "Questions", "Money", "Taxes", "Settings"]);
    expect(within(nav as HTMLElement).getByRole("link", { name: "Money" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: /menu/i })).toBeNull();
    // The narrow header names the page beside the mark, with Sync, the switcher and ? (spec §6.3).
    expect(within(header()).getByText("Transactions")).toBeInTheDocument();
    expect(within(header()).getByRole("link", { name: "Help" })).toBeInTheDocument();
  });

  test("the header shows the Maslow logo, mark only on a phone", async () => {
    stubPhone(true);
    render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath="/transactions">
        <AppShell>
          <PageHeader title="Transactions" />
        </AppShell>
      </TestProviders>,
    );
    await screen.findByRole("heading", { level: 1, name: "Transactions" });
    const logo = within(header()).getByText("Maslow Books").closest(".mb-logo");
    expect(logo?.querySelector("svg")).toBeInTheDocument();
    expect(logo).not.toHaveTextContent("BOOKS");
  });

  test("a page without a page header doesn't keep the narrow header's name from the page before it", async () => {
    stubPhone(true);
    render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath="/transactions">
        <AppShell>
          <Leaving />
        </AppShell>
      </TestProviders>,
    );
    await screen.findByRole("heading", { level: 1, name: "Transactions" });
    expect(within(header()).getByText("Transactions")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Leave" }));
    await screen.findByText("No page header");
    expect(within(header()).queryByText("Transactions")).not.toBeInTheDocument();
  });

  test("at 800px and wider the tabs sit in the header and there is no bottom bar", async () => {
    stubPhone(false);
    render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch}>
        <AppShell />
      </TestProviders>,
    );
    expect(within(header()).getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(document.querySelectorAll('nav[aria-label="Main"]')).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /menu/i })).toBeNull();
  });
});

/** A routed page whose sections are the two regions. */
const SettlePage = ({ name }: { name: string }) => (
  <div>
    <section aria-label={`${name} one`}>One</section>
    <section aria-label={`${name} two`}>Two</section>
  </div>
);

/** A data-first page: "Loading…" first, its sections once a promise has resolved. */
function LatePage() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void Promise.resolve().then(() => setTimeout(() => setReady(true), 50));
  }, []);
  return ready ? <SettlePage name="late" /> : <p>Loading…</p>;
}

describe("page settle", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("a page's sections settle in once per visit, not on refetch", async () => {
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
    const { router, queryClient } = renderInShell("/a", defaultRoutes(), [
      { path: "a", element: <SettlePage name="a" /> },
      { path: "b", element: <SettlePage name="b" /> },
    ]);
    const one = await screen.findByRole("region", { name: "a one" });
    expect(one.className).toContain("mb-settle");
    expect(screen.getByRole("region", { name: "a two" }).style.getPropertyValue("--settle-i")).toBe("1");
    // A refetch, and a change of the query string alone, do not replay it.
    one.classList.remove("mb-settle");
    await act(async () => {
      await queryClient.invalidateQueries();
      await router.navigate("/a?from=2026-01-01");
    });
    expect(screen.getByRole("region", { name: "a one" }).className).not.toContain("mb-settle");
    // Another route does.
    await act(async () => {
      await router.navigate("/b");
    });
    expect((await screen.findByRole("region", { name: "b one" })).className).toContain("mb-settle");
  });

  test("sections that mount after the route changed settle in too, and a later refetch adds nothing", async () => {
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
    renderInShell("/late", defaultRoutes(), [{ path: "late", element: <LatePage /> }]);
    expect(await screen.findByText("Loading…")).toBeTruthy();
    const late = await screen.findByRole("region", { name: "late one" });
    await waitFor(() => expect(late.className).toContain("mb-settle"));
  });

  test("under reduced motion no section gets the class", async () => {
    renderInShell("/a", defaultRoutes(), [{ path: "a", element: <SettlePage name="a" /> }]);
    const one = await screen.findByRole("region", { name: "a one" });
    expect(one.className).not.toContain("mb-settle");
  });
});

/** A page tall enough to scroll, with an element `#far` near its end. */
function TallPage({ name }: { name: string }) {
  return (
    <section aria-label={name}>
      <h1>{name}</h1>
      <p id="far">far down</p>
    </section>
  );
}

describe("scroll on a new page", () => {
  test("a new page opens at the top; a query-only change keeps the place; a hash target still scrolls", async () => {
    const scrolled: string[] = [];
    // jsdom has no layout: scrolling a target into view moves <main> by hand.
    const spy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this.id);
      const main = document.getElementById("main");
      if (main) main.scrollTop = 900;
    });
    const { router } = renderInShell("/a", defaultRoutes(), [
      { path: "a", element: <TallPage name="a" /> },
      { path: "b", element: <TallPage name="b" /> },
      { path: "c", element: <HashPage /> },
    ]);
    await screen.findByRole("region", { name: "a" });
    const main = screen.getByRole("main");
    main.scrollTop = 500;
    await act(async () => {
      await router.navigate("/a?from=2026-01-01");
    });
    expect(main.scrollTop).toBe(500);
    await act(async () => {
      await router.navigate("/b");
    });
    await screen.findByRole("region", { name: "b" });
    expect(main.scrollTop).toBe(0);
    main.scrollTop = 300;
    await act(async () => {
      await router.navigate("/c#far");
    });
    await screen.findByRole("region", { name: "c" });
    // The new page's reset to the top comes first; the hash target's scroll is kept.
    expect(scrolled).toContain("far");
    expect(main.scrollTop).toBe(900);
    spy.mockRestore();
  });
});

function HashPage() {
  useHashTarget("far", true);
  return <TallPage name="c" />;
}
