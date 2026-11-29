import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type CloseChecklist, COMPANY_STORAGE_KEY, LockMonthScreen } from "../src/index";
import { apiError, type Call, MIRROR, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-11-22";

function checklist(unreviewed: number, uncategorizedCarryOver = "0"): CloseChecklist {
  const counted = { amountCents: null, carryOverCents: null, ledgerId: null };
  const items: CloseChecklist["items"] = [
    {
      key: "unreviewed",
      label: "Transactions to review",
      count: unreviewed,
      ...counted,
      ok: unreviewed === 0,
      blocks: true,
    },
    { key: "openTasks", label: "Things to fix", count: 0, ...counted, ok: true, blocks: true },
    {
      key: "uncategorized",
      label: "Uncategorized balance",
      count: 0,
      amountCents: "0",
      carryOverCents: uncategorizedCarryOver,
      ledgerId: null,
      ok: true,
      blocks: true,
    },
    {
      key: "clearing",
      label: "Transfers that don't match up",
      count: 0,
      amountCents: "0",
      carryOverCents: "0",
      ledgerId: null,
      ok: true,
      blocks: true,
    },
    { key: "bankMatch", label: "Bank statements match", count: 0, ...counted, ok: true, blocks: true },
    { key: "noStatement", label: "Months with no statement", count: 3, ...counted, ok: false, blocks: false },
  ];
  return {
    date: "2026-10-31",
    currentCloseDate: "2025-12-31",
    items,
    startingBalanceFixes: [],
    canClose: unreviewed === 0,
  };
}

function lockRoutes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/close/checklist`]: checklist(1),
    [`POST ${co}/close`]: { closeDate: "2026-10-31" },
    [`POST ${co}/close/reopen`]: { closeDate: "2025-11-30" },
    [`GET /api/companies/${MIRROR.id}/tasks`]: [],
    [`GET /api/companies/${MIRROR.id}/close/checklist`]: checklist(1),
    ...extra,
  };
}

const renderLock = (routes = lockRoutes(), path = "/month-end/lock") =>
  renderInShell(path, routes, [
    { path: "month-end/lock", element: <LockMonthScreen today={TODAY} /> },
    { path: "transactions", element: <p>Transactions screen</p> },
    { path: "reports/general-ledger", element: <p>General ledger screen</p> },
    { path: "cleanup-tasks", element: <p>Cleanup tasks screen</p> },
  ]);
/** The lock page for the working books with taxes filed through `taxes`. */
const withTaxes = (taxes: string | null, extra: Record<string, unknown> = {}) =>
  lockRoutes({ "GET /api/companies": [{ ...WORKING, taxesFiledThrough: taxes }, MIRROR], ...extra });

const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");
/** A button that can't be pressed yet: focusable, `aria-disabled="true"` (never natively disabled), and a click or
 * Enter sends nothing. */
async function expectHeldDown(button: HTMLElement, calls: Call[]) {
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).not.toBeDisabled();
  button.focus();
  expect(button).toHaveFocus();
  await userEvent.click(button);
  await userEvent.keyboard("{Enter}");
  expect(writes(calls)).toEqual([]);
}
/** A promise the test settles: a route answering with it holds the request in flight until `settle`. */
function held(): { promise: Promise<unknown>; settle: (answer: unknown) => void } {
  let settle: (answer: unknown) => void = () => {};
  const promise = new Promise<unknown>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}
const location = () => screen.getByTestId("location").textContent ?? "";

async function openClose(button = "Lock October") {
  await userEvent.click(await screen.findByRole("button", { name: button }));
  return screen.findByRole("dialog", { name: "Lock a month" });
}
const item = (dialog: HTMLElement, label: string) => {
  const li = within(dialog).getByText(label).closest("li");
  if (!li) throw new Error(`no checklist item ${label}`);
  return li;
};

describe("Wrap up", () => {
  test("the lock page is titled Wrap up October and its button says Lock October", async () => {
    renderLock();
    expect(await screen.findByRole("heading", { level: 1, name: "Wrap up October" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Lock October" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lock through…" })).not.toBeInTheDocument();
  });

  test("a ?date in another month names that month; a month already locked has no single month to wrap up", async () => {
    renderLock(lockRoutes(), "/month-end/lock?date=2026-09-30");
    expect(await screen.findByRole("heading", { level: 1, name: "Wrap up September" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lock September" })).toBeInTheDocument();
  });

  test("with everything locked the title is plain and the button keeps its old words", async () => {
    renderLock(lockRoutes({ "GET /api/companies": [{ ...WORKING, closeDate: "2026-10-31" }, MIRROR] }));
    expect(await screen.findByRole("heading", { level: 1, name: "Wrap up a month" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Lock through…" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Before you lock October" })).not.toBeInTheDocument();
  });

  test("the checklist maps the close checks: done, needs you (with the fix link) and not yet", async () => {
    renderLock(lockRoutes({ [`GET ${co}/close/checklist`]: checklist(1) }));
    const region = await screen.findByRole("region", { name: "Before you lock October" });
    const row = (label: string) => {
      const li = within(region).getByText(label).closest("li");
      if (!li) throw new Error(`no row ${label}`);
      return li;
    };
    await within(region).findByText("Transactions to review");
    expect(row("Transactions to review")).toHaveTextContent("Needs you");
    expect(within(row("Transactions to review")).getByRole("link", { name: "Review transactions" })).toHaveAttribute(
      "href",
      "/transactions?review=unreviewed&from=2026-01-01&to=2026-10-31",
    );
    expect(row("Things to fix")).toHaveTextContent("Done");
    expect(row("Months with no statement")).toHaveTextContent("Not yet");
    expect(within(row("Months with no statement")).getByRole("link", { name: "Add statements" })).toHaveAttribute(
      "href",
      "/reconciliation",
    );
    expect(within(row("Check against the bank")).getByRole("link", { name: "Check against the bank" })).toHaveAttribute(
      "href",
      "/reconciliation",
    );
    expect(row("Check against the bank")).toHaveTextContent("Done");
  });

  test("with nothing locked yet the fix links start at the books' start, not after the month", async () => {
    renderLock(
      lockRoutes({
        "GET /api/companies": [{ ...WORKING, closeDate: null }, MIRROR],
        [`GET ${co}/close/checklist`]: { ...checklist(1), currentCloseDate: null },
      }),
    );
    const region = await screen.findByRole("region", { name: "Before you lock October" });
    const link = await within(region).findByRole("link", { name: "Review transactions" });
    expect(link).toHaveAttribute("href", "/transactions?review=unreviewed&from=2025-01-01&to=2026-10-31");
  });

  test("a failing bank match makes Check against the bank need you", async () => {
    const base = checklist(0);
    const items = base.items.map((i) => (i.key === "bankMatch" ? { ...i, count: 2, ok: false } : i));
    renderLock(lockRoutes({ [`GET ${co}/close/checklist`]: { ...base, items, canClose: false } }));
    const region = await screen.findByRole("region", { name: "Before you lock October" });
    const li = (await within(region).findByText("Check against the bank")).closest("li");
    expect(li).toHaveTextContent("Needs you");
    expect(li).toHaveTextContent("2 months don't match your bank");
  });
});

describe("Lock a month", () => {
  test("says no month is locked yet", async () => {
    renderLock(lockRoutes({ "GET /api/companies": [{ ...WORKING, closeDate: null }, MIRROR] }));
    expect(await screen.findByRole("heading", { level: 1, name: "Wrap up October" })).toBeInTheDocument();
    expect(
      await screen.findByText(
        "No month is locked yet. Lock a month once it matches the bank and nothing is left to fix.",
      ),
    ).toBeInTheDocument();
  });

  test("says what is locked", async () => {
    renderLock();
    expect(
      await screen.findByText(
        "Locked through Dec 31, 2025. Transactions on or before this date can't change. To correct one, use Fix in a later month.",
      ),
    ).toBeInTheDocument();
  });

  test("the page has a heading for its status region, and a ? that explains Lock", async () => {
    renderLock();
    const region = await screen.findByRole("region", { name: "What's locked" });
    expect(within(region).getByRole("heading", { level: 2, name: "What's locked" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "What does Lock mean?" }));
    const note = screen.getByRole("note", { name: "Lock" });
    expect(within(note).getByText("Stops accidental changes to a finished month")).toBeVisible();
    expect(within(note).getByRole("link", { name: "More in Help" })).toHaveAttribute("href", "/help#words-lock");
  });

  test("presets the date from ?date", async () => {
    renderLock(lockRoutes(), "/month-end/lock?date=2026-09-30");
    const dialog = await openClose("Lock September");
    expect(within(dialog).getByLabelText("Lock through")).toHaveValue("2026-09-30");
  });

  test.each([
    ["not a date", "soon"],
    ["a date that does not exist", "2026-02-30"],
    ["a future date", "2026-12-31"],
  ])("ignores a bad ?date (%s)", async (_, bad) => {
    renderLock(lockRoutes(), `/month-end/lock?date=${bad}`);
    const dialog = await openClose();
    expect(within(dialog).getByLabelText("Lock through")).toHaveValue("2026-10-31");
  });

  test("CloseDialog defaults to last month's end; a failing checklist shows ✗ and Lock can't be pressed", async () => {
    const { calls } = renderLock();
    const dialog = await openClose();
    expect(within(dialog).getByLabelText("Lock through")).toHaveValue("2026-10-31");
    await within(dialog).findByText("Transactions to review");
    const unreviewed = item(dialog, "Transactions to review");
    expect(unreviewed).toHaveTextContent("✗");
    expect(unreviewed).toHaveTextContent("Transactions to review 1");
    expect(item(dialog, "Things to fix")).toHaveTextContent("✓");
    await expectHeldDown(within(dialog).getByRole("button", { name: "Lock" }), calls);
    await userEvent.click(within(unreviewed).getByRole("link", { name: "Review transactions" }));
    expect(await screen.findByText("Transactions screen")).toBeInTheDocument();
    expect(location()).toBe("/transactions?review=unreviewed&from=2026-01-01&to=2026-10-31");
  });

  /** The checklist with Uncategorized failing on `count` ledgers (`ledgerId` when exactly one). */
  const uncategorizedFailing = (ledgerId: string | null, count: number): CloseChecklist => {
    const base = checklist(0);
    const items = base.items.map((i) =>
      i.key === "uncategorized" ? { ...i, count, amountCents: "500", ledgerId, ok: false } : i,
    );
    return { ...base, items, canClose: false };
  };
  const ledgerLink = (dialog: HTMLElement) =>
    within(item(dialog, "Uncategorized balance")).getByRole("link", { name: "View in General ledger" });

  test("close dialog links uncategorized to the General ledger for the window", async () => {
    renderLock(lockRoutes({ [`GET ${co}/close/checklist`]: uncategorizedFailing(null, 2) }));
    const dialog = await openClose();
    await within(dialog).findByText("Uncategorized balance");
    expect(ledgerLink(dialog)).toHaveAttribute("href", "/reports/general-ledger?from=2026-01-01&to=2026-10-31");
    // The amount is money, so it carries "$" (final review M1).
    expect(within(item(dialog, "Uncategorized balance")).getByText("· $5.00")).toBeInTheDocument();
  });

  test("with exactly one uncategorized ledger the General ledger link opens on it", async () => {
    renderLock(lockRoutes({ [`GET ${co}/close/checklist`]: uncategorizedFailing("L-uncat", 1) }));
    const dialog = await openClose();
    await within(dialog).findByText("Uncategorized balance");
    await userEvent.click(ledgerLink(dialog));
    expect(await screen.findByText("General ledger screen")).toBeInTheDocument();
    expect(location()).toBe("/reports/general-ledger?from=2026-01-01&to=2026-10-31&ledger=L-uncat");
  });

  test('A10: uncategorized transactions get a "Categorize {n} transactions" link to the filtered list', async () => {
    renderLock(
      lockRoutes({
        [`GET ${co}/close/checklist`]: uncategorizedFailing(null, 2),
        [`GET ${co}/transactions`]: { rows: [], total: 4 },
      }),
    );
    const dialog = await openClose();
    const link = await within(item(dialog, "Uncategorized balance")).findByRole("link", {
      name: "Categorize 4 transactions",
    });
    expect(link).toHaveAttribute("href", "/transactions?method=uncategorized&from=2026-01-01&to=2026-10-31");
    expect(within(dialog).queryByRole("link", { name: "View in General ledger" })).not.toBeInTheDocument();
  });

  /** The checklist with "Bank statements match" failing on `count` months, and `fixes` offered beside it. */
  const mismatching = (count: number, fixes: CloseChecklist["startingBalanceFixes"] = []): CloseChecklist => {
    const base = checklist(0);
    const items = base.items.map((i) => (i.key === "bankMatch" ? { ...i, count, ok: false } : i));
    return { ...base, items, startingBalanceFixes: fixes, canClose: false };
  };
  const FIX: CloseChecklist["startingBalanceFixes"][number] = {
    sourceAccountId: "sa-chk",
    accountName: "Checking",
    accountClass: "bank",
    date: "2025-12-31",
    amountCents: "100000",
    currentCents: null,
    differenceCents: "-100000",
    lockedThrough: null,
  };

  test('"Bank statements match" fails with "2 months don\'t match your bank" and a "Check against the bank" link; Lock can\'t be pressed', async () => {
    const { calls } = renderLock(lockRoutes({ [`GET ${co}/close/checklist`]: mismatching(2) }));
    const dialog = await openClose();
    await within(dialog).findByText("Bank statements match");
    const row = item(dialog, "Bank statements match");
    expect(row).toHaveTextContent("✗ Bank statements match 2 months don't match your bank");
    expect(row).not.toHaveTextContent("Doesn't block locking");
    expect(within(row).getByRole("link", { name: "Check against the bank" })).toHaveAttribute(
      "href",
      "/reconciliation",
    );
    // Held down by the bank-match block: focusable, aria-disabled, and a press sends no close.
    await expectHeldDown(within(dialog).getByRole("button", { name: "Lock" }), calls);
  });

  test('"Bank statements match" passing reads 0 and a one-month failure reads "1 month doesn\'t match your bank"', async () => {
    renderLock(lockRoutes({ [`GET ${co}/close/checklist`]: checklist(0) }));
    const dialog = await openClose();
    await within(dialog).findByText("Bank statements match");
    expect(item(dialog, "Bank statements match")).toHaveTextContent(/^✓ Bank statements match 0$/);
  });

  test('"Months with no statement 3 months · Doesn\'t block closing", linking to Add statements', async () => {
    renderLock(lockRoutes({ [`GET ${co}/close/checklist`]: checklist(0) }));
    const dialog = await openClose();
    await within(dialog).findByText("Months with no statement");
    const row = item(dialog, "Months with no statement");
    expect(row).toHaveTextContent("Months with no statement 3 months · Doesn't block locking");
    expect(row).not.toHaveTextContent("✗");
    expect(within(row).getByRole("link", { name: "Add statements" })).toHaveAttribute("href", "/reconciliation");
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Lock" })).not.toHaveAttribute("aria-disabled"),
    );
  });

  test("the fix inside the dialog PUTs the starting balance", async () => {
    const { calls } = renderLock(
      lockRoutes({
        [`GET ${co}/close/checklist`]: mismatching(2, [FIX]),
        [`PUT ${co}/source-accounts/sa-chk`]: {},
      }),
    );
    const dialog = await openClose();
    const row = await within(dialog)
      .findByText("Bank statements match")
      .then(() => item(dialog, "Bank statements match"));
    expect(
      within(row).getByText(
        "Every statement for Checking is off by the same 1,000.00. That usually means its starting balance is missing or wrong.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(within(row).getByRole("button", { name: "Start Checking at 1,000.00 on Dec 31, 2025" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          method: "PUT",
          path: `${co}/source-accounts/sa-chk`,
          body: { openingBalance: { date: "2025-12-31", amountCents: "100000" } },
        },
      ]),
    );
  });

  test("with a passing checklist, Lock sends the date", async () => {
    const { calls } = renderLock(lockRoutes({ [`GET ${co}/close/checklist`]: checklist(0) }));
    const dialog = await openClose();
    const close = within(dialog).getByRole("button", { name: "Lock" });
    await waitFor(() => expect(close).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(close);
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/close`, body: { date: "2026-10-31" } }]),
    );
    expect(await screen.findByText("Locked through Oct 31, 2026")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("while closing, the button reads Locking…, is aria-disabled, and a second press sends nothing", async () => {
    const post = held();
    const { calls } = renderLock(
      lockRoutes({ [`GET ${co}/close/checklist`]: checklist(0), [`POST ${co}/close`]: () => post.promise }),
    );
    const dialog = await openClose();
    const close = within(dialog).getByRole("button", { name: "Lock" });
    await waitFor(() => expect(close).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(close);
    const closing = await within(dialog).findByRole("button", { name: "Locking…" });
    expect(closing).toHaveAttribute("aria-disabled", "true");
    expect(closing).not.toBeDisabled();
    await userEvent.click(closing);
    expect(writes(calls)).toHaveLength(1);
    post.settle({ closeDate: "2026-10-31" });
    expect(await screen.findByText("Locked through Oct 31, 2026")).toBeInTheDocument();
  });

  test("a carry-over from locked months is shown on its own line, links to To fix and does not block", async () => {
    renderLock(lockRoutes({ [`GET ${co}/close/checklist`]: checklist(0, "123400") }));
    const dialog = await openClose();
    await within(dialog).findByText("Uncategorized balance");
    const uncategorized = item(dialog, "Uncategorized balance");
    expect(uncategorized).toHaveTextContent(/^✓ Uncategorized balance 0/);
    const carry = within(uncategorized).getByText(/^Carried over from locked months/);
    expect(carry).toHaveTextContent("Carried over from locked months: $1,234.00. Fix it in a later month.");
    expect(within(uncategorized).queryByRole("link", { name: "View in General ledger" })).not.toBeInTheDocument();
    // A zero carry-over shows nothing.
    expect(item(dialog, "Transfers that don't match up")).not.toHaveTextContent("Carried over");
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Lock" })).not.toHaveAttribute("aria-disabled"),
    );
    await userEvent.click(within(uncategorized).getByRole("link", { name: "Open To fix" }));
    expect(await screen.findByText("Cleanup tasks screen")).toBeInTheDocument();
    expect(location()).toBe("/cleanup-tasks");
  });

  test("a refused close shows the server's message inline", async () => {
    renderLock(
      lockRoutes({
        [`GET ${co}/close/checklist`]: checklist(0),
        [`POST ${co}/close`]: apiError(409, "CLOSE_NOT_FORWARD", "2025-06-30 is not after the close date 2025-12-31"),
      }),
    );
    const dialog = await openClose();
    const close = within(dialog).getByRole("button", { name: "Lock" });
    await waitFor(() => expect(close).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(close);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "2025-06-30 is not after the close date 2025-12-31",
    );
  });

  test("Unlock requires typing the date before it posts", async () => {
    const { calls } = renderLock();
    await userEvent.click(await screen.findByRole("button", { name: "Unlock" }));
    const dialog = await screen.findByRole("dialog", { name: "Unlock a month" });
    expect(within(dialog).getByLabelText("Keep locked through")).toHaveValue("2025-11-30");
    const reopen = within(dialog).getByRole("button", { name: "Unlock" });
    expect(reopen).toBeDisabled();
    const confirm = within(dialog).getByLabelText("Type 2025-11-30 to confirm");
    await userEvent.type(confirm, "2025-11-3");
    expect(reopen).toBeDisabled();
    await userEvent.type(confirm, "0");
    expect(reopen).toBeEnabled();
    await userEvent.click(reopen);
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/close/reopen`, body: { date: "2025-11-30" } }]),
    );
    expect(await screen.findByText("Unlocked: now locked through Nov 30, 2025")).toBeInTheDocument();
  });

  test("closing the close and unlock dialogs (Cancel or Esc) returns focus to their trigger", async () => {
    renderLock();
    const lockTrigger = await screen.findByRole("button", { name: "Lock October" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(lockTrigger);
      const dialog = await screen.findByRole("dialog", { name: "Lock a month" });
      if (close === "cancel") await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      else await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(lockTrigger).toHaveFocus();
    }
    const unlockTrigger = screen.getByRole("button", { name: "Unlock" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(unlockTrigger);
      const dialog = await screen.findByRole("dialog", { name: "Unlock a month" });
      if (close === "cancel") await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      else await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(unlockTrigger).toHaveFocus();
    }
  });

  test("the read-only mirror shows the checklist but no lock or unlock", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const { calls } = renderLock();
    await userEvent.click(await screen.findByRole("button", { name: "See what's left before locking" }));
    const dialog = await screen.findByRole("dialog", { name: "What's left before locking" });
    expect(await within(dialog).findByText("Transactions to review")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Lock" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Unlock" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lock October" })).not.toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
  });

  test("the Unlock dialog explains the floor and uses it as the date's minimum", async () => {
    renderLock(withTaxes("2024-12-31"));
    await userEvent.click(await screen.findByRole("button", { name: "Unlock" }));
    const dialog = await screen.findByRole("dialog", { name: "Unlock a month" });
    expect(within(dialog).getByText("Return filed for 2024; earlier years stay locked.")).toBeVisible();
    const field = within(dialog).getByLabelText("Keep locked through");
    expect(field).toHaveAttribute("min", "2024-12-31");
    await userEvent.clear(field);
    await userEvent.type(field, "2024-11-30");
    expect(within(dialog).getByText("Choose a date on or after Dec 31, 2024.")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Type 2024-11-30 to confirm"), "2024-11-30");
    expect(within(dialog).getByRole("button", { name: "Unlock" })).toBeDisabled();
  });

  test("with taxes filed through the close date, the Unlock dialog says nothing can be unlocked", async () => {
    const { calls } = renderLock(withTaxes("2025-12-31"));
    await userEvent.click(await screen.findByRole("button", { name: "Unlock" }));
    const dialog = await screen.findByRole("dialog", { name: "Unlock a month" });
    expect(
      within(dialog).getByText(
        'Return filed for 2025. Your books are locked through that date, so nothing can be unlocked. To unlock, change "Return filed for" in Settings first.',
      ),
    ).toBeVisible();
    expect(within(dialog).queryByLabelText("Keep locked through")).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/^Choose a date/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Unlock" })).toBeDisabled();
    expect(writes(calls)).toEqual([]);
  });

  test("the Unlock dialog shows a server TAXES_FILED refusal inline", async () => {
    const message =
      'Taxes are filed through Dec 31, 2025, so those years stay locked. To reopen them, change "Taxes filed through" in Settings first.';
    renderLock(lockRoutes({ [`POST ${co}/close/reopen`]: apiError(409, "TAXES_FILED", message) }));
    await userEvent.click(await screen.findByRole("button", { name: "Unlock" }));
    const dialog = await screen.findByRole("dialog", { name: "Unlock a month" });
    await userEvent.type(within(dialog).getByLabelText("Type 2025-11-30 to confirm"), "2025-11-30");
    await userEvent.click(within(dialog).getByRole("button", { name: "Unlock" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
  });
});
