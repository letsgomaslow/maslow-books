import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, test } from "vitest";
import { ChartOfAccountsScreen, COMPANY_STORAGE_KEY, type LedgerNode, STYLE_STORAGE_KEY } from "../src/index";
import { apiError, type Call, ledgerNode, MIRROR, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const LOCKED_NOTE = "Locked: this category has activity in a locked month";
const PARENT_HINT = "Choose a parent of the new type: a parent can be changed but not removed.";
const SUBACCOUNTS_HINT = "A category with sub-categories keeps its type: move or archive them first.";
const DETAILS = "Show accounting details";

const opex = { subType: "operatingExpenses" };
const LEDGERS: LedgerNode[] = [
  ledgerNode("cash", "10000", "Cash and Cash Equivalents", "asset", {
    subType: "currentAssets",
    balanceCents: "119350",
    children: [
      ledgerNode("checking", "1101", "Checking", "asset", {
        subType: "currentAssets",
        parentId: "cash",
        balanceCents: "119350",
      }),
    ],
  }),
  // A debit balance on a credit-normal ledger reads negative.
  ledgerNode("ccp", "21000", "Credit Cards Payable", "liability", {
    subType: "currentLiabilities",
    balanceCents: "-30000",
  }),
  ledgerNode("re", "80200", "Retained Earnings", "equity", {
    subType: "retainedEarnings",
    isRequired: true,
    requiredPurpose: "retainedEarnings",
  }),
  ledgerNode("sales", "41000", "Sales Revenue", "revenue", { subType: "operatingRevenues", balanceCents: "50000" }),
  ledgerNode("tech", "54000", "Technology", "expense", {
    ...opex,
    children: [
      ledgerNode("software", "54020", "Software and Subscriptions", "expense", {
        ...opex,
        parentId: "tech",
        balanceCents: "2000",
      }),
    ],
  }),
  ledgerNode("uncat", "59900", "Uncategorized Cash Outflow", "expense", {
    subType: "otherExpenses",
    requiredPurpose: "uncatOutflow",
  }),
];

function chartRoutes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/ledgers`]: LEDGERS,
    [`POST ${co}/ledgers`]: { id: "new-ledger" },
    [`PUT ${co}/ledgers/tech`]: { id: "tech" },
    [`GET /api/companies/${MIRROR.id}/tasks`]: [],
    [`GET /api/companies/${MIRROR.id}/ledgers`]: LEDGERS,
    ...extra,
  };
}

const renderChart = (routes = chartRoutes(), path = "/chart-of-accounts") =>
  renderInShell(path, routes, [{ path: "chart-of-accounts", element: <ChartOfAccountsScreen /> }]);
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

/** Turns "Show accounting details" on (the Code and Normal side columns and fields are behind it). */
async function showDetails(): Promise<void> {
  await userEvent.click(await screen.findByRole("checkbox", { name: DETAILS }));
}

async function row(code: string): Promise<HTMLElement> {
  const table = await screen.findByRole("table", { name: "Categories" });
  const cell = await within(table).findByText(code);
  const tr = cell.closest("tr");
  if (!tr) throw new Error(`no row ${code}`);
  return tr;
}
const codes = () =>
  within(screen.getByRole("table", { name: "Categories" }))
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.querySelector("td")?.textContent);

async function openLedger(code: string, name: string) {
  await userEvent.click(within(await row(code)).getByRole("button", { name }));
  return screen.findByRole("dialog", { name: `${code} ${name}` });
}

describe("Categories", () => {
  test("renders the tree, 54020 nested under 54000, with type, subtype, side and balance", async () => {
    renderChart();
    expect(await screen.findByRole("heading", { level: 1, name: "Categories" })).toBeInTheDocument();
    await showDetails();
    const parent = await row("54000");
    const child = await row("54020");
    expect(parent.nextElementSibling).toBe(child);
    expect(parent).toHaveAttribute("data-depth", "0");
    expect(child).toHaveAttribute("data-depth", "1");
    expect(within(child).getByText("Expenses")).toBeInTheDocument();
    expect(within(child).getByText("Operating expenses")).toBeInTheDocument();
    expect(within(child).getByText("Debit")).toBeInTheDocument();
    expect(within(child).getByText("20.00")).toBeInTheDocument();
    expect(within(await row("1101")).getByText("1,193.50")).toBeInTheDocument();
  });

  test("balances show as the API sends them, on the normal side: credit balances read positive", async () => {
    renderChart();
    await showDetails();
    // GET /ledgers flips credit-normal ledgers to their natural side (apps/books-local ledgers route).
    expect(within(await row("41000")).getByText("500.00")).toBeInTheDocument();
    expect(within(await row("41000")).getByText("Credit")).toBeInTheDocument();
    expect(within(await row("21000")).getByText("-300.00")).toBeInTheDocument();
  });

  test("type tabs filter the tree", async () => {
    renderChart();
    await showDetails();
    await row("54020");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "All",
      "What you own",
      "Money you owe",
      "Owner money",
      "Income",
      "Expenses",
    ]);
    await userEvent.click(screen.getByRole("tab", { name: "Expenses" }));
    expect(codes()).toEqual(["54000", "54020", "59900"]);
    await userEvent.click(screen.getByRole("tab", { name: "What you own" }));
    expect(codes()).toEqual(["10000", "1101"]);
    await userEvent.click(screen.getByRole("tab", { name: "All" }));
    expect(codes()).toHaveLength(8);
  });

  test("Add category posts a ledger whose parent (same type only) is sent by its code", async () => {
    const { calls } = renderChart();
    await showDetails();
    await row("54000");
    await userEvent.click(screen.getByRole("button", { name: "Add category" }));
    const panel = await screen.findByRole("dialog", { name: "Add category" });
    await userEvent.clear(within(panel).getByLabelText("Code"));
    await userEvent.type(within(panel).getByLabelText("Code"), "56000");
    await userEvent.type(within(panel).getByLabelText("Name"), "Travel");
    await userEvent.selectOptions(within(panel).getByLabelText("Type"), "expense");
    expect(within(panel).getByLabelText("Subtype")).toHaveValue("operatingExpenses");
    expect(within(panel).getByLabelText("Normal side")).toHaveValue("debit");
    const parent = within(panel).getByRole("combobox", { name: "Parent category" });
    await userEvent.type(parent, "Checking");
    // With accounting details on, the picker searches by code too and speaks the accountant's language.
    expect(within(panel).getByText("No matching ledger accounts").closest("[data-cpa-word]")).not.toBeNull();
    await userEvent.clear(parent);
    await userEvent.type(parent, "Techno");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "POST",
          path: `${co}/ledgers`,
          body: {
            sortCode: "56000",
            name: "Travel",
            type: "expense",
            subType: "operatingExpenses",
            normalSide: "debit",
            parentKey: "54000",
          },
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("LEDGER_LOCKED disables the structural fields and shows the note, keeping the name edit", async () => {
    let puts = 0;
    const lockedOnce = () =>
      ++puts === 1 ? apiError(409, "LEDGER_LOCKED", "closed period: ledger Technology (54000) …") : { id: "tech" };
    const { calls } = renderChart(chartRoutes({ [`PUT ${co}/ledgers/tech`]: lockedOnce }));
    await showDetails();
    const panel = await openLedger("54000", "Technology");
    const name = within(panel).getByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Tech and Software");
    await userEvent.selectOptions(within(panel).getByLabelText("Subtype"), "costOfGoodsSold");
    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));

    expect(await within(panel).findByText(LOCKED_NOTE)).toBeInTheDocument();
    expect(writes(calls)).toEqual([
      { method: "PUT", path: `${co}/ledgers/tech`, body: { name: "Tech and Software", subType: "costOfGoodsSold" } },
    ]);
    for (const label of ["Type", "Subtype", "Normal side"]) expect(within(panel).getByLabelText(label)).toBeDisabled();
    expect(within(panel).getByRole("combobox", { name: "Parent category" })).toBeDisabled();
    expect(within(panel).getByLabelText("Subtype")).toHaveValue("operatingExpenses");
    expect(within(panel).getByLabelText("Name")).toHaveValue("Tech and Software");

    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls).at(-1)).toEqual({
        method: "PUT",
        path: `${co}/ledgers/tech`,
        body: { name: "Tech and Software" },
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("changing a nested category's type needs a parent of the new type; one with sub-categories keeps its type", async () => {
    const { calls } = renderChart(chartRoutes({ [`PUT ${co}/ledgers/software`]: { id: "software" } }));
    await showDetails();
    const parent = await openLedger("54000", "Technology");
    await userEvent.selectOptions(within(parent).getByLabelText("Type"), "asset");
    expect(within(parent).getByText(SUBACCOUNTS_HINT)).toBeInTheDocument();
    expect(within(parent).getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(within(parent).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const panel = await openLedger("54020", "Software and Subscriptions");
    await userEvent.selectOptions(within(panel).getByLabelText("Type"), "asset");
    expect(within(panel).getByText(PARENT_HINT)).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.type(within(panel).getByRole("combobox", { name: "Parent category" }), "Cash and");
    await userEvent.keyboard("{Enter}");
    expect(within(panel).queryByText(PARENT_HINT)).not.toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "PUT",
          path: `${co}/ledgers/software`,
          body: { type: "asset", subType: "currentAssets", parentKey: "10000" },
        },
      ]),
    );
  });

  test("Archive is offered only on non-required categories and shows the API's refusal inline", async () => {
    const { calls } = renderChart(
      chartRoutes({
        [`POST ${co}/ledgers/tech/archive`]: apiError(
          409,
          "LEDGER_HAS_CHILDREN",
          "Ledger Technology has ledgers nested under it",
        ),
      }),
    );
    await showDetails();
    const required = await openLedger("80200", "Retained Earnings");
    expect(within(required).queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const purpose = await openLedger("59900", "Uncategorized Cash Outflow");
    expect(within(purpose).queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const panel = await openLedger("54000", "Technology");
    await userEvent.click(within(panel).getByRole("button", { name: "Archive" }));
    const confirm = await screen.findByRole("dialog", { name: "Archive 54000 Technology?" });
    await userEvent.click(within(confirm).getByRole("button", { name: "Archive" }));
    const panelAgain = await screen.findByRole("dialog", { name: "54000 Technology" });
    expect(await within(panelAgain).findByRole("alert")).toHaveTextContent(
      "Ledger Technology has ledgers nested under it",
    );
    expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/ledgers/tech/archive`, body: undefined }]);
  });

  test("closing the panel returns focus to the row's button", async () => {
    renderChart();
    await showDetails();
    await openLedger("54020", "Software and Subscriptions");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Software and Subscriptions" })).toHaveFocus();
  });

  test("the read-only mirror shows the categories with no write controls", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const { calls } = renderChart();
    await showDetails();
    await row("54000");
    expect(screen.queryByRole("button", { name: "Add category" })).not.toBeInTheDocument();
    const panel = await openLedger("54000", "Technology");
    for (const label of ["Name", "Type", "Subtype", "Normal side"]) {
      expect(within(panel).getByLabelText(label)).toBeDisabled();
    }
    expect(within(panel).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
  });

  it("hides codes until accounting details are shown", async () => {
    renderChart();
    const table = await screen.findByRole("table", { name: "Categories" });
    await within(table).findByText("Technology");
    expect(within(table).queryByRole("columnheader", { name: "Code" })).not.toBeInTheDocument();
    expect(within(table).queryByRole("columnheader", { name: "Normal side" })).not.toBeInTheDocument();
    expect(within(table).queryByText("54000")).not.toBeInTheDocument();
    expect(within(table).queryByText("Debit")).not.toBeInTheDocument();
    // A row opens by its name, and its panel is titled by the name alone, with no Code field.
    await userEvent.click(within(table).getByRole("button", { name: "Technology" }));
    const panel = await screen.findByRole("dialog", { name: "Technology" });
    expect(within(panel).queryByLabelText("Code")).not.toBeInTheDocument();
    expect(within(panel).queryByLabelText("Normal side")).not.toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await showDetails();
    expect(within(table).getByRole("columnheader", { name: "Code" })).toHaveAttribute("data-cpa-word");
    expect(within(table).getByRole("columnheader", { name: "Normal side" })).toHaveAttribute("data-cpa-word");
    expect((await row("54000")).querySelector("td[data-cpa-word]")).toHaveTextContent("54000");
    expect(within(table).getAllByText("Debit").length).toBeGreaterThan(0);
  });

  it("remembers the accounting details choice", async () => {
    renderChart();
    await showDetails();
    await row("54000");
    expect(localStorage.getItem("mb-chart-details")).toBe("1");
    cleanup();
    renderChart();
    expect(await screen.findByRole("checkbox", { name: DETAILS })).toBeChecked();
    await row("54000");
  });

  it("pre-fills the next free code", async () => {
    const { calls } = renderChart();
    await within(await screen.findByRole("table", { name: "Categories" })).findByText("Technology");
    await userEvent.click(screen.getByRole("tab", { name: "Expenses" }));
    await userEvent.click(screen.getByRole("button", { name: "Add category" }));
    const panel = await screen.findByRole("dialog", { name: "Add category" });
    // The owner never types a code: the form saves with the next free one in the Expenses range (54020 is the last).
    expect(within(panel).queryByLabelText("Code")).not.toBeInTheDocument();
    await userEvent.type(within(panel).getByLabelText("Name"), "Travel");
    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0]).toMatchObject({
      method: "POST",
      body: { sortCode: "54030", name: "Travel", type: "expense" },
    });
  });

  it("pre-fills the next free code in the range of the type chosen", async () => {
    renderChart();
    await showDetails();
    await row("54000");
    await userEvent.click(screen.getByRole("button", { name: "Add category" }));
    const panel = await screen.findByRole("dialog", { name: "Add category" });
    expect(within(panel).getByLabelText("Code")).toHaveValue("10010");
    await userEvent.selectOptions(within(panel).getByLabelText("Type"), "revenue");
    expect(within(panel).getByLabelText("Code")).toHaveValue("41010");
    await userEvent.selectOptions(within(panel).getByLabelText("Type"), "liability");
    expect(within(panel).getByLabelText("Code")).toHaveValue("21010");
  });
});

describe("Categories: empty states", () => {
  it("says why it's empty and offers the next step", async () => {
    renderChart(chartRoutes({ [`GET ${co}/ledgers`]: [] }));
    const message = await screen.findByText("No categories yet. Finish setup to get the standard list.");
    const link = within(message.closest<HTMLElement>(".mb-empty") as HTMLElement).getByRole("link", {
      name: "Continue setup",
    });
    expect(link).toHaveAttribute("href", "/onboarding");
  });

  it("says filters hide everything and offers Clear filters", async () => {
    const only = [ledgerNode("cash", "10000", "Cash and Cash Equivalents", "asset", { subType: "currentAssets" })];
    renderChart(chartRoutes({ [`GET ${co}/ledgers`]: only }));
    await userEvent.click(await screen.findByRole("tab", { name: "Expenses" }));
    const message = await screen.findByText("No categories match these filters.");
    await userEvent.click(
      within(message.closest<HTMLElement>(".mb-empty") as HTMLElement).getByRole("button", { name: "Clear filters" }),
    );
    expect(await screen.findByRole("table", { name: "Categories" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Chart of accounts in Classic (D3: the 2026-11-27 words and columns)", () => {
  const classic = () => localStorage.setItem(STYLE_STORAGE_KEY, "classic");

  test("shows Code and Normal side by default, the accounting type names and Add account", async () => {
    classic();
    renderChart();
    const table = await screen.findByRole("table", { name: "Categories" });
    expect(screen.getByRole("checkbox", { name: DETAILS })).toBeChecked();
    expect(within(table).getByRole("columnheader", { name: "Code" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Normal side" })).toBeInTheDocument();
    expect(within(await row("10000")).getByText("Asset")).toBeInTheDocument();
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(["All", "Assets", "Liabilities", "Equity", "Revenue", "Expenses"]);
    await userEvent.click(screen.getByRole("button", { name: "Add account" }));
    expect(await screen.findByRole("dialog", { name: "Add account" })).toBeInTheDocument();
  });

  test("turned off, the details stay off (remembered as off)", async () => {
    classic();
    renderChart();
    await showDetails();
    expect(localStorage.getItem("mb-chart-details")).toBe("0");
    cleanup();
    renderChart();
    expect(await screen.findByRole("checkbox", { name: DETAILS })).not.toBeChecked();
  });

  test("Coach keeps the details off by default and its plain words", async () => {
    renderChart();
    const table = await screen.findByRole("table", { name: "Categories" });
    expect(screen.getByRole("checkbox", { name: DETAILS })).not.toBeChecked();
    expect(within(table).queryByRole("columnheader", { name: "Code" })).toBeNull();
    expect(screen.getByRole("tab", { name: "What you own" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add category" })).toBeInTheDocument();
  });
});
