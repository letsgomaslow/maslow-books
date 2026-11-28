import { useQueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { matchRoutes, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, test, vi } from "vitest";
import { routes as appRoutes } from "../../../apps/books-local/src/routes";
import {
  AppShell,
  BOOKS_NAV,
  COMPANY_STORAGE_KEY,
  Dialog,
  type MercurySyncResult,
  type MercurySyncStatus,
  NotFoundScreen,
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
      <AppShell nav={BOOKS_NAV}>
        <Probe />
      </AppShell>
    </TestProviders>,
  );
}

describe("AppShell and company selection", () => {
  test("opens on Working books with no banner and the full left nav", async () => {
    const { fetch } = mockFetch({ ...defaultRoutes(), [`GET /api/companies/${WORKING.id}/tasks`]: [{}, {}, {}] });
    renderShell(fetch);
    expect(await screen.findByText("company:Working books readOnly:false")).toBeInTheDocument();
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Books" });
    for (const label of ["Home", "All transactions", "To fix", "Categories", "Help"]) {
      expect(within(nav).getByRole("link", { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    }
    for (const label of ["Balance sheet", "Profit & loss", "Cash flow", "Tax summary", "Settings"]) {
      expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(await within(nav).findByText("3 open")).toBeInTheDocument();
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
        <AppShell nav={BOOKS_NAV}>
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
        <AppShell nav={BOOKS_NAV}>
          <Probe />
        </AppShell>
      </TestProviders>,
    );
    await screen.findByText("company:Working books readOnly:false");
    const nav = screen.getByRole("navigation", { name: "Books" });
    expect(within(nav).getByRole("link", { name: "Balance sheet" })).toHaveAttribute(
      "href",
      "/reports/balance-sheet?from=2026-03-01&to=2026-03-31",
    );
    expect(within(nav).getByRole("link", { name: /^All transactions/ })).toHaveAttribute("aria-current", "page");
  });

  test("an unknown stored company falls back to Working books", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, "gone");
    const { fetch } = mockFetch(defaultRoutes());
    renderShell(fetch);
    await waitFor(() => expect(screen.getByText("company:Working books readOnly:false")).toBeInTheDocument());
  });
});

/** The owner-facing nav as the eye reads it: group labels and link labels, top to bottom, skipping hidden parts. */
function navLabels(nav: HTMLElement): string[] {
  const hidden = nav.querySelectorAll("[hidden]");
  return [...nav.querySelectorAll(".mb-nav__group-label, .mb-nav__label")]
    .filter((el) => ![...hidden].some((h) => h.contains(el)))
    .map((el) => el.textContent?.trim() ?? "");
}

const withInvoice = { [`GET /api/companies/${WORKING.id}/invoices`]: [{}] };
const accountantToggle = () => screen.getByRole("button", { name: /For your accountant/ });

describe("the nav", () => {
  it("lists the nav in the owner's order", async () => {
    renderShell(mockFetch({ ...defaultRoutes(), ...withInvoice }).fetch);
    const nav = screen.getByRole("navigation", { name: "Books" });
    await within(nav).findByRole("link", { name: "Invoices" });
    expect(navLabels(nav)).toEqual([
      "Home",
      "Transactions",
      "All transactions",
      "Add transactions",
      "Receipts",
      "Month end",
      "Check against the bank",
      "To fix",
      "Lock a month",
      "Reports",
      "Profit & loss",
      "Balance sheet",
      "Cash flow",
      "Taxes & CPA",
      "Send to my CPA",
      "Tax money",
      "1099 contractors",
      "Tax summary",
      "Invoices",
      "Setup",
      "Bank & card accounts",
      "Categories",
      "Rules",
      "Settings",
      "For your accountant",
      "Help",
    ]);
    expect(accountantToggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("shows Mercury comparison in the Transactions group once connected", async () => {
    const fetch = mockFetch({
      ...defaultRoutes(),
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/sync/status`]: SYNCED,
      [`GET ${co}/needs-you`]: { items: [], count: 0, syncedAt: nineToday },
    }).fetch;
    renderShell(fetch);
    const nav = screen.getByRole("navigation", { name: "Books" });
    await within(nav).findByRole("link", { name: "Mercury comparison" });
    const labels = navLabels(nav);
    expect(labels.slice(labels.indexOf("Receipts"), labels.indexOf("Month end"))).toEqual([
      "Receipts",
      "Mercury comparison",
    ]);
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

  it("marks Month end current on /reconciliation, /cleanup-tasks and /month-end/lock", async () => {
    for (const path of ["/reconciliation", "/cleanup-tasks/card-payments", "/month-end/lock"]) {
      const { unmount } = render(
        <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath={path}>
          <AppShell nav={BOOKS_NAV} />
        </TestProviders>,
      );
      const nav = await screen.findByRole("navigation", { name: "Books" });
      const groups = [...nav.querySelectorAll('[data-current="true"] > .mb-nav__group-label')];
      expect(groups.map((g) => g.textContent?.trim())).toEqual(["Month end"]);
      unmount();
    }
  });
});

describe("the accountant group", () => {
  afterEach(() => localStorage.clear());

  const renderAt = (path: string) =>
    render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch} initialPath={path}>
        <AppShell nav={BOOKS_NAV} />
      </TestProviders>,
    );

  it("opens when the current page is inside it, whatever was remembered", async () => {
    localStorage.setItem("maslow-books.nav.accountant", "closed");
    renderAt("/reports/general-ledger");
    const nav = await screen.findByRole("navigation", { name: "Books" });
    expect(accountantToggle()).toHaveAttribute("aria-expanded", "true");
    expect(within(nav).getByRole("link", { name: "General ledger" })).toHaveAttribute("aria-current", "page");
  });

  it("keeps its items out of sight while collapsed, and wires the button to them", async () => {
    renderAt("/");
    await screen.findByRole("navigation", { name: "Books" });
    const button = accountantToggle();
    expect(screen.queryByRole("link", { name: "Journal entries" })).not.toBeInTheDocument();
    const list = document.getElementById(button.getAttribute("aria-controls") ?? "");
    expect(list).toHaveAttribute("hidden");
  });

  it("remembers open or closed", async () => {
    const first = renderAt("/");
    await screen.findByRole("navigation", { name: "Books" });
    await userEvent.click(accountantToggle());
    expect(accountantToggle()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Journal entries" })).toBeInTheDocument();
    expect(localStorage.getItem("maslow-books.nav.accountant")).toBe("open");
    first.unmount();

    renderAt("/");
    await screen.findByRole("navigation", { name: "Books" });
    expect(accountantToggle()).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(accountantToggle());
    expect(localStorage.getItem("maslow-books.nav.accountant")).toBe("closed");
    expect(accountantToggle()).toHaveAttribute("aria-expanded", "false");
  });
});

describe("the Invoices item", () => {
  const invoicesLink = () => screen.queryByRole("link", { name: "Invoices" });
  const settled = (calls: { path: string }[]) =>
    waitFor(() => {
      expect(calls.some((c) => c.path === `${co}/invoices`)).toBe(true);
      expect(calls.some((c) => c.path === `${co}/mercury/connection`)).toBe(true);
    });

  it("shows Invoices only with an invoice or a Mercury connection", async () => {
    // None: hidden.
    const none = mockFetch(defaultRoutes());
    const first = render(
      <TestProviders fetch={none.fetch}>
        <AppShell nav={BOOKS_NAV} />
      </TestProviders>,
    );
    await settled(none.calls);
    await screen.findByRole("link", { name: "Help" });
    expect(invoicesLink()).not.toBeInTheDocument();
    first.unmount();

    // One invoice: shown.
    const some = mockFetch({ ...defaultRoutes(), ...withInvoice });
    const second = render(
      <TestProviders fetch={some.fetch}>
        <AppShell nav={BOOKS_NAV} />
      </TestProviders>,
    );
    expect(await screen.findByRole("link", { name: "Invoices" })).toBeInTheDocument();
    second.unmount();

    // Connected, no invoices: shown.
    const linked = mockFetch({
      ...defaultRoutes(),
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/sync/status`]: SYNCED,
      [`GET ${co}/needs-you`]: { items: [], count: 0, syncedAt: nineToday },
    });
    render(
      <TestProviders fetch={linked.fetch}>
        <AppShell nav={BOOKS_NAV} />
      </TestProviders>,
    );
    expect(await screen.findByRole("link", { name: "Invoices" })).toBeInTheDocument();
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
    const gate = (answer: unknown[]) => () => {
      if (down) throw new TypeError("Failed to fetch");
      return answer;
    };
    const { fetch } = mockFetch({
      ...defaultRoutes(),
      [`GET /api/companies/${WORKING.id}/tasks`]: gate([{}, {}, {}]),
      [`GET /api/companies/${WORKING.id}/receipts`]: gate([]),
    });
    render(
      <TestProviders fetch={fetch}>
        <AppShell nav={BOOKS_NAV}>
          <Refetcher />
        </AppShell>
      </TestProviders>,
    );
    const nav = screen.getByRole("navigation", { name: "Books" });
    expect(await within(nav).findByText("3 open")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    down = true;
    await userEvent.click(screen.getByRole("button", { name: "Refetch now" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Can't reach Maslow Books. It may have stopped.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(within(nav).getByText("3 open")).toBeInTheDocument();

    down = false;
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(within(nav).getByText("3 open")).toBeInTheDocument();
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

  test("the header shows Needs you · 3 from the list, a link to Questions", async () => {
    renderHeader(headerRoutes({ [`GET ${co}/needs-you`]: { items: [], count: 3, syncedAt: nineToday } }));
    const link = await within(header()).findByRole("link", { name: "Needs you · 3" });
    expect(link).toHaveAttribute("href", "/questions");
  });

  test("no Needs you link when nothing needs the owner", async () => {
    renderHeader(headerRoutes());
    await within(header()).findByText("Synced today at 9:02 AM");
    expect(within(header()).queryByRole("link", { name: /Needs you/ })).toBeNull();
  });

  test("after a failed run: Sync stopped. See Needs you, a link to Questions", async () => {
    const failed = { ...SYNCED, lastRun: { ...SYNCED.lastRun, ok: false, message: "Couldn't reach Mercury." } };
    renderHeader(headerRoutes({ [`GET ${co}/mercury/sync/status`]: failed }));
    const link = await within(header()).findByRole("link", { name: "Sync stopped. See Needs you" });
    expect(link).toHaveAttribute("href", "/questions");
  });

  test("a run the header didn't start: when it ends, Needs you and Home refresh (I1)", async () => {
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
    const link = await within(header()).findByRole("link", { name: "Needs you · 2" }, { timeout: 4000 });
    expect(link).toHaveAttribute("href", "/questions");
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
    expect(within(header()).queryByRole("link", { name: /Needs you/ })).toBeNull();
    // The slow poll's next read, done here at once.
    await queryClient.refetchQueries({ predicate: (q) => q.queryKey.includes("sync-status") });
    expect(await within(header()).findByRole("link", { name: "Needs you · 4" })).toBeInTheDocument();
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

  test("a business with no Mercury token still shows Needs you · N; never 0 (M4)", async () => {
    renderHeader(
      headerRoutes({
        [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
        [`GET ${co}/needs-you`]: { items: [], count: 2, syncedAt: null },
      }),
    );
    const link = await within(header()).findByRole("link", { name: "Needs you · 2" });
    expect(link).toHaveAttribute("href", "/questions");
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

/** Stubs `matchMedia` so `(max-width: 799px)` matches (a narrow window) or not. */
function stubViewport(narrow: boolean): void {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList =>
      ({
        matches: narrow && query === "(max-width: 799px)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

/** A screen with a dialog over it: open from the start, or from a "Show dialog" button. */
function PageWithDialog({ startOpen = false }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Show dialog
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Over the page">
        <button type="button">Inside</button>
      </Dialog>
    </>
  );
}

describe("the nav at narrow widths", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  const renderNarrow = (screen: ReactNode = <p>Home screen</p>) => {
    stubViewport(true);
    return render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch}>
        <AppShell nav={BOOKS_NAV}>{screen}</AppShell>
      </TestProviders>,
    );
  };
  const openButton = () => screen.findByRole("button", { name: "Open menu" });

  it("folds the nav into a Menu button below 800px", async () => {
    renderNarrow();
    expect(await openButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("navigation", { name: "Books" })).not.toBeInTheDocument();
    expect(document.querySelector(".mb-sidebar")).toBeNull();
  });

  it("keeps the sidebar and no Menu button at 800px and wider", async () => {
    stubViewport(false);
    render(
      <TestProviders fetch={mockFetch(defaultRoutes()).fetch}>
        <AppShell nav={BOOKS_NAV} />
      </TestProviders>,
    );
    expect(await screen.findByRole("navigation", { name: "Books" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open menu" })).not.toBeInTheDocument();
  });

  it("shows the same nav in the panel, accountant group included", async () => {
    renderNarrow();
    await userEvent.click(await openButton());
    const nav = await screen.findByRole("navigation", { name: "Books" });
    expect(within(nav).getByRole("link", { name: "Home" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Lock a month" })).toBeInTheDocument();
    const toggle = within(nav).getByRole("button", { name: /For your accountant/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).queryByRole("link", { name: "Journal entries" })).not.toBeInTheDocument();
    await userEvent.click(toggle);
    expect(within(nav).getByRole("link", { name: "Journal entries" })).toBeInTheDocument();
  });

  it("moves focus into the menu and back", async () => {
    renderNarrow();
    const button = await openButton();
    await userEvent.click(button);
    const nav = await screen.findByRole("navigation", { name: "Books" });
    const links = within(nav).getAllByRole("link");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(links[0]).toHaveFocus();

    // Tab from the last visible focusable (the Help link, after the collapsed accountant group) wraps to the first.
    const last = within(nav).getByRole("link", { name: "Help" });
    last.focus();
    await userEvent.tab();
    expect(links[0]).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(last).toHaveFocus();

    // Esc works with focus on the accountant toggle too.
    within(nav)
      .getByRole("button", { name: /For your accountant/ })
      .focus();
    await userEvent.click(within(nav).getByRole("button", { name: /For your accountant/ }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("navigation", { name: "Books" })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps Tab inside when the accountant group is open", async () => {
    renderNarrow();
    await userEvent.click(await openButton());
    const nav = await screen.findByRole("navigation", { name: "Books" });
    await userEvent.click(within(nav).getByRole("button", { name: /For your accountant/ }));
    const links = within(nav).getAllByRole("link");
    links.at(-1)?.focus();
    await userEvent.tab();
    expect(links[0]).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(links.at(-1)).toHaveFocus();
  });

  it("closes on a link click, and navigates", async () => {
    renderNarrow();
    const button = await openButton();
    await userEvent.click(button);
    const nav = await screen.findByRole("navigation", { name: "Books" });
    await userEvent.click(within(nav).getByRole("link", { name: "Lock a month" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/month-end/lock");
    expect(screen.queryByRole("navigation", { name: "Books" })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("closes on a click outside the panel", async () => {
    renderNarrow();
    const button = await openButton();
    await userEvent.click(button);
    await screen.findByRole("navigation", { name: "Books" });
    await userEvent.click(document.querySelector(".mb-navmenu__scrim") as Element);
    expect(screen.queryByRole("navigation", { name: "Books" })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("Esc closes only the top layer", async () => {
    renderNarrow(<PageWithDialog startOpen />);
    const button = await openButton();
    expect(screen.getByRole("dialog", { name: "Over the page" })).toBeInTheDocument();
    // A dialog over the page: Esc closes the dialog and leaves the menu state alone.
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("Esc in a dialog does not also close an open menu, and Esc in the menu closes the menu", async () => {
    renderNarrow(<PageWithDialog />);
    const button = await openButton();
    await userEvent.click(button);
    await userEvent.keyboard("{Escape}");
    expect(button).toHaveAttribute("aria-expanded", "false");
    // Open the menu again, then a dialog over it (opened programmatically from the page behind).
    await userEvent.click(button);
    act(() => screen.getByRole("button", { name: "Show dialog", hidden: true }).click());
    expect(await screen.findByRole("dialog", { name: "Over the page" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveAttribute("aria-expanded", "true");
  });
});
