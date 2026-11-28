import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { type MercuryConnection, type MercurySyncStatus, SettingsScreen } from "../src/index";
import { MIRROR, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const CONNECTED: MercuryConnection = {
  connected: true,
  tokenLast4: "3456",
  org: { id: "org", name: "Maslow AI" },
  syncStart: "2026-11-22",
  status: "connected",
  statusMessage: null,
  envFileExists: false,
  hasComparison: false,
};
const HOUR = 3_600_000;
/** 9:02 AM today, local time (so the text doesn't depend on the test machine's time zone). */
const nineToday = (() => {
  const d = new Date();
  d.setHours(9, 2, 0, 0);
  return d;
})();

const account = (over: Partial<MercurySyncStatus["accounts"][number]>) => ({
  mercuryAccountId: "mx-checking",
  name: "Mercury Checking",
  status: "synced" as const,
  fetched: 3,
  posted: 3,
  pending: 0,
  duplicates: 0,
  held: 0,
  needsReview: 0,
  ...over,
});

const STATUS: MercurySyncStatus = {
  lastRun: {
    id: "run-1",
    startedAt: nineToday.toISOString(),
    finishedAt: nineToday.toISOString(),
    ok: true,
    message: null,
    errorCode: null,
  },
  lastOkAt: nineToday.toISOString(),
  nextRunAfter: new Date(nineToday.getTime() + 24 * HOUR).toISOString(),
  accounts: [
    account({}),
    account({ mercuryAccountId: "mx-credit", name: "Mercury Credit", status: "paused", fetched: 0, posted: 0 }),
  ],
  pendingReviewBatches: 0,
  reviewBatches: [],
  lastInvoiceSync: null,
  running: null,
  lastCategorize: null,
};

function routes(status: MercurySyncStatus, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/tags`]: { groups: [] },
    [`GET ${co}/business-profile`]: { registeredStates: [] },
    [`GET ${co}/mercury/accounts`]: [],
    [`GET ${co}/source-accounts`]: [],
    [`GET ${co}/mercury/connection`]: CONNECTED,
    [`GET ${co}/mercury/sync/status`]: status,
    ...extra,
  };
}

const renderSettings = (r: Record<string, unknown>) =>
  renderInShell("/settings", r, [{ path: "settings", element: <SettingsScreen today="2026-11-22" /> }]);
const syncRegion = () => screen.findByRole("region", { name: "Daily sync" });

describe("Settings → Mercury connection → Daily sync", () => {
  test("the last sync, per-account statuses as text, and a paused card in words", async () => {
    renderSettings(routes(STATUS));
    const region = await syncRegion();
    await waitFor(() =>
      expect(within(region).getByText("Last synced today at 9:02 AM · 3 new transactions")).toBeInTheDocument(),
    );
    const items = within(region)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(items).toEqual([
      "Mercury Checking: Synced",
      "Mercury Credit: Paused: can't tell this card's charges from its payments yet",
    ]);
  });

  test("Daily sync says it syncs while Maslow Books is open", async () => {
    renderSettings(routes(STATUS));
    const region = await syncRegion();
    expect(within(region).getByText("Syncs every day while Maslow Books is open.")).toBeInTheDocument();
  });

  test("an account waiting for its first statement check says how many rows to review (ruling C2-4)", async () => {
    const waiting = { ...STATUS, accounts: [account({ status: "awaitingStatement", posted: 0, needsReview: 3 })] };
    renderSettings(routes(waiting));
    const region = await syncRegion();
    expect(
      await within(region).findByText("Mercury Checking: Waiting for the first statement: 3 waiting for your OK"),
    ).toBeInTheDocument();
  });

  test("Settings lists each waiting batch as a Review link to its batch", async () => {
    const batches = [
      { batchId: "b-1", sourceAccountId: "sa-1", accountName: "Mercury Checking", rows: 3 },
      { batchId: "b-2", sourceAccountId: "sa-2", accountName: "Mercury Credit", rows: 1 },
    ];
    renderSettings(routes({ ...STATUS, pendingReviewBatches: 2, reviewBatches: batches }));
    const list = await screen.findByRole("list", { name: "Waiting for your OK" });
    expect(list.closest("[id]")).toHaveAttribute("id", "mercury-review");
    expect(within(list).getByRole("link", { name: "Review 3 transactions from Mercury Checking" })).toHaveAttribute(
      "href",
      "/import/b-1",
    );
    expect(within(list).getByRole("link", { name: "Review 1 transaction from Mercury Credit" })).toHaveAttribute(
      "href",
      "/import/b-2",
    );
    expect(
      screen.getByText(
        "New accounts are added on their own once their first monthly statement matches. Until then you can check and add these yourself.",
      ),
    ).toBeInTheDocument();
  });

  test("nothing waiting: no Waiting for your OK list", async () => {
    renderSettings(routes(STATUS));
    await syncRegion();
    await screen.findByText(/Last synced/);
    expect(screen.queryByText("Waiting for your OK")).toBeNull();
  });

  test("the last error is shown in words", async () => {
    const failed: MercurySyncStatus = {
      ...STATUS,
      lastRun: { ...STATUS.lastRun, ok: false, message: "Couldn't reach Mercury." } as MercurySyncStatus["lastRun"],
    };
    renderSettings(routes(failed));
    const region = await syncRegion();
    expect(await within(region).findByText("The last sync stopped: Couldn't reach Mercury.")).toBeInTheDocument();
  });

  test("a saved token error is shown through its code, not its old sentence (spec §5.3)", async () => {
    const failed: MercurySyncStatus = {
      ...STATUS,
      lastRun: {
        ...STATUS.lastRun,
        ok: false,
        errorCode: "UNAUTHORIZED",
        message: "Mercury rejected this token. It may have been deleted after 45 days unused.",
      } as MercurySyncStatus["lastRun"],
    };
    renderSettings(routes(failed));
    const region = await syncRegion();
    expect(
      await within(region).findByText("The last sync stopped: Mercury stopped accepting the saved token."),
    ).toBeInTheDocument();
  });

  test("Settings no longer offers Sync now: the header Sync is the one Sync", async () => {
    const { calls } = renderSettings(routes(STATUS));
    const region = await syncRegion();
    await within(region).findByText(/Last synced/);
    expect(within(region).queryByRole("button", { name: /Sync now|Syncing/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Sync$/ })).toHaveLength(1);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});

describe("Cleanup tasks → Mercury changed a transaction", () => {
  const changed = {
    id: "t-m1",
    companyId: WORKING.id,
    kind: "mercuryChangedAfterPost",
    status: "open",
    periodDate: "2026-11-20",
    title: "Mercury changed a transaction you already have: amount -$12.00 → -$15.00",
    detail: { mercuryId: "m-1", changes: [{ field: "amount", from: "-$12.00", to: "-$15.00" }], priorPeriod: false },
    journalEntryId: "e-m1",
    ledgerId: null,
    createdAt: "2026-11-20T10:00:00Z",
    resolvedAt: null,
    entryDescription: "Blue Bottle",
    ledgerName: null,
    priorPeriod: false,
  };

  test("Apply Mercury's change posts the change's route", async () => {
    const { TasksScreen } = await import("../src/index");
    const { calls } = renderInShell(
      "/cleanup-tasks",
      routes(STATUS, {
        [`GET ${co}/tasks`]: [changed],
        [`POST ${co}/mercury/changes/m-1/apply`]: { applied: true },
      }),
      [{ path: "cleanup-tasks", element: <TasksScreen /> }],
    );
    expect(await screen.findByText("Mercury changed a transaction after it was booked")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Apply Mercury's change Blue Bottle" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === `${co}/mercury/changes/m-1/apply`)).toBe(true),
    );
  });

  test("a locked one offers only Fix in a later month", async () => {
    const { TasksScreen } = await import("../src/index");
    renderInShell("/cleanup-tasks", routes(STATUS, { [`GET ${co}/tasks`]: [{ ...changed, priorPeriod: true }] }), [
      { path: "cleanup-tasks", element: <TasksScreen /> },
    ]);
    expect(await screen.findByRole("button", { name: "Fix in a later month Blue Bottle" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Apply Mercury's change/ })).toBeNull();
  });
});

describe("Header → Sync stopped", () => {
  test("Sync stopped. See Needs you opens Questions", async () => {
    const failed: MercurySyncStatus = {
      ...STATUS,
      lastRun: STATUS.lastRun && { ...STATUS.lastRun, ok: false, message: "Couldn't reach Mercury." },
    };
    renderInShell("/settings", routes(failed), [
      { path: "settings", element: <SettingsScreen today="2026-11-22" /> },
      { path: "questions", element: <p>Questions page</p> },
    ]);
    const link = await within(screen.getByRole("banner")).findByRole("link", { name: "Sync stopped. See Needs you" });
    await userEvent.click(link);
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/questions$/));
    expect(screen.getByText("Questions page")).toBeInTheDocument();
  });
});

describe("Header → Sync on a phone", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("below 800px Sync is an icon whose name is still Sync, without the Synced line", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 799px)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    renderSettings(routes(STATUS));
    const header = screen.getByRole("banner");
    const sync = await within(header).findByRole("button", { name: "Sync" });
    expect(sync.querySelector("svg")).not.toBeNull();
    expect(sync.querySelector(".mb-sr-only")).toHaveTextContent("Sync");
    await syncRegion();
    expect(within(header).queryByText(/^Synced /)).toBeNull();
  });

  test("the Needs you count is no longer beside Sync: the Questions tab carries it", async () => {
    renderSettings(routes(STATUS, { [`GET ${co}/needs-you`]: { items: [], count: 2, syncedAt: null } }));
    const header = screen.getByRole("banner");
    expect(await within(header).findByRole("link", { name: "Questions, 2 waiting" })).toBeInTheDocument();
    expect(within(header).queryByText(/Needs you ·/)).toBeNull();
  });
});
