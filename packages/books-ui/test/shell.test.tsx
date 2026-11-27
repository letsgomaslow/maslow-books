import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Route, Routes } from "react-router";
import { describe, expect, test } from "vitest";
import {
  AppShell,
  BOOKS_NAV,
  COMPANY_STORAGE_KEY,
  type MercurySyncResult,
  type MercurySyncStatus,
  NotFoundScreen,
  pickCompany,
  useCompany,
  useSetReview,
  withoutCompanyIds,
} from "../src/index";
import { defaultRoutes, MIRROR, mockFetch, NOT_CONNECTED, renderInShell, TestProviders, WORKING } from "./helpers";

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
    for (const label of ["Home", "Transactions", "Cleanup tasks", "Journal entries", "Invoices", "Chart of accounts"]) {
      expect(within(nav).getByRole("link", { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    }
    for (const label of ["Balance sheet", "Profit & loss", "Cash flow", "General ledger", "Trial balance"]) {
      expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(within(nav).getByRole("link", { name: "Settings" })).toBeInTheDocument();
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
    expect(within(nav).getByRole("link", { name: /^Transactions/ })).toHaveAttribute("aria-current", "page");
  });

  test("an unknown stored company falls back to Working books", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, "gone");
    const { fetch } = mockFetch(defaultRoutes());
    renderShell(fetch);
    await waitFor(() => expect(screen.getByText("company:Working books readOnly:false")).toBeInTheDocument());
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
  lastRun: { startedAt: nineToday, finishedAt: nineToday, ok: true, message: null },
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

  test("the header shows Needs you · 3 from the list, a link to Home", async () => {
    renderHeader(headerRoutes({ [`GET ${co}/needs-you`]: { items: [], count: 3, syncedAt: nineToday } }));
    const link = await within(header()).findByRole("link", { name: "Needs you · 3" });
    expect(link).toHaveAttribute("href", "/");
  });

  test("no Needs you link when nothing needs the owner", async () => {
    renderHeader(headerRoutes());
    await within(header()).findByText("Synced today at 9:02 AM");
    expect(within(header()).queryByRole("link", { name: /Needs you/ })).toBeNull();
  });

  test("after a failed run: Sync stopped. See Needs you, a link to Home", async () => {
    const failed = { ...SYNCED, lastRun: { ...SYNCED.lastRun, ok: false, message: "Couldn't reach Mercury." } };
    renderHeader(headerRoutes({ [`GET ${co}/mercury/sync/status`]: failed }));
    const link = await within(header()).findByRole("link", { name: "Sync stopped. See Needs you" });
    expect(link).toHaveAttribute("href", "/");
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
