import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  AppShell,
  BOOKS_NAV,
  BooksApiProvider,
  COMPANY_STORAGE_KEY,
  type EntryDetail,
  SettingsScreen,
  type TagGroupList,
  type TransactionRow,
  TransactionsScreen,
} from "../src/index";
import {
  apiError,
  type Call,
  defaultRoutes,
  LocationProbe,
  ledgerNode,
  MIRROR,
  mockFetch,
  NO_AI_ROUTES,
  NOT_CONNECTED,
  noTaxMoneyRoutes,
  stubLayout,
  WORKING,
} from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const mo = `/api/companies/${MIRROR.id}`;
const PERIOD = "from=2025-01-01&to=2026-12-31";

const TAGS: TagGroupList = {
  groups: [
    {
      id: "g-dept",
      name: "Department",
      tags: [
        { id: "t-client", name: "Client A", enabled: true, usageCount: 1 },
        { id: "t-eng", name: "Engineering", enabled: true, usageCount: 2 },
        { id: "t-ops", name: "Operations", enabled: false, usageCount: 0 },
      ],
    },
    { id: "g-empty", name: "Projects", tags: [] },
    { id: "ungrouped", name: "Ungrouped", tags: [{ id: "t-trip", name: "Trip", enabled: true, usageCount: 0 }] },
  ],
};

function txRow(over: Partial<TransactionRow> & Pick<TransactionRow, "entryId" | "description">): TransactionRow {
  return {
    bankTransactionId: `bt-${over.entryId}`,
    date: "2026-03-01",
    sourceAccountId: "sa-checking",
    sourceAccountName: "Mercury Checking",
    sourceKind: "bank",
    counterparty: null,
    amountCents: "-1000",
    categories: [{ ledgerId: "meals", ledgerName: "Meals", ledgerCode: "60300", amountCents: "1000" }],
    badge: "auto",
    reviewStatus: "unreviewed",
    locked: false,
    paidInvoice: null,
    tags: [],
    ...over,
  };
}

const E9 = txRow({
  entryId: "e9",
  description: "E9 Team offsite",
  tags: [
    { id: "t-client", name: "Client A" },
    { id: "t-eng", name: "Engineering" },
    { id: "t-trip", name: "Trip" },
  ],
});
const E6 = txRow({ entryId: "e6", description: "E6 Placeholder Software" });
const E3 = txRow({ entryId: "e3", date: "2025-07-05", description: "E3 Sample Bistro", locked: true });
const ROWS = [E9, E6, E3];

function lockedDetail(): EntryDetail {
  return {
    entry: {
      id: "e3",
      date: "2025-07-05",
      at: null,
      description: "E3 Sample Bistro",
      creationSource: "transaction",
      reviewStatus: "reviewed",
      badge: "auto",
      isOpeningBalance: false,
      priorPeriodCorrection: false,
      correctsEntryId: null,
      locked: true,
    },
    lines: [
      {
        id: "l-bank",
        ledgerId: "checking",
        ledgerName: "Checking",
        ledgerCode: "10100",
        amountCents: "-4025",
        memo: null,
        bankTransactionId: "bt-e3",
        tags: [],
      },
      {
        id: "l-meals",
        ledgerId: "meals",
        ledgerName: "Meals",
        ledgerCode: "60300",
        amountCents: "4025",
        memo: null,
        bankTransactionId: null,
        tags: ["Engineering"],
      },
    ],
    bankTransactions: [],
    autocat: null,
    history: [],
    attachments: [],
    invoicePayments: [],
    tags: [{ id: "t-eng", name: "Engineering" }],
  };
}

const LEDGERS = [ledgerNode("meals", "60300", "Meals", "expense")];

function routes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...defaultRoutes(),
    [`GET ${co}/transactions`]: { rows: ROWS, total: ROWS.length },
    [`GET ${co}/ledgers`]: LEDGERS,
    [`GET ${co}/tags`]: TAGS,
    [`GET ${co}/entries/e3`]: lockedDetail(),
    [`POST ${co}/entries/tags`]: { updated: 2 },
    [`GET ${mo}/transactions`]: { rows: ROWS, total: ROWS.length },
    [`GET ${mo}/ledgers`]: LEDGERS,
    [`GET ${mo}/tags`]: TAGS,
    [`GET ${mo}/entries/e3`]: { ...lockedDetail(), entry: { ...lockedDetail().entry, locked: false } },
    ...extra,
  };
}

/** Answers `GET …/transactions?…tags=t-eng…` with only the rows carrying Engineering. */
const filterByTag =
  (inner: typeof fetch): typeof fetch =>
  async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const wanted = url.searchParams.get("tags")?.split(",");
    if (!url.pathname.endsWith("/transactions") || !wanted) return inner(input, init);
    const rows = ROWS.filter((r) => r.tags.some((t) => wanted.includes(t.id)));
    return new Response(JSON.stringify({ rows, total: rows.length }), { status: 200 });
  };

function renderAt(path: string, routeMap: Record<string, unknown> = routes(), wrap = filterByTag) {
  const mocked = mockFetch(routeMap);
  const urls: string[] = [];
  const recording: typeof fetch = (input, init) => {
    urls.push(String(input));
    return wrap(mocked.fetch)(input, init);
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <BooksApiProvider baseUrl="/api" fetch={recording} queryClient={queryClient}>
            <AppShell nav={BOOKS_NAV}>
              <Outlet />
            </AppShell>
            <LocationProbe />
          </BooksApiProvider>
        ),
        children: [
          { path: "transactions", element: <TransactionsScreen /> },
          { path: "settings", element: <SettingsScreen today="2026-11-22" /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { calls: mocked.calls, urls };
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

async function findRow(description: string): Promise<HTMLElement> {
  const grid = await screen.findByRole("grid", { name: "Transactions" });
  const row = (await within(grid).findByText(description)).closest("tr");
  if (!row) throw new Error(`no row for ${description}`);
  return row;
}

let restoreLayout: () => void = () => {};
beforeAll(() => {
  restoreLayout = stubLayout({ clientHeight: 720, clientWidth: 1200, scrollHeight: 36 * 4 });
});
afterAll(() => restoreLayout());

describe("Transactions: tags", () => {
  test("the Tags column shows each row's tags", async () => {
    renderAt(`/transactions?${PERIOD}`);
    const grid = await screen.findByRole("grid", { name: "Transactions" });
    expect(await within(grid).findByRole("columnheader", { name: "Tags" })).toBeInTheDocument();
    const e9 = await findRow("E9 Team offsite");
    const cell = within(e9).getByText("Client A, Engineering").closest("[title]");
    expect(cell).toHaveAttribute("title", "Client A, Engineering, Trip");
    expect(cell).toHaveTextContent("Client A, Engineering +1");
    // A row without tags leaves the cell empty: no dash, no "None".
    const e6 = await findRow("E6 Placeholder Software");
    expect(e6.querySelector(".mb-tx-tags")).toBeNull();
    expect(within(e6).queryByText(/none|—/i)).not.toBeInTheDocument();
  });

  test("with no tags (an empty group is none) there is no Tags filter and no Add tag", async () => {
    const empty = { groups: [{ id: "g-empty", name: "Projects", tags: [] }] };
    renderAt(`/transactions?${PERIOD}`, routes({ [`GET ${co}/tags`]: empty }));
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select E6 Placeholder Software" }));
    expect(screen.getByRole("button", { name: "Set category…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Tags:/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add tag" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove tag" })).not.toBeInTheDocument();
  });

  test("a failed tags load says so with Try again, and the tag controls come back once it loads", async () => {
    let fail = true;
    const tagsRoute = () => (fail ? apiError(500, "INTERNAL_ERROR", "Internal server error") : TAGS);
    renderAt(`/transactions?${PERIOD}`, routes({ [`GET ${co}/tags`]: tagsRoute }));
    expect(await screen.findByText("Could not load tags: Internal server error")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select E9 Team offsite" }));
    // No tag control pretends the feature isn't there, and Remove tag can't open with nothing to choose.
    expect(screen.queryByRole("button", { name: /^Tags:/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add tag" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove tag" })).toBeDisabled();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /^Tags:/ })).toBeInTheDocument();
    expect(screen.queryByText("Could not load tags: Internal server error")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add tag" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove tag" })).toBeEnabled();
  });

  test("the entry panel says a failed tags load with Try again, and still lists the entry's tags", async () => {
    let fail = true;
    const tagsRoute = () => (fail ? apiError(500, "INTERNAL_ERROR", "Internal server error") : TAGS);
    renderAt(`/transactions?${PERIOD}&entry=e3`, routes({ [`GET ${co}/tags`]: tagsRoute }));
    const panel = await screen.findByRole("dialog", { name: "E3 Sample Bistro" });
    const tags = await within(panel).findByRole("group", { name: "Tags" });
    expect(await within(tags).findByText("Could not load tags: Internal server error")).toBeInTheDocument();
    expect(within(tags).getByText("Engineering")).toBeInTheDocument();
    expect(within(tags).queryByRole("combobox", { name: "Add tag" })).not.toBeInTheDocument();
    fail = false;
    await userEvent.click(within(tags).getByRole("button", { name: "Try again" }));
    expect(await within(tags).findByRole("combobox", { name: "Add tag" })).toBeInTheDocument();
    expect(within(tags).queryByText("Could not load tags: Internal server error")).not.toBeInTheDocument();
  });

  test("filtering by a tag updates the URL and the rows", async () => {
    const { urls } = renderAt(`/transactions?${PERIOD}`);
    await findRow("E6 Placeholder Software");
    const toggle = screen.getByRole("button", { name: "Tags: any tag" });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("group", { name: "Filter by tag" });
    // Disabled tags can still be filtered by.
    expect(within(list).getByRole("checkbox", { name: "Operations (disabled)" })).toBeInTheDocument();
    await userEvent.click(within(list).getByRole("checkbox", { name: "Engineering" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("tags=t-eng"));
    await waitFor(() => expect(urls.some((u) => u.includes("/transactions?") && u.includes("tags=t-eng"))).toBe(true));
    await waitFor(() => expect(screen.queryByText("E6 Placeholder Software")).not.toBeInTheDocument());
    expect(await findRow("E9 Team offsite")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Tags: Engineering" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(screen.getByTestId("location")).not.toHaveTextContent("tags="));
  });

  test("clicking a tag's name (not its box) filters and keeps the list open; a click outside closes it", async () => {
    const { urls } = renderAt(`/transactions?${PERIOD}`);
    await findRow("E6 Placeholder Software");
    await userEvent.click(screen.getByRole("button", { name: "Tags: any tag" }));
    const list = screen.getByRole("group", { name: "Filter by tag" });
    await userEvent.click(within(list).getByText("Engineering"));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("tags=t-eng"));
    await waitFor(() => expect(urls.some((u) => u.includes("tags=t-eng"))).toBe(true));
    expect(screen.getByRole("group", { name: "Filter by tag" })).toBeInTheDocument();
    expect(within(list).getByRole("checkbox", { name: "Engineering" })).toBeChecked();
    // A click on the panel's own padding or a group's name doesn't close it either.
    await userEvent.click(within(list).getByText("Department"));
    expect(screen.getByRole("group", { name: "Filter by tag" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("heading", { level: 1, name: "Transactions" }));
    expect(screen.queryByRole("group", { name: "Filter by tag" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tags: Engineering" })).toHaveAttribute("aria-expanded", "false");
  });

  test("the filter's summary counts only tags still in the list", async () => {
    renderAt(`/transactions?${PERIOD}&tags=gone`);
    expect(await screen.findByRole("button", { name: "Tags: any tag" })).toBeInTheDocument();
    renderAt(`/transactions?${PERIOD}&tags=gone,t-eng`);
    expect(await screen.findByRole("button", { name: "Tags: Engineering" })).toBeInTheDocument();
  });

  test("bulk Add tag tags the selected rows", async () => {
    const { calls } = renderAt(`/transactions?${PERIOD}`);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select E6 Placeholder Software" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select E3 Sample Bistro" }));
    // No selected row has a tag yet: nothing to remove.
    expect(screen.queryByRole("button", { name: "Remove tag" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add tag" }));
    const dialog = await screen.findByRole("dialog", { name: "Add tag" });
    const select = within(dialog).getByRole("combobox", { name: "Tag" });
    // A disabled tag isn't offered.
    expect(within(select).queryByRole("option", { name: "Operations" })).not.toBeInTheDocument();
    await userEvent.selectOptions(select, "Trip");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add tag" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    // A closed-period row is tagged too: tags are labels.
    expect(writes(calls)[0]).toEqual({
      method: "POST",
      path: `${co}/entries/tags`,
      body: { entryIds: ["e6", "e3"], add: ["t-trip"] },
    });
    expect(await screen.findByText("Trip added to 2 transactions")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Add tag" })).not.toBeInTheDocument();
    expect(screen.queryByText("2 selected")).not.toBeInTheDocument();
  });

  test("bulk Remove tag offers only the selected rows' tags", async () => {
    const { calls } = renderAt(`/transactions?${PERIOD}`, routes({ [`POST ${co}/entries/tags`]: { updated: 1 } }));
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select E9 Team offsite" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select E6 Placeholder Software" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove tag" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove tag" });
    const select = within(dialog).getByRole("combobox", { name: "Tag" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Choose a tag", "Client A", "Engineering", "Trip"]);
    await userEvent.selectOptions(select, "Engineering");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove tag" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]?.body).toEqual({ entryIds: ["e9", "e6"], remove: ["t-eng"] });
    expect(await screen.findByText("Engineering removed from 1 transaction; 1 didn't have it")).toBeInTheDocument();
  });

  test("the panel offers tags on a locked entry and keeps its category locked", async () => {
    const { calls } = renderAt(`/transactions?${PERIOD}&entry=e3`);
    const panel = await screen.findByRole("dialog", { name: "E3 Sample Bistro" });
    const tags = await within(panel).findByRole("group", { name: "Tags" });
    expect(within(tags).getByText("Locked month: only tags can change")).toBeInTheDocument();
    expect(within(tags).getByText("Engineering")).toBeInTheDocument();
    // The category stays locked: no split editor, only the correction.
    expect(within(panel).queryByRole("group", { name: "Splits" })).not.toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Fix in a later month" })).toBeInTheDocument();
    const add = within(tags).getByRole("combobox", { name: "Add tag" });
    // Neither a tag the entry has nor a disabled one is offered.
    expect(within(add).queryByRole("option", { name: "Engineering" })).not.toBeInTheDocument();
    expect(within(add).queryByRole("option", { name: "Operations" })).not.toBeInTheDocument();
    const addButton = within(tags).getByRole("button", { name: "Add" });
    expect(addButton).toBeDisabled();
    // Choosing (or arrowing through) the list writes nothing; the Add button does.
    await userEvent.selectOptions(add, "Trip");
    expect(writes(calls)).toEqual([]);
    await userEvent.click(addButton);
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toEqual({
      method: "POST",
      path: `${co}/entries/tags`,
      body: { entryIds: ["e3"], add: ["t-trip"] },
    });
    await userEvent.click(within(tags).getByRole("button", { name: "Remove tag Engineering" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(2));
    expect(writes(calls)[1]?.body).toEqual({ entryIds: ["e3"], remove: ["t-eng"] });
  });
});

const NO_PROFILE = {
  legalName: null,
  tradeName: null,
  legalStructure: null,
  taxClassification: null,
  ein: null,
  duns: null,
  formationState: null,
  dateFormed: null,
  registeredStates: [],
  naicsCode: null,
  addressStreet: null,
  addressCity: null,
  addressState: null,
  addressZip: null,
};

function settingsRoutes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...routes(),
    [`GET ${co}/business-profile`]: NO_PROFILE,
    [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
    [`GET ${co}/close/checklist`]: { date: "2026-10-31", currentCloseDate: null, items: [], canClose: true },
    [`GET ${mo}/business-profile`]: NO_PROFILE,
    ...NO_AI_ROUTES,
    ...noTaxMoneyRoutes(WORKING.id),
    ...noTaxMoneyRoutes(MIRROR.id),
    [`POST ${co}/tag-groups`]: { id: "g-new" },
    [`POST ${co}/tags`]: { id: "t-new" },
    [`PATCH ${co}/tags/t-eng`]: undefined,
    [`PATCH ${co}/tag-groups/g-dept`]: undefined,
    [`DELETE ${co}/tags/t-trip`]: undefined,
    [`DELETE ${co}/tag-groups/g-empty`]: undefined,
    ...extra,
  };
}

async function tagsSection(): Promise<HTMLElement> {
  const section = await screen.findByRole("region", { name: "Tags" });
  await within(section).findByText("Department");
  return section;
}

describe("Settings: tags", () => {
  test("Settings adds a group and a tag, renames, disables", async () => {
    const { calls } = renderAt("/settings", settingsRoutes());
    const section = await tagsSection();
    // The ungrouped bucket is not a group: it can't be renamed or deleted.
    expect(within(section).queryByRole("button", { name: "Rename Ungrouped" })).not.toBeInTheDocument();
    await userEvent.click(within(section).getByRole("button", { name: "Add group" }));
    await userEvent.type(within(section).getByRole("textbox", { name: "Group name" }), "Region{Enter}");
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    await userEvent.click(within(section).getByRole("button", { name: "Add tag" }));
    await userEvent.type(within(section).getByRole("textbox", { name: "Tag name" }), "West");
    await userEvent.selectOptions(within(section).getByRole("combobox", { name: "Group" }), "Department");
    await userEvent.click(within(section).getByRole("button", { name: "Save tag" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(2));
    await userEvent.click(within(section).getByRole("button", { name: "Add tag" }));
    await userEvent.type(within(section).getByRole("textbox", { name: "Tag name" }), "Loose");
    await userEvent.selectOptions(within(section).getByRole("combobox", { name: "Group" }), "No group");
    await userEvent.click(within(section).getByRole("button", { name: "Save tag" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(3));
    await userEvent.click(within(section).getByRole("button", { name: "Rename Engineering" }));
    const name = within(section).getByRole("textbox", { name: "New name for Engineering" });
    await userEvent.clear(name);
    await userEvent.type(name, "R&D{Enter}");
    await waitFor(() => expect(writes(calls)).toHaveLength(4));
    await userEvent.click(within(section).getByRole("button", { name: "Rename Department" }));
    const group = within(section).getByRole("textbox", { name: "New name for Department" });
    await userEvent.clear(group);
    await userEvent.type(group, "Team{Enter}");
    await waitFor(() => expect(writes(calls)).toHaveLength(5));
    await userEvent.click(within(section).getByRole("checkbox", { name: "Enabled: Engineering" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(6));
    expect(writes(calls).map(({ method, path, body }) => [method, path.replace(co, ""), body])).toEqual([
      ["POST", "/tag-groups", { name: "Region" }],
      ["POST", "/tags", { name: "West", groupId: "g-dept" }],
      ["POST", "/tags", { name: "Loose", groupId: null }],
      ["PATCH", "/tags/t-eng", { name: "R&D" }],
      ["PATCH", "/tag-groups/g-dept", { name: "Team" }],
      ["PATCH", "/tags/t-eng", { enabled: false }],
    ]);
  });

  test("Delete is offered only for an unused tag", async () => {
    const { calls } = renderAt("/settings", settingsRoutes());
    const section = await tagsSection();
    const engineering = within(section).getByText("Engineering").closest("li") as HTMLElement;
    expect(engineering).toHaveTextContent("In use");
    expect(within(engineering).queryByRole("button", { name: /^Delete/ })).not.toBeInTheDocument();
    const trip = within(section).getByText("Trip").closest("li") as HTMLElement;
    expect(trip).toHaveTextContent("Not used");
    // A group with tags can't be deleted; an empty one can.
    expect(within(section).queryByRole("button", { name: "Delete group Department" })).not.toBeInTheDocument();
    await userEvent.click(within(trip).getByRole("button", { name: "Delete Trip" }));
    await userEvent.click(within(section).getByRole("button", { name: "Delete group Projects" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(2));
    expect(writes(calls).map((c) => [c.method, c.path.replace(co, "")])).toEqual([
      ["DELETE", "/tags/t-trip"],
      ["DELETE", "/tag-groups/g-empty"],
    ]);
  });

  test("a refused write shows the server's words", async () => {
    const refusal = {
      error: { code: "TAG_EXISTS", message: "That name is already taken. Choose a different name." },
    };
    const reply = () => new Response(JSON.stringify(refusal), { status: 409 });
    renderAt("/settings", settingsRoutes({ [`POST ${co}/tag-groups`]: reply }));
    const section = await tagsSection();
    await userEvent.click(within(section).getByRole("button", { name: "Add group" }));
    await userEvent.type(within(section).getByRole("textbox", { name: "Group name" }), "department{Enter}");
    expect(await within(section).findByText("That name is already taken. Choose a different name.")).toBeVisible();
    expect(within(section).getByRole("textbox", { name: "Group name" })).toHaveValue("department");
  });

  test("with no tags, Settings says how to start", async () => {
    renderAt("/settings", settingsRoutes({ [`GET ${co}/tags`]: { groups: [] } }));
    const section = await screen.findByRole("region", { name: "Tags" });
    expect(await within(section).findByText("No tags yet. Add a group, then add tags to it.")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Add group" })).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Add tag" })).toBeInTheDocument();
  });
});

describe("the mirror", () => {
  test("the mirror shows tags read-only", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderAt("/settings", settingsRoutes());
    const section = await screen.findByRole("region", { name: "Tags" });
    await within(section).findByText("Department");
    expect(within(section).getByText("Operations").closest("li")).toHaveTextContent("Disabled");
    expect(within(section).queryAllByRole("button")).toEqual([]);
    expect(within(section).queryAllByRole("checkbox")).toEqual([]);
    expect(within(section).getByText("This copy of your Mercury Books is read-only.")).toBeInTheDocument();
  });

  test("the mirror's grid and panel show tags with no way to change them", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderAt(`/transactions?${PERIOD}&entry=e3`);
    const panel = await screen.findByRole("dialog", { name: "E3 Sample Bistro" });
    const tags = await within(panel).findByRole("group", { name: "Tags" });
    expect(within(tags).getByText("Engineering")).toBeInTheDocument();
    expect(within(tags).queryAllByRole("button")).toEqual([]);
    expect(within(tags).queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /^Select/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add tag" })).not.toBeInTheDocument();
  });
});
