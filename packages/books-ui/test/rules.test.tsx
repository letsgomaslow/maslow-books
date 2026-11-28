import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, it, test } from "vitest";
import { type EntryDetail, type Rule, RulesScreen, type TransactionRow, TransactionsScreen } from "../src/index";
import { apiError, type Call, defaultRoutes, ledgerNode, renderInShell, stubLayout, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const LEDGERS = [
  ledgerNode("l-chk", "10100", "Checking", "asset"),
  ledgerNode("l-office", "55620", "Office Supplies", "expense"),
  ledgerNode("l-meals", "55500", "Meals", "expense"),
];

const ROW: TransactionRow = {
  bankTransactionId: "bt-1",
  entryId: "e-1",
  date: "2026-03-04",
  sourceAccountId: "sa-1",
  sourceAccountName: "Checking",
  sourceKind: "bank",
  description: "BLUEBIRD OFFICE SUPPLY",
  counterparty: null,
  amountCents: "-4500",
  categories: [],
  badge: "uncategorized",
  reviewStatus: "unreviewed",
  locked: false,
  paidInvoice: null,
  tags: [],
};

function rule(over: Partial<Rule>): Rule {
  return {
    id: "r-a",
    name: "First rule",
    priority: 10,
    enabled: true,
    match: { descriptionContains: ["GITHUB"], direction: "out" },
    ledgerId: "l-office",
    ledgerName: "Office Supplies",
    hitCount: 3,
    lastAppliedAt: "2026-03-01T10:00:00.000Z",
    createdAt: "2026-02-01T10:00:00.000Z",
    ...over,
  };
}
const RULES = [
  rule({}),
  rule({ id: "r-b", name: "Second rule", priority: 20, match: { descriptionContains: ["ZOOM"] } }),
];

const common = () => ({
  ...defaultRoutes(),
  [`GET ${co}/ledgers`]: LEDGERS,
  [`GET ${co}/source-accounts`]: [],
  [`POST ${co}/rules/preview`]: { count: 14, sample: [] },
});

const RULE_SCREENS = [{ path: "rules", element: <RulesScreen /> }];
const posts = (calls: Call[]) => calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/preview"));

let restoreLayout: () => void = () => {};
beforeAll(() => {
  restoreLayout = stubLayout({ clientHeight: 720, clientWidth: 1200, scrollHeight: 36 * 4 });
});
afterAll(() => restoreLayout());

describe("Rule form category", () => {
  test("never offers an account's ledger (final review B m9)", async () => {
    renderInShell(
      "/rules",
      {
        ...common(),
        [`GET ${co}/source-accounts`]: [{ id: "sa-1", ledgerId: "l-chk", name: "Checking", archived: false }],
        [`GET ${co}/rules`]: RULES,
      },
      RULE_SCREENS,
    );
    await userEvent.click(await screen.findByRole("button", { name: "New rule" }));
    const form = await screen.findByRole("dialog", { name: "New rule" });
    await waitFor(async () => {
      await userEvent.click(within(form).getByRole("combobox", { name: "Then category" }));
      const listbox = screen.getByRole("listbox", { name: "Then category" });
      expect(
        within(listbox)
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual(["Office Supplies", "Meals"]);
    });
  });
});

describe("Rules", () => {
  test("saving a categorization offers a rule for the payee; the offer opens a prefilled form", async () => {
    renderInShell(
      "/transactions",
      {
        ...common(),
        [`GET ${co}/transactions`]: { rows: [ROW], total: 1 },
        [`PUT ${co}/entries/e-1/categorization`]: {},
        [`GET ${co}/entries/e-1/rule-suggestion`]: {
          suggested: {
            name: "Bluebird Office Supply",
            match: { descriptionContains: ["BLUEBIRD OFFICE SUPPLY"], direction: "out" },
            ledgerId: "l-office",
          },
        },
      },
      [{ path: "transactions", element: <TransactionsScreen /> }],
    );
    await userEvent.click(await screen.findByRole("button", { name: /^Change category for BLUEBIRD OFFICE SUPPLY/ }));
    await userEvent.type(
      await screen.findByRole("combobox", { name: "Category for BLUEBIRD OFFICE SUPPLY" }),
      "Office",
    );
    await userEvent.keyboard("{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));
    const offer = await screen.findByRole("button", {
      name: "Create a rule for 'BLUEBIRD OFFICE SUPPLY' → Office Supplies",
    });
    await userEvent.click(offer);
    const form = await screen.findByRole("dialog", { name: "New rule" });
    await waitFor(() => expect(within(form).getByLabelText("Rule name")).toHaveValue("Bluebird Office Supply"));
    expect(within(form).getByLabelText("If description contains")).toHaveValue("BLUEBIRD OFFICE SUPPLY");
    expect(within(form).getByLabelText("Direction")).toHaveValue("out");
    expect(within(form).getByRole("combobox", { name: "Then category" })).toHaveValue("Office Supplies");
  });

  test("the preview count renders as text; Save and apply POSTs the rule, then applies it", async () => {
    const { calls } = renderInShell(
      "/rules",
      {
        ...common(),
        [`GET ${co}/rules`]: RULES,
        [`POST ${co}/rules`]: (c: Call) => rule({ id: "r-new", ...(c.body as object) }),
        [`POST ${co}/rules/r-new/apply`]: { updated: 14 },
      },
      RULE_SCREENS,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Rules" })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "New rule" }));
    const form = await screen.findByRole("dialog", { name: "New rule" });
    await userEvent.type(within(form).getByLabelText("Rule name"), "Bluebird");
    await userEvent.type(within(form).getByLabelText("If description contains"), "BLUEBIRD");
    await userEvent.type(within(form).getByRole("combobox", { name: "Then category" }), "Office");
    await userEvent.keyboard("{Enter}");
    expect(await within(form).findByText("Matches 14 unreviewed, uncategorized transactions")).toBeInTheDocument();
    await userEvent.click(within(form).getByRole("button", { name: "Save and apply to those 14" }));
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
    expect(posts(calls)).toEqual([
      {
        method: "POST",
        path: `${co}/rules`,
        body: { name: "Bluebird", match: { descriptionContains: ["BLUEBIRD"] }, ledgerId: "l-office", enabled: true },
      },
      { method: "POST", path: `${co}/rules/r-new/apply`, body: undefined },
    ]);
  });

  test("a rule that saves but fails to apply says so, and retries only the apply", async () => {
    let applies = 0;
    const { calls } = renderInShell(
      "/rules",
      {
        ...common(),
        [`GET ${co}/rules`]: RULES,
        [`POST ${co}/rules`]: (c: Call) => rule({ id: "r-new", ...(c.body as object) }),
        [`POST ${co}/rules/r-new/apply`]: () =>
          applies++ === 0 ? apiError(409, "CLOSED_PERIOD", "Entry e-9 is in a closed period") : { updated: 14 },
      },
      RULE_SCREENS,
    );
    await userEvent.click(await screen.findByRole("button", { name: "New rule" }));
    const form = await screen.findByRole("dialog", { name: "New rule" });
    await userEvent.type(within(form).getByLabelText("Rule name"), "Bluebird");
    await userEvent.type(within(form).getByLabelText("If description contains"), "BLUEBIRD");
    await userEvent.type(within(form).getByRole("combobox", { name: "Then category" }), "Office");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(await within(form).findByRole("button", { name: "Save and apply to those 14" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "The rule was saved, but applying it failed: Entry e-9 is in a closed period",
    );
    expect(screen.getByRole("dialog", { name: "New rule" })).toBeInTheDocument();
    expect(screen.queryByText(/^Rule saved: Bluebird/)).not.toBeInTheDocument();
    await userEvent.click(within(form).getByRole("button", { name: "Try applying again" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New rule" })).not.toBeInTheDocument());
    expect(await screen.findByText("Rule saved: Bluebird; 14 categorized")).toBeInTheDocument();
    expect(posts(calls).map((c) => c.path)).toEqual([
      `${co}/rules`,
      `${co}/rules/r-new/apply`,
      `${co}/rules/r-new/apply`,
    ]);
  });

  test("rows in priority order: Move up sends the new order; the Enabled switch saves the rule", async () => {
    const { calls } = renderInShell(
      "/rules",
      {
        ...common(),
        [`GET ${co}/rules`]: RULES,
        [`POST ${co}/rules/reorder`]: [RULES[1], RULES[0]],
        [`PUT ${co}/rules/r-a`]: rule({ enabled: false }),
      },
      RULE_SCREENS,
    );
    const table = await screen.findByRole("table", { name: "Rules" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getAllByRole("cell")[1]?.textContent)).toEqual(["First rule", "Second rule"]);
    expect(within(table).getByRole("button", { name: "Move First rule up" })).toBeDisabled();
    await userEvent.click(within(table).getByRole("button", { name: "Move Second rule up" }));
    await waitFor(() =>
      expect(posts(calls)).toContainEqual({
        method: "POST",
        path: `${co}/rules/reorder`,
        body: { ids: ["r-b", "r-a"] },
      }),
    );
    await userEvent.click(within(table).getByRole("switch", { name: "Enabled: First rule" }));
    await waitFor(() =>
      expect(posts(calls)).toContainEqual({
        method: "PUT",
        path: `${co}/rules/r-a`,
        body: {
          name: "First rule",
          enabled: false,
          match: { descriptionContains: ["GITHUB"], direction: "out" },
          ledgerId: "l-office",
        },
      }),
    );
  });

  it("shows a rule as a sentence", async () => {
    const both = rule({
      id: "r-c",
      name: "Two words",
      priority: 30,
      match: { descriptionContains: ["UBER", "LYFT"], direction: "in" },
      ledgerName: "Meals",
    });
    renderInShell("/rules", { ...common(), [`GET ${co}/rules`]: [...RULES, both] }, RULE_SCREENS);
    const table = await screen.findByRole("table", { name: "Rules" });
    expect(within(table).getByRole("columnheader", { name: "What it does" })).toBeInTheDocument();
    for (const old of ["If description contains", "Direction", "Then category"]) {
      expect(within(table).queryByRole("columnheader", { name: old })).not.toBeInTheDocument();
    }
    const sentences = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((r) => within(r).getAllByRole("cell")[2]?.textContent);
    expect(sentences).toEqual([
      'When a money out description contains "GITHUB", put it in Office Supplies.',
      'When a transaction description contains "ZOOM", put it in Office Supplies.',
      'When a money in description contains "UBER" or "LYFT", put it in Meals.',
    ]);
  });

  test("the Why tab names the rule and what it matched", async () => {
    const detail: EntryDetail = {
      entry: {
        id: "e-1",
        date: "2026-03-04",
        at: null,
        description: "BLUEBIRD OFFICE SUPPLY",
        creationSource: "import",
        reviewStatus: "unreviewed",
        badge: "rule",
        isOpeningBalance: false,
        priorPeriodCorrection: false,
        correctsEntryId: null,
        locked: false,
      },
      lines: [],
      bankTransactions: [],
      autocat: {
        source: "rule",
        method: "rule",
        confidence: 1,
        ledgerName: "Office Supplies",
        rule: { name: "Bluebird", matched: "BLUEBIRD" },
      },
      history: [],
      attachments: [],
      invoicePayments: [],
      tags: [],
    };
    renderInShell(
      "/transactions?entry=e-1",
      { ...common(), [`GET ${co}/transactions`]: { rows: [], total: 0 }, [`GET ${co}/entries/e-1`]: detail },
      [{ path: "transactions", element: <TransactionsScreen /> }],
    );
    const panel = await screen.findByRole("dialog", { name: "BLUEBIRD OFFICE SUPPLY" });
    await userEvent.click(within(panel).getByRole("tab", { name: "Why" }));
    expect(within(panel).getByText("Rule: Bluebird (matched 'BLUEBIRD')")).toBeInTheDocument();
  });

  test("a one-category save in the panel offers the rule in the panel too (past its focus trap)", async () => {
    const line = (id: string, ledgerId: string, name: string, code: string, cents: string, bank: boolean) => ({
      id,
      ledgerId,
      ledgerName: name,
      ledgerCode: code,
      amountCents: cents,
      memo: null,
      bankTransactionId: bank ? "bt-1" : null,
      tags: [],
    });
    const detail: EntryDetail = {
      entry: {
        id: "e-1",
        date: "2026-03-04",
        at: null,
        description: "BLUEBIRD OFFICE SUPPLY",
        creationSource: "import",
        reviewStatus: "unreviewed",
        badge: "auto",
        isOpeningBalance: false,
        priorPeriodCorrection: false,
        correctsEntryId: null,
        locked: false,
      },
      lines: [
        line("l1", "l-chk", "Checking", "10100", "-4500", true),
        line("l2", "l-meals", "Meals", "55500", "4500", false),
      ],
      bankTransactions: [
        {
          id: "bt-1",
          sourceAccountName: "Checking",
          amountCents: "-4500",
          postedAt: null,
          description: "BLUEBIRD OFFICE SUPPLY",
          counterparty: null,
          merchantType: null,
          methodKind: null,
          cardLast4: null,
          teamMember: null,
          mercuryCategory: null,
          note: null,
        },
      ],
      autocat: null,
      history: [],
      attachments: [],
      invoicePayments: [],
      tags: [],
    };
    renderInShell(
      "/transactions?entry=e-1",
      {
        ...common(),
        [`GET ${co}/transactions`]: { rows: [], total: 0 },
        [`GET ${co}/entries/e-1`]: detail,
        [`PUT ${co}/entries/e-1/categorization`]: detail,
      },
      [{ path: "transactions", element: <TransactionsScreen /> }],
    );
    const panel = await screen.findByRole("dialog", { name: "BLUEBIRD OFFICE SUPPLY" });
    const picker = await within(panel).findByRole("combobox", { name: "Category, split 1" });
    await userEvent.clear(picker);
    await userEvent.type(picker, "Office");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(within(panel).getByRole("button", { name: "Save splits" }));
    const label = "Create a rule for 'BLUEBIRD OFFICE SUPPLY' → Office Supplies";
    await userEvent.click(await within(panel).findByRole("button", { name: label }));
    expect(await screen.findByRole("dialog", { name: "New rule" })).toBeInTheDocument();
    // Esc closes the form and returns focus to the offer in the still-open entry panel (ruling E-5).
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New rule" })).not.toBeInTheDocument());
    expect(document.activeElement).toBe(within(panel).getByRole("button", { name: label }));
  });
});

describe("Rules: empty state", () => {
  it("says why it's empty and offers the next step", async () => {
    renderInShell("/rules", { ...common(), [`GET ${co}/rules`]: [] }, [
      ...RULE_SCREENS,
      { path: "transactions", element: <p>Transactions screen</p> },
    ]);
    const message = await screen.findByText(
      "No rules yet. When you categorize the same payee twice, the app offers to make one.",
    );
    // Rules has no filters or search, so there is no "filters hide everything" state to show.
    const link = within(message.closest<HTMLElement>(".mb-empty") as HTMLElement).getByRole("link", {
      name: "See transactions",
    });
    expect(link).toHaveAttribute("href", "/transactions");
  });
});
