import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, test } from "vitest";
import { findRetiredWords } from "../src/help/retired";
import { type EntryDetail, type PriorPeriodCorrection, PriorPeriodCorrectionsScreen, TasksScreen } from "../src/index";
import { OLD_EDITOR_PAYLOAD, TWO_LINE_ENTRY, TWO_LINE_LEDGERS } from "./fixtures/correction-payload";
import { type Call, defaultRoutes, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

const LIST: PriorPeriodCorrection[] = [
  {
    entryId: "c1",
    date: "2026-02-01",
    originalEntryId: "o1",
    originalDate: "2026-01-12",
    originalDescription: "Dinner",
    note: "It was travel",
    lines: [
      { ledgerName: "Travel", amountCents: "4000" },
      { ledgerName: "Meals", amountCents: "-4000" },
    ],
    heldImportRow: false,
  },
  {
    entryId: "c2",
    date: "2026-02-01",
    originalEntryId: null,
    originalDate: "2026-01-20",
    originalDescription: "JANUARY RENT",
    note: "January rent, missed",
    lines: [
      { ledgerName: "Checking", amountCents: "-150000" },
      { ledgerName: "Rent", amountCents: "150000" },
    ],
    heldImportRow: true,
  },
];

const manualEntry = (id: string): EntryDetail => ({
  entry: {
    id,
    date: "2026-01-12",
    at: null,
    description: "Dinner",
    creationSource: "manual",
    reviewStatus: "reviewed",
    badge: null,
    isOpeningBalance: false,
    priorPeriodCorrection: false,
    correctsEntryId: null,
    locked: true,
  },
  lines: [],
  bankTransactions: [],
  autocat: null,
  history: [],
  attachments: [],
  invoicePayments: [],
  tags: [],
});

function renderAt(list: PriorPeriodCorrection[] = LIST) {
  return renderInShell(
    "/reports/prior-period-corrections",
    {
      ...defaultRoutes(),
      [`GET ${co}/reports/prior-period-corrections`]: list,
      [`GET ${co}/entries/o1`]: manualEntry("o1"),
      [`GET ${co}/entries/c1`]: manualEntry("c1"),
    },
    [{ path: "reports/prior-period-corrections", element: <PriorPeriodCorrectionsScreen /> }],
  );
}

describe("Prior-period corrections screen", () => {
  test("lists each correction with its original, note and lines, and offers the server's CSV", async () => {
    renderAt();
    expect(await screen.findByRole("heading", { level: 1, name: "Prior-period corrections" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Prior-period corrections" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(
      rows.map((r) =>
        within(r)
          .getAllByRole("cell")
          .map((c) => c.textContent),
      ),
    ).toEqual([
      ["Feb 1, 2026", "Open correction", "Jan 12, 2026 Dinner", "It was travel", "Travel 40.00; Meals -40.00"],
      [
        "Feb 1, 2026",
        "Open correction",
        "Statement row (held): Jan 20, 2026 JANUARY RENT",
        "January rent, missed",
        "Checking -1,500.00; Rent 1,500.00",
      ],
    ]);
    expect(screen.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
      "href",
      `${co}/reports/prior-period-corrections.csv`,
    );
  });

  test("both entries open in their panels", async () => {
    const user = userEvent.setup();
    const { router } = renderAt();
    await user.click(await screen.findByRole("button", { name: "Open the original: Jan 12, 2026 Dinner" }));
    await waitFor(() => expect(router.state.location.search).toContain("entry=o1"));
    expect(router.state.location.pathname).toBe("/journal-entries");
  });

  test("with none, says so", async () => {
    renderAt([]);
    expect(await screen.findByText("No prior-period corrections")).toBeInTheDocument();
  });

  test("it lights the For your accountant pill in Money", async () => {
    renderAt();
    const nav = await screen.findByRole("navigation", { name: "In this section" });
    const pill = within(nav).getByRole("link", { name: "For your accountant" });
    expect(pill).toHaveAttribute("href", "/for-your-accountant");
    expect(pill).toHaveAttribute("aria-current", "page");
  });
});

/** The locked two-category entry's "Fix in a later month" dialog, opened from To fix (`?correct=x1`). */
async function openFix() {
  const user = userEvent.setup();
  const { calls } = renderInShell(
    "/cleanup-tasks?correct=x1",
    {
      ...defaultRoutes(),
      [`GET ${co}/ledgers`]: TWO_LINE_LEDGERS,
      [`GET ${co}/entries/x1`]: TWO_LINE_ENTRY,
      [`POST ${co}/corrections`]: { id: "fix-1" },
      [`POST ${co}/tasks/refresh`]: { created: 0, updated: 0, autoResolved: 0, reopened: 0, open: [] },
    },
    [{ path: "cleanup-tasks", element: <TasksScreen /> }],
  );
  const dialog = await screen.findByRole("dialog", { name: "Fix in a later month" });
  await within(dialog).findByRole("combobox", { name: "Move $45.00 from Office supplies to" });
  return { user, calls, dialog };
}

const moveTo = (name: string) => `Move ${name === "Office supplies" ? "$45.00" : "$12.00"} from ${name} to`;

async function pick(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, from: string, to: string) {
  await user.type(within(dialog).getByRole("combobox", { name: moveTo(from) }), to);
  await user.keyboard("{Enter}");
}

const saved = (calls: Call[]) => calls.find((c) => c.method === "POST" && c.path === `${co}/corrections`)?.body;

/** Changes one amount inside Accounting view ("" leaves it empty). */
async function setAmount(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, label: string, to: string) {
  const input = within(dialog).getByLabelText(label);
  await user.clear(input);
  if (to !== "") await user.type(input, to);
}

describe("Fix in a later month", () => {
  it("shows one Move row per category line", async () => {
    const { dialog } = await openFix();
    const moves = within(dialog)
      .getAllByRole("combobox")
      .filter((c) => c.closest("[data-cpa-word]") === null);
    expect(moves).toHaveLength(2);
    expect(moves[0]).toHaveAccessibleName("Move $45.00 from Office supplies to");
    expect(moves[1]).toHaveAccessibleName("Move $12.00 from Meals to");
    for (const move of moves) expect(move).toHaveValue("");
    expect(within(dialog).getByText("Move $45.00 from Office supplies to")).toBeVisible();
    expect(within(dialog).getByText("Move $12.00 from Meals to")).toBeVisible();
  });

  it("enables Add the fix only when every row has a category", async () => {
    const { user, dialog } = await openFix();
    const add = within(dialog).getByRole("button", { name: "Add the fix" });
    await user.type(within(dialog).getByLabelText("Note"), "Both were travel");
    expect(add).toBeDisabled();
    await pick(user, dialog, "Office supplies", "Travel");
    expect(add).toBeDisabled();
    await pick(user, dialog, "Meals", "Travel");
    expect(add).toBeEnabled();
  });

  it("says the month stays locked and when the fix is added", async () => {
    const { dialog } = await openFix();
    expect(
      within(dialog).getByText(
        "November 2025 stays locked. The fix is added on Jan 1, 2026, marked as a fix for your CPA.",
      ),
    ).toBeInTheDocument();
    const date = within(dialog).getByLabelText("Add the fix on");
    expect(date).toHaveValue("2026-01-01");
    expect(date).toHaveAttribute("min", "2026-01-01");
  });

  it("saves the same entry as the old editor", async () => {
    const { user, calls, dialog } = await openFix();
    await pick(user, dialog, "Office supplies", "Travel");
    await pick(user, dialog, "Meals", "Travel");
    await user.type(within(dialog).getByLabelText("Note"), "Both were travel");
    await user.click(within(dialog).getByRole("button", { name: "Add the fix" }));
    await waitFor(() => expect(saved(calls)).toBeDefined());
    expect(saved(calls)).toEqual(OLD_EDITOR_PAYLOAD);
    expect(await screen.findByText("Fix added")).toBeInTheDocument();
  });

  it("an edit in Accounting view is what gets saved", async () => {
    const { user, calls, dialog } = await openFix();
    // Edited before any pick: the categories left to choose are in Accounting view, and the hint says so.
    const view = within(dialog).getByText("Accounting view");
    await user.click(view);
    await setAmount(user, dialog, "Credit to Office supplies", "");
    expect(within(dialog).getByText("Check the amounts in Accounting view.")).toBeInTheDocument();
    await setAmount(user, dialog, "Credit to Office supplies", "45");
    expect(
      within(dialog).getByText("Choose a category for every line in Accounting view, and add a note."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Reset" }));
    await user.click(view);

    await pick(user, dialog, "Office supplies", "Travel");
    await pick(user, dialog, "Meals", "Travel");
    await user.type(within(dialog).getByLabelText("Note"), "Only $40 of it was travel");
    await user.click(view);
    expect(view.closest("details")).toHaveAttribute("open");

    // Changed and changed back, then closed: nothing was edited, so the plain rows stay.
    await setAmount(user, dialog, "Credit to Office supplies", "40");
    expect(within(dialog).getAllByText("Edited in Accounting view")).toHaveLength(2);
    await setAmount(user, dialog, "Credit to Office supplies", "45.00");
    await user.click(view);
    await waitFor(() => expect(within(dialog).queryByText("Edited in Accounting view")).not.toBeInTheDocument());
    expect(within(dialog).getByRole("combobox", { name: moveTo("Office supplies") })).toHaveValue("Travel");

    // Reset returns to the plain rows, as first drafted.
    await user.click(view);
    await setAmount(user, dialog, "Credit to Office supplies", "40");
    await user.click(view);
    expect(within(dialog).getAllByText("Edited in Accounting view")).toHaveLength(2);
    expect(within(dialog).queryByRole("combobox", { name: moveTo("Office supplies") })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Reset" }));
    expect(within(dialog).queryByText("Edited in Accounting view")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: moveTo("Office supplies") })).toHaveValue("");
    expect(within(dialog).getByLabelText("Credit to Office supplies")).toHaveValue("45.00");

    // Edited again: the edited lines are what gets saved.
    await pick(user, dialog, "Office supplies", "Travel");
    await pick(user, dialog, "Meals", "Travel");
    await user.click(view);
    await setAmount(user, dialog, "Credit to Office supplies", "40");
    await setAmount(user, dialog, "Debit to correct ledger for Office supplies", "40");
    await user.click(within(dialog).getByRole("button", { name: "Add the fix" }));
    await waitFor(() => expect(saved(calls)).toBeDefined());
    expect(saved(calls)).toEqual({
      ...OLD_EDITOR_PAYLOAD,
      lines: [
        { ledgerId: "office", amountCents: "-4000" },
        { ledgerId: "travel", amountCents: "4000" },
        { ledgerId: "meals", amountCents: "-1200" },
        { ledgerId: "travel", amountCents: "1200" },
      ],
      note: "Only $40 of it was travel",
    });
  });

  it("keeps debit and credit inside Accounting view only", async () => {
    const { dialog } = await openFix();
    const view = within(dialog).getByText("Accounting view").closest("details");
    expect(view).toHaveAttribute("data-cpa-word");
    expect(view).not.toHaveAttribute("open");
    expect(view?.textContent).toMatch(/Debit/);
    const copy = dialog.cloneNode(true) as HTMLElement;
    for (const el of copy.querySelectorAll("[data-cpa-word]")) el.remove();
    const texts = [copy.textContent ?? ""];
    for (const el of copy.querySelectorAll("[aria-label], [title], [placeholder]")) {
      for (const name of ["aria-label", "title", "placeholder"]) texts.push(el.getAttribute(name) ?? "");
    }
    expect(texts.flatMap(findRetiredWords)).toEqual([]);
  });

  it("explains Fix in a later month with a ?", async () => {
    const { user, dialog } = await openFix();
    await user.click(within(dialog).getByRole("button", { name: "What does Fix in a later month mean?" }));
    const note = within(dialog).getByRole("note", { name: "Fix in a later month" });
    expect(note).toHaveTextContent("Corrects a locked month by adding the fix to the first open day");
    expect(within(note).getByRole("link", { name: "More in Help" })).toHaveAttribute(
      "href",
      "/help#words-fix-in-a-later-month",
    );
  });
});
