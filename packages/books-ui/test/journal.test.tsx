import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import {
  COMPANY_STORAGE_KEY,
  type EntryDetail,
  JournalEntriesScreen,
  type JournalRow,
  type LedgerNode,
} from "../src/index";
import { type Call, ledgerNode, MIRROR, renderInShell, requestedUrls, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const mi = `/api/companies/${MIRROR.id}`;

const LEDGERS: LedgerNode[] = [
  ledgerNode("checking", "1101", "Checking", "asset"),
  ledgerNode("ccp", "21000", "Credit Cards Payable", "liability"),
  ledgerNode("rent", "61000", "Rent", "expense"),
];

function journalRow(entryId: string, over: Partial<JournalRow>): JournalRow {
  return {
    entryId,
    date: "2026-03-31",
    createdAt: "2026-03-31T00:00:00Z",
    description: entryId,
    debitLedgerNames: ["Rent"],
    creditLedgerNames: ["Checking"],
    amountCents: "100000",
    creationSource: "manual",
    locked: false,
    priorPeriodCorrection: false,
    ...over,
  };
}
const ROWS: JournalRow[] = [
  journalRow("je-rent", { description: "Accrue March rent" }),
  journalRow("je-fix", {
    date: "2026-01-01",
    description: "Correct E4",
    debitLedgerNames: ["Transfers Between Accounts"],
    creditLedgerNames: ["Credit Cards Payable"],
    amountCents: "30000",
    creationSource: "correction",
    priorPeriodCorrection: true,
  }),
];

const line = (id: string, ledgerId: string, code: string, name: string, cents: string, memo: string | null = null) => ({
  id,
  ledgerId,
  ledgerName: name,
  ledgerCode: code,
  amountCents: cents,
  memo,
  bankTransactionId: null,
  tags: [],
});

function detail(id: string, over: Partial<EntryDetail["entry"]>, lines: EntryDetail["lines"]): EntryDetail {
  return {
    entry: {
      id,
      date: "2026-03-31",
      at: null,
      description: id,
      creationSource: "manual",
      reviewStatus: "reviewed",
      badge: null,
      isOpeningBalance: false,
      priorPeriodCorrection: false,
      correctsEntryId: null,
      locked: false,
      ...over,
    },
    lines,
    bankTransactions: [],
    autocat: null,
    history: [],
  };
}
const RENT = detail("je-rent", { description: "Accrue March rent" }, [
  line("l1", "rent", "61000", "Rent", "100000", "March"),
  line("l2", "checking", "1101", "Checking", "-100000"),
]);
const FIX = detail(
  "je-fix",
  {
    date: "2026-01-01",
    description: "Correct E4",
    creationSource: "correction",
    priorPeriodCorrection: true,
    correctsEntryId: "e4",
  },
  [line("l3", "ccp", "21000", "Credit Cards Payable", "-30000"), line("l4", "checking", "1101", "Checking", "30000")],
);
const LOCKED = detail("je-old", { date: "2025-06-30", description: "June accrual", locked: true }, [
  line("l5", "rent", "61000", "Rent", "5000"),
  line("l6", "checking", "1101", "Checking", "-5000"),
]);

function journalRoutes(): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/ledgers`]: LEDGERS,
    [`GET ${co}/journal-entries`]: { rows: ROWS, total: 2 },
    [`GET ${co}/entries/je-rent`]: RENT,
    [`GET ${co}/entries/je-fix`]: FIX,
    [`GET ${co}/entries/je-old`]: LOCKED,
    [`POST ${co}/journal-entries`]: { id: "je-new" },
    [`PUT ${co}/journal-entries/je-rent`]: { id: "je-rent" },
    [`DELETE ${co}/journal-entries/je-rent`]: undefined,
    [`GET ${mi}/tasks`]: [],
    [`GET ${mi}/ledgers`]: LEDGERS,
    [`GET ${mi}/journal-entries`]: { rows: ROWS, total: 2 },
    [`GET ${mi}/entries/je-rent`]: RENT,
  };
}

const YEAR = "from=2026-01-01&to=2026-12-31";
const renderJournal = (path = `/journal-entries?${YEAR}`) =>
  renderInShell(path, journalRoutes(), [
    { path: "journal-entries", element: <JournalEntriesScreen /> },
    { path: "cleanup-tasks", element: <p>Cleanup tasks screen</p> },
    { path: "transactions", element: <p>Transactions screen</p> },
  ]);
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
const location = () => screen.getByTestId("location").textContent ?? "";

async function row(description: string): Promise<HTMLElement> {
  const table = await screen.findByRole("table", { name: "Journal entries" });
  const tr = (await within(table).findByText(description)).closest("tr");
  if (!tr) throw new Error(`no row ${description}`);
  return tr;
}

async function fillLine(panel: HTMLElement, n: number, ledger: string, side: "debit" | "credit", amount: string) {
  await userEvent.type(within(panel).getByRole("combobox", { name: `Line ${n} ledger account` }), ledger);
  await userEvent.keyboard("{Enter}");
  const input = within(panel).getByLabelText(`Line ${n} ${side}`);
  await userEvent.clear(input);
  await userEvent.type(input, amount);
}

describe("Journal entries", () => {
  test("lists manual entries and corrections for the period, with a Correction badge", async () => {
    const { fetch } = renderJournal();
    expect(await screen.findByRole("heading", { level: 1, name: "Journal entries" })).toBeInTheDocument();
    const rent = await row("Accrue March rent");
    for (const text of ["03/31/2026", "Rent", "Checking", "1,000.00"]) {
      expect(within(rent).getByText(text)).toBeInTheDocument();
    }
    expect(within(rent).queryByText("Correction")).not.toBeInTheDocument();
    expect(within(await row("Correct E4")).getByText("Correction")).toBeInTheDocument();
    const list = requestedUrls(fetch).filter((u) => u.includes("/journal-entries"));
    expect(list.at(-1)).toContain("creationSources=manual%2Ccorrection");
    expect(list.at(-1)).toContain("from=2026-01-01&to=2026-12-31");

    await userEvent.click(screen.getByRole("tab", { name: "Expenses" }));
    await waitFor(() =>
      expect(
        requestedUrls(fetch)
          .filter((u) => u.includes("/journal-entries"))
          .at(-1),
      ).toContain("ledgerType=expense"),
    );
  });

  test("Save is enabled only at a 0.00 difference; the posted lines are debit-positive cent strings", async () => {
    const { calls } = renderJournal();
    await row("Accrue March rent");
    await userEvent.click(screen.getByRole("button", { name: "New journal entry" }));
    const panel = await screen.findByRole("dialog", { name: "New journal entry" });
    const date = within(panel).getByLabelText("Date");
    await userEvent.clear(date);
    await userEvent.type(date, "2026-04-30");
    await userEvent.type(within(panel).getByLabelText("Description"), "Accrue April rent");
    await fillLine(panel, 1, "Rent", "debit", "1,000.00");
    await fillLine(panel, 2, "Checking", "credit", "999.99");
    const save = within(panel).getByRole("button", { name: "Save" });
    expect(within(panel).getByText("Difference 0.01")).toBeInTheDocument();
    expect(save).toBeDisabled();

    await fillLine(panel, 2, "Checking", "credit", "1000");
    expect(within(panel).getByText("Difference 0.00")).toBeInTheDocument();
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "POST",
          path: `${co}/journal-entries`,
          body: {
            date: "2026-04-30",
            description: "Accrue April rent",
            lines: [
              { ledgerId: "rent", amountCents: "100000" },
              { ledgerId: "checking", amountCents: "-100000" },
            ],
          },
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("Save stays disabled with fewer than two lines, or a date in the closed period", async () => {
    renderJournal();
    await row("Accrue March rent");
    await userEvent.click(screen.getByRole("button", { name: "New journal entry" }));
    const panel = await screen.findByRole("dialog", { name: "New journal entry" });
    await userEvent.click(within(panel).getByRole("button", { name: "Remove line 2" }));
    expect(within(panel).getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(within(panel).getByRole("button", { name: "Add line" }));
    await fillLine(panel, 1, "Rent", "debit", "10");
    await fillLine(panel, 2, "Checking", "credit", "10");
    expect(within(panel).getByRole("button", { name: "Save" })).toBeEnabled();
    const date = within(panel).getByLabelText("Date");
    await userEvent.clear(date);
    await userEvent.type(date, "2025-12-31");
    expect(within(panel).getByText("Books are closed through Dec 31, 2025: pick a later date.")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Save" })).toBeDisabled();
  });

  test("?entry= opens any entry; an unlocked manual entry can be edited and deleted", async () => {
    const { calls } = renderJournal(`/journal-entries?${YEAR}&entry=je-rent`);
    const panel = await screen.findByRole("dialog", { name: "Accrue March rent" });
    const lines = await within(panel).findByRole("table", { name: /Journal entry/ });
    expect(within(lines).getByText("61000 Rent")).toBeInTheDocument();
    expect(within(lines).getAllByText("1,000.00")).toHaveLength(4); // the debit, the credit and both totals
    expect(within(panel).getByText("Manual entry")).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole("button", { name: "Edit" }));
    expect(within(panel).getByLabelText("Line 1 debit")).toHaveValue("1,000.00");
    expect(within(panel).getByLabelText("Line 1 memo")).toHaveValue("March");
    expect(within(panel).getByLabelText("Line 2 credit")).toHaveValue("1,000.00");
    const description = within(panel).getByLabelText("Description");
    await userEvent.clear(description);
    await userEvent.type(description, "Accrue rent (March)");
    await userEvent.click(within(panel).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "PUT",
          path: `${co}/journal-entries/je-rent`,
          body: {
            date: "2026-03-31",
            description: "Accrue rent (March)",
            lines: [
              { ledgerId: "rent", amountCents: "100000", memo: "March" },
              { ledgerId: "checking", amountCents: "-100000" },
            ],
          },
        },
      ]),
    );

    await userEvent.click(await within(panel).findByRole("button", { name: "Delete" }));
    const confirm = await screen.findByRole("dialog", { name: "Delete this journal entry?" });
    await userEvent.click(within(confirm).getByRole("button", { name: "Delete entry" }));
    await waitFor(() =>
      expect(writes(calls).at(-1)).toEqual({
        method: "DELETE",
        path: `${co}/journal-entries/je-rent`,
        body: undefined,
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(location()).toBe(`/journal-entries?${YEAR}`);
  });

  test("a locked entry offers only a correcting entry", async () => {
    renderJournal(`/journal-entries?${YEAR}&entry=je-old`);
    const panel = await screen.findByRole("dialog", { name: "June accrual" });
    await within(panel).findByRole("table", { name: /Journal entry/ });
    const buttons = within(panel)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(buttons).toEqual(["", "Post correcting entry"]); // the close (icon) button, then the action
    await userEvent.click(within(panel).getByRole("button", { name: "Post correcting entry" }));
    expect(await screen.findByText("Cleanup tasks screen")).toBeInTheDocument();
    expect(location()).toBe("/cleanup-tasks?correct=je-old");
  });

  test("a correction is read-only, badged, and links to the entry it corrects", async () => {
    renderJournal(`/journal-entries?${YEAR}&entry=je-fix`);
    const panel = await screen.findByRole("dialog", { name: "Correct E4" });
    await within(panel).findByRole("table", { name: /Journal entry/ });
    expect(within(panel).getByText("Correction")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "View corrected entry" })).toBeInTheDocument();
  });

  test("closing the panel returns focus to the row's button", async () => {
    renderJournal();
    await userEvent.click(within(await row("Accrue March rent")).getByRole("button", { name: "Accrue March rent" }));
    const panel = await screen.findByRole("dialog", { name: "Accrue March rent" });
    await within(panel).findByRole("table", { name: /Journal entry/ });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Accrue March rent" })).toHaveFocus();
  });

  test("the read-only mirror lists and opens entries with no write controls", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const { calls } = renderJournal(`/journal-entries?${YEAR}&entry=je-rent`);
    const panel = await screen.findByRole("dialog", { name: "Accrue March rent" });
    await within(panel).findByRole("table", { name: /Journal entry/ });
    for (const name of ["Edit", "Delete", "Post correcting entry"]) {
      expect(within(panel).queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "New journal entry" })).not.toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
  });
});
