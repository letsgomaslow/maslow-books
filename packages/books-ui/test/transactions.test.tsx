import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, test, vi } from "vitest";
import { findRetiredWords } from "../src/help/retired";
import {
  AppShell,
  BooksApiProvider,
  COMPANY_STORAGE_KEY,
  DEMO_MODE_STORAGE_KEY,
  type EntryDetail,
  type LedgerNode,
  type TransactionRow,
  TransactionsScreen,
} from "../src/index";
import {
  apiError,
  type Call,
  captureDownloads,
  defaultRoutes,
  LocationProbe,
  MIRROR,
  mockFetch,
  NOT_CONNECTED,
  stubLayout,
  stubPhone,
  WORKING,
} from "./helpers";

// ---- Fixture-shaped API responses (cents are integer strings, debit-positive) ----

function ledger(id: string, sortCode: string, name: string, type: LedgerNode["type"]): LedgerNode {
  return {
    id,
    companyId: WORKING.id,
    sortCode,
    name,
    type,
    subType: null,
    normalSide: type === "asset" || type === "expense" ? "debit" : "credit",
    parentId: null,
    requiredPurpose: null,
    financialAccountType: null,
    isRequired: false,
    reportCashFlow: false,
    archived: false,
    extBooksId: null,
    openingBalanceCents: "0",
    balanceCents: "0",
    children: [],
  };
}

const LEDGERS: LedgerNode[] = [
  ledger("checking", "10100", "Checking", "asset"),
  ledger("owner", "30100", "Owner Contributions", "equity"),
  ledger("sales", "40100", "Sales Revenue", "revenue"),
  ledger("software", "60100", "Software and Subscriptions", "expense"),
  ledger("meals", "60300", "Meals", "expense"),
  { ...ledger("oldsoft", "60900", "Old Software", "expense"), archived: true },
];

/** A row (and entry) still categorized to the archived ledger. */
const LEGACY = txRow({
  entryId: "e11",
  description: "E11 Legacy tool",
  categories: [{ ledgerId: "oldsoft", ledgerName: "Old Software", ledgerCode: "60900", amountCents: "1000" }],
});

function txRow(over: Partial<TransactionRow> & Pick<TransactionRow, "entryId" | "description">): TransactionRow {
  return {
    bankTransactionId: `bt-${over.entryId}`,
    date: "2026-03-01",
    sourceAccountId: "sa-checking",
    sourceAccountName: "Mercury Checking",
    sourceKind: "bank",
    counterparty: null,
    amountCents: "-1000",
    categories: [],
    badge: "auto",
    reviewStatus: "unreviewed",
    locked: false,
    paidInvoice: null,
    tags: [],
    ...over,
  };
}

const ROWS: TransactionRow[] = [
  txRow({
    entryId: "e9",
    description: "E9 Owner deposit",
    counterparty: "Owner Example",
    amountCents: "25000",
    categories: [{ ledgerId: "owner", ledgerName: "Owner Contributions", ledgerCode: "30100", amountCents: "-25000" }],
  }),
  txRow({
    entryId: "e6",
    date: "2026-01-15",
    sourceAccountId: "sa-credit",
    sourceAccountName: "Mercury Credit",
    sourceKind: "card",
    description: "E6 Placeholder Software",
    counterparty: "Placeholder Software",
    amountCents: "-2000",
    categories: [
      { ledgerId: "software", ledgerName: "Software and Subscriptions", ledgerCode: "60100", amountCents: "2000" },
    ],
    reviewStatus: "reviewed",
  }),
  txRow({
    entryId: "e3",
    date: "2025-07-05",
    sourceAccountId: "sa-credit",
    sourceAccountName: "Mercury Credit",
    sourceKind: "card",
    description: "E3 Sample Bistro",
    amountCents: "-4025",
    categories: [{ ledgerId: "meals", ledgerName: "Meals", ledgerCode: "60300", amountCents: "4025" }],
    reviewStatus: "reviewed",
    locked: true,
  }),
];

interface DetailOptions {
  locked?: boolean;
  bankCents: string;
  splitCents: string;
  split?: { ledgerId: string; ledgerName: string; ledgerCode: string };
}

function entryDetail(id: string, opts: DetailOptions): EntryDetail {
  return {
    entry: {
      id,
      date: opts.locked ? "2025-07-05" : "2026-03-10",
      at: null,
      description: `Entry ${id}`,
      creationSource: "transaction",
      reviewStatus: "unreviewed",
      badge: "auto",
      isOpeningBalance: false,
      priorPeriodCorrection: false,
      correctsEntryId: null,
      locked: opts.locked ?? false,
    },
    lines: [
      {
        id: `${id}-bank`,
        ledgerId: "checking",
        ledgerName: "Checking",
        ledgerCode: "10100",
        amountCents: opts.bankCents,
        memo: null,
        bankTransactionId: `bt-${id}`,
        tags: [],
      },
      {
        id: `${id}-split`,
        ...(opts.split ?? { ledgerId: "software", ledgerName: "Software and Subscriptions", ledgerCode: "60100" }),
        amountCents: opts.splitCents,
        memo: null,
        bankTransactionId: null,
        tags: [],
      },
    ],
    bankTransactions: [
      {
        id: `bt-${id}`,
        sourceAccountName: "Mercury Checking",
        amountCents: opts.bankCents,
        postedAt: null,
        description: `Entry ${id}`,
        counterparty: null,
        merchantType: null,
        methodKind: "externalTransfer",
        cardLast4: null,
        teamMember: null,
        mercuryCategory: null,
        note: null,
      },
    ],
    autocat: {
      source: "mercury",
      method: "llmClassifier",
      confidence: 0.97,
      ledgerName: "Software and Subscriptions",
      rule: null,
    },
    history: [],
    attachments: [],
    invoicePayments: [],
    tags: [],
  };
}

const co = `/api/companies/${WORKING.id}`;

/** A second working business, for the tests that switch company (the mirror is never offered in the picker). */
const OTHER = { ...WORKING, id: "co-other", name: "Other books" };

function screenRoutes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...defaultRoutes(),
    "GET /api/companies": [WORKING, OTHER, MIRROR],
    [`GET /api/companies/${OTHER.id}/transactions`]: { rows: ROWS, total: ROWS.length },
    [`GET /api/companies/${OTHER.id}/ledgers`]: LEDGERS,
    [`GET /api/companies/${OTHER.id}/tasks`]: [],
    [`GET /api/companies/${OTHER.id}/receipts`]: [],
    [`GET /api/companies/${OTHER.id}/tags`]: { groups: [] },
    [`GET ${co}/transactions`]: { rows: ROWS, total: ROWS.length },
    [`GET ${co}/ledgers`]: LEDGERS,
    [`GET /api/companies/${MIRROR.id}/transactions`]: { rows: ROWS, total: ROWS.length },
    [`GET /api/companies/${MIRROR.id}/ledgers`]: LEDGERS,
    [`POST ${co}/entries/review`]: { updated: 1 },
    ...extra,
  };
}

/** The app's route tree (a data router, as in the app, so navigation can be blocked). */
function renderAt(
  path: string,
  routes: Record<string, unknown> = screenRoutes(),
  wrapFetch?: (f: typeof fetch) => typeof fetch,
) {
  const mocked = mockFetch(routes);
  const { calls } = mocked;
  const fetch = wrapFetch ? wrapFetch(mocked.fetch) : mocked.fetch;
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
        children: [
          { index: true, element: <h1>Home screen</h1> },
          { path: "transactions", element: <TransactionsScreen /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { calls, router, queryClient };
}

const PERIOD = "from=2025-01-01&to=2026-12-31";
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

async function findRow(description: string): Promise<HTMLElement> {
  const grid = await screen.findByRole("grid", { name: "Transactions" });
  const cell = await within(grid).findByText(description);
  const row = cell.closest("tr");
  if (!row) throw new Error(`no row for ${description}`);
  return row;
}

async function stageCategory(description: string, ledgerName: string): Promise<void> {
  await userEvent.click(await screen.findByRole("button", { name: new RegExp(`^Change category for ${description}`) }));
  const picker = await screen.findByRole("combobox", { name: `Category for ${description}` });
  await userEvent.type(picker, ledgerName);
  await userEvent.keyboard("{Enter}");
}

let restoreLayout: () => void = () => {};
beforeAll(() => {
  restoreLayout = stubLayout({ clientHeight: 720, clientWidth: 1200, scrollHeight: 36 * 4 });
});
afterAll(() => restoreLayout());

describe("Transactions screen", () => {
  test("rows render from a stubbed list; a card row shows its card account", async () => {
    renderAt(`/transactions?${PERIOD}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Transactions" })).toBeInTheDocument();
    const deposit = await findRow("E9 Owner deposit");
    expect(within(deposit).getByText("Mercury Checking")).toBeInTheDocument();
    expect(within(deposit).getByText("Owner Contributions")).toBeInTheDocument();
    expect(within(deposit).getByText("250.00")).toBeInTheDocument();
    expect(within(deposit).getByText("To review")).toBeInTheDocument();
    const card = await findRow("E6 Placeholder Software");
    expect(within(card).getByText("Mercury Credit")).toBeInTheDocument();
    expect(within(card).getByText("-20.00")).toBeInTheDocument();
    expect(within(card).getByText("Auto")).toBeInTheDocument();
  });

  test("inline categorize stages a pending edit and Save sends one PUT with the full amount", async () => {
    const { calls } = renderAt(`/transactions?${PERIOD}`, {
      ...screenRoutes(),
      [`PUT ${co}/entries/e9/categorization`]: entryDetail("e9", { bankCents: "25000", splitCents: "-25000" }),
    });
    await stageCategory("E9 Owner deposit", "Sales");
    expect(await screen.findByText("1 pending")).toBeInTheDocument();
    expect(within(await findRow("E9 Owner deposit")).getByText("Sales Revenue")).toBeInTheDocument();
    expect(writes(calls)).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByText("1 pending")).not.toBeInTheDocument());
    expect(writes(calls)).toEqual([
      {
        method: "PUT",
        path: `${co}/entries/e9/categorization`,
        body: { splits: [{ ledgerId: "sales", amountCents: "-25000" }] },
      },
    ]);
  });

  test("split editor balances in bigint", async () => {
    const routes = {
      ...screenRoutes(),
      [`GET ${co}/entries/e10`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
      [`PUT ${co}/entries/e10/categorization`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
    };
    const { calls } = renderAt(`/transactions?${PERIOD}&entry=e10`, routes);
    const panel = await screen.findByRole("dialog", { name: "Entry e10" });
    const splits = await within(panel).findByRole("group", { name: "Splits" });
    const amount1 = within(splits).getByRole("textbox", { name: "Amount, split 1" });
    expect(amount1).toHaveValue("10.00");
    await userEvent.clear(amount1);
    await userEvent.type(amount1, "6.00");
    await userEvent.click(within(splits).getByRole("button", { name: "Add split" }));
    await userEvent.type(within(splits).getByRole("combobox", { name: "Category, split 2" }), "Meals");
    await userEvent.keyboard("{Enter}");
    const amount2 = within(splits).getByRole("textbox", { name: "Amount, split 2" });
    expect(amount2).toHaveValue("4.00"); // a new split starts with the remainder
    await userEvent.clear(amount2);
    await userEvent.type(amount2, "3.99");
    expect(within(splits).getByText("Remaining 0.01")).toBeInTheDocument();
    const save = within(splits).getByRole("button", { name: "Save splits" });
    expect(save).toBeDisabled();

    await userEvent.clear(amount2);
    await userEvent.type(amount2, "4.00");
    expect(within(splits).getByText("Remaining 0.00")).toBeInTheDocument();
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    const body = writes(calls)[0]?.body as { splits: { ledgerId: string; amountCents: string }[] };
    expect(body.splits.map((s) => s.amountCents)).toEqual(["600", "400"]);
    expect(body.splits.map((s) => s.ledgerId)).toEqual(["software", "meals"]);
  });

  test("after a save the split editor takes the server's new lines and is clean again", async () => {
    const split = { ledgerId: "software", ledgerName: "Software and Subscriptions", ledgerCode: "60100" };
    const saved = entryDetail("e10", { bankCents: "-1000", splitCents: "600", split });
    saved.lines.push({
      ...saved.lines[1],
      id: "e10-split2",
      ledgerId: "meals",
      ledgerName: "Meals",
      ledgerCode: "60300",
      amountCents: "400",
    } as EntryDetail["lines"][number]);
    const routes: Record<string, unknown> = {
      ...screenRoutes(),
      [`GET ${co}/entries/e10`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
      [`PUT ${co}/entries/e10/categorization`]: saved,
    };
    renderAt(`/transactions?${PERIOD}&entry=e10`, routes);
    const panel = await screen.findByRole("dialog", { name: "Entry e10" });
    const splits = await within(panel).findByRole("group", { name: "Splits" });
    await userEvent.clear(within(splits).getByRole("textbox", { name: "Amount, split 1" }));
    await userEvent.type(within(splits).getByRole("textbox", { name: "Amount, split 1" }), "6.00");
    await userEvent.click(within(splits).getByRole("button", { name: "Add split" }));
    await userEvent.type(within(splits).getByRole("combobox", { name: "Category, split 2" }), "Meals");
    await userEvent.keyboard("{Enter}");
    routes[`GET ${co}/entries/e10`] = saved; // what the refetch after the PUT returns
    await userEvent.click(within(splits).getByRole("button", { name: "Save splits" }));
    await waitFor(() => expect(within(splits).queryByRole("button", { name: "Discard" })).not.toBeInTheDocument());
    expect(within(splits).getByRole("textbox", { name: "Amount, split 2" })).toHaveValue("4.00");
    await userEvent.click(within(panel).getByRole("button", { name: "Close panel" }));
    expect(screen.queryByRole("dialog", { name: "Discard unsaved split changes?" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("bulk review: two selected rows are marked reviewed in one POST", async () => {
    const { calls } = renderAt(`/transactions?${PERIOD}`);
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select E9 Owner deposit" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select E6 Placeholder Software" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mark reviewed" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toEqual({
      method: "POST",
      path: `${co}/entries/review`,
      body: { entryIds: ["e9", "e6"], status: "reviewed" },
    });
  });

  /** Two deposits that pay invoices (Task 11 fix round 1: the grid locks their category). */
  const PAYING: TransactionRow[] = [
    txRow({
      entryId: "p1",
      description: "P1 Acme payment",
      amountCents: "50000",
      categories: [{ ledgerId: "sales", ledgerName: "Sales Revenue", ledgerCode: "41000", amountCents: "-50000" }],
      badge: "matched",
      paidInvoice: { invoiceId: "inv-2", number: "INV-0002" },
    }),
    txRow({
      entryId: "p2",
      description: "P2 Globex payment",
      amountCents: "30000",
      categories: [{ ledgerId: "sales", ledgerName: "Sales Revenue", ledgerCode: "41000", amountCents: "-30000" }],
      badge: "matched",
      paidInvoice: { invoiceId: "inv-3", number: "INV-0003" },
    }),
  ];
  const payingRoutes = () => {
    const rows = [...ROWS, ...PAYING];
    return { ...screenRoutes(), [`GET ${co}/transactions`]: { rows, total: rows.length } };
  };

  test("a deposit that pays an invoice shows its category locked, says why on the row, and links the invoice", async () => {
    renderAt(`/transactions?${PERIOD}`, payingRoutes());
    const row = await findRow("P1 Acme payment");
    // Short enough to read at the column's minimum width; the full reason is for screen readers and in the title.
    const link = within(row).getByRole("link", { name: "Pays INV-0002" });
    expect(link).toHaveAttribute("href", "/invoices?invoice=inv-2");
    const note = link.closest(".mb-tx-paid") as HTMLElement;
    expect(within(note).getByText("This deposit pays an invoice: unmatch it first.")).toHaveClass("mb-sr-only");
    expect(note).toHaveAttribute("title", "This deposit pays an invoice: unmatch it first. It pays INV-0002.");
    expect(within(row).queryByRole("button", { name: /^Change category for/ })).not.toBeInTheDocument();
    // "Pays INV-…" stands in for the method badge, so the category name keeps its room.
    expect(within(row).queryByText("Matched")).not.toBeInTheDocument();
    // An ordinary deposit stays editable.
    expect(
      within(await findRow("E9 Owner deposit")).getByRole("button", { name: /^Change category for/ }),
    ).toBeInTheDocument();
  });

  test("bulk Set category leaves deposits that pay an invoice as they are and says how many", async () => {
    const { calls } = renderAt(`/transactions?${PERIOD}`, payingRoutes());
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select E9 Owner deposit" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select P1 Acme payment" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select P2 Globex payment" }));
    await userEvent.click(screen.getByRole("button", { name: "Set category…" }));
    const dialog = await screen.findByRole("dialog", { name: "Set category" });
    expect(dialog).toHaveTextContent("Stages a category for 1 of 3 selected.");
    await userEvent.type(within(dialog).getByRole("combobox", { name: "Category" }), "Sales");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(within(dialog).getByRole("button", { name: "Set category" }));
    expect(await screen.findByText("2 rows pay an invoice and were left as they are.")).toBeInTheDocument();
    expect(await screen.findByText("1 pending")).toBeInTheDocument();
    expect(within(await findRow("P1 Acme payment")).queryByText("Pending")).not.toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
  });

  test("locked entry panel offers only correction", async () => {
    renderAt(`/transactions?${PERIOD}&entry=e3`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e3`]: entryDetail("e3", { locked: true, bankCents: "-4025", splitCents: "4025" }),
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e3" });
    expect(await within(panel).findByRole("button", { name: "Fix in a later month" })).toBeInTheDocument();
    expect(
      within(panel).getByText("Locked through Dec 31, 2025. Transactions on or before this date can't change."),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole("group", { name: "Splits" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("switch", { name: "Reviewed" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("textbox")).not.toBeInTheDocument();
  });

  test("pending edits block navigation", async () => {
    renderAt(`/transactions?${PERIOD}`);
    await stageCategory("E9 Owner deposit", "Sales");
    expect(await screen.findByText("1 pending")).toBeInTheDocument();

    const nav = screen.getByRole("navigation", { name: "Main" });
    await userEvent.click(within(nav).getByRole("link", { name: "Home" }));
    const prompt = await screen.findByRole("dialog", { name: "Discard 1 unsaved changes?" });
    await userEvent.click(within(prompt).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/transactions\?/);
    expect(screen.getByRole("heading", { level: 1, name: "Transactions" })).toBeInTheDocument();
    expect(screen.getByText("1 pending")).toBeInTheDocument();

    await userEvent.click(within(nav).getByRole("link", { name: "Home" }));
    const again = await screen.findByRole("dialog", { name: "Discard 1 unsaved changes?" });
    await userEvent.click(within(again).getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Home screen" })).toBeInTheDocument();
  });

  test("pending edits ask before switching company", async () => {
    renderAt(`/transactions?${PERIOD}`);
    await stageCategory("E9 Owner deposit", "Sales");
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Business" }), OTHER.id);
    const prompt = await screen.findByRole("dialog", { name: "Discard 1 unsaved changes?" });
    await userEvent.click(within(prompt).getByRole("button", { name: "Cancel" }));
    expect(localStorage.getItem(COMPANY_STORAGE_KEY)).not.toBe(OTHER.id);
    expect(screen.getByRole("combobox", { name: "Business" })).toHaveValue(WORKING.id);
  });

  test("r on the focused row sends a review mutation", async () => {
    const { calls } = renderAt(`/transactions?${PERIOD}`);
    const row = await findRow("E9 Owner deposit");
    act(() => row.focus());
    await userEvent.keyboard("r");
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toEqual({
      method: "POST",
      path: `${co}/entries/review`,
      body: { entryIds: ["e9"], status: "reviewed" },
    });
  });

  test("infinite paging loads the next 200 rows at the end, and a failed page waits for Retry", async () => {
    const many = Array.from({ length: 250 }, (_, i) =>
      txRow({ entryId: `p${i}`, description: `Row ${String(i).padStart(3, "0")}` }),
    );
    const pageQueries: URLSearchParams[] = [];
    let failPage2 = true;
    const pagedFetch = (fallback: typeof fetch): typeof fetch =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname !== `${co}/transactions`) return fallback(input, init);
        pageQueries.push(url.searchParams);
        const offset = Number(url.searchParams.get("offset"));
        if (offset === 200 && failPage2) {
          failPage2 = false;
          return new Response(JSON.stringify({ error: { code: "INTERNAL", message: "boom" } }), { status: 500 });
        }
        const rows = many.slice(offset, offset + Number(url.searchParams.get("limit")));
        return new Response(JSON.stringify({ rows, total: many.length }), { status: 200 });
      }) as typeof fetch;
    const restoreTall = stubLayout({ clientHeight: 720, clientWidth: 1200, scrollHeight: 36 * 251 });
    try {
      renderAt(`/transactions?${PERIOD}`, screenRoutes(), pagedFetch);
      const first = await findRow("Row 000");
      expect(pageQueries[0]?.get("limit")).toBe("200");
      expect(pageQueries[0]?.get("offset")).toBe("0");

      act(() => first.focus());
      await userEvent.keyboard("{End}");
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not load more transactions: boom");
      await new Promise((r) => setTimeout(r, 50));
      expect(pageQueries.map((q) => q.get("offset"))).toEqual(["0", "200"]);

      await userEvent.click(screen.getByRole("button", { name: "Retry" }));
      // Page 2's rows are in the grid (the window stays at the end of the list).
      expect((await screen.findAllByText(/^Row 2[0-4]\d$/)).length).toBeGreaterThan(0);
      expect(screen.getByRole("grid", { name: "Transactions" })).toHaveAttribute("aria-rowcount", "251");
      expect(pageQueries.map((q) => q.get("offset"))).toEqual(["0", "200", "200"]);
    } finally {
      restoreTall();
    }
  });

  test("an archived ledger keeps its name in the split editor and the category filter", async () => {
    const split = { ledgerId: "oldsoft", ledgerName: "Old Software", ledgerCode: "60900" };
    renderAt(`/transactions?${PERIOD}&category=oldsoft&entry=e11`, {
      ...screenRoutes(),
      [`GET ${co}/transactions`]: { rows: [LEGACY], total: 1 },
      [`GET ${co}/entries/e11`]: entryDetail("e11", { bankCents: "-1000", splitCents: "1000", split }),
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e11" });
    const splits = await within(panel).findByRole("group", { name: "Splits" });
    expect(within(splits).getByRole("combobox", { name: "Category, split 1" })).toHaveValue("Old Software");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue("Old Software"));
  });

  test("an archived ledger keeps its name in the category popover", async () => {
    renderAt(`/transactions?${PERIOD}`, {
      ...screenRoutes(),
      [`GET ${co}/transactions`]: { rows: [LEGACY], total: 1 },
    });
    await userEvent.click(await screen.findByRole("button", { name: /^Change category for E11 Legacy tool/ }));
    const picker = await screen.findByRole("combobox", { name: "Category for E11 Legacy tool" });
    expect(picker).toHaveAttribute("placeholder", "Old Software");
  });

  test("unsaved split edits ask before the panel closes, moves on or the tab unloads", async () => {
    renderAt(`/transactions?${PERIOD}&entry=e9`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e9`]: entryDetail("e9", { bankCents: "25000", splitCents: "-25000" }),
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e9" });
    const splits = await within(panel).findByRole("group", { name: "Splits" });
    const amount = within(splits).getByRole("textbox", { name: "Amount, split 1" });
    await userEvent.clear(amount);
    await userEvent.type(amount, "100.00");

    // Esc (focus in the amount field) asks; Cancel keeps the panel and the typed value.
    await userEvent.keyboard("{Escape}");
    let prompt = await screen.findByRole("dialog", { name: "Discard unsaved split changes?" });
    await userEvent.click(within(prompt).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Discard unsaved split changes?" })).not.toBeInTheDocument();
    expect(within(splits).getByRole("textbox", { name: "Amount, split 1" })).toHaveValue("100.00");

    // j (focus on a button) asks too; Cancel stays on the same entry.
    act(() => within(panel).getByRole("button", { name: "Next transaction" }).focus());
    await userEvent.keyboard("j");
    prompt = await screen.findByRole("dialog", { name: "Discard unsaved split changes?" });
    await userEvent.click(within(prompt).getByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("location")).toHaveTextContent("entry=e9");
    expect(within(splits).getByRole("textbox", { name: "Amount, split 1" })).toHaveValue("100.00");

    // Closing the tab is guarded while the editor is dirty.
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    // Discard proceeds: the panel closes.
    await userEvent.click(within(panel).getByRole("button", { name: "Close panel" }));
    prompt = await screen.findByRole("dialog", { name: "Discard unsaved split changes?" });
    await userEvent.click(within(prompt).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByTestId("location")).not.toHaveTextContent("entry=");
  });

  test("switching company drops the other company's ids from the URL and keeps the period and filters", async () => {
    renderAt(`/transactions?${PERIOD}&review=unreviewed&method=auto&category=meals&account=sa-checking&entry=e10`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e10`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
    });
    await screen.findByRole("dialog", { name: "Entry e10" });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Business" }), OTHER.id);
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(
        `/transactions?${PERIOD}&review=unreviewed&method=auto`,
        { normalizeWhitespace: true },
      ),
    );
    expect(screen.getByTestId("location").textContent).toBe(`/transactions?${PERIOD}&review=unreviewed&method=auto`);
    await findRow("E9 Owner deposit");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Entry not found")).not.toBeInTheDocument();
  });

  test("browser Back with unsaved split edits asks first; Cancel keeps the editor and its values", async () => {
    const { router } = renderAt(`/transactions?${PERIOD}`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e9`]: entryDetail("e9", { bankCents: "25000", splitCents: "-25000" }),
    });
    await userEvent.click(within(await findRow("E9 Owner deposit")).getByText("E9 Owner deposit"));
    const panel = await screen.findByRole("dialog", { name: "Entry e9" });
    expect(screen.getByTestId("location")).toHaveTextContent("entry=e9");
    const splits = await within(panel).findByRole("group", { name: "Splits" });
    const amount = within(splits).getByRole("textbox", { name: "Amount, split 1" });
    await userEvent.clear(amount);
    await userEvent.type(amount, "100.00");

    await act(() => router.navigate(-1));
    let prompt = await screen.findByRole("dialog", { name: "Discard unsaved split changes?" });
    expect(screen.getAllByRole("dialog", { name: "Discard unsaved split changes?" })).toHaveLength(1);
    await userEvent.click(within(prompt).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Discard unsaved split changes?" })).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("entry=e9");
    expect(within(splits).getByRole("textbox", { name: "Amount, split 1" })).toHaveValue("100.00");

    // Discard lets Back through: the panel closes, with one prompt only.
    await act(() => router.navigate(-1));
    prompt = await screen.findByRole("dialog", { name: "Discard unsaved split changes?" });
    await userEvent.click(within(prompt).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByTestId("location")).not.toHaveTextContent("entry=");
  });

  test("Next with unsaved split edits asks once; Discard moves on", async () => {
    renderAt(`/transactions?${PERIOD}&entry=e9`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e9`]: entryDetail("e9", { bankCents: "25000", splitCents: "-25000" }),
      [`GET ${co}/entries/e6`]: entryDetail("e6", { bankCents: "-2000", splitCents: "2000" }),
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e9" });
    const splits = await within(panel).findByRole("group", { name: "Splits" });
    await userEvent.clear(within(splits).getByRole("textbox", { name: "Amount, split 1" }));
    await userEvent.type(within(splits).getByRole("textbox", { name: "Amount, split 1" }), "1.00");
    await userEvent.click(within(panel).getByRole("button", { name: "Next transaction" }));
    const prompt = await screen.findByRole("dialog", { name: "Discard unsaved split changes?" });
    await userEvent.click(within(prompt).getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("dialog", { name: "Entry e6" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Discard unsaved split changes?" })).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("entry=e6");
  });

  test("saving splits in the panel drops that entry's stale pending grid edit", async () => {
    const saved = entryDetail("e9", {
      bankCents: "25000",
      splitCents: "-25000",
      split: { ledgerId: "sales", ledgerName: "Sales Revenue", ledgerCode: "40100" },
    });
    const { calls } = renderAt(`/transactions?${PERIOD}`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e9`]: entryDetail("e9", { bankCents: "25000", splitCents: "-25000" }),
      [`PUT ${co}/entries/e9/categorization`]: saved,
    });
    await stageCategory("E9 Owner deposit", "Meals");
    expect(await screen.findByText("1 pending")).toBeInTheDocument();

    await userEvent.click(within(await findRow("E9 Owner deposit")).getByText("E9 Owner deposit"));
    const panel = await screen.findByRole("dialog", { name: "Entry e9" });
    const splits = await within(panel).findByRole("group", { name: "Splits" });
    await userEvent.type(within(splits).getByRole("combobox", { name: "Category, split 1" }), "Sales");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(within(splits).getByRole("button", { name: "Save splits" }));
    await waitFor(() => expect(screen.queryByText("1 pending")).not.toBeInTheDocument());
    expect(writes(calls)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Save$/ })).not.toBeInTheDocument();
  });

  test("a grid save says Saved. with Undo, which puts the rows back in one call", async () => {
    const prior = {
      entryId: "e9",
      splits: [{ ledgerId: "owner", amountCents: "-25000" }],
      method: null,
      reviewStatus: "unreviewed",
    };
    const { calls } = renderAt(`/transactions?${PERIOD}`, {
      ...screenRoutes(),
      [`PUT ${co}/entries/e9/categorization`]: { prior },
      [`POST ${co}/entries/categorize/undo`]: undefined,
    });
    await stageCategory("E9 Owner deposit", "Sales");
    await userEvent.click(await screen.findByRole("button", { name: /^Save$/ }));
    const toast = (await screen.findByText("Saved.")).closest(".mb-toast") as HTMLElement;
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(writes(calls).at(-1)).toEqual({
        method: "POST",
        path: `${co}/entries/categorize/undo`,
        body: { prior: [prior], ruleId: null },
      }),
    );
    expect(await screen.findByText("Undone.")).toBeInTheDocument();
  });

  test("a split save in the panel says Saved. with Undo, which restores the entry's prior state", async () => {
    const prior = {
      entryId: "e10",
      splits: [{ ledgerId: "software", amountCents: "1000" }],
      method: null,
      reviewStatus: "unreviewed",
    };
    const { calls } = renderAt(`/transactions?${PERIOD}&entry=e10`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e10`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
      [`PUT ${co}/entries/e10/categorization`]: { prior },
      [`POST ${co}/entries/e10/categorization/restore`]: undefined,
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e10" });
    const splits = await within(panel).findByRole("group", { name: "Splits" });
    await userEvent.clear(within(splits).getByRole("combobox", { name: "Category, split 1" }));
    await userEvent.type(within(splits).getByRole("combobox", { name: "Category, split 1" }), "Meals");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(within(splits).getByRole("button", { name: "Save splits" }));
    const toast = (await screen.findByText("Saved.")).closest(".mb-toast") as HTMLElement;
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(writes(calls).at(-1)).toEqual({
        method: "POST",
        path: `${co}/entries/e10/categorization/restore`,
        body: prior,
      }),
    );
  });

  test("Save for several staged rows sends one PUT each and refreshes the data once", async () => {
    const rows = [ROWS[0], ROWS[1], txRow({ entryId: "e12", description: "E12 Office chair" })].filter(
      (r): r is TransactionRow => r !== undefined,
    );
    const put = (id: string) => entryDetail(id, { bankCents: "-1000", splitCents: "1000" });
    const { calls, queryClient } = renderAt(`/transactions?${PERIOD}`, {
      ...screenRoutes(),
      [`GET ${co}/transactions`]: { rows, total: rows.length },
      [`PUT ${co}/entries/e9/categorization`]: put("e9"),
      [`PUT ${co}/entries/e6/categorization`]: put("e6"),
      [`PUT ${co}/entries/e12/categorization`]: put("e12"),
    });
    await stageCategory("E9 Owner deposit", "Sales");
    await stageCategory("E6 Placeholder Software", "Meals");
    await stageCategory("E12 Office chair", "Meals");
    expect(await screen.findByText("3 pending")).toBeInTheDocument();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const before = calls.filter((c) => c.method === "GET" && c.path === `${co}/transactions`).length;

    await userEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    await waitFor(() => expect(screen.queryByText("3 pending")).not.toBeInTheDocument());
    expect(writes(calls).map((c) => `${c.method} ${c.path}`)).toEqual([
      `PUT ${co}/entries/e9/categorization`,
      `PUT ${co}/entries/e6/categorization`,
      `PUT ${co}/entries/e12/categorization`,
    ]);
    expect(invalidate).toHaveBeenCalledTimes(1);
    const after = calls.filter((c) => c.method === "GET" && c.path === `${co}/transactions`).length;
    expect(after - before).toBe(1);
  });

  test("the Mercury mirror shows no write controls", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderAt(`/transactions?${PERIOD}&entry=e10`, {
      ...screenRoutes(),
      [`GET /api/companies/${MIRROR.id}/entries/e10`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e10" });
    await within(panel).findByText("Money out");
    expect(within(panel).queryByRole("group", { name: "Splits" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("switch", { name: "Reviewed" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Fix in a later month" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await findRow("E9 Owner deposit");
    expect(screen.queryByRole("checkbox", { name: /^Select/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Change category/ })).not.toBeInTheDocument();
    // Exporting is a read: the mirror may export.
    expect(screen.getByRole("button", { name: "Export XLSX" })).toBeEnabled();
    expect(screen.queryByRole("link", { name: "Add transactions" })).not.toBeInTheDocument();
  });

  test("Add transactions sits in the page header and opens the import (spec §5.1)", async () => {
    renderAt(`/transactions?${PERIOD}`);
    await findRow("E9 Owner deposit");
    const header = screen.getByRole("heading", { level: 1, name: "Transactions" }).closest(".mb-page-header");
    const add = within(header as HTMLElement).getByRole("link", { name: "Add transactions" });
    expect(add).toHaveAttribute("href", "/import");
  });
});

describe("Transactions XLSX export", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Answers the export's 500-row pages from `answer`; the grid's own pages go to the stubbed routes. */
  const exportPages =
    (seen: URLSearchParams[], answer: (q: URLSearchParams) => Promise<Response>) =>
    (fallback: typeof fetch): typeof fetch =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "http://localhost");
        if (url.pathname !== `${co}/transactions` || url.searchParams.get("limit") !== "500") {
          return fallback(input, init);
        }
        seen.push(url.searchParams);
        return answer(url.searchParams);
      }) as typeof fetch;
  const page = (rows: TransactionRow[]) => Response.json({ rows, total: rows.length });

  test("Transactions Export XLSX uses the current filters", async () => {
    const saved = captureDownloads();
    const seen: URLSearchParams[] = [];
    const filters = "tab=card&review=reviewed&q=bistro&tags=t1,t2&sort=amountAsc";
    renderAt(
      `/transactions?${PERIOD}&${filters}`,
      screenRoutes(),
      exportPages(seen, async () => page(ROWS)),
    );
    await findRow("E9 Owner deposit");
    // In the toolbar (beside search), not in the one-row shell header.
    expect(within(screen.getByRole("banner")).queryByRole("button", { name: "Export XLSX" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export XLSX" }).closest(".mb-tx-toolbar")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Export XLSX" }));
    await waitFor(() => expect(saved.names).toEqual(["transactions_2025-01-01_2026-12-31.xlsx"]));
    expect(seen).toHaveLength(1);
    const q = Object.fromEntries(seen[0] ?? []);
    expect(q).toEqual({
      from: "2025-01-01",
      to: "2026-12-31",
      tab: "card",
      review: "reviewed",
      search: "bistro",
      sort: "amountAsc",
      tags: "t1,t2",
      limit: "500",
      offset: "0",
    });
  });

  test("while exporting the button is disabled and says so; a failure says why in plain words", async () => {
    captureDownloads();
    const seen: URLSearchParams[] = [];
    let fail: (r: Response) => void = () => {};
    const held = new Promise<Response>((resolve) => {
      fail = resolve;
    });
    renderAt(
      `/transactions?${PERIOD}`,
      screenRoutes(),
      exportPages(seen, () => held),
    );
    await findRow("E9 Owner deposit");
    await userEvent.click(screen.getByRole("button", { name: "Export XLSX" }));
    expect(await screen.findByRole("status", { name: "Transactions export" })).toHaveTextContent("Exporting…");
    expect(screen.getByRole("button", { name: "Export XLSX" })).toBeDisabled();
    act(() => fail(Response.json({ error: { code: "INTERNAL", message: "The server stopped" } }, { status: 500 })));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not export: The server stopped");
    expect(screen.getByRole("button", { name: "Export XLSX" })).toBeEnabled();
    expect(screen.getByRole("status", { name: "Transactions export" })).toHaveTextContent("");
  });
});

const CONNECTED = { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" };

describe("Receipts in Mercury", () => {
  const attachmentsPath = `${co}/entries/e10/mercury-attachments`;
  const SIGNED = "https://files.mercury.example/receipt.pdf?X-Amz-Signature=sig";
  const panelRoutes = (answer: unknown) => ({
    ...screenRoutes(),
    [`GET ${co}/entries/e10`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
    [`GET ${attachmentsPath}`]: answer,
    [`GET ${co}/mercury/connection`]: CONNECTED,
  });
  const fetched = (calls: Call[]) => calls.filter((c) => c.path === attachmentsPath);

  async function openDisclosure(): Promise<HTMLElement> {
    const panel = await screen.findByRole("dialog", { name: "Entry e10" });
    const toggle = await within(panel).findByRole("button", { name: "Receipts in Mercury" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    return panel;
  }

  test("the disclosure fetches on open and shows the links", async () => {
    const items = [
      { bankTransactionId: "bt-e10", fileName: "receipt.pdf", kind: "receipt", url: SIGNED },
      { bankTransactionId: "bt-e10", fileName: "check-front.png", kind: "checkImage", url: "https://files.example/c" },
    ];
    const { calls } = renderAt(`/transactions?${PERIOD}&entry=e10`, panelRoutes({ status: "ok", items }));
    await screen.findByRole("dialog", { name: "Entry e10" });
    expect(fetched(calls)).toEqual([]);
    const panel = await openDisclosure();
    const link = await within(panel).findByRole("link", { name: "Open receipt.pdf (opens in a new tab)" });
    expect(link).toHaveAttribute("href", SIGNED);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(panel).getByRole("link", { name: "Open check-front.png (opens in a new tab)" })).toBeInTheDocument();
    expect(within(panel).getByText("Check image")).toBeInTheDocument();
    expect(fetched(calls)).toHaveLength(1);
  });

  test("two files with the same link are both listed, and React logs nothing (the link is never a key)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const items = [
        { bankTransactionId: "bt-e10", fileName: "receipt.pdf", kind: "receipt", url: SIGNED },
        { bankTransactionId: "bt-e10", fileName: "receipt copy.pdf", kind: "receipt", url: SIGNED },
      ];
      renderAt(`/transactions?${PERIOD}&entry=e10`, panelRoutes({ status: "ok", items }));
      const panel = await openDisclosure();
      expect(
        await within(panel).findByRole("link", { name: "Open receipt copy.pdf (opens in a new tab)" }),
      ).toBeVisible();
      expect(within(panel).getByRole("link", { name: "Open receipt.pdf (opens in a new tab)" })).toBeVisible();
      const logged = error.mock.calls.map((args) => args.map(String).join(" "));
      expect(logged.filter((l) => l.includes("X-Amz-Signature"))).toEqual([]);
      expect(logged.filter((l) => l.includes("same key"))).toEqual([]);
    } finally {
      error.mockRestore();
    }
  });

  test("shows only when Mercury is connected", async () => {
    const { calls } = renderAt(`/transactions?${PERIOD}&entry=e10`, {
      ...panelRoutes({ status: "notConnected" }),
      [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e10" });
    await within(panel).findByText("Money out");
    await waitFor(() => expect(calls.some((c) => c.path === `${co}/mercury/connection`)).toBe(true));
    expect(within(panel).queryByRole("button", { name: "Receipts in Mercury" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("link", { name: /Connect Mercury/ })).not.toBeInTheDocument();
    expect(fetched(calls)).toEqual([]);
  });

  test("no files reads No receipts in Mercury; an entry not from Mercury says so quietly", async () => {
    renderAt(`/transactions?${PERIOD}&entry=e10`, panelRoutes({ status: "ok", items: [] }));
    expect(await within(await openDisclosure()).findByText("No receipts in Mercury")).toBeInTheDocument();
    cleanup();
    renderAt(`/transactions?${PERIOD}&entry=e10`, panelRoutes({ status: "notMercury" }));
    expect(await within(await openDisclosure()).findByText("This transaction isn't from Mercury.")).toBeInTheDocument();
  });

  // Neither can ever hold a Mercury token: "Connect Mercury in Settings" would be a dead end there.
  test("the Mercury mirror and a demo show no Mercury receipts", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const mirror = renderAt(`/transactions?${PERIOD}&entry=e10`, {
      ...panelRoutes({ status: "notConnected" }),
      [`GET /api/companies/${MIRROR.id}/entries/e10`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
    });
    expect(
      await within(await screen.findByRole("dialog", { name: "Entry e10" })).findByText("Money out"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Receipts in Mercury" })).not.toBeInTheDocument();
    expect(mirror.calls.filter((c) => c.path.endsWith("/mercury-attachments"))).toEqual([]);
    cleanup();
    localStorage.clear();
    localStorage.setItem(DEMO_MODE_STORAGE_KEY, "on");
    const demo = renderAt(`/transactions?${PERIOD}&entry=e10`, {
      ...panelRoutes({ status: "notConnected" }),
      "GET /api/companies": [{ ...WORKING, isDemo: true }],
    });
    expect(
      await within(await screen.findByRole("dialog", { name: "Entry e10" })).findByText("Money out"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Receipts in Mercury" })).not.toBeInTheDocument();
    expect(fetched(demo.calls)).toEqual([]);
  });
});

describe("Transactions: plain words", () => {
  const headers = async () => {
    const grid = await screen.findByRole("grid", { name: "Transactions" });
    await within(grid).findByText("E9 Owner deposit");
    return within(grid)
      .getAllByRole("columnheader")
      .map((h) => h.textContent?.trim())
      .filter((t) => t);
  };
  const withTag = {
    ...screenRoutes(),
    [`GET ${co}/tags`]: {
      groups: [{ id: "g", name: "Projects", tags: [{ id: "t1", name: "Trip", enabled: true, usageCount: 0 }] }],
    },
  };

  test("Amount follows Description, and Tags waits for the business's first tag", async () => {
    renderAt(`/transactions?${PERIOD}`);
    expect(await headers()).toEqual(["Date", "Account", "Category", "Description", "Amount"]);
    cleanup();
    renderAt(`/transactions?${PERIOD}`, withTag);
    await waitFor(async () =>
      expect(await headers()).toEqual(["Date", "Account", "Category", "Description", "Amount", "Tags"]),
    );
  });

  test("a locked row says locked month, not closed period", async () => {
    renderAt(`/transactions?${PERIOD}`);
    const row = await findRow("E3 Sample Bistro");
    expect(row.querySelector(".mb-tx-lock")).toHaveAttribute("title", "Locked month: read-only");
  });

  test("the debit and credit table sits in a closed Accounting view", async () => {
    renderAt(`/transactions?${PERIOD}&entry=e10`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e10`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e10" });
    expect(within(panel).queryByRole("tab", { name: "Journal entry" })).not.toBeInTheDocument();
    const summary = await within(panel).findByText("Accounting view");
    const view = summary.closest("details") as HTMLDetailsElement;
    expect(view).toHaveAttribute("data-cpa-word");
    expect(view.open).toBe(false);
    await userEvent.click(summary);
    expect(view.open).toBe(true);
    expect(within(view).getByRole("columnheader", { name: "Debit" })).toBeInTheDocument();
    expect(within(view).getByRole("columnheader", { name: "Credit" })).toBeInTheDocument();
  });

  const retiredInPanel = (panel: HTMLElement): string[] => {
    const copy = panel.cloneNode(true) as HTMLElement;
    for (const el of copy.querySelectorAll("[data-cpa-word]")) el.remove();
    return findRetiredWords(copy.textContent ?? "");
  };

  test("an open entry's panel uses no retired word outside Accounting view", async () => {
    renderAt(`/transactions?${PERIOD}&entry=e10`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e10`]: entryDetail("e10", { bankCents: "-1000", splitCents: "1000" }),
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e10" });
    await within(panel).findByRole("group", { name: "Splits" });
    expect(within(panel).getByRole("combobox", { name: "Category, split 1" })).toBeInTheDocument();
    expect(retiredInPanel(panel)).toEqual([]);
  });

  test("a locked entry's panel uses no retired word outside Accounting view", async () => {
    renderAt(`/transactions?${PERIOD}&entry=e3`, {
      ...screenRoutes(),
      [`GET ${co}/entries/e3`]: entryDetail("e3", { locked: true, bankCents: "-4025", splitCents: "4025" }),
    });
    const panel = await screen.findByRole("dialog", { name: "Entry e3" });
    await within(panel).findByText("Accounting view");
    expect(within(panel).getByRole("columnheader", { name: "Category" })).toBeInTheDocument();
    expect(retiredInPanel(panel)).toEqual([]);
  });

  test("the Category ? explains the word and opens Help", async () => {
    renderAt(`/transactions?${PERIOD}`);
    await findRow("E9 Owner deposit");
    const spot = screen.getByRole("button", { name: "What does Category mean?" });
    expect(spot).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(spot);
    expect(spot).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "More in Help" })).toHaveAttribute("href", "/help#words-category");
  });
});

describe("Transactions: empty states", () => {
  /** An empty list; the one-row counts say what the chosen period holds and what the business holds in all. */
  const emptyRoutes = (inPeriod: number, anywhere: number) =>
    screenRoutes({
      [`GET ${co}/transactions`]: { rows: [], total: 0 },
      [`GET ${co}/transactions?from=2025-01-01&to=2026-12-31&limit=1&offset=0`]: { rows: [], total: inPeriod },
      [`GET ${co}/transactions?limit=1&offset=0`]: { rows: [], total: anywhere },
    });
  const box = (text: string) => {
    const el = screen.getByText(text).closest<HTMLElement>(".mb-empty");
    if (!el) throw new Error(`no empty state around ${text}`);
    return el;
  };
  const YET = "No transactions yet. Connect your bank or add a statement file.";

  it("says why it's empty and offers the next step", async () => {
    renderAt(`/transactions?${PERIOD}`, emptyRoutes(0, 0));
    await screen.findByText(YET);
    const link = within(box(YET)).getByRole("link", { name: "Add transactions" });
    expect(link).toHaveAttribute("href", "/import");
  });

  it("says filters hide everything and offers Clear filters", async () => {
    const { router } = renderAt(`/transactions?${PERIOD}&q=zzz&tab=card`, emptyRoutes(3, 3));
    await screen.findByText("No transactions match these filters.");
    expect(screen.queryByText(YET)).not.toBeInTheDocument();
    await userEvent.click(
      within(box("No transactions match these filters.")).getByRole("button", { name: "Clear filters" }),
    );
    await waitFor(() => expect(router.state.location.search).not.toContain("q="));
    expect(router.state.location.search).not.toContain("tab=");
    expect(router.state.location.search).toContain("from=2025-01-01");
  });

  it("says the period is empty, with no button, when other periods have transactions", async () => {
    renderAt(`/transactions?${PERIOD}`, emptyRoutes(0, 5));
    const message = await screen.findByText("No transactions in this period.");
    expect(within(box("No transactions in this period.")).queryByRole("link")).toBeNull();
    expect(within(box("No transactions in this period.")).queryByRole("button")).toBeNull();
    expect(screen.queryByText(YET)).not.toBeInTheDocument();
    expect(message).toBeInTheDocument();
  });

  it("with filters on and an empty period, still says the period is empty, not that filters hide things", async () => {
    renderAt(`/transactions?${PERIOD}&q=zzz`, emptyRoutes(0, 5));
    expect(await screen.findByText("No transactions in this period.")).toBeInTheDocument();
    expect(screen.queryByText("No transactions match these filters.")).not.toBeInTheDocument();
  });

  it("with filters on and nothing anywhere, says there are none yet", async () => {
    renderAt(`/transactions?${PERIOD}&q=zzz`, emptyRoutes(0, 0));
    expect(await screen.findByText(YET)).toBeInTheDocument();
    expect(screen.queryByText("No transactions match these filters.")).not.toBeInTheDocument();
  });

  it("a count that fails says so, not Loading transactions… forever (M2)", async () => {
    renderAt(
      `/transactions?${PERIOD}`,
      screenRoutes({
        [`GET ${co}/transactions`]: { rows: [], total: 0 },
        [`GET ${co}/transactions?limit=1&offset=0`]: apiError(500, "INTERNAL", "The count broke"),
      }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load transactions: The count broke");
    expect(screen.queryByText("Loading transactions…")).not.toBeInTheDocument();
    expect(screen.queryByText(YET)).not.toBeInTheDocument();
  });

  it("a count that can't reach the server shows the loading line and the one banner, never an empty sentence", async () => {
    renderAt(
      `/transactions?${PERIOD}`,
      screenRoutes({
        [`GET ${co}/transactions`]: { rows: [], total: 0 },
        [`GET ${co}/transactions?limit=1&offset=0`]: () => {
          throw new TypeError("Failed to fetch");
        },
      }),
    );
    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent("Can't reach Maslow Books. It may have stopped.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText("Loading transactions…")).toBeInTheDocument();
    expect(screen.queryByText(YET)).not.toBeInTheDocument();
    expect(screen.queryByText("No transactions in this period.")).not.toBeInTheDocument();
  });
});

describe("Transactions on a phone (spec §6.3, rulings R20 and R21)", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("each row is two lines: description and amount, then the category in words and the date", async () => {
    stubPhone();
    renderAt(`/transactions?${PERIOD}`);
    const grid = await screen.findByRole("grid", { name: "Transactions" });
    expect(grid.closest(".mb-grid")).toHaveClass("mb-grid--stacked");
    // The moved columns' headers go; Description and Amount stay, and Date still sorts from Description's header.
    const headers = within(grid).getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual(["DescriptionDate", "Amount"]);
    expect(within(grid).getByRole("button", { name: "Date, sorted descending" })).toBeInTheDocument();
    for (const gone of ["Account", "Category"]) expect(within(grid).queryByText(gone, { exact: true })).toBeNull();

    const deposit = await findRow("E9 Owner deposit");
    const cells = Array.from(deposit.querySelectorAll("td"));
    expect(cells).toHaveLength(3);
    const [, primary, amount] = cells;
    const [first, second] = Array.from(primary?.querySelectorAll(".mb-grid__line") ?? []);
    expect(first).toHaveTextContent("E9 Owner deposit");
    // Line 2 leads with what the list is for: the category, how it was set, and whether it's reviewed (words, in the
    // row's accessible content), then the date. The account is left to the filters and the panel; no picker here.
    const values = Array.from(second?.querySelectorAll("[data-column]") ?? []).map((v) => v.textContent);
    expect(values).toEqual(["Owner Contributions · Auto · To review", "03/01/2026"]);
    expect(within(deposit).queryByText("Mercury Checking")).toBeNull();
    expect(within(deposit).queryByRole("button", { name: /^Change category/ })).toBeNull();
    expect(amount).toHaveTextContent("250.00");
  });

  test("c on a focused row opens the category picker at the row", async () => {
    stubPhone();
    renderAt(`/transactions?${PERIOD}`);
    const row = await findRow("E9 Owner deposit");
    act(() => row.focus());
    await userEvent.keyboard("c");
    expect(await screen.findByRole("combobox", { name: "Category for E9 Owner deposit" })).toBeInTheDocument();
  });

  test("the filters fold under Filters: closed with none on", async () => {
    stubPhone();
    renderAt(`/transactions?${PERIOD}`);
    const summary = await screen.findByText("Filters", { selector: "summary *" });
    const fold = summary.closest("details");
    expect(fold).not.toHaveAttribute("open");
    expect(within(fold as HTMLElement).getByLabelText("Review")).toBeInTheDocument();
  });

  test("the filters fold opens when a filter is on and counts them", async () => {
    stubPhone();
    renderAt(`/transactions?${PERIOD}&review=unreviewed&method=auto`);
    const summary = await screen.findByText("Filters (2 on)", { selector: "summary *" });
    expect(summary.closest("details")).toHaveAttribute("open");
  });

  test("on a wide window the filter bar doesn't fold", async () => {
    stubPhone(false);
    renderAt(`/transactions?${PERIOD}`);
    await screen.findByRole("grid", { name: "Transactions" });
    expect(document.querySelector(".mb-tx-filters-fold")).toBeNull();
    expect(screen.getByLabelText("Review")).toBeVisible();
  });
});

describe("the grid's selection cell", () => {
  test("a click in the box's cell selects the row and doesn't open it", async () => {
    renderAt(`/transactions?${PERIOD}`);
    const row = await findRow("E9 Owner deposit");
    const label = row.querySelector("label.mb-grid__check");
    if (!label) throw new Error("no selection cell");
    await userEvent.click(label);
    expect(within(row).getByRole("checkbox", { name: /^Select / })).toBeChecked();
    expect(screen.queryByRole("dialog", { name: "E9 Owner deposit" })).toBeNull();
  });
});
