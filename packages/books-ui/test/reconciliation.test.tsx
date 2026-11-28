import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  COMPANY_STORAGE_KEY,
  type ReconcileDifferences,
  type ReconciliationAccount,
  type ReconciliationPeriod,
  ReconciliationScreen,
} from "../src/index";
import { apiError, type Call, defaultRoutes, MIRROR, NOT_CONNECTED, renderInShell, WORKING } from "./helpers";

const TODAY = "2026-11-24";
const co = `/api/companies/${WORKING.id}`;
const mi = `/api/companies/${MIRROR.id}`;

afterEach(() => localStorage.clear());

const account = (over: Partial<ReconciliationAccount>): ReconciliationAccount => ({
  sourceAccountId: "sa-chk",
  name: "Checking",
  kind: "bank",
  ledgerId: "l-chk",
  archived: false,
  hasMercuryStatements: false,
  mismatchedOpen: 1,
  noStatementOpen: 3,
  ...over,
});

const ACCOUNTS: ReconciliationAccount[] = [
  account({}),
  account({
    sourceAccountId: "sa-card",
    name: "Card",
    kind: "card",
    ledgerId: "l-card",
    mismatchedOpen: 0,
    noStatementOpen: 0,
  }),
  account({
    sourceAccountId: "sa-old",
    name: "Old savings",
    ledgerId: "l-old",
    archived: true,
    mismatchedOpen: 0,
    noStatementOpen: 0,
  }),
];

function period(
  endDate: string,
  status: ReconciliationPeriod["status"],
  ledgerCents: string,
  statementCents: string | null,
  source: "mercury" | "file" | "typed" = "mercury",
): ReconciliationPeriod {
  const difference = statementCents === null ? null : (BigInt(ledgerCents) - BigInt(statementCents)).toString();
  return {
    month: endDate.slice(0, 7),
    startDate: `${endDate.slice(0, 7)}-01`,
    endDate,
    statement: statementCents === null ? null : { endDate, endingCents: statementCents, source },
    ledgerCents,
    differenceCents: difference,
    status,
    reconciledAt: status === "reconciled" || status === "stale" ? "2026-03-02T10:00:00.000Z" : null,
    reconciledBy: status === "reconciled" || status === "stale" ? "owner" : null,
    locked: false,
  };
}

const PERIODS: ReconciliationPeriod[] = [
  period("2026-01-31", "reconciled", "100000", "100000"),
  period("2026-02-28", "stale", "95000", "90000"),
  period("2026-03-31", "ready", "80000", "80000"),
  period("2026-04-30", "different", "72000", "70000"),
  period("2026-05-31", "noStatement", "2500", null),
  period("2026-06-30", "nothingToReconcile", "0", null),
];

const REGISTER = {
  startDate: "2026-04-01",
  endDate: "2026-04-30",
  openingCents: "80000",
  closingCents: "72000",
  lines: [
    {
      date: "2026-04-12",
      entryId: "e-1",
      bankTransactionId: "bt-1",
      description: "ACME SUPPLIES",
      amountCents: "-4000",
      runningCents: "76000",
    },
    {
      date: "2026-04-13",
      entryId: "e-2",
      bankTransactionId: "bt-2",
      description: "ACME SUPPLIES",
      amountCents: "-4000",
      runningCents: "72000",
    },
  ],
  truncated: false,
};

const DIFFS: ReconcileDifferences = {
  differenceCents: "2000",
  signReversed: false,
  firstDivergence: { date: "2026-04-30", booksCents: "72000", statementCents: "70000", basis: "statementPeriod" },
  suspects: [
    {
      kind: "duplicate",
      date: "2026-04-12",
      amountCents: "-4000",
      entryIds: ["e-1", "e-2"],
      bankTransactionIds: ["bt-1", "bt-2"],
      description: "ACME SUPPLIES",
    },
  ],
};

const CONNECTED = { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" } as const;

function routes(base: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...defaultRoutes(),
    [`GET ${base}/mercury/connection`]: NOT_CONNECTED,
    [`GET ${base}/reconciliation/accounts`]: ACCOUNTS,
    [`GET ${base}/reconciliation/sa-chk`]: PERIODS,
    [`GET ${base}/source-accounts/sa-chk/starting-balance-fix`]: null,
    [`GET ${base}/reconciliation/sa-chk/register`]: REGISTER,
    [`GET ${base}/reconciliation/sa-chk/differences`]: DIFFS,
    [`GET ${base}/entries/e-1`]: { bankTransactions: [{ id: "bt-1" }] },
    ...extra,
  };
}

function renderScreen(extra: Record<string, unknown> = {}, path = "/reconciliation", base = co) {
  return renderInShell(path, routes(base, extra), [
    { path: "reconciliation", element: <ReconciliationScreen today={TODAY} /> },
    { path: "transactions", element: <p>Transactions screen</p> },
  ]);
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
const monthPill = async (name: RegExp) =>
  within(await screen.findByRole("group", { name: "Statement period" })).findByRole("button", { name });
const location = () => screen.getByTestId("location").textContent;

describe("Check against the bank screen", () => {
  test('ready reads "Matches your statement" and different "Doesn\'t match your bank"', async () => {
    renderScreen();
    const months = await screen.findByRole("group", { name: "Statement period" });
    expect((await within(months).findByRole("button", { name: /^Mar/ })).textContent).toBe("MarMatches your statement");
    expect(within(months).getByRole("button", { name: /^Apr/ }).textContent).toBe("AprDoesn't match the bank");
    await userEvent.click(within(months).getByRole("button", { name: /^Apr/ }));
    const summary = await screen.findByRole("region", { name: "Period ending Apr 30, 2026" });
    expect(within(summary).getByText("Doesn't match the bank")).toBeInTheDocument();
  });

  test("a period that doesn't match says who says what and how far apart (A11)", async () => {
    renderScreen();
    await userEvent.click(await monthPill(/^Apr/));
    const summary = await screen.findByRole("region", { name: "Period ending Apr 30, 2026" });
    expect(
      within(summary).getByText("Mercury says $700.00 · your books say $720.00 · $20.00 apart"),
    ).toBeInTheDocument();
  });

  test("a typed or file statement is 'the statement', not the bank connection (A11)", async () => {
    const typed = PERIODS.map((p) =>
      p.status === "different" ? period(p.endDate, "different", "72000", "75000", "typed") : p,
    );
    renderScreen({ [`GET ${co}/reconciliation/sa-chk`]: typed });
    await userEvent.click(await monthPill(/^Apr/));
    const summary = await screen.findByRole("region", { name: "Period ending Apr 30, 2026" });
    expect(
      within(summary).getByText("The statement says $750.00 · your books say $720.00 · $30.00 apart"),
    ).toBeInTheDocument();
  });

  test("a ? beside the title explains Matches the bank", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "Check against the bank" });
    await userEvent.click(screen.getByRole("button", { name: "What does Matches the bank mean?" }));
    const note = screen.getByRole("note", { name: "Matches the bank" });
    expect(within(note).getByText(/Your books and the bank's statement agree for that month/)).toBeVisible();
    expect(within(note).getByRole("link", { name: "More in Help" })).toHaveAttribute(
      "href",
      "/help#words-matches-the-bank",
    );
  });

  test("an account off by the same amount every statement shows the explanation and the fix", async () => {
    const fix = {
      sourceAccountId: "sa-chk",
      accountName: "Checking",
      accountClass: "bank",
      date: "2026-01-01",
      amountCents: "100000",
      currentCents: null,
      differenceCents: "-100000",
      lockedThrough: null,
    };
    renderScreen({ [`GET ${co}/source-accounts/sa-chk/starting-balance-fix`]: fix });
    expect(
      await screen.findByText(
        "Every statement for Checking is off by the same 1,000.00. That usually means its starting balance is missing or wrong.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Checking at 1,000.00 on Jan 1, 2026" })).toBeInTheDocument();
  });

  test("?ledger= opens on the account whose ledger it names (a cleanup task's fix); an unknown one falls back", async () => {
    const { calls } = renderScreen(
      { [`GET ${co}/reconciliation/sa-card`]: [] },
      "/reconciliation?ledger=l-card&year=2026",
    );
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Account" })).toHaveValue("sa-card"));
    expect(calls.some((c) => c.path === `${co}/reconciliation/sa-card`)).toBe(true);
    cleanup();
    renderScreen({}, "/reconciliation?ledger=l-nope&year=2026");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Account" })).toHaveValue("sa-chk"));
  });

  test("month pills show each period's status as text", async () => {
    renderScreen();
    expect(await screen.findByRole("heading", { level: 1, name: "Check against the bank" })).toBeInTheDocument();
    const months = await screen.findByRole("group", { name: "Statement period" });
    await within(months).findByRole("button", { name: /^Jan/ });
    expect(
      within(months)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual([
      "JanMatches the bank",
      "FebChanged since it matched the bank",
      "MarMatches your statement",
      "AprDoesn't match the bank",
      "MayNo statement yet",
      "JunNothing to check",
    ]);
    const picker = screen.getByLabelText("Account");
    expect(
      within(picker)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Checking", "Card", "Old savings (archived)"]);
    const years = screen.getByRole("group", { name: "Year" });
    expect(
      within(years)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["2025", "2026"]);
    expect(within(years).getByRole("button", { name: "2026" })).toHaveAttribute("aria-pressed", "true");
    // No account has statements yet: a plain note says why so many months show "No statement yet".
    expect(screen.getByText(/that's expected/i)).toBeInTheDocument();
  });

  test("Check against the bank has no Mark reconciled or Load statements, and says marked by Sync", async () => {
    const bySync = PERIODS.map((p) => (p.status === "reconciled" ? { ...p, reconciledBy: "sync" } : p));
    renderScreen({
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/reconciliation/sa-chk`]: bySync,
    });
    await userEvent.click(await monthPill(/^Jan/));
    const summary = await screen.findByRole("region", { name: "Period ending Jan 31, 2026" });
    expect(within(summary).getByText("Matches the bank ✓ (marked by Sync)")).toBeInTheDocument();
    expect(within(summary).getByRole("button", { name: "Unmark" })).toBeInTheDocument();
    await userEvent.click(await monthPill(/^Mar/));
    await screen.findByRole("region", { name: "Period ending Mar 31, 2026" });
    expect(screen.queryByRole("button", { name: "Mark reconciled" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Load statements from Mercury" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Refresh accounts|Check signs/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Statements from Mercury" })).toBeNull();
  });

  test("a period the owner marked reads Matches the bank, not marked by Sync", async () => {
    renderScreen();
    await userEvent.click(await monthPill(/^Jan/));
    const summary = await screen.findByRole("region", { name: "Period ending Jan 31, 2026" });
    expect(within(summary).getByText("Matches the bank")).toBeInTheDocument();
    expect(within(summary).queryByText(/marked by Sync/)).toBeNull();
  });

  test("Unmark announces the new status, and focus goes to the period's heading once the button goes", async () => {
    const marked = PERIODS.map((p) => (p.endDate === "2026-03-31" ? { ...p, status: "reconciled" as const } : p));
    let state = marked;
    renderScreen({
      [`GET ${co}/reconciliation/sa-chk`]: () => state,
      [`DELETE ${co}/reconciliation/sa-chk/reconciled`]: () => {
        state = PERIODS;
        return PERIODS;
      },
    });
    await userEvent.click(await monthPill(/^Mar/));
    const summary = await screen.findByRole("region", { name: "Period ending Mar 31, 2026" });
    await userEvent.click(await within(summary).findByRole("button", { name: "Unmark" }));
    const status = within(summary).getByRole("status");
    await waitFor(() =>
      expect(status).toHaveTextContent("Unmarked: this period is no longer marked as matching your bank."),
    );
    expect(within(summary).queryByRole("button", { name: /Unmark|Mark reconciled/ })).toBeNull();
    expect(document.activeElement).toBe(within(summary).getByRole("heading", { name: "Period ending Mar 31, 2026" }));
  });

  test("a stale period says so plainly and offers Unmark", async () => {
    const { calls } = renderScreen({ [`DELETE ${co}/reconciliation/sa-chk/reconciled`]: PERIODS });
    await userEvent.click(await monthPill(/^Feb/));
    const summary = await screen.findByRole("region", { name: "Period ending Feb 28, 2026" });
    expect(within(summary).getByText("Changed since it matched the bank")).toBeInTheDocument();
    expect(within(summary).getByText(/changed after it was marked as matching the bank/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark reconciled" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Unmark" }));
    await waitFor(() => expect(writes(calls).map((c) => c.method)).toEqual(["DELETE"]));
  });

  test("typing a statement balance shows the difference", async () => {
    const { calls } = renderScreen({ [`PUT ${co}/reconciliation/sa-chk/statement`]: PERIODS });
    await userEvent.click(await monthPill(/^May/));
    const balance = await screen.findByLabelText("Statement ending balance");
    expect(screen.getByLabelText("Statement end date")).toHaveValue("2026-05-31");
    await userEvent.type(balance, "20.00");
    expect(await screen.findByText("Difference if saved: +5.00")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save balance" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "PUT",
          path: `${co}/reconciliation/sa-chk/statement`,
          body: { endDate: "2026-05-31", endingCents: "2000" },
        },
      ]),
    );
    // A Mercury statement period takes no typed balance.
    await userEvent.click(await monthPill(/^Mar/));
    await screen.findByRole("region", { name: "Period ending Mar 31, 2026" });
    expect(screen.queryByLabelText("Statement ending balance")).not.toBeInTheDocument();
  });

  test("a typed balance also refreshes Year end (the tax scope)", async () => {
    const { queryClient } = renderScreen({ [`PUT ${co}/reconciliation/sa-chk/statement`]: PERIODS });
    await userEvent.click(await monthPill(/^May/));
    await userEvent.type(await screen.findByLabelText("Statement ending balance"), "20.00");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await userEvent.click(screen.getByRole("button", { name: "Save balance" }));
    // The write refreshes by scope: ask each invalidation whether it reaches a cached Year end (tax) query.
    const taxKey = ["books", "company", WORKING.id, "tax", { part: "yearEnd", year: 2026 }];
    queryClient.setQueryData(taxKey, {});
    const taxQuery = queryClient.getQueryCache().find({ queryKey: taxKey });
    await waitFor(() =>
      expect(invalidate.mock.calls.some(([filters]) => taxQuery && filters?.predicate?.(taxQuery))).toBe(true),
    );
  });

  test("Find the difference lists a suspect and opens its entry", async () => {
    renderScreen();
    await userEvent.click(await monthPill(/^Apr/));
    await userEvent.click(await screen.findByRole("button", { name: "Find the difference" }));
    const panel = await screen.findByRole("dialog", { name: "Find the difference" });
    expect(await within(panel).findByText("The difference starts in this period.")).toBeInTheDocument();
    const suspects = within(panel).getByRole("list", { name: "Rows that could explain it" });
    const row = within(suspects).getAllByRole("listitem")[0];
    if (!row) throw new Error("no suspect");
    expect(row).toHaveTextContent("Possible duplicate");
    expect(row).toHaveTextContent("ACME SUPPLIES");
    await userEvent.click(within(row).getAllByRole("button", { name: /^Open entry/ })[0] as HTMLElement);
    expect(await screen.findByText("Transactions screen")).toBeInTheDocument();
    expect(location()).toBe("/transactions?entry=e-1");
  });

  test("a reversed sign is shown ahead of the rows; an earlier start offers to go there", async () => {
    const reversed: ReconcileDifferences = {
      differenceCents: "144000",
      signReversed: true,
      firstDivergence: { date: "2026-02-28", booksCents: "95000", statementCents: "90000", basis: "statementPeriod" },
      suspects: [{ ...(DIFFS.suspects[0] as ReconcileDifferences["suspects"][number]), kind: "signFlip" }],
    };
    renderScreen({ [`GET ${co}/reconciliation/sa-chk/differences`]: reversed });
    await userEvent.click(await monthPill(/^Apr/));
    await userEvent.click(await screen.findByRole("button", { name: "Find the difference" }));
    const panel = await screen.findByRole("dialog", { name: "Find the difference" });
    const note = await within(panel).findByText(/shows this balance with the opposite sign/);
    const suspects = within(panel).getByRole("list", { name: "Rows that could explain it" });
    expect(note.compareDocumentPosition(suspects) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(suspects).getByText(/opposite sign would account for the whole difference/)).toBeInTheDocument();
    expect(within(panel).getByText(/starts in the period ending Feb 28, 2026/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Go to that period" }));
    await waitFor(() => expect(location()).toContain("end=2026-02-28"));
    expect(await screen.findByRole("region", { name: "Period ending Feb 28, 2026" })).toBeInTheDocument();
    // The panel returns focus to its opener, which the earlier (still differing) period shows too.
    await waitFor(() => expect(screen.getByRole("button", { name: "Find the difference" })).toHaveFocus());
  });

  test("a card statement that ends mid-month is its own period, compared on that day", async () => {
    const card = [period("2026-07-14", "ready", "12000", "12000"), period("2026-08-14", "noStatement", "9000", null)];
    renderScreen({ [`GET ${co}/reconciliation/sa-card`]: card });
    await userEvent.selectOptions(await screen.findByLabelText("Account"), "Card");
    const july = await monthPill(/^Jul 14/);
    expect(july).toHaveTextContent("Jul 14Matches your statement");
    await userEvent.click(july);
    const summary = await screen.findByRole("region", { name: "Period ending Jul 14, 2026" });
    expect(within(summary).getByText("On Jul 14, 2026")).toBeInTheDocument();
  });

  test("while the accounts and a year's periods load, the screen says so; the months stay while a new year loads", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderScreen({
      [`GET ${co}/reconciliation/accounts`]: async () => {
        await held;
        return ACCOUNTS;
      },
      [`GET ${co}/reconciliation/sa-chk?year=2025`]: () => new Promise(() => {}),
    });
    expect(await screen.findByText("Loading accounts…")).toBeInTheDocument();
    release();
    await monthPill(/^Jan/);
    expect(screen.queryByText("Loading accounts…")).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("group", { name: "Year" })).getByRole("button", { name: "2025" }));
    expect(await screen.findByText("Loading periods…")).toBeInTheDocument();
    // The month buttons don't vanish while 2025 loads; they wait, disabled.
    const months = screen.getByRole("group", { name: "Statement period" });
    expect(within(months).getAllByRole("button").length).toBeGreaterThan(0);
    for (const b of within(months).getAllByRole("button")) expect(b).toBeDisabled();
  });

  test("the mirror shows no write controls", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderScreen({ [`GET ${mi}/mercury/connection`]: CONNECTED }, "/reconciliation", mi);
    await userEvent.click(await monthPill(/^Mar/));
    await screen.findByRole("region", { name: "Period ending Mar 31, 2026" });
    expect(screen.queryByRole("button", { name: "Mark reconciled" })).not.toBeInTheDocument();
    await userEvent.click(await monthPill(/^Feb/));
    await screen.findByRole("region", { name: "Period ending Feb 28, 2026" });
    expect(screen.queryByRole("button", { name: "Unmark" })).not.toBeInTheDocument();
    await userEvent.click(await monthPill(/^May/));
    await screen.findByRole("region", { name: "Period ending May 31, 2026" });
    expect(screen.queryByLabelText("Statement ending balance")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load statements from Mercury" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Refresh accounts/ })).not.toBeInTheDocument();
    // Nor the no-statements note: it would tell the mirror to type balances and say Home counts months it hides.
    expect(screen.queryByText(/that's expected/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/type a statement balance/i)).not.toBeInTheDocument();
  });
});
/** Answers `first` once, then `then` on every later call. */
function onceThen(first: unknown, then: unknown) {
  let calls = 0;
  return () => (calls++ === 0 ? first : then);
}

describe("the Mercury connection on Check against the bank", () => {
  test("a failed connection check says so with Try again; then the note says Sync brings statements in", async () => {
    renderScreen({
      [`GET ${co}/mercury/connection`]: onceThen(apiError(500, "INTERNAL_ERROR", "Internal server error"), CONNECTED),
    });
    expect(
      await screen.findByText("Could not check the Mercury connection: Internal server error"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText(
        "Sync brings in each synced account's Mercury statements, back to your books start. For an account Mercury doesn't cover, type a statement balance.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Could not check the Mercury connection/)).not.toBeInTheDocument();
  });

  test("not connected is a state, not an error: no alert, and the note says how to compare a month", async () => {
    renderScreen();
    await screen.findByRole("group", { name: "Statement period" });
    expect(screen.queryByText(/Could not check the Mercury connection/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Type a statement balance from a statement, or import a statement file, to compare a month."),
    ).toBeInTheDocument();
  });
});
