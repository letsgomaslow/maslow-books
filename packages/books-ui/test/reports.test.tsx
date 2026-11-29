import { QueryClient } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { strFromU8, unzipSync } from "fflate";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, test, vi } from "vitest";
import {
  AppShell,
  type BalanceSheet,
  BooksApiProvider,
  type CashFlow,
  type EntryDetail,
  GeneralLedgerScreen,
  JournalEntriesScreen,
  type LedgerNode,
  type LineResult,
  type LineRow,
  type PriorPeriodCorrection,
  PriorPeriodCorrectionsScreen,
  type ProfitAndLoss,
  type ReportColumn,
  type ReportRow,
  ReportScreen,
  type TrialBalance,
  TrialBalanceScreen,
} from "../src/index";
import { reportCsv } from "../src/screens/reports/csv";
import { balanceSheetModel, cashFlowModel, profitAndLossModel } from "../src/screens/reports/model";
import {
  captureDownloads,
  defaultRoutes,
  LocationProbe,
  mockFetch,
  renderInShell,
  stubLayout,
  WORKING,
} from "./helpers";
import { journalRoutes } from "./journal-fixtures";

// ---- Fixture-shaped API responses (cents are integer strings, on each row's natural side) ----

const co = `/api/companies/${WORKING.id}`;
const JAN: ReportColumn = { label: "2026-01", startDate: "2026-01-01", endDate: "2026-01-31", isPartial: false };
const FEB: ReportColumn = { label: "2026-02", startDate: "2026-02-01", endDate: "2026-02-28", isPartial: false };

type Kind = ReportRow["rowKind"];
function row(name: string, kind: Kind, totals: string[], extra: Partial<ReportRow> = {}): ReportRow {
  const debit = extra.type === "asset" || extra.type === "expense";
  return {
    name,
    rowKind: kind,
    normalSide: debit ? "debit" : "credit",
    amounts: kind === "summary" ? totals.map(() => "0") : totals,
    totalAmounts: totals,
    children: [],
    ...extra,
  };
}
const ledgerRow = (id: string, name: string, type: string, totals: string[], children: ReportRow[] = []) =>
  row(name, "ledger", totals, { ledgerId: id, type, children });
const summary = (name: string, type: string, totals: string[], children: ReportRow[]) =>
  row(name, "summary", totals, { type, children });

/** Mercury's mini-export balance sheet, two monthly columns; it balances in both. */
const BALANCE_SHEET: BalanceSheet = {
  columns: [JAN, FEB],
  rows: [
    summary(
      "Asset",
      "asset",
      ["110000", "109250"],
      [
        summary(
          "Current Assets",
          "asset",
          ["110000", "94250"],
          [
            ledgerRow(
              "cash",
              "Cash and Cash Equivalents",
              "asset",
              ["110000", "94250"],
              [ledgerRow("checking", "Checking", "asset", ["110000", "94250"])],
            ),
          ],
        ),
        summary("Non-Current Assets", "asset", ["0", "0"], []),
        summary(
          "Transfers Between Accounts",
          "asset",
          ["0", "15000"],
          [ledgerRow("transfers", "Transfers Between Accounts", "asset", ["0", "15000"])],
        ),
      ],
    ),
    summary(
      "Liability",
      "liability",
      ["-33975", "-33975"],
      [
        summary(
          "Current Liabilities",
          "liability",
          ["-33975", "-33975"],
          [
            ledgerRow(
              "ccp",
              "Credit Cards Payable",
              "liability",
              ["-23975", "-23975"],
              [ledgerRow("card", "Card", "liability", ["6025", "6025"])],
            ),
            ledgerRow("debt", "Short Term Debt", "liability", ["-10000", "-10000"]),
          ],
        ),
        summary("Non-Current Liabilities", "liability", ["0", "0"], []),
      ],
    ),
    summary(
      "Equity",
      "equity",
      ["143975", "143225"],
      [
        summary("Equity", "equity", ["0", "0"], [ledgerRow("owner", "Owner Contributions", "equity", ["0", "0"])]),
        summary(
          "Retained Earnings",
          "equity",
          ["143975", "143225"],
          [
            ledgerRow("obre", "Opening Balance RE", "equity", ["100000", "100000"]),
            ledgerRow("re", "Retained Earnings", "equity", ["45975", "45975"]),
            ledgerRow("cye", "Current Year Earnings", "equity", ["-2000", "-2750"]),
          ],
        ),
      ],
    ),
  ],
  retainedEarnings: {
    calculatedRetainedEarnings: ["45975", "45975"],
    calculatedCurrentYearEarnings: ["-2000", "-2750"],
  },
};

const PROFIT_AND_LOSS: ProfitAndLoss = {
  columns: [JAN, FEB],
  rows: [
    summary(
      "Operating Revenues",
      "revenue",
      ["123450", "0"],
      [ledgerRow("sales", "Sales Revenue", "revenue", ["123450", "0"])],
    ),
    summary(
      "Operating Expenses",
      "expense",
      ["2000", "2000"],
      [
        ledgerRow("software", "Software and Subscriptions", "expense", ["2000", "2000"]),
        ledgerRow("meals", "Meals, Travel", "expense", ["0", "0"]),
      ],
    ),
    row("Net Profit", "computed", ["121450", "-2000"]),
  ],
};

function ledgerNode(id: string, name: string, requiredPurpose: string | null = null): LedgerNode {
  return {
    id,
    companyId: WORKING.id,
    sortCode: "80000",
    name,
    type: "equity",
    subType: "retainedEarnings",
    normalSide: "credit",
    parentId: null,
    requiredPurpose,
    financialAccountType: null,
    isRequired: requiredPurpose !== null,
    reportCashFlow: false,
    archived: false,
    extBooksId: null,
    openingBalanceCents: "0",
    balanceCents: "0",
    children: [],
  };
}
const LEDGERS: LedgerNode[] = [
  { ...ledgerNode("checking", "Checking"), type: "asset", normalSide: "debit", sortCode: "10100" },
  { ...ledgerNode("software", "Software and Subscriptions"), type: "expense", normalSide: "debit", sortCode: "60100" },
  { ...ledgerNode("transfers", "Transfers Between Accounts"), type: "asset", normalSide: "debit", sortCode: "19000" },
  ledgerNode("re", "Retained Earnings", "retainedEarnings"),
  ledgerNode("cye", "Current Year Earnings", "currentYearEarnings"),
];

const cashRow = (balances: string[]) => ({
  ledgerId: "checking",
  name: "Checking",
  sortCode: "1101",
  balances,
  totalBalances: balances,
  children: [],
});
const flowRow = (ledgerId: string, name: string, flows: string[]) => ({
  ledgerId,
  name,
  sortCode: "19000",
  netCashFlows: flows,
  totalNetCashFlows: flows,
  children: [],
});

/** Mercury's mini export, Jan–Feb 2026: 1,100.00 → -150.00 transfer, -7.50 uncategorized → 942.50. */
const CASH_FLOW: CashFlow = {
  columns: [JAN, FEB],
  startingBalances: [cashRow(["110000", "110000"])],
  endingBalances: [cashRow(["110000", "94250"])],
  ledgers: [
    flowRow("transfers", "Transfers Between Accounts", ["0", "-15000"]),
    flowRow("uncat", "Uncategorized Cash Outflow", ["0", "-750"]),
  ],
};

function line(over: Partial<LineRow> & Pick<LineRow, "lineId" | "entryId">): LineRow {
  return {
    date: "2026-02-03",
    ledgerId: "software",
    ledgerName: "Software and Subscriptions",
    ledgerCode: "60100",
    contraLedgerNames: ["Card"],
    memo: null,
    description: "Placeholder Software",
    counterparty: null,
    debitCents: "0",
    creditCents: "0",
    runningBalanceCents: null,
    ...over,
  };
}

/** Feb lines on Software: 15.00 + 5.00 after 20.00 in January (the opening balance the API reports). */
const SOFTWARE_FEB: LineResult = {
  total: 2,
  openingBalanceCents: "2000",
  rows: [
    line({ lineId: "l1", entryId: "e6", debitCents: "1500", runningBalanceCents: "3500" }),
    line({
      lineId: "l2",
      entryId: "e7",
      date: "2026-02-20",
      description: "Adjustment",
      debitCents: "500",
      runningBalanceCents: "4000",
    }),
  ],
};

/** The Feb transfer out of Checking, on Transfers Between Accounts (debit-normal): cash out 150.00. */
const TRANSFERS_FEB: LineResult = {
  total: 1,
  openingBalanceCents: "0",
  rows: [
    line({
      lineId: "t1",
      entryId: "e7",
      date: "2026-02-01",
      ledgerId: "transfers",
      ledgerName: "Transfers Between Accounts",
      ledgerCode: "19000",
      contraLedgerNames: ["Checking"],
      description: "Transfer to Savings",
      debitCents: "15000",
      runningBalanceCents: "15000",
    }),
  ],
};

function entry(id: string, bankLinked: boolean): EntryDetail {
  return {
    entry: {
      id,
      date: "2026-02-03",
      at: null,
      description: `Entry ${id}`,
      creationSource: bankLinked ? "transaction" : "manual",
      reviewStatus: "reviewed",
      badge: bankLinked ? "auto" : null,
      isOpeningBalance: false,
      priorPeriodCorrection: false,
      correctsEntryId: null,
      locked: false,
    },
    lines: [],
    bankTransactions: bankLinked
      ? [
          {
            id: `bt-${id}`,
            sourceAccountName: "Mercury Credit",
            amountCents: "-1500",
            postedAt: null,
            description: null,
            counterparty: null,
            merchantType: null,
            methodKind: null,
            cardLast4: null,
            teamMember: null,
            mercuryCategory: null,
            note: null,
          },
        ]
      : [],
    autocat: null,
    history: [],
    attachments: [],
    invoicePayments: [],
    tags: [],
  };
}

function trialBalance(totalCredits: string): TrialBalance {
  return {
    rows: [
      { ledgerId: "checking", sortCode: "10100", name: "Checking", debitCents: "110000", creditCents: "0" },
      { ledgerId: "obre", sortCode: "80100", name: "Opening Balance RE", debitCents: "0", creditCents: totalCredits },
    ],
    totalDebits: "110000",
    totalCredits,
  };
}

function routesWith(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...defaultRoutes(),
    [`GET ${co}/ledgers`]: LEDGERS,
    [`GET ${co}/reports/balance-sheet`]: BALANCE_SHEET,
    [`GET ${co}/reports/profit-and-loss`]: PROFIT_AND_LOSS,
    [`GET ${co}/reports/cash-flow`]: CASH_FLOW,
    [`GET ${co}/line-entries`]: SOFTWARE_FEB,
    [`GET ${co}/entries/e6`]: entry("e6", true),
    [`GET ${co}/entries/e7`]: entry("e7", false),
    ...extra,
  };
}

/** The app's shell and report routes; records every requested URL (with its query string). */
function renderAt(path: string, routes: Record<string, unknown> = routesWith()) {
  const mocked = mockFetch(routes);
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
        children: [
          { path: "transactions", element: <p>Transactions screen</p> },
          { path: "journal-entries", element: <p>Journal entries screen</p> },
          { path: "reports/balance-sheet", element: <ReportScreen kind="balance-sheet" /> },
          { path: "reports/profit-and-loss", element: <ReportScreen kind="profit-and-loss" /> },
          { path: "reports/cash-flow", element: <ReportScreen kind="cash-flow" /> },
          { path: "reports/general-ledger", element: <GeneralLedgerScreen /> },
          { path: "reports/trial-balance", element: <TrialBalanceScreen /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { urls };
}

const RANGE = "from=2026-01-01&to=2026-02-28";
const lineRequests = (urls: URL[]) => urls.filter((u) => u.pathname === `${co}/line-entries`);
/** Row names as read, without the ? button some headings carry. */
const rowNames = (table: HTMLElement) =>
  within(table)
    .getAllByRole("rowheader")
    .map((th) => {
      const copy = th.cloneNode(true) as HTMLElement;
      for (const help of copy.querySelectorAll(".mb-help-term")) help.remove();
      return copy.textContent;
    });
const location = () => screen.getByTestId("location").textContent ?? "";

let restoreLayout: () => void = () => {};
beforeAll(() => {
  restoreLayout = stubLayout({ clientHeight: 600, clientWidth: 1000, scrollHeight: 36 * 4 });
});
afterAll(() => restoreLayout());

describe("Balance sheet", () => {
  test("rows follow Mercury's order; collapse hides children; the check footer reads 0.00", async () => {
    renderAt(`/reports/balance-sheet?${RANGE}`);
    // The page leads with the plain name (spec §9); the table keeps the accounting name.
    expect(await screen.findByRole("heading", { level: 1, name: "What you own and owe" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Balance sheet" });
    expect(rowNames(table)).toEqual([
      "What you own (assets)",
      "Current Assets",
      "Cash and Cash Equivalents",
      "Checking",
      "Non-Current Assets",
      "Transfers Between Accounts",
      "Transfers Between Accounts",
      "Money you owe (liabilities)",
      "Current Liabilities",
      "Credit Cards Payable",
      "Card",
      "Short Term Debt",
      "Non-Current Liabilities",
      "Owner money (equity)",
      "Equity",
      "Owner Contributions",
      "Retained Earnings",
      "Opening Balance RE",
      "Retained Earnings",
      "Current Year Earnings",
    ]);
    // Point-in-time: one column per period end, no Total.
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((th) => th.textContent),
    ).toEqual(["Category", "Jan 2026", "Feb 2026"]);

    const toggle = within(table).getByRole("button", { name: "Current Assets" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(table).queryByText("Checking")).not.toBeInTheDocument();
    expect(within(table).queryByText("Cash and Cash Equivalents")).not.toBeInTheDocument();
    expect(within(table).getByText("Non-Current Assets")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(within(table).getByText("Checking")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(rowNames(table)).toEqual(["What you own (assets)", "Money you owe (liabilities)", "Owner money (equity)"]);
  });

  it("hides passing balance checks", async () => {
    renderAt(`/reports/balance-sheet?${RANGE}`);
    const table = await screen.findByRole("table", { name: "Balance sheet" });
    expect(within(table).queryByText(/Needs a look/)).not.toBeInTheDocument();
    expect(within(table).queryByText(/Check:/)).not.toBeInTheDocument();
    expect(table.querySelector("tfoot")).toBeNull();
  });

  it("shows a failing balance check as Needs a look, with the difference", async () => {
    const off: BalanceSheet = {
      ...BALANCE_SHEET,
      rows: BALANCE_SHEET.rows.map((r) => (r.type === "asset" ? { ...r, totalAmounts: ["110000", "109350"] } : r)),
    };
    renderAt(`/reports/balance-sheet?${RANGE}`, routesWith({ [`GET ${co}/reports/balance-sheet`]: off }));
    const table = await screen.findByRole("table", { name: "Balance sheet" });
    const check = within(table).getByRole("rowheader", { name: "Needs a look" }).closest("tr") as HTMLElement;
    expect(
      within(check)
        .getAllByRole("cell")
        .map((td) => td.textContent),
    ).toEqual(["—", "1.00"]);
  });

  it("a ? beside Owner money and Money you owe opens its meaning", async () => {
    renderAt(`/reports/balance-sheet?${RANGE}`);
    await screen.findByRole("table", { name: "Balance sheet" });
    for (const [term, meaning] of [
      ["Owner money", "What the owners put in"],
      ["Money you owe", "Card balances, loans and bills"],
    ]) {
      await userEvent.click(screen.getByRole("button", { name: `What does ${term} mean?` }));
      expect(screen.getByRole("note", { name: term })).toHaveTextContent(meaning ?? "");
      await userEvent.keyboard("{Escape}");
    }
  });

  it("a name cell with a ? is marked so the stylesheet lets its popover show", async () => {
    renderAt(`/reports/balance-sheet?${RANGE}`);
    await screen.findByRole("table", { name: "Balance sheet" });
    for (const term of ["Owner money", "Money you owe"]) {
      const cell = screen.getByRole("button", { name: `What does ${term} mean?` }).closest("th");
      expect(cell).toHaveClass("mb-report-cell--name", "mb-report-cell--help");
    }
  });

  test("zero ledger cells show a dash; the computed earnings lines are not drillable", async () => {
    renderAt(`/reports/balance-sheet?${RANGE}`);
    const table = await screen.findByRole("table", { name: "Balance sheet" });
    const owner = within(table).getByRole("rowheader", { name: "Owner Contributions" }).closest("tr") as HTMLElement;
    expect(
      within(owner)
        .getAllByRole("cell")
        .map((td) => td.textContent),
    ).toEqual(["—", "—"]);
    const nonCurrent = within(table)
      .getByRole("rowheader", { name: "Non-Current Assets" })
      .closest("tr") as HTMLElement;
    expect(
      within(nonCurrent)
        .getAllByRole("cell")
        .map((td) => td.textContent),
    ).toEqual(["0.00", "0.00"]);
    expect(within(table).getByRole("button", { name: /Checking, Jan 2026/ })).toBeInTheDocument();
    await waitFor(() =>
      expect(within(table).queryByRole("button", { name: /Current Year Earnings, Jan 2026/ })).not.toBeInTheDocument(),
    );
    expect(within(table).queryByRole("button", { name: /^Retained Earnings, Jan 2026/ })).not.toBeInTheDocument();
    expect(within(table).getByRole("button", { name: /^Opening Balance RE, Jan 2026/ })).toBeInTheDocument();
  });

  test("a balance cell drills from books start to the column end; a manual entry opens in Journal entries", async () => {
    const { urls } = renderAt(`/reports/balance-sheet?${RANGE}`);
    const table = await screen.findByRole("table", { name: "Balance sheet" });
    await userEvent.click(within(table).getByRole("button", { name: /Checking, Feb 2026/ }));
    await waitFor(() => expect(lineRequests(urls)).toHaveLength(1));
    const q = lineRequests(urls)[0]?.searchParams;
    expect(q?.get("ledgerId")).toBe("checking");
    expect(q?.get("from")).toBe(WORKING.booksStartDate);
    expect(q?.get("to")).toBe("2026-02-28");
    expect(q?.get("includeDescendants")).toBe("true");

    const drawer = await screen.findByRole("dialog", { name: "Checking" });
    await userEvent.click(await within(drawer).findByText("Adjustment"));
    await waitFor(() => expect(location()).toMatch(/^\/journal-entries\?.*entry=e7/));
  });
});

describe("Plain report names (spec §9) and the report switch (R16)", () => {
  test("the P&L shows What you earned and spent with Profit & loss under it", async () => {
    renderAt(`/reports/profit-and-loss?${RANGE}`);
    const title = await screen.findByRole("heading", { level: 1, name: "What you earned and spent" });
    const term = title.nextElementSibling as HTMLElement;
    expect(term).toHaveClass("mb-term");
    expect(term).toHaveTextContent(/^Profit & loss$/);
    // Exports and the table keep the accounting name.
    const table = await screen.findByRole("table", { name: "Profit & loss" });
    // The last line is Kept, in mint, with its accounting name under it.
    const kept = within(table).getByRole("rowheader", { name: /^Kept/ });
    expect(kept.closest("tr")).toHaveClass("mb-report-table__row--kept");
    expect(within(kept).getByText("Net Profit")).toHaveClass("mb-term");

    const reports = screen.getByRole("navigation", { name: "Reports" });
    const links = within(reports).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual([
      "What you earned and spent",
      "What you own and owe",
      "Where cash came from and went",
    ]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      `/reports/profit-and-loss?${RANGE}`,
      `/reports/balance-sheet?${RANGE}`,
      `/reports/cash-flow?${RANGE}`,
    ]);
    expect(links.map((a) => a.getAttribute("aria-current"))).toEqual(["page", null, null]);

    await userEvent.click(links[1] as HTMLElement);
    expect(await screen.findByRole("heading", { level: 1, name: "What you own and owe" })).toBeInTheDocument();
    expect(location()).toBe(`/reports/balance-sheet?${RANGE}`);
  });

  test("accountant screens use the dense grid", async () => {
    renderAt(`/reports/general-ledger?${RANGE}&ledger=software`);
    const grid = await screen.findByRole("grid", { name: "General ledger lines" });
    expect(grid.parentElement).toHaveClass("mb-grid--dense");
    cleanup();
    renderAt(
      "/reports/trial-balance?asOf=2026-02-28",
      routesWith({ [`GET ${co}/reports/trial-balance`]: trialBalance("110000") }),
    );
    expect(await screen.findByRole("table", { name: "Trial balance" })).toHaveClass("mb-report-table--dense");
    cleanup();

    // Journal entries and Prior-period corrections: dense, each in its own keyboard-scrollable region.
    renderInShell("/journal-entries?from=2026-01-01&to=2026-12-31", journalRoutes(), [
      { path: "journal-entries", element: <JournalEntriesScreen /> },
    ]);
    const journal = await screen.findByRole("table", { name: "Journal entries" });
    expect(journal).toHaveClass("mb-journal");
    expect(journal.parentElement).toHaveAttribute("aria-label", "Journal entries, scrollable");
    expect(journal.parentElement).toHaveAttribute("tabindex", "0");
    cleanup();

    const correction: PriorPeriodCorrection = {
      entryId: "c1",
      date: "2026-02-01",
      originalEntryId: null,
      originalDate: "2026-01-12",
      originalDescription: "Dinner",
      note: "It was travel",
      lines: [
        { ledgerName: "Travel", amountCents: "4000" },
        { ledgerName: "Meals", amountCents: "-4000" },
      ],
      heldImportRow: false,
    };
    renderInShell(
      "/reports/prior-period-corrections",
      { ...defaultRoutes(), [`GET ${co}/reports/prior-period-corrections`]: [correction] },
      [{ path: "reports/prior-period-corrections", element: <PriorPeriodCorrectionsScreen /> }],
    );
    const corrections = await screen.findByRole("table", { name: "Prior-period corrections" });
    expect(corrections).toHaveClass("mb-report-table--dense");
    expect(corrections.parentElement).toHaveClass("mb-report__scroll");
    expect(corrections.parentElement).toHaveAttribute("aria-label", "Prior-period corrections, scrollable");
    expect(corrections.parentElement).toHaveAttribute("tabindex", "0");
  });
});

describe("Drill-down", () => {
  test("a P&L cell requests that ledger's lines for the column's dates; the running balance ends at the cell", async () => {
    const { urls } = renderAt(`/reports/profit-and-loss?${RANGE}`);
    const table = await screen.findByRole("table", { name: "Profit & loss" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((th) => th.textContent),
    ).toEqual(["Category", "Jan 2026", "Feb 2026", "Total"]);
    const cell = within(table).getByRole("button", { name: /Software and Subscriptions, Feb 2026/ });
    expect(cell).toHaveTextContent("20.00");
    await userEvent.click(cell);

    await waitFor(() => expect(lineRequests(urls)).toHaveLength(1));
    const q = lineRequests(urls)[0]?.searchParams;
    expect(q?.get("ledgerId")).toBe("software");
    expect(q?.get("from")).toBe("2026-02-01");
    expect(q?.get("to")).toBe("2026-02-28");
    expect(q?.get("includeDescendants")).toBe("true");

    const drawer = await screen.findByRole("dialog", { name: "Software and Subscriptions" });
    const grid = within(drawer).getByRole("grid", { name: "Lines" });
    const headers = within(grid)
      .getAllByRole("columnheader")
      .map((th) => th.textContent);
    expect(headers).toEqual(["Date", "Description", "Contra accounts", "Debit", "Credit", "Running balance"]);
    const rows = await within(grid).findAllByRole("row");
    const last = rows.at(-1) as HTMLElement;
    expect(within(last).getByText("Adjustment")).toBeInTheDocument();
    expect(within(last).getAllByRole("cell").at(-1)).toHaveTextContent(/^20\.00$/);

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(cell).toHaveFocus();

    await userEvent.click(cell);
    const reopened = await screen.findByRole("dialog", { name: "Software and Subscriptions" });
    await userEvent.click(await within(reopened).findByText("Placeholder Software"));
    await waitFor(() => expect(location()).toMatch(/^\/transactions\?.*entry=e6/));
    expect(screen.getByText("Transactions screen")).toBeInTheDocument();
  });

  test("past the page limit the drawer requests the latest page, so the running balance still ends at the cell", async () => {
    const { urls } = renderAt(
      `/reports/profit-and-loss?${RANGE}`,
      routesWith({ [`GET ${co}/line-entries`]: { ...SOFTWARE_FEB, total: 620 } }),
    );
    const table = await screen.findByRole("table", { name: "Profit & loss" });
    await userEvent.click(within(table).getByRole("button", { name: /Software and Subscriptions, Feb 2026/ }));
    await waitFor(() => expect(lineRequests(urls)).toHaveLength(2));
    const [first, latest] = lineRequests(urls).map((u) => u.searchParams);
    expect([first?.get("offset"), first?.get("limit")]).toEqual([null, "500"]);
    expect([latest?.get("offset"), latest?.get("limit")]).toEqual(["120", "500"]);
    const drawer = await screen.findByRole("dialog", { name: "Software and Subscriptions" });
    expect(await within(drawer).findByText(/^Showing the latest \d+ of 620 lines\./)).toBeInTheDocument();
    const rows = await within(within(drawer).getByRole("grid", { name: "Lines" })).findAllByRole("row");
    const last = rows.at(-1) as HTMLElement;
    expect(within(last).getAllByRole("cell").at(-1)).toHaveTextContent(/^20\.00$/);
  });

  test("the P&L Total column sums the periods and drills over the whole range", async () => {
    const { urls } = renderAt(`/reports/profit-and-loss?${RANGE}`);
    const table = await screen.findByRole("table", { name: "Profit & loss" });
    const total = within(table).getByRole("button", { name: /Software and Subscriptions, Total/ });
    expect(total).toHaveTextContent("40.00");
    await userEvent.click(total);
    await waitFor(() => expect(lineRequests(urls)).toHaveLength(1));
    const q = lineRequests(urls)[0]?.searchParams;
    expect([q?.get("from"), q?.get("to")]).toEqual(["2026-01-01", "2026-02-28"]);
  });
});

describe("Cash flow", () => {
  test("a starting balance drills to the day before the column; movement drills only cash-moving lines", async () => {
    const { urls } = renderAt(`/reports/cash-flow?${RANGE}`, routesWith({ [`GET ${co}/line-entries`]: TRANSFERS_FEB }));
    const table = await screen.findByRole("table", { name: "Cash flow" });
    expect(rowNames(table)).toEqual([
      "Starting balance",
      "Checking",
      "Movement",
      "Transfers Between Accounts",
      "Uncategorized Cash Outflow",
      "Ending balance",
      "Checking",
    ]);

    await userEvent.click(within(table).getByRole("button", { name: /^Checking starting balance, Jan 2026/ }));
    await waitFor(() => expect(lineRequests(urls)).toHaveLength(1));
    const start = lineRequests(urls)[0]?.searchParams;
    expect([start?.get("ledgerId"), start?.get("from"), start?.get("to")]).toEqual([
      "checking",
      WORKING.booksStartDate,
      "2025-12-31",
    ]);
    expect(start?.has("cashMovement")).toBe(false);
    await screen.findByRole("dialog", { name: "Checking" });
    await userEvent.keyboard("{Escape}");

    const cell = within(table).getByRole("button", { name: /^Transfers Between Accounts, Feb 2026/ });
    await userEvent.click(cell);
    await waitFor(() => expect(lineRequests(urls)).toHaveLength(2));
    const move = lineRequests(urls)[1]?.searchParams;
    expect(move?.get("cashMovement")).toBe("true");
    expect([move?.get("ledgerId"), move?.get("from"), move?.get("to")]).toEqual([
      "transfers",
      "2026-02-01",
      "2026-02-28",
    ]);
    const drawer = await screen.findByRole("dialog", { name: "Transfers Between Accounts" });
    const grid = within(drawer).getByRole("grid", { name: "Lines" });
    const last = (await within(grid).findAllByRole("row")).at(-1) as HTMLElement;
    expect(within(last).getAllByRole("cell").at(-1)).toHaveTextContent(/^-150\.00$/);
    expect(within(drawer).queryByText(/The lines end at/)).not.toBeInTheDocument();
  });
});

describe("CSV", () => {
  test("a two-column P&L becomes a header plus indented rows of plain decimals", () => {
    const negative: ProfitAndLoss = {
      ...PROFIT_AND_LOSS,
      rows: [...PROFIT_AND_LOSS.rows.slice(0, 2), row("Net Profit", "computed", ["-123450", "-2000"])],
    };
    expect(reportCsv(profitAndLossModel(negative, { withTotal: true }))).toBe(
      [
        "Account,Jan 2026,Feb 2026,Total",
        "Operating Revenues,1234.50,0.00,1234.50",
        "  Sales Revenue,1234.50,0.00,1234.50",
        "Operating Expenses,20.00,20.00,40.00",
        "  Software and Subscriptions,20.00,20.00,40.00",
        '"  Meals, Travel",0.00,0.00,0.00',
        "Net Profit,-1234.50,-20.00,-1254.50",
        "",
      ].join("\r\n"),
    );
  });

  // Pinned from reportCsv's output before the XLSX export shared its row walker (ruling G13): bytes unchanged.
  test("a balance sheet keeps its depth indentation and its Check footer last", () => {
    const earnings = new Map([
      ["re", "retainedEarnings"],
      ["cye", "currentYearEarnings"],
    ]);
    expect(reportCsv(balanceSheetModel(BALANCE_SHEET, earnings))).toBe(
      [
        "Account,Jan 2026,Feb 2026",
        "Asset,1100.00,1092.50",
        "  Current Assets,1100.00,942.50",
        "    Cash and Cash Equivalents,1100.00,942.50",
        "      Checking,1100.00,942.50",
        "  Non-Current Assets,0.00,0.00",
        "  Transfers Between Accounts,0.00,150.00",
        "    Transfers Between Accounts,0.00,150.00",
        "Liability,-339.75,-339.75",
        "  Current Liabilities,-339.75,-339.75",
        "    Credit Cards Payable,-239.75,-239.75",
        "      Card,60.25,60.25",
        "    Short Term Debt,-100.00,-100.00",
        "  Non-Current Liabilities,0.00,0.00",
        "Equity,1439.75,1432.25",
        "  Equity,0.00,0.00",
        "    Owner Contributions,0.00,0.00",
        "  Retained Earnings,1439.75,1432.25",
        "    Opening Balance RE,1000.00,1000.00",
        "    Retained Earnings,459.75,459.75",
        "    Current Year Earnings,-20.00,-27.50",
        "Check: Assets − (Liabilities + Equity),0.00,0.00",
        "",
      ].join("\r\n"),
    );
  });
});

describe("XLSX export", () => {
  afterEach(() => vi.restoreAllMocks());

  const workbook = async (blob: Blob | undefined): Promise<Record<string, string>> => {
    if (!blob) throw new Error("nothing saved");
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    return Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]));
  };
  /** The export buttons live in the page's controls row, never in the one-row shell header (the banner). */
  const expectInControls = (...names: string[]) => {
    for (const name of names) {
      const button = screen.getByRole("button", { name });
      expect(within(screen.getByRole("banner")).queryByRole("button", { name })).not.toBeInTheDocument();
      expect(button.closest(".mb-report__controls")).not.toBeNull();
    }
  };

  test("Export XLSX on the P&L saves profit-and-loss_<from>_<to>.xlsx", async () => {
    const saved = captureDownloads();
    renderAt(`/reports/profit-and-loss?${RANGE}`);
    await screen.findByRole("table", { name: "Profit & loss" });
    expectInControls("Export CSV", "Export XLSX");
    await userEvent.click(screen.getByRole("button", { name: "Export XLSX" }));
    await waitFor(() => expect(saved.names).toEqual(["profit-and-loss_2026-01-01_2026-02-28.xlsx"]));
    const parts = await workbook(saved.blobs[0]);
    expect(parts["xl/workbook.xml"]).toContain('name="Profit &amp; loss"');
    expect(parts["xl/sharedStrings.xml"]).toContain("  Sales Revenue");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("every statement, the trial balance and the general ledger offer Export XLSX", async () => {
    const saved = captureDownloads();
    const routes = routesWith({ [`GET ${co}/reports/trial-balance`]: trialBalance("110000") });
    renderAt("/reports/trial-balance?asOf=2026-02-28", routes);
    await screen.findByRole("table", { name: "Trial balance" });
    expectInControls("Export CSV", "Export XLSX");
    await userEvent.click(screen.getByRole("button", { name: "Export XLSX" }));
    await waitFor(() => expect(saved.names).toEqual(["trial-balance_2026-02-28.xlsx"]));
    cleanup();
    renderAt(`/reports/general-ledger?${RANGE}&ledger=software`);
    await within(await screen.findByRole("grid", { name: "General ledger lines" })).findByText("Adjustment");
    expectInControls("Export XLSX");
    expect(screen.queryByText(/^Exports this page/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Export XLSX" }));
    await waitFor(() => expect(saved.names.at(-1)).toBe("general-ledger_2026-01-01_2026-02-28.xlsx"));
    expect((await workbook(saved.blobs.at(-1)))["xl/sharedStrings.xml"]).toContain("Balance");
    for (const kind of ["balance-sheet", "cash-flow"]) {
      cleanup();
      renderAt(`/reports/${kind}?${RANGE}`);
      await screen.findByRole("table");
      expect(screen.getByRole("button", { name: "Export XLSX" })).toBeEnabled();
      expectInControls("Export CSV", "Export XLSX");
    }
  });

  test("a paged General ledger export says which lines it saves and names the file by them", async () => {
    const saved = captureDownloads();
    const page2: LineResult = { ...SOFTWARE_FEB, total: 340 };
    renderAt(
      `/reports/general-ledger?${RANGE}&ledger=software&page=2`,
      routesWith({ [`GET ${co}/line-entries`]: page2 }),
    );
    await within(await screen.findByRole("grid", { name: "General ledger lines" })).findByText("Adjustment");
    const button = screen.getByRole("button", { name: "Export XLSX" });
    expect(screen.getByText("Exports this page (101–102 of 340)")).toBeInTheDocument();
    expect(button).toHaveAccessibleDescription("Exports this page (101–102 of 340)");
    await userEvent.click(button);
    await waitFor(() => expect(saved.names).toEqual(["general-ledger_2026-01-01_2026-02-28_rows-101-102.xlsx"]));
  });

  test("an amount too large for a spreadsheet says so in plain words and saves nothing", async () => {
    const saved = captureDownloads();
    const huge: ProfitAndLoss = {
      ...PROFIT_AND_LOSS,
      rows: [row("Net Profit", "computed", ["9007199254740993", "0"])],
    };
    renderAt(`/reports/profit-and-loss?${RANGE}`, routesWith({ [`GET ${co}/reports/profit-and-loss`]: huge }));
    await screen.findByRole("table", { name: "Profit & loss" });
    await userEvent.click(screen.getByRole("button", { name: "Export XLSX" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not export: an amount is too large for a spreadsheet.",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("9007199254740993");
    expect(saved.names).toEqual([]);
    expect(screen.getByRole("button", { name: "Export XLSX" })).toBeEnabled();
  });
});

describe("Cash flow model", () => {
  test("Starting balance → Movement → Ending balance; Total takes the first start, the summed flows, the last end", () => {
    const cash = (balances: string[]) => ({
      ledgerId: "checking",
      name: "Checking",
      sortCode: "1101",
      balances,
      totalBalances: balances,
      children: [],
    });
    const model = cashFlowModel(
      {
        columns: [JAN, FEB],
        startingBalances: [cash(["110000", "110000"])],
        endingBalances: [cash(["110000", "94250"])],
        ledgers: [
          {
            ledgerId: "transfers",
            name: "Transfers Between Accounts",
            sortCode: "19000",
            netCashFlows: ["0", "-15000"],
            totalNetCashFlows: ["0", "-15000"],
            children: [],
          },
          {
            ledgerId: "uncat",
            name: "Uncategorized Cash Outflow",
            sortCode: "59900",
            netCashFlows: ["0", "-750"],
            totalNetCashFlows: ["0", "-750"],
            children: [],
          },
        ],
      },
      { withTotal: true },
    );
    expect(model.columns.map((c) => c.label)).toEqual(["Jan 2026", "Feb 2026", "Total"]);
    expect(model.rows.map((r) => [r.name, r.values])).toEqual([
      ["Starting balance", ["110000", "110000", "110000"]],
      ["Movement", ["0", "-15750", "-15750"]],
      ["Ending balance", ["110000", "94250", "94250"]],
    ]);
    expect(model.rows.map((r) => r.children.map((c) => c.drill))).toEqual([
      ["balanceStart"],
      ["cash", "cash"],
      ["balanceEnd"],
    ]);
  });
});

describe("Trial balance", () => {
  const at = (credits: string) =>
    renderAt(
      "/reports/trial-balance?asOf=2026-02-28",
      routesWith({ [`GET ${co}/reports/trial-balance`]: trialBalance(credits) }),
    );

  test("equal totals render without a warning", async () => {
    const { urls } = at("110000");
    const table = await screen.findByRole("table", { name: "Trial balance" });
    const totals = within(table).getByRole("rowheader", { name: "Total" }).closest("tr") as HTMLElement;
    expect(
      within(totals)
        .getAllByRole("cell")
        .map((td) => td.textContent),
    ).toEqual(["1,100.00", "1,100.00"]);
    expect(screen.queryByText(/Out of balance/)).not.toBeInTheDocument();
    expect(
      screen.getByText("P&L accounts show activity since books start (not closed into retained earnings)."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("As of")).toHaveValue("2026-02-28");
    const tb = urls.find((u) => u.pathname === `${co}/reports/trial-balance`);
    expect(tb?.searchParams.get("asOf")).toBe("2026-02-28");
  });

  test("unequal totals show how far out of balance", async () => {
    at("109999");
    expect(await screen.findByText("Out of balance by 0.01")).toBeInTheDocument();
  });
});

describe("General ledger", () => {
  test("a chosen ledger lists its lines with the opening and running balance", async () => {
    const { urls } = renderAt(`/reports/general-ledger?${RANGE}&ledger=software`);
    expect(await screen.findByRole("heading", { level: 1, name: "General ledger" })).toBeInTheDocument();
    const grid = await screen.findByRole("grid", { name: "General ledger lines" });
    expect(await within(grid).findByText("Adjustment")).toBeInTheDocument();
    expect(screen.getByText("Opening balance")).toBeInTheDocument();
    expect(screen.getByText("20.00")).toBeInTheDocument();
    expect(within(grid).getByText("40.00")).toBeInTheDocument();
    const q = lineRequests(urls).at(-1)?.searchParams;
    expect([q?.get("ledgerId"), q?.get("from"), q?.get("to")]).toEqual(["software", "2026-01-01", "2026-02-28"]);
  });
});
