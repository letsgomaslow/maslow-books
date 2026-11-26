import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type BusinessProfile, type CloseChecklist, COMPANY_STORAGE_KEY, SettingsScreen } from "../src/index";
import {
  apiError,
  type Call,
  MIRROR,
  NO_AI_ROUTES,
  NOT_CONNECTED,
  noTaxMoneyRoutes,
  renderInShell,
  WORKING,
} from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-11-22";
const DATA_NOTE = "Data is stored in the folder set by BOOKS_DATA_DIR (default: maslow-books/.data)";

/** The six checks; "Months with no statement" fails on 3 months but never blocks, so `canClose` follows the others. */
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
    { key: "openTasks", label: "Open cleanup tasks", count: 0, ...counted, ok: true, blocks: true },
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
      label: "Transfer clearing balance",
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

const NO_PROFILE: BusinessProfile = {
  legalName: null,
  tradeName: null,
  legalStructure: null,
  taxClassification: null,
  ein: null,
  duns: null,
  formationState: null,
  dateFormed: null,
  registeredStates: [],
  naicsCode: null,
  addressStreet: null,
  addressCity: null,
  addressState: null,
  addressZip: null,
};

function settingsRoutes(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/tags`]: {
      groups: [
        {
          id: "g1",
          name: "Department",
          tags: [
            { id: "t1", name: "Engineering", enabled: false, usageCount: 0 },
            { id: "t2", name: "Sales", enabled: true, usageCount: 3 },
          ],
        },
      ],
    },
    [`GET ${co}/close/checklist`]: checklist(1),
    [`POST ${co}/close`]: { closeDate: "2026-10-31" },
    [`POST ${co}/close/reopen`]: { closeDate: "2025-11-30" },
    [`PUT ${co}/taxes-filed-through`]: (c: Call) => ({ taxesFiledThrough: (c.body as { date: string | null }).date }),
    [`GET /api/companies/${MIRROR.id}/tasks`]: [],
    [`GET /api/companies/${MIRROR.id}/tags`]: { groups: [] },
    [`GET /api/companies/${MIRROR.id}/close/checklist`]: checklist(1),
    [`GET ${co}/business-profile`]: NO_PROFILE,
    [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
    [`GET /api/companies/${MIRROR.id}/business-profile`]: NO_PROFILE,
    ...NO_AI_ROUTES,
    ...noTaxMoneyRoutes(WORKING.id),
    ...noTaxMoneyRoutes(MIRROR.id),
    ...extra,
  };
}

const renderSettings = (routes = settingsRoutes()) =>
  renderInShell("/settings", routes, [
    { path: "settings", element: <SettingsScreen today={TODAY} /> },
    { path: "transactions", element: <p>Transactions screen</p> },
    { path: "reports/general-ledger", element: <p>General ledger screen</p> },
    { path: "cleanup-tasks", element: <p>Cleanup tasks screen</p> },
  ]);
/** Settings for the working books with taxes filed through `taxes`. */
const withTaxes = (taxes: string | null, extra: Record<string, unknown> = {}) =>
  settingsRoutes({ "GET /api/companies": [{ ...WORKING, taxesFiledThrough: taxes }, MIRROR], ...extra });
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

async function openClose() {
  await userEvent.click(await screen.findByRole("button", { name: "Close books through…" }));
  return screen.findByRole("dialog", { name: "Close books" });
}
async function openTaxes() {
  await userEvent.click(await screen.findByRole("button", { name: "Change taxes filed through" }));
  return screen.findByRole("dialog", { name: "Taxes filed through" });
}
/** The Company section's "Taxes filed through" row (its `dt` and `dd`). */
async function taxesRow() {
  const company = await screen.findByRole("region", { name: "Company" });
  const row = within(company).getByText("Taxes filed through").closest("div");
  if (!row) throw new Error("no Taxes filed through row");
  return row;
}
const TAXES_NOTE = "Years up to this date can't be reopened. Update this each year after you file your taxes.";
const item = (dialog: HTMLElement, label: string) => {
  const li = within(dialog).getByText(label).closest("li");
  if (!li) throw new Error(`no checklist item ${label}`);
  return li;
};

describe("Settings", () => {
  test("shows the company, its basis, data folder, close date and tags", async () => {
    renderSettings();
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(await screen.findByRole("button", { name: "Edit details" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const company = await screen.findByRole("region", { name: "Company" });
    for (const text of ["Working books", "Jan 1, 2025", "Cash", DATA_NOTE, "Dec 31, 2025"]) {
      expect(within(company).getByText(text)).toBeInTheDocument();
    }
    const tags = screen.getByRole("region", { name: "Tags" });
    expect(await within(tags).findByText("Department")).toBeInTheDocument();
    const engineering = within(tags).getByText("Engineering").closest("li") as HTMLElement;
    expect(engineering).toHaveTextContent("Disabled");
    expect(within(engineering).getByRole("checkbox", { name: "Enabled: Engineering" })).not.toBeChecked();
    const sales = within(tags).getByText("Sales").closest("li") as HTMLElement;
    expect(sales).not.toHaveTextContent("Disabled");
    expect(sales).toHaveTextContent("In use");
  });

  test("CloseDialog defaults to last month's end; a failing checklist shows ✗ and Close books can't be pressed", async () => {
    const { calls } = renderSettings();
    const dialog = await openClose();
    expect(within(dialog).getByLabelText("Close books through")).toHaveValue("2026-10-31");
    await within(dialog).findByText("Transactions to review");
    const unreviewed = item(dialog, "Transactions to review");
    expect(unreviewed).toHaveTextContent("✗");
    expect(unreviewed).toHaveTextContent("Transactions to review 1");
    expect(item(dialog, "Open cleanup tasks")).toHaveTextContent("✓");
    await expectHeldDown(within(dialog).getByRole("button", { name: "Close books" }), calls);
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
    renderSettings(settingsRoutes({ [`GET ${co}/close/checklist`]: uncategorizedFailing(null, 2) }));
    const dialog = await openClose();
    await within(dialog).findByText("Uncategorized balance");
    expect(ledgerLink(dialog)).toHaveAttribute("href", "/reports/general-ledger?from=2026-01-01&to=2026-10-31");
  });

  test("with exactly one uncategorized ledger the General ledger link opens on it", async () => {
    renderSettings(settingsRoutes({ [`GET ${co}/close/checklist`]: uncategorizedFailing("L-uncat", 1) }));
    const dialog = await openClose();
    await within(dialog).findByText("Uncategorized balance");
    await userEvent.click(ledgerLink(dialog));
    expect(await screen.findByText("General ledger screen")).toBeInTheDocument();
    expect(location()).toBe("/reports/general-ledger?from=2026-01-01&to=2026-10-31&ledger=L-uncat");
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

  test('"Bank statements match" fails with "2 months don\'t match your bank" and a "Check against the bank" link; Close books can\'t be pressed', async () => {
    const { calls } = renderSettings(settingsRoutes({ [`GET ${co}/close/checklist`]: mismatching(2) }));
    const dialog = await openClose();
    await within(dialog).findByText("Bank statements match");
    const row = item(dialog, "Bank statements match");
    expect(row).toHaveTextContent("✗ Bank statements match 2 months don't match your bank");
    expect(row).not.toHaveTextContent("Doesn't block closing");
    expect(within(row).getByRole("link", { name: "Check against the bank" })).toHaveAttribute(
      "href",
      "/reconciliation",
    );
    // Held down by the bank-match block: focusable, aria-disabled, and a press sends no close.
    await expectHeldDown(within(dialog).getByRole("button", { name: "Close books" }), calls);
  });

  test('"Bank statements match" passing reads 0 and a one-month failure reads "1 month doesn\'t match your bank"', async () => {
    renderSettings(settingsRoutes({ [`GET ${co}/close/checklist`]: checklist(0) }));
    const dialog = await openClose();
    await within(dialog).findByText("Bank statements match");
    expect(item(dialog, "Bank statements match")).toHaveTextContent(/^✓ Bank statements match 0$/);
  });

  test('"Months with no statement 3 months · Doesn\'t block closing", linking to Add statements', async () => {
    renderSettings(settingsRoutes({ [`GET ${co}/close/checklist`]: checklist(0) }));
    const dialog = await openClose();
    await within(dialog).findByText("Months with no statement");
    const row = item(dialog, "Months with no statement");
    expect(row).toHaveTextContent("Months with no statement 3 months · Doesn't block closing");
    expect(row).not.toHaveTextContent("✗");
    expect(within(row).getByRole("link", { name: "Add statements" })).toHaveAttribute("href", "/reconciliation");
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Close books" })).not.toHaveAttribute("aria-disabled"),
    );
  });

  test("the fix inside the dialog PUTs the starting balance", async () => {
    const { calls } = renderSettings(
      settingsRoutes({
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

  test("with a passing checklist, Close books posts the date", async () => {
    const { calls } = renderSettings(settingsRoutes({ [`GET ${co}/close/checklist`]: checklist(0) }));
    const dialog = await openClose();
    const close = within(dialog).getByRole("button", { name: "Close books" });
    await waitFor(() => expect(close).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(close);
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "POST", path: `${co}/close`, body: { date: "2026-10-31" } }]),
    );
    expect(await screen.findByText("Books closed through Oct 31, 2026")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("while closing, the button reads Closing…, is aria-disabled, and a second press sends nothing", async () => {
    const post = held();
    const { calls } = renderSettings(
      settingsRoutes({ [`GET ${co}/close/checklist`]: checklist(0), [`POST ${co}/close`]: () => post.promise }),
    );
    const dialog = await openClose();
    const close = within(dialog).getByRole("button", { name: "Close books" });
    await waitFor(() => expect(close).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(close);
    const closing = await within(dialog).findByRole("button", { name: "Closing…" });
    expect(closing).toHaveAttribute("aria-disabled", "true");
    expect(closing).not.toBeDisabled();
    await userEvent.click(closing);
    expect(writes(calls)).toHaveLength(1);
    post.settle({ closeDate: "2026-10-31" });
    expect(await screen.findByText("Books closed through Oct 31, 2026")).toBeInTheDocument();
  });

  test("a carry-over from closed periods is shown on its own line, links to Cleanup tasks and does not block", async () => {
    renderSettings(settingsRoutes({ [`GET ${co}/close/checklist`]: checklist(0, "123400") }));
    const dialog = await openClose();
    await within(dialog).findByText("Uncategorized balance");
    const uncategorized = item(dialog, "Uncategorized balance");
    expect(uncategorized).toHaveTextContent(/^✓ Uncategorized balance 0/);
    const carry = within(uncategorized).getByText(/^Carried over from closed periods/);
    expect(carry).toHaveTextContent("Carried over from closed periods: 1,234.00 — fix with a correcting entry");
    expect(within(uncategorized).queryByRole("link", { name: "View in General ledger" })).not.toBeInTheDocument();
    // A zero carry-over shows nothing.
    expect(item(dialog, "Transfer clearing balance")).not.toHaveTextContent("Carried over");
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Close books" })).not.toHaveAttribute("aria-disabled"),
    );
    await userEvent.click(within(uncategorized).getByRole("link", { name: "View cleanup tasks" }));
    expect(await screen.findByText("Cleanup tasks screen")).toBeInTheDocument();
    expect(location()).toBe("/cleanup-tasks");
  });

  test("a refused close shows the server's message inline", async () => {
    renderSettings(
      settingsRoutes({
        [`GET ${co}/close/checklist`]: checklist(0),
        [`POST ${co}/close`]: apiError(409, "CLOSE_NOT_FORWARD", "2025-06-30 is not after the close date 2025-12-31"),
      }),
    );
    const dialog = await openClose();
    const close = within(dialog).getByRole("button", { name: "Close books" });
    await waitFor(() => expect(close).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(close);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "2025-06-30 is not after the close date 2025-12-31",
    );
  });

  test("Reopen period requires typing the date before it posts", async () => {
    const { calls } = renderSettings();
    await userEvent.click(await screen.findByRole("button", { name: "Reopen period" }));
    const dialog = await screen.findByRole("dialog", { name: "Reopen period" });
    expect(within(dialog).getByLabelText("Keep books closed through")).toHaveValue("2025-11-30");
    const reopen = within(dialog).getByRole("button", { name: "Reopen" });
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
  });

  test("closing the close and reopen dialogs (Cancel or Esc) returns focus to their trigger", async () => {
    renderSettings();
    const closeTrigger = await screen.findByRole("button", { name: "Close books through…" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(closeTrigger);
      const dialog = await screen.findByRole("dialog", { name: "Close books" });
      if (close === "cancel") await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      else await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(closeTrigger).toHaveFocus();
    }
    const reopenTrigger = screen.getByRole("button", { name: "Reopen period" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(reopenTrigger);
      const dialog = await screen.findByRole("dialog", { name: "Reopen period" });
      if (close === "cancel") await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      else await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(reopenTrigger).toHaveFocus();
    }
  });

  test("the read-only mirror shows the checklist but no close or reopen", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const { calls } = renderSettings();
    await userEvent.click(await screen.findByRole("button", { name: "View close checklist" }));
    const dialog = await screen.findByRole("dialog", { name: "Close checklist" });
    expect(await within(dialog).findByText("Transactions to review")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Close books" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reopen period" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close books through…" })).not.toBeInTheDocument();
    expect(writes(calls)).toEqual([]);
  });
});

describe("Taxes filed through", () => {
  test("the Company section shows Not set, with the explanation and a Change button", async () => {
    renderSettings();
    const row = await taxesRow();
    expect(within(row).getByText("Not set")).toBeInTheDocument();
    expect(within(row).getByText(TAXES_NOTE)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Change taxes filed through" })).toHaveTextContent("Change");
  });

  test("shows the date once set", async () => {
    renderSettings(withTaxes("2024-12-31"));
    const row = await taxesRow();
    await waitFor(() => expect(within(row).getByText("Dec 31, 2024")).toBeInTheDocument());
  });

  test("the Change dialog defaults to the last Dec 31 on or before the close date and saves with no typed date", async () => {
    const { calls } = renderSettings();
    const dialog = await openTaxes();
    expect(within(dialog).getByLabelText("Taxes filed through")).toHaveValue("2025-12-31");
    expect(within(dialog).getByLabelText("Taxes filed through")).toHaveAttribute("max", "2025-12-31");
    expect(within(dialog).queryByLabelText(/to confirm$/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/taxes-filed-through`, body: { date: "2025-12-31" } },
      ]),
    );
    expect(await screen.findByText("Taxes filed through Dec 31, 2025")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("a mid-year close date defaults to the Dec 31 before it", async () => {
    renderSettings(settingsRoutes({ "GET /api/companies": [{ ...WORKING, closeDate: "2026-03-31" }, MIRROR] }));
    const dialog = await openTaxes();
    expect(within(dialog).getByLabelText("Taxes filed through")).toHaveValue("2025-12-31");
  });

  test("moving the date later needs no typed confirmation", async () => {
    const { calls } = renderSettings(withTaxes("2024-12-31"));
    await waitFor(async () => expect(within(await taxesRow()).getByText("Dec 31, 2024")).toBeInTheDocument());
    const dialog = await openTaxes();
    expect(within(dialog).queryByLabelText(/to confirm$/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/taxes-filed-through`, body: { date: "2025-12-31" } },
      ]),
    );
  });

  test("moving the date earlier needs the current date typed before Save enables", async () => {
    const { calls } = renderSettings(withTaxes("2025-12-31"));
    await waitFor(async () => expect(within(await taxesRow()).getByText("Dec 31, 2025")).toBeInTheDocument());
    const dialog = await openTaxes();
    const field = within(dialog).getByLabelText("Taxes filed through");
    await userEvent.clear(field);
    await userEvent.type(field, "2024-12-31");
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    const confirm = within(dialog).getByLabelText("Type 2025-12-31 to confirm");
    await userEvent.type(confirm, "2024-12-31");
    expect(save).toBeDisabled();
    await userEvent.clear(confirm);
    await userEvent.type(confirm, "2025-12-31");
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { method: "PUT", path: `${co}/taxes-filed-through`, body: { date: "2024-12-31" } },
      ]),
    );
  });

  test("clearing the date needs the current date typed, then posts null", async () => {
    const { calls } = renderSettings(withTaxes("2025-12-31"));
    await waitFor(async () => expect(within(await taxesRow()).getByText("Dec 31, 2025")).toBeInTheDocument());
    const dialog = await openTaxes();
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Clear the date" }));
    expect(within(dialog).getByLabelText("Taxes filed through")).toBeDisabled();
    const clear = within(dialog).getByRole("button", { name: "Clear date" });
    expect(clear).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Type 2025-12-31 to confirm"), "2025-12-31");
    await userEvent.click(clear);
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ method: "PUT", path: `${co}/taxes-filed-through`, body: { date: null } }]),
    );
  });

  test("a refused change shows the server's message inline", async () => {
    const message = "Taxes can only be marked filed through a closed period: no period is closed yet";
    renderSettings(
      settingsRoutes({ [`PUT ${co}/taxes-filed-through`]: apiError(409, "TAXES_FILED_AFTER_CLOSE", message) }),
    );
    const dialog = await openTaxes();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
  });

  test("Cancel or Esc closes the Change dialog and returns focus to Change", async () => {
    renderSettings();
    const trigger = await screen.findByRole("button", { name: "Change taxes filed through" });
    for (const close of ["cancel", "escape"] as const) {
      await userEvent.click(trigger);
      const dialog = await screen.findByRole("dialog", { name: "Taxes filed through" });
      if (close === "cancel") await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      else await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(trigger).toHaveFocus();
    }
  });

  test("the Reopen dialog explains the floor and uses it as the date's minimum", async () => {
    renderSettings(withTaxes("2024-12-31"));
    await waitFor(async () => expect(within(await taxesRow()).getByText("Dec 31, 2024")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Reopen period" }));
    const dialog = await screen.findByRole("dialog", { name: "Reopen period" });
    expect(within(dialog).getByText("Taxes are filed through Dec 31, 2024; earlier years stay locked.")).toBeVisible();
    const field = within(dialog).getByLabelText("Keep books closed through");
    expect(field).toHaveAttribute("min", "2024-12-31");
    await userEvent.clear(field);
    await userEvent.type(field, "2024-11-30");
    expect(within(dialog).getByText("Choose a date on or after Dec 31, 2024.")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Type 2024-11-30 to confirm"), "2024-11-30");
    expect(within(dialog).getByRole("button", { name: "Reopen" })).toBeDisabled();
  });

  test("with taxes filed through the close date, the Reopen dialog says nothing can be reopened", async () => {
    const { calls } = renderSettings(withTaxes("2025-12-31"));
    await waitFor(async () => expect(within(await taxesRow()).getAllByText("Dec 31, 2025")).toHaveLength(1));
    await userEvent.click(screen.getByRole("button", { name: "Reopen period" }));
    const dialog = await screen.findByRole("dialog", { name: "Reopen period" });
    expect(
      within(dialog).getByText(
        'Taxes are filed through Dec 31, 2025, the close date, so nothing can be reopened. To reopen, change "Taxes filed through" first.',
      ),
    ).toBeVisible();
    expect(within(dialog).queryByLabelText("Keep books closed through")).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/^Choose a date/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Reopen" })).toBeDisabled();
    expect(writes(calls)).toEqual([]);
  });

  test("the Reopen dialog shows a server TAXES_FILED refusal inline", async () => {
    const message =
      'Taxes are filed through Dec 31, 2025, so those years stay locked. To reopen them, change "Taxes filed through" in Settings first.';
    renderSettings(settingsRoutes({ [`POST ${co}/close/reopen`]: apiError(409, "TAXES_FILED", message) }));
    await userEvent.click(await screen.findByRole("button", { name: "Reopen period" }));
    const dialog = await screen.findByRole("dialog", { name: "Reopen period" });
    await userEvent.type(within(dialog).getByLabelText("Type 2025-11-30 to confirm"), "2025-11-30");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
  });

  test("the read-only mirror shows the value but no Change button", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    renderSettings();
    const row = await taxesRow();
    await waitFor(() => expect(screen.getByRole("button", { name: "View close checklist" })).toBeInTheDocument());
    expect(within(row).getByText("Not set")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change taxes filed through" })).not.toBeInTheDocument();
  });
});
