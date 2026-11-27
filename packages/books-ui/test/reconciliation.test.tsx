import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  COMPANY_STORAGE_KEY,
  type MercuryAccount,
  type ReconcileDifferences,
  type ReconciliationAccount,
  type ReconciliationPeriod,
  ReconciliationScreen,
  type StatementHistoryResult,
  signOutcome,
  statementLoadGroups,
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

const mercuryAccount = (over: Partial<MercuryAccount>): MercuryAccount => ({
  mercuryAccountId: "m-chk",
  source: "accounts",
  name: "Mercury Checking ••1234",
  kind: "checking",
  last4: "1234",
  status: "active",
  sourceAccountId: "sa-chk",
  mapping: "auto",
  ignored: false,
  proposal: null,
  cardSign: "asIs",
  cardSignEvidence: null,
  syncState: "ready",
  statusText: "Ready",
  ...over,
});

const MERCURY_ACCOUNTS: MercuryAccount[] = [
  mercuryAccount({}),
  mercuryAccount({
    mercuryAccountId: "m-ops",
    name: "Ops ••5678",
    sourceAccountId: null,
    mapping: null,
    proposal: { create: { name: "Ops", kind: "checking" } },
    cardSign: null,
    syncState: "unmapped",
  }),
  mercuryAccount({
    mercuryAccountId: "m-card",
    source: "credit",
    name: "Mercury Credit",
    sourceAccountId: "sa-card",
    mapping: "user",
    cardSign: null,
    syncState: "signUnchecked",
  }),
];

const LOADED: StatementHistoryResult = {
  statements: 12,
  accounts: [
    { sourceAccountId: "sa-chk", name: "Checking", stored: 12, skipped: null },
    { sourceAccountId: null, name: "Ops ••5678", stored: 0, skipped: "notMapped" },
    { sourceAccountId: "sa-old", name: "Old savings", stored: 0, skipped: "notMapped" },
    { sourceAccountId: "sa-closed", name: "Closed card", stored: 0, skipped: "notListed" },
    { sourceAccountId: "sa-card", name: "Card", stored: 0, skipped: "signUnconfirmed" },
  ],
};

function routes(base: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...defaultRoutes(),
    [`GET ${base}/mercury/connection`]: NOT_CONNECTED,
    [`GET ${base}/mercury/accounts`]: [],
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

describe("Reconciliation screen", () => {
  test('ready reads "Matches your statement" and different "Doesn\'t match your bank"', async () => {
    renderScreen();
    const months = await screen.findByRole("group", { name: "Statement period" });
    expect((await within(months).findByRole("button", { name: /^Mar/ })).textContent).toBe("MarMatches your statement");
    expect(within(months).getByRole("button", { name: /^Apr/ }).textContent).toBe("AprDoesn't match your bank");
    await userEvent.click(within(months).getByRole("button", { name: /^Apr/ }));
    const summary = await screen.findByRole("region", { name: "Period ending Apr 30, 2026" });
    expect(within(summary).getByText("Doesn't match your bank")).toBeInTheDocument();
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
    expect(await screen.findByRole("heading", { level: 1, name: "Reconciliation" })).toBeInTheDocument();
    const months = await screen.findByRole("group", { name: "Statement period" });
    await within(months).findByRole("button", { name: /^Jan/ });
    expect(
      within(months)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual([
      "JanReconciled",
      "FebChanged since reconciled",
      "MarMatches your statement",
      "AprDoesn't match your bank",
      "MayNo statement yet",
      "JunNothing to reconcile",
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

  test("Mark reconciled is enabled only at a zero difference", async () => {
    const { calls } = renderScreen({ [`POST ${co}/reconciliation/sa-chk/reconciled`]: PERIODS });
    await userEvent.click(await monthPill(/^Apr/));
    // Unavailable, not natively disabled (focus stays on it): a press sends nothing.
    const off = await screen.findByRole("button", { name: "Mark reconciled" });
    expect(off).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(off);
    expect(writes(calls)).toEqual([]);
    await userEvent.click(await monthPill(/^Mar/));
    const mark = await screen.findByRole("button", { name: "Mark reconciled" });
    await waitFor(() => expect(mark).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(mark);
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "POST", path: `${co}/reconciliation/sa-chk/reconciled`, body: { endDate: "2026-03-31" } },
      ]),
    );
  });

  test("Mark reconciled and Unmark announce the new status, and focus stays on the period's action", async () => {
    const marked = PERIODS.map((p) => (p.endDate === "2026-03-31" ? { ...p, status: "reconciled" as const } : p));
    let state = PERIODS;
    renderScreen({
      [`GET ${co}/reconciliation/sa-chk`]: () => state,
      [`POST ${co}/reconciliation/sa-chk/reconciled`]: () => {
        state = marked;
        return marked;
      },
      [`DELETE ${co}/reconciliation/sa-chk/reconciled`]: () => {
        state = PERIODS;
        return PERIODS;
      },
    });
    await userEvent.click(await monthPill(/^Mar/));
    const summary = await screen.findByRole("region", { name: "Period ending Mar 31, 2026" });
    const mark = await within(summary).findByRole("button", { name: "Mark reconciled" });
    await waitFor(() => expect(mark).toBeEnabled());
    await userEvent.click(mark);
    const status = within(summary).getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent("Marked reconciled."));
    const unmark = await within(summary).findByRole("button", { name: "Unmark" });
    expect(document.activeElement).toBe(unmark);
    await userEvent.click(unmark);
    await waitFor(() =>
      expect(status).toHaveTextContent("Unmarked: this period is no longer marked as matching your bank."),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(within(summary).getByRole("button", { name: "Mark reconciled" })),
    );
  });

  test("a stale period says so plainly and offers Unmark", async () => {
    const { calls } = renderScreen({ [`DELETE ${co}/reconciliation/sa-chk/reconciled`]: PERIODS });
    await userEvent.click(await monthPill(/^Feb/));
    const summary = await screen.findByRole("region", { name: "Period ending Feb 28, 2026" });
    expect(within(summary).getByText("Changed since reconciled")).toBeInTheDocument();
    expect(within(summary).getByText(/changed after it was marked reconciled/)).toBeInTheDocument();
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

  test("on a fresh connection the steps start with refreshing accounts, and Load waits for them", async () => {
    const { calls } = renderScreen({ [`GET ${co}/mercury/connection`]: CONNECTED });
    const steps = await screen.findByRole("list", { name: "Steps to load statements from Mercury" });
    await within(steps).findByText(/Refresh accounts from Mercury/);
    expect(within(steps).getAllByRole("listitem")[0]).toHaveTextContent("To do");
    expect(screen.getByRole("button", { name: "Load statements from Mercury" })).toBeDisabled();
    // Nothing reaches Mercury until the owner presses a button.
    expect(writes(calls)).toEqual([]);
  });

  test("Load statements from Mercury shows how many were stored and which accounts were skipped", async () => {
    const { calls } = renderScreen({
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/accounts`]: MERCURY_ACCOUNTS,
      [`POST ${co}/mercury/statements/load`]: LOADED,
    });
    const steps = await screen.findByRole("list", { name: "Steps to load statements from Mercury" });
    await within(steps).findByText(/1 account to map/);
    expect(writes(calls)).toEqual([]);
    const load = screen.getByRole("button", { name: "Load statements from Mercury" });
    await waitFor(() => expect(load).toBeEnabled());
    await userEvent.click(load);
    const result = await screen.findByRole("status", { name: "What the load did" });
    await within(result).findByText("Stored 12 statements from Mercury.");
    const needsMapping = within(result).getByRole("list", { name: "Active in Mercury, not mapped yet" });
    expect(
      within(needsMapping)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Ops ••5678"]);
    const closed = within(result).getByRole("list", { name: "Closed, or no Mercury account to map" });
    expect(
      within(closed)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Old savings", "Closed card"]);
    const signs = within(result).getByRole("list", { name: "Sign not checked yet" });
    expect(
      within(signs)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Card"]);
    expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/mercury/statements/load`, body: {} }]);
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

const UNCHECKED_CARD = mercuryAccount({
  mercuryAccountId: "m-card",
  source: "credit",
  name: "Mercury Credit",
  sourceAccountId: "sa-card",
  mapping: "user",
  cardSign: null,
  cardSignEvidence: null,
  syncState: "signUnchecked",
});
const PAUSED_CARD = mercuryAccount({
  ...UNCHECKED_CARD,
  cardSignEvidence: [
    {
      method: "overlap",
      matches: 12,
      agreeing: 7,
      detail: "Of 12 transactions already in your books, 5 have the same sign and 7 the opposite sign",
    },
  ],
  syncState: "paused",
  statusText: "Card sync paused: we couldn't confirm how Mercury signs this card's amounts.",
});
const READY_CARD = mercuryAccount({
  ...UNCHECKED_CARD,
  cardSign: "asIs",
  cardSignEvidence: [
    {
      method: "overlap",
      matches: 4,
      agreeing: 4,
      detail: "4 transactions already in your books have the same amounts",
    },
  ],
  syncState: "ready",
  statusText: "Amounts confirmed: 4 transactions already in your books have the same amounts",
});

describe("Mercury setup: loads, failures and sign checks", () => {
  test("a failed Mercury accounts load says so with Try again, not as steps to do", async () => {
    renderScreen({
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/accounts`]: onceThen(
        apiError(500, "INTERNAL_ERROR", "Internal server error"),
        MERCURY_ACCOUNTS,
      ),
    });
    expect(await screen.findByText("Could not load the Mercury accounts: Internal server error")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Steps to load statements from Mercury" })).not.toBeInTheDocument();
    expect(screen.queryByText(/To do/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    const steps = await screen.findByRole("list", { name: "Steps to load statements from Mercury" });
    expect(within(steps).getAllByRole("listitem")[0]).toHaveTextContent("Done");
  });

  test("while the Mercury accounts load, the steps wait instead of reading To do", async () => {
    renderScreen({
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/accounts`]: () => new Promise(() => {}),
    });
    expect(await screen.findByText("Loading the Mercury accounts…")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Steps to load statements from Mercury" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load statements from Mercury" })).not.toBeInTheDocument();
  });

  test("a failed connection check says so with Try again; Not connected stays quiet", async () => {
    renderScreen({
      [`GET ${co}/mercury/connection`]: onceThen(apiError(500, "INTERNAL_ERROR", "Internal server error"), CONNECTED),
      [`GET ${co}/mercury/accounts`]: MERCURY_ACCOUNTS,
    });
    expect(
      await screen.findByText("Could not check the Mercury connection: Internal server error"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Statements from Mercury" })).toBeInTheDocument();
    expect(screen.queryByText(/Could not check the Mercury connection/)).not.toBeInTheDocument();
  });

  test("not connected is a state, not an error: no alert and no Mercury section", async () => {
    renderScreen();
    await screen.findByRole("group", { name: "Statement period" });
    expect(screen.queryByText(/Could not check the Mercury connection/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Statements from Mercury" })).not.toBeInTheDocument();
  });

  test("a sign check that comes back undecided says why, and stops offering Check signs", async () => {
    let checked = false;
    const { calls } = renderScreen({
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/accounts`]: () => [mercuryAccount({}), checked ? PAUSED_CARD : UNCHECKED_CARD],
      [`POST ${co}/mercury/accounts/m-card/detect-sign`]: () => {
        checked = true;
        return PAUSED_CARD;
      },
    });
    const steps = await screen.findByRole("list", { name: "Steps to load statements from Mercury" });
    await userEvent.click(await within(steps).findByRole("button", { name: "Check signs" }));
    const undecided = await screen.findByRole("list", { name: "Sign couldn't be confirmed" });
    expect(undecided).toHaveTextContent("Mercury Credit: The evidence points both ways");
    expect(undecided).toHaveTextContent(
      "Of 12 transactions already in your books, 5 have the same sign and 7 the opposite sign.",
    );
    expect(undecided).toHaveTextContent(/Checking again gives the same answer until/);
    expect(within(steps).queryByRole("button", { name: "Check signs" })).not.toBeInTheDocument();
    expect(within(steps).getAllByRole("listitem")[2]).toHaveTextContent("1 account couldn't be confirmed");
    expect(writes(calls).map((c) => c.path)).toEqual([`${co}/mercury/accounts/m-card/detect-sign`]);
  });

  test("a sign check that confirms the sign says so", async () => {
    let checked = false;
    renderScreen({
      [`GET ${co}/mercury/connection`]: CONNECTED,
      [`GET ${co}/mercury/accounts`]: () => [mercuryAccount({}), checked ? READY_CARD : UNCHECKED_CARD],
      [`POST ${co}/mercury/accounts/m-card/detect-sign`]: () => {
        checked = true;
        return READY_CARD;
      },
    });
    const steps = await screen.findByRole("list", { name: "Steps to load statements from Mercury" });
    await userEvent.click(await within(steps).findByRole("button", { name: "Check signs" }));
    expect(
      await screen.findByText(
        "Mercury Credit: sign confirmed. Amounts confirmed: 4 transactions already in your books have the same amounts",
      ),
    ).toBeInTheDocument();
    expect(within(steps).getAllByRole("listitem")[2]).toHaveTextContent("Done");
    expect(screen.queryByRole("list", { name: "Sign couldn't be confirmed" })).not.toBeInTheDocument();
  });
});

describe("signOutcome", () => {
  test("too little overlap says what would let a check decide", () => {
    const thin = mercuryAccount({
      ...PAUSED_CARD,
      cardSignEvidence: [
        {
          method: "overlap",
          matches: 2,
          agreeing: 2,
          detail: "Only 2 transactions overlap with your books (they have the same amounts); at least 3 are needed",
        },
      ],
    });
    expect(signOutcome(thin)).toEqual({
      headline: "Too few shared transactions to decide",
      evidence: ["Only 2 transactions overlap with your books (they have the same amounts); at least 3 are needed."],
      next: "A check can only decide once at least 3 of its transactions are both in Mercury and in your books.",
    });
  });

  test("no evidence at all, and a decided or unchecked account", () => {
    expect(signOutcome(mercuryAccount({ ...PAUSED_CARD, cardSignEvidence: [] }))?.headline).toBe(
      "Nothing to check against yet",
    );
    expect(signOutcome(READY_CARD)).toBeNull();
    expect(signOutcome(UNCHECKED_CARD)).toBeNull();
  });
});

describe("statementLoadGroups", () => {
  test("splits unmapped accounts into active-to-map and closed, without listing one account twice", () => {
    const suggested = mercuryAccount({
      mercuryAccountId: "m-sav",
      name: "Mercury Savings ••9999",
      sourceAccountId: "sa-sav",
      mapping: null,
      cardSign: null,
      syncState: "unmapped",
    });
    const groups = statementLoadGroups(
      {
        statements: 0,
        accounts: [
          { sourceAccountId: null, name: "Mercury Savings ••9999", stored: 0, skipped: "notMapped" },
          { sourceAccountId: "sa-sav", name: "Savings", stored: 0, skipped: "notMapped" },
          { sourceAccountId: "sa-old", name: "Old savings", stored: 0, skipped: "notMapped" },
        ],
      },
      [mercuryAccount({}), suggested],
    );
    expect(groups.needsMapping).toEqual(["Mercury Savings ••9999"]);
    expect(groups.closed).toEqual(["Old savings"]);
    expect(groups.signUnconfirmed).toEqual([]);
    expect(groups.signUndecided).toEqual([]);
  });

  test("a checked-but-undecided account is listed apart from one never checked", () => {
    const groups = statementLoadGroups(
      {
        statements: 0,
        accounts: [
          { sourceAccountId: "sa-card", name: "Card", stored: 0, skipped: "signUnconfirmed" },
          { sourceAccountId: "sa-sav", name: "Savings", stored: 0, skipped: "signUnconfirmed" },
        ],
      },
      [PAUSED_CARD, mercuryAccount({ ...UNCHECKED_CARD, mercuryAccountId: "m-sav", sourceAccountId: "sa-sav" })],
    );
    expect(groups.signUndecided).toEqual(["Card"]);
    expect(groups.signUnconfirmed).toEqual(["Savings"]);
  });
});
