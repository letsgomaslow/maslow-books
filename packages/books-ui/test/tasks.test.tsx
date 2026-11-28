import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { describe, expect, it, test } from "vitest";
import {
  AppShell,
  BOOKS_NAV,
  BooksApiProvider,
  COMPANY_STORAGE_KEY,
  type EntryDetail,
  type LedgerNode,
  type Task,
  TasksScreen,
} from "../src/index";
import { taskLabel } from "../src/screens/tasks/taskCopy";
import { taskFix } from "../src/screens/tasks/taskFix";
import { apiError, type Call, LocationProbe, MIRROR, mockFetch, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

function task(over: Partial<Task> & Pick<Task, "id" | "kind">): Task {
  return {
    companyId: WORKING.id,
    status: "open",
    periodDate: "2026-02-10",
    title: over.kind,
    detail: { amountCents: "0", priorPeriod: false },
    journalEntryId: null,
    ledgerId: null,
    createdAt: "2026-11-20T10:00:00Z",
    resolvedAt: null,
    entryDescription: null,
    ledgerName: null,
    priorPeriod: false,
    ...over,
  };
}

/** E4 (Aug 1, 2025, closed): a Checking payment posted Dr Credit Cards Payable 300.00 / Cr Checking. */
const E4_TASK = task({
  id: "t-e4",
  kind: "cardPaymentToCardPayable",
  periodDate: "2025-08-01",
  detail: { amountCents: "30000", ledgerName: "Credit Cards Payable", priorPeriod: true },
  priorPeriod: true,
  journalEntryId: "e4",
  entryDescription: "E4 Card payment",
});
const E8_TASK = task({
  id: "t-e8",
  kind: "uncategorizedBalance",
  periodDate: "2026-02-10",
  detail: { amountCents: "750", ledgerName: "Uncategorized Cash Outflow", priorPeriod: false },
  journalEntryId: "e8",
  entryDescription: "E8 Coffee",
});
const CLEARING_TASK = task({
  id: "t-clearing",
  kind: "clearingBalanceNonZero",
  periodDate: "2026-11-20",
  detail: { amountCents: "15000", ledgerName: "Transfers Between Accounts", priorPeriod: false },
  ledgerId: "transfers",
  ledgerName: "Transfers Between Accounts",
});
const DEBT_TASK = task({
  id: "t-debt",
  kind: "debtWithoutOrigination",
  status: "dismissed",
  periodDate: "2026-11-20",
  detail: { amountCents: "-10000", ledgerName: "Short Term Debt", priorPeriod: true },
  priorPeriod: true,
  ledgerId: "debt",
  ledgerName: "Short Term Debt",
});
const TASKS = [E4_TASK, E8_TASK, CLEARING_TASK, DEBT_TASK];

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
  ledger("transfers", "10400", "Transfers Between Accounts", "asset"),
  ledger("ccp", "21000", "Credit Cards Payable", "liability"),
  ledger("software", "60100", "Software and Subscriptions", "expense"),
];

function entryDetail(id: string, over: Partial<EntryDetail["entry"]>, lines: EntryDetail["lines"]): EntryDetail {
  return {
    entry: {
      id,
      date: "2025-08-01",
      at: null,
      description: id,
      creationSource: "transaction",
      reviewStatus: "reviewed",
      badge: "auto",
      isOpeningBalance: false,
      priorPeriodCorrection: false,
      correctsEntryId: null,
      locked: true,
      ...over,
    },
    lines,
    bankTransactions: [
      {
        id: `bt-${id}`,
        sourceAccountName: "Checking",
        amountCents: "-30000",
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
    ],
    autocat: null,
    history: [],
    attachments: [],
    invoicePayments: [],
    tags: [],
  };
}
const line = (id: string, ledgerId: string, code: string, name: string, cents: string, bank: string | null) => ({
  id,
  ledgerId,
  ledgerName: name,
  ledgerCode: code,
  amountCents: cents,
  memo: null,
  bankTransactionId: bank,
  tags: [],
});
const E4 = entryDetail("e4", { description: "E4 Card payment" }, [
  line("l1", "ccp", "21000", "Credit Cards Payable", "30000", null),
  line("l2", "checking", "10100", "Checking", "-30000", "bt-e4"),
]);
/** E5 (closed): Dr Software and Subscriptions 15.00 / Cr Checking. */
const E5 = entryDetail("e5", { description: "E5 Software", date: "2025-09-03" }, [
  line("l3", "software", "60100", "Software and Subscriptions", "1500", null),
  line("l4", "checking", "10100", "Checking", "-1500", "bt-e5"),
]);
const E8 = entryDetail("e8", { description: "E8 Coffee", date: "2026-02-10", locked: false }, []);

function tasksRoutes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: TASKS,
    [`GET ${co}/ledgers`]: LEDGERS,
    [`GET ${co}/entries/e4`]: E4,
    [`GET ${co}/entries/e5`]: E5,
    [`GET ${co}/entries/e8`]: E8,
    [`PATCH ${co}/tasks/t-e4`]: { id: "t-e4", status: "resolved" },
    [`PATCH ${co}/tasks/t-e8`]: { id: "t-e8", status: "dismissed" },
    [`POST ${co}/tasks/refresh`]: { created: 1, updated: 2, autoResolved: 2, reopened: 0, open: [] },
    [`POST ${co}/corrections`]: { id: "fix-1" },
    [`GET /api/companies/${MIRROR.id}/tasks`]: [E4_TASK, E8_TASK],
    [`GET /api/companies/${MIRROR.id}/entries/e4`]: E4,
    [`GET /api/companies/${MIRROR.id}/ledgers`]: LEDGERS,
    ...extra,
  };
}

function renderAt(path: string, routes: Record<string, unknown> = tasksRoutes()) {
  const { fetch, calls } = mockFetch(routes);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <BooksApiProvider baseUrl="/api" fetch={fetch} queryClient={queryClient}>
            <AppShell nav={BOOKS_NAV}>
              <Outlet />
            </AppShell>
            <LocationProbe />
          </BooksApiProvider>
        ),
        children: [
          { path: "cleanup-tasks", element: <TasksScreen /> },
          { path: "cleanup-tasks/card-payments", element: <p>Card payment worksheet screen</p> },
          { path: "transactions", element: <p>Transactions screen</p> },
          { path: "reports/general-ledger", element: <p>General ledger screen</p> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { calls, router };
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
const location = () => screen.getByTestId("location").textContent ?? "";
const group = (name: string) => screen.findByRole("region", { name });

async function row(description: string): Promise<HTMLElement> {
  const cell = await within(screen.getByRole("main")).findByText(description);
  const tr = cell.closest("tr");
  if (!tr) throw new Error(`no row for ${description}`);
  return tr;
}

describe("To fix", () => {
  test("groups open tasks by kind, each with its plain-language explanation", async () => {
    renderAt("/cleanup-tasks");
    expect(await screen.findByRole("heading", { level: 1, name: "To fix" })).toBeInTheDocument();
    const card = await group("Card payments booked to what you owe");
    expect(
      within(card).getByText(
        "A payment from a bank account was booked straight against what you owe on the card instead of as a transfer.",
      ),
    ).toBeInTheDocument();
    expect(within(card).getByText("E4 Card payment")).toBeInTheDocument();
    const clearing = await group("Transfers that don't match up");
    expect(
      within(clearing).getByText(
        "Money that left one of your accounts hasn't arrived in another, or the other way round.",
      ),
    ).toBeInTheDocument();
    expect(within(clearing).getByText("Transfers Between Accounts")).toBeInTheDocument();
    const uncategorized = await group("Uncategorized transactions");
    expect(within(uncategorized).getByText("This transaction has no category yet.")).toBeInTheDocument();
    // The dismissed debt task is on its own tab.
    expect(screen.queryByRole("region", { name: "Debt with no recorded borrowing" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^Open/ })).toHaveAttribute("aria-selected", "true");
  });

  test("the card-payment group links to the worksheet with its open count", async () => {
    renderAt("/cleanup-tasks");
    const card = await group("Card payments booked to what you owe");
    const link = within(card).getByRole("link", { name: "Card payment worksheet (1 open)" });
    expect(link).toHaveAttribute("href", "/cleanup-tasks/card-payments");
    await userEvent.click(link);
    expect(await screen.findByText("Card payment worksheet screen")).toBeInTheDocument();
    expect(location()).toBe("/cleanup-tasks/card-payments");
  });

  test("rows show date, amount and the Prior period badge only for prior-period tasks", async () => {
    renderAt("/cleanup-tasks");
    const e4 = await row("E4 Card payment");
    expect(within(e4).getByText("08/01/2025")).toBeInTheDocument();
    expect(within(e4).getByText("300.00")).toBeInTheDocument();
    expect(within(e4).getByText("Prior period")).toBeInTheDocument();
    const e8 = await row("E8 Coffee");
    expect(within(e8).getByText("7.50")).toBeInTheDocument();
    expect(within(e8).queryByText("Prior period")).not.toBeInTheDocument();
  });

  test("Dismiss and Mark resolved PATCH the task's status", async () => {
    const { calls } = renderAt("/cleanup-tasks");
    const e8 = await row("E8 Coffee");
    await userEvent.click(within(e8).getByRole("button", { name: "Dismiss E8 Coffee" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "PATCH", path: `${co}/tasks/t-e8`, body: { status: "dismissed" } }]),
    );
    const e4 = await row("E4 Card payment");
    await userEvent.click(within(e4).getByRole("button", { name: "Mark resolved E4 Card payment" }));
    await waitFor(() =>
      expect(writes(calls).at(-1)).toEqual({ method: "PATCH", path: `${co}/tasks/t-e4`, body: { status: "resolved" } }),
    );
  });

  test("Fix opens an open-period entry's panel; prior-period entries offer Fix in a later month instead", async () => {
    renderAt("/cleanup-tasks");
    const e4 = await row("E4 Card payment");
    expect(within(e4).queryByRole("button", { name: /^Fix (?!in a later month)/ })).not.toBeInTheDocument();
    expect(within(e4).getByRole("button", { name: "Fix in a later month E4 Card payment" })).toBeInTheDocument();
    const e8 = await row("E8 Coffee");
    expect(within(e8).queryByRole("button", { name: /^Fix in a later month/ })).not.toBeInTheDocument();
    await userEvent.click(within(e8).getByRole("button", { name: "Fix E8 Coffee" }));
    expect(await screen.findByText("Transactions screen")).toBeInTheDocument();
    expect(location()).toBe("/transactions?entry=e8");
  });

  test("Fix vs correct follows the task's current prior-period flag, not the one stored at detection", async () => {
    // After a reopen, E4's period is open again: the API says priorPeriod false, though `detail` still says true.
    const reopened = { ...E4_TASK, priorPeriod: false };
    renderAt("/cleanup-tasks", tasksRoutes({ [`GET ${co}/tasks`]: [reopened, E8_TASK] }));
    const e4 = await row("E4 Card payment");
    // A card payment's fix is the worksheet, whatever the period.
    expect(within(e4).getByRole("link", { name: "Open card payments E4 Card payment" })).toBeInTheDocument();
    expect(within(e4).queryByRole("button", { name: /^Fix in a later month/ })).not.toBeInTheDocument();
    expect(within(e4).queryByText("Prior period")).not.toBeInTheDocument();
  });

  test("a ledger task opens the general ledger for that ledger", async () => {
    renderAt("/cleanup-tasks");
    const clearing = await row("Transfers Between Accounts");
    expect(within(clearing).queryByRole("button", { name: /^Fix (?!in a later month)/ })).not.toBeInTheDocument();
    await userEvent.click(within(clearing).getByRole("button", { name: "Open Transfers Between Accounts" }));
    expect(await screen.findByText("General ledger screen")).toBeInTheDocument();
    expect(location()).toBe("/reports/general-ledger?ledger=transfers&from=2025-01-01&to=2026-11-20");
  });

  test("every cleanup task kind has its own fix link", async () => {
    const kinds: [Task, string, string][] = [
      [E4_TASK, "Open card payments", "/cleanup-tasks/card-payments"],
      [CLEARING_TASK, "Match transfers", "/transactions?category=transfers"],
      [
        task({ id: "t-loan", kind: "debtWithoutOrigination", ledgerId: "debt", ledgerName: "Short Term Debt" }),
        "Add the loan",
        "/accounts?add=loan",
      ],
      [
        task({
          id: "t-eq",
          kind: "automatedEquityCategorization",
          journalEntryId: "e-eq",
          entryDescription: "Owner draw",
        }),
        "Choose a category",
        "/transactions?entry=e-eq",
      ],
      [
        task({
          id: "t-st",
          kind: "mercuryStatementMismatch",
          ledgerId: "checking",
          ledgerName: "Checking",
          periodDate: "2026-09-30",
        }),
        "Check against the bank",
        "/reconciliation?ledger=checking&year=2026&end=2026-09-30",
      ],
    ];
    renderAt("/cleanup-tasks", tasksRoutes({ [`GET ${co}/tasks`]: kinds.map(([t]) => t) }));
    for (const [t, label, href] of kinds) {
      const tr = await row(taskLabel(t));
      expect(within(tr).getByRole("link", { name: `${label} ${taskLabel(t)}` })).toHaveAttribute("href", href);
    }
    // The locked card payment still offers its correcting entry; no entry-panel Fix replaces a link.
    const e4 = await row("E4 Card payment");
    expect(within(e4).getByRole("button", { name: "Fix in a later month E4 Card payment" })).toBeInTheDocument();
    expect(within(e4).queryByRole("button", { name: /^Fix (?!in a later month)/ })).not.toBeInTheDocument();
  });

  test("Mercury's change is applied here: its row is Home's link target, with Apply and no link (I3)", async () => {
    const changed = task({
      id: "t-mx",
      kind: "mercuryChangedAfterPost",
      journalEntryId: "e-mx",
      entryDescription: "Changed row",
      detail: { amountCents: "0", priorPeriod: false, mercuryId: "mx-1" },
    });
    renderAt("/cleanup-tasks#task-t-mx", tasksRoutes({ [`GET ${co}/tasks`]: [changed] }));
    const tr = await row("Changed row");
    expect(tr).toHaveAttribute("id", "task-t-mx");
    expect(within(tr).queryByRole("link")).not.toBeInTheDocument();
    expect(within(tr).getByRole("button", { name: "Apply Mercury's change Changed row" })).toBeInTheDocument();
  });

  test("focuses the task named in the link", async () => {
    renderAt("/cleanup-tasks#task-t-e8");
    const tr = await row("E8 Coffee");
    expect(tr).toHaveAttribute("tabindex", "-1");
    await waitFor(() => expect(tr).toHaveFocus());
  });

  test("focuses the title when the link names no task", async () => {
    renderAt("/cleanup-tasks#task-gone");
    await row("E8 Coffee");
    const title = screen.getByRole("heading", { level: 1, name: "To fix" });
    await waitFor(() => expect(title).toHaveFocus());
  });

  test("focuses the title when the link has no hash at all", async () => {
    renderAt("/cleanup-tasks");
    await row("E8 Coffee");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "To fix" })).toHaveFocus());
  });

  test("names the fix 'Fix in a later month' everywhere", async () => {
    const locked = task({
      id: "t-lk",
      kind: "mercuryChangedAfterPost",
      journalEntryId: "e-lk",
      entryDescription: "Locked change",
      priorPeriod: true,
    });
    renderAt("/cleanup-tasks", tasksRoutes({ [`GET ${co}/tasks`]: [E4_TASK, locked] }));
    for (const description of ["E4 Card payment", "Locked change"]) {
      const tr = await row(description);
      expect(within(tr).getByRole("button", { name: `Fix in a later month ${description}` })).toHaveTextContent(
        "Fix in a later month",
      );
    }
    // The link Home and Needs you use says the same, and goes to the same place.
    expect(taskFix(locked)).toEqual({ label: "Fix in a later month", to: "/cleanup-tasks?correct=e-lk" });
    expect(document.body).not.toHaveTextContent(/Post (a )?correct/);
  });

  test("a changed transaction shows what changed, and a statement mismatch shows books to bank (A11)", async () => {
    const changed = task({
      id: "t-ch",
      kind: "mercuryChangedAfterPost",
      journalEntryId: "e-ch",
      entryDescription: "Changed amount",
      detail: {
        amountCents: "4500",
        priorPeriod: false,
        mercuryId: "mx-2",
        changes: [
          { field: "amount", from: "$45.00", to: "$54.00" },
          { field: "date", from: "2026-02-03", to: "2026-02-05" },
        ],
      },
    });
    const mismatch = task({
      id: "t-mm",
      kind: "mercuryStatementMismatch",
      ledgerId: "checking",
      ledgerName: "Checking",
      detail: { mercuryCents: "70000", booksCents: "72000", priorPeriod: false },
    });
    renderAt("/cleanup-tasks", tasksRoutes({ [`GET ${co}/tasks`]: [changed, mismatch] }));
    const tr = await row("Changed amount");
    expect(within(tr).getByText("Mercury says $54.00 · your books say $45.00 · $9.00 apart")).toBeInTheDocument();
    expect(within(tr).queryByText(/^Amount /)).not.toBeInTheDocument();
    expect(within(tr).getByText("Date Feb 3, 2026 → Feb 5, 2026")).toBeInTheDocument();
    const mm = await row("Checking");
    expect(within(mm).getByText("Amount $720.00 → $700.00")).toBeInTheDocument();
    expect(within(mm).queryByText(/says/)).not.toBeInTheDocument();
  });

  test("taskFix gives an entry-panel kind in a locked month no link (the correcting entry is the fix)", async () => {
    const locked = task({
      id: "t-mx",
      kind: "mercuryChangedAfterPost",
      journalEntryId: "e-mx",
      entryDescription: "Changed row",
      priorPeriod: true,
    });
    renderAt("/cleanup-tasks", tasksRoutes({ [`GET ${co}/tasks`]: [locked] }));
    const tr = await row("Changed row");
    expect(within(tr).queryByRole("link")).not.toBeInTheDocument();
    expect(within(tr).getByRole("button", { name: "Fix in a later month Changed row" })).toBeInTheDocument();
  });

  test("Resolved and Dismissed tabs list those tasks", async () => {
    renderAt("/cleanup-tasks");
    await row("E4 Card payment");
    await userEvent.click(screen.getByRole("tab", { name: /^Dismissed/ }));
    expect(location()).toBe("/cleanup-tasks?status=dismissed");
    const debt = await group("Debt with no recorded borrowing");
    expect(
      within(debt).getByText("Repayments were recorded against a loan whose original borrowing was never recorded."),
    ).toBeInTheDocument();
    expect(within(debt).getByText("Short Term Debt")).toBeInTheDocument();
    expect(screen.queryByText("E4 Card payment")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /^Resolved/ }));
    expect(await screen.findByText("No resolved tasks")).toBeInTheDocument();
  });

  test("Cleanup no longer offers Re-check now: Sync re-checks", async () => {
    const { calls } = renderAt("/cleanup-tasks");
    await row("E4 Card payment");
    expect(screen.queryByRole("button", { name: /Re-check/ })).toBeNull();
    expect(writes(calls)).toEqual([]);
  });

  test("the read-only mirror lists tasks with Open only: no writes and no correction dialog", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderAt(`/cleanup-tasks?correct=e4`);
    for (const label of ["E4 Card payment", "E8 Coffee"]) {
      const buttons = within(await row(label)).getAllByRole("button");
      expect(buttons.map((b) => b.textContent)).toEqual(["Open"]);
    }
    expect(screen.queryByRole("button", { name: "Re-check now" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("CorrectionDialog", () => {
  async function openFromRow() {
    const e4 = await row("E4 Card payment");
    await userEvent.click(within(e4).getByRole("button", { name: "Fix in a later month E4 Card payment" }));
    return screen.findByRole("dialog", { name: "Fix in a later month" });
  }

  test("prefills a reversal of E4's non-bank line against a category still to be chosen", async () => {
    renderAt("/cleanup-tasks");
    const dialog = await openFromRow();
    expect(location()).toBe("/cleanup-tasks?correct=e4");
    expect(
      await within(dialog).findByText(
        "August 2025 stays locked. The fix is added on Jan 1, 2026, marked as a fix for your CPA.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Credit to Credit Cards Payable")).toHaveValue("300.00");
    expect(within(dialog).getByLabelText("Debit to correct ledger for Credit Cards Payable")).toHaveValue("300.00");
    expect(within(dialog).getByRole("combobox", { name: "Move $300.00 from Credit Cards Payable to" })).toHaveValue("");
    expect(within(dialog).getByRole("button", { name: "Add the fix" })).toBeDisabled();
    expect(within(dialog).getByText("Choose a category for every row, and add a note.")).toBeInTheDocument();
  });

  test("choosing Transfers Between Accounts and a note enables Add the fix, which sends a balanced fix", async () => {
    const { calls } = renderAt("/cleanup-tasks");
    const dialog = await openFromRow();
    const picker = await within(dialog).findByRole("combobox", { name: "Move $300.00 from Credit Cards Payable to" });
    await userEvent.type(picker, "Transfers");
    await userEvent.keyboard("{Enter}");
    expect(within(dialog).getByRole("button", { name: "Add the fix" })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Note"), "Card payment was a transfer");
    const add = within(dialog).getByRole("button", { name: "Add the fix" });
    expect(add).toBeEnabled();
    await userEvent.click(add);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(writes(calls)).toEqual([
      {
        method: "POST",
        path: `${co}/corrections`,
        body: {
          correctsEntryId: "e4",
          date: "2026-01-01",
          lines: [
            { ledgerId: "ccp", amountCents: "-30000" },
            { ledgerId: "transfers", amountCents: "30000" },
          ],
          note: "Card payment was a transfer",
        },
      },
      // The server resolves E4's tasks with the correction: no per-task PATCH from the client.
      { method: "POST", path: `${co}/tasks/refresh`, body: {} },
    ]);
    expect(location()).toBe("/cleanup-tasks");
    expect(await screen.findByText("Fix added")).toBeInTheDocument();
  });

  async function readyToAdd(dialog: HTMLElement) {
    const picker = await within(dialog).findByRole("combobox", { name: "Move $300.00 from Credit Cards Payable to" });
    await userEvent.type(picker, "Transfers");
    await userEvent.keyboard("{Enter}");
    await userEvent.type(within(dialog).getByLabelText("Note"), "Card payment was a transfer");
  }

  test("the fix's date can be changed: the description and the POST use the chosen date", async () => {
    const { calls } = renderAt("/cleanup-tasks");
    const dialog = await openFromRow();
    const date = await within(dialog).findByLabelText("Add the fix on");
    expect(date).toHaveValue("2026-01-01");
    expect(date).toHaveAttribute("min", "2026-01-01");
    await readyToAdd(dialog);
    await userEvent.clear(date);
    await userEvent.type(date, "2026-02-15");
    expect(
      within(dialog).getByText(
        "August 2025 stays locked. The fix is added on Feb 15, 2026, marked as a fix for your CPA.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Add the fix" }));
    await waitFor(() => expect(writes(calls)[0]).toMatchObject({ body: { date: "2026-02-15" } }));
  });

  test("a date on or before the locked-through date blocks Add the fix with a message", async () => {
    renderAt("/cleanup-tasks");
    const dialog = await openFromRow();
    await readyToAdd(dialog);
    const date = within(dialog).getByLabelText("Add the fix on");
    await userEvent.clear(date);
    await userEvent.type(date, "2025-12-31");
    expect(
      within(dialog).getByText("Choose a date after Dec 31, 2025: your books are locked through it."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add the fix" })).toBeDisabled();
    await userEvent.clear(date);
    await userEvent.type(date, "2026-01-02");
    expect(within(dialog).queryByText(/^Choose a date after/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add the fix" })).toBeEnabled();
  });

  test("the server's refusal of the date shows inline", async () => {
    renderAt(
      "/cleanup-tasks",
      tasksRoutes({
        [`POST ${co}/corrections`]: apiError(409, "CLOSED_PERIOD", "2026-01-01 is in a closed period"),
      }),
    );
    const dialog = await openFromRow();
    await readyToAdd(dialog);
    await userEvent.click(within(dialog).getByRole("button", { name: "Add the fix" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("2026-01-01 is in a closed period");
  });

  test("Add the fix stays disabled while Accounting view's debits and credits differ", async () => {
    renderAt("/cleanup-tasks");
    const dialog = await openFromRow();
    const picker = await within(dialog).findByRole("combobox", { name: "Move $300.00 from Credit Cards Payable to" });
    await userEvent.type(picker, "Transfers");
    await userEvent.keyboard("{Enter}");
    await userEvent.type(within(dialog).getByLabelText("Note"), "n");
    const debit = within(dialog).getByLabelText("Debit to correct ledger for Credit Cards Payable");
    await userEvent.clear(debit);
    await userEvent.type(debit, "290");
    expect(within(dialog).getByText("Out of balance by 10.00")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add the fix" })).toBeDisabled();
    await userEvent.clear(debit);
    await userEvent.type(debit, "300");
    expect(within(dialog).getByText("Balanced")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add the fix" })).toBeEnabled();
  });

  test("?correct=<entry> opens the dialog; closing it drops the param and focuses the heading", async () => {
    renderAt("/cleanup-tasks?correct=e4");
    const dialog = await screen.findByRole("dialog", { name: "Fix in a later month" });
    expect(await within(dialog).findByLabelText("Credit to Credit Cards Payable")).toHaveValue("300.00");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(location()).toBe("/cleanup-tasks");
    expect(screen.getByRole("heading", { level: 1, name: "To fix" })).toHaveFocus();
  });

  test("a different ?correct= entry gets its own prefilled lines, and posts against that entry", async () => {
    const { calls, router } = renderAt("/cleanup-tasks?correct=e4");
    const first = await screen.findByRole("dialog", { name: "Fix in a later month" });
    expect(await within(first).findByLabelText("Credit to Credit Cards Payable")).toHaveValue("300.00");
    await act(() => router.navigate("/cleanup-tasks?correct=e5"));
    const dialog = await screen.findByRole("dialog", { name: "Fix in a later month" });
    expect(await within(dialog).findByLabelText("Credit to Software and Subscriptions")).toHaveValue("15.00");
    expect(within(dialog).queryByLabelText("Credit to Credit Cards Payable")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Debit to correct ledger for Software and Subscriptions")).toHaveValue(
      "15.00",
    );

    const picker = within(dialog).getByRole("combobox", { name: "Move $15.00 from Software and Subscriptions to" });
    await userEvent.type(picker, "Transfers");
    await userEvent.keyboard("{Enter}");
    await userEvent.type(within(dialog).getByLabelText("Note"), "n");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add the fix" }));
    await waitFor(() => expect(writes(calls)[0]?.body).toMatchObject({ correctsEntryId: "e5" }));
    expect(writes(calls)[0]?.body).toMatchObject({
      lines: [
        { ledgerId: "software", amountCents: "-1500" },
        { ledgerId: "transfers", amountCents: "1500" },
      ],
    });
  });

  test("closing returns focus to the row's button", async () => {
    renderAt("/cleanup-tasks");
    const dialog = await openFromRow();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Fix in a later month E4 Card payment" })).toHaveFocus();
  });
});

describe("To fix: empty state", () => {
  it("says why it's empty and offers the next step", async () => {
    renderAt("/cleanup-tasks", tasksRoutes({ [`GET ${co}/tasks`]: [] }));
    const message = await screen.findByText("Nothing to fix. The app checks again after every sync.");
    // No button, and no filters: the tabs are separate lists.
    expect(within(message.closest<HTMLElement>(".mb-empty") as HTMLElement).queryByRole("button")).toBeNull();
    expect(within(message.closest<HTMLElement>(".mb-empty") as HTMLElement).queryByRole("link")).toBeNull();
  });
});
