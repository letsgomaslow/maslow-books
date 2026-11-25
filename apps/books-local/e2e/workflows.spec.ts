import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

/** The fixture's whole range (the app's default period, last month, holds no fixture data). */
const ALL = "from=2025-01-01&to=2026-12-31";

const grid = (page: Page): Locator => page.getByRole("grid", { name: "Transactions" });
/** The grid's body rows (the header row is in `thead`). */
const bodyRows = (page: Page): Locator => grid(page).locator("tbody").getByRole("row");
const txRow = (page: Page, description: string): Locator => bodyRows(page).filter({ hasText: description });
const panel = (page: Page, title: string): Locator => page.getByRole("dialog", { name: title });

/** Transactions over the fixture's range (plus `query`), once the newest row, E9, has rendered. */
async function openTransactions(page: Page, query = ""): Promise<void> {
  await page.goto(`/transactions?${ALL}${query}`);
  await expect(txRow(page, "E9 Owner deposit")).toBeVisible();
}

/** Opens a transaction's side panel by clicking its description (the category cell has its own button). */
async function openEntry(page: Page, description: string): Promise<Locator> {
  await txRow(page, description).getByText(description, { exact: true }).click();
  const dialog = panel(page, description);
  await expect(dialog).toBeVisible();
  return dialog;
}

/** `1,192.50` / `-7.50` / `—` (a zero ledger cell) as bigint cents. */
function parseCents(text: string): bigint {
  const t = text.trim();
  if (t === "—") return 0n;
  const m = /^(-)?([\d,]+)\.(\d{2})$/.exec(t);
  if (!m) throw new Error(`not an amount: "${text}"`);
  const cents = BigInt((m[2] ?? "").replaceAll(",", "")) * 100n + BigInt(m[3] ?? "0");
  return m[1] ? -cents : cents;
}

/** A closed entry's panel: the closed-period note and a correction button, and no edit controls. */
async function expectReadOnlyEntry(dialog: Locator, closedThrough: string): Promise<void> {
  await expect(dialog.getByText(`This period is closed (books closed through ${closedThrough})`)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Post correcting entry" })).toBeVisible();
  await expect(dialog.getByRole("group", { name: "Splits" })).toHaveCount(0);
  await expect(dialog.getByRole("switch", { name: "Reviewed" })).toHaveCount(0);
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
}

test("1. inline categorize and save shows the new category with the Manual badge", async ({ page }) => {
  // Detect first, so E8 has an open "uncategorized" task that the save below must clear.
  await page.goto(`/cleanup-tasks?${ALL}`);
  await page.getByRole("button", { name: "Re-check now" }).click();
  await expect(page.getByRole("button", { name: "Fix E8 Unknown Merchant" })).toBeVisible();
  await openTransactions(page);
  const row = txRow(page, "E8 Unknown Merchant");
  await expect(row.getByText("Uncategorized", { exact: true }).first()).toBeVisible();

  await row.getByRole("button", { name: /^Change category for E8 Unknown Merchant/ }).click();
  await page.getByRole("combobox", { name: "Category for E8 Unknown Merchant" }).fill("Meals");
  await page.keyboard.press("Enter");
  await expect(page.getByText("1 pending")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page.getByText("1 pending")).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "Change category for E8 Unknown Merchant, currently Meals (Manual)" }),
  ).toBeVisible();
  await expect(row.getByText("Manual", { exact: true })).toBeVisible();

  // The fixed task no longer blocks February's close, with no Re-check.
  const dialog = await openCloseDialog(page, "2026-02-28");
  await expect(checklistItem(dialog, "Open cleanup tasks")).toHaveText("✓ Open cleanup tasks 0");
  await expect(checklistItem(dialog, "Uncategorized balance")).toHaveText("✓ Uncategorized balance 0");
});

test("2. a split into two categories posts a balanced three-line journal entry", async ({ page }) => {
  await openTransactions(page);
  const dialog = await openEntry(page, "E9 Owner deposit");
  const splits = dialog.getByRole("group", { name: "Splits" });
  await splits.getByRole("textbox", { name: "Amount, split 1" }).fill("200.00");
  await splits.getByRole("button", { name: "Add split" }).click();
  await splits.getByRole("combobox", { name: "Ledger account, split 2" }).fill("Sales Revenue");
  await page.keyboard.press("Enter");
  await expect(splits.getByRole("textbox", { name: "Amount, split 2" })).toHaveValue("50.00");
  await expect(splits.getByText("Remaining 0.00")).toBeVisible();
  await splits.getByRole("button", { name: "Save splits" }).click();
  await expect(splits.getByRole("button", { name: "Discard" })).toHaveCount(0);

  await dialog.getByRole("tab", { name: "Journal entry" }).click();
  const journal = dialog.getByRole("table").filter({ hasText: "Journal entry ·" });
  const lines = journal.locator("tbody").getByRole("row");
  await expect(lines).toHaveCount(3);
  await expect(lines.filter({ hasText: "Checking" })).toContainText("250.00");
  await expect(lines.filter({ hasText: "Owner Contributions" })).toContainText("200.00");
  await expect(lines.filter({ hasText: "Sales Revenue" })).toContainText("50.00");
  const total = journal.locator("tfoot").getByRole("row");
  await expect(total.getByRole("cell")).toHaveText(["250.00", "250.00", ""]);
});

test("3. bulk-selected rows marked reviewed leave the To review filter", async ({ page }) => {
  await openTransactions(page, "&review=unreviewed");
  await expect(page.getByRole("combobox", { name: "Review" })).toHaveValue("unreviewed");
  const rows = bodyRows(page);
  await expect(rows).toHaveCount(4);

  await page.getByRole("checkbox", { name: "Select E7 Transfer to Savings" }).check();
  await page.getByRole("checkbox", { name: "Select E6 Placeholder Software" }).check();
  await expect(page.getByText("2 selected")).toBeVisible();
  await page.getByRole("button", { name: "Mark reviewed" }).click();

  await expect(txRow(page, "E7 Transfer to Savings")).toHaveCount(0);
  await expect(txRow(page, "E6 Placeholder Software")).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await expect(txRow(page, "E9 Owner deposit")).toBeVisible();
  await expect(txRow(page, "E8 Unknown Merchant")).toBeVisible();
});

test("4. a closed 2025 entry is corrected from its cleanup task and shows as a Correction", async ({ page }) => {
  await openTransactions(page);
  const e4 = await openEntry(page, "E4 Mercury Credit payment");
  await expectReadOnlyEntry(e4, "Dec 31, 2025");
  await e4.getByRole("button", { name: "Close panel" }).click();

  await page
    .getByRole("navigation", { name: "Books" })
    .getByRole("link", { name: /^Cleanup tasks/ })
    .click();
  await page.getByRole("button", { name: "Re-check now" }).click();
  const fix = page.getByRole("button", { name: "Post correcting entry E4 Mercury Credit payment" });
  await fix.click();

  const dialog = page.getByRole("dialog", { name: "Post correcting entry" });
  await dialog.getByRole("combobox", { name: "Correct ledger for Credit Cards Payable" }).fill("Transfers Between");
  await page.keyboard.press("Enter");
  await dialog.getByRole("textbox", { name: "Note" }).fill("Card payment is a transfer, not a payable");
  await expect(dialog.getByText("Balanced", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await expect(fix).toHaveCount(0);
  await page.getByRole("tab", { name: /^Resolved/ }).click();
  await expect(
    page.getByRole("tabpanel").getByRole("row").filter({ hasText: "E4 Mercury Credit payment" }),
  ).toBeVisible();

  await page.getByRole("navigation", { name: "Books" }).getByRole("link", { name: "Journal entries" }).click();
  const journal = page.getByRole("table", { name: "Journal entries" });
  const correction = journal.getByRole("row").filter({ hasText: "Correction" });
  await expect(correction).toHaveCount(1);
  await expect(correction).toContainText("Transfers Between Accounts");
});

/** Settings → "Close books through…" for `date`; returns the dialog once its checklist has loaded. */
async function openCloseDialog(page: Page, date: string): Promise<Locator> {
  await page.getByRole("navigation", { name: "Books" }).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Close books through…" }).click();
  const dialog = page.getByRole("dialog", { name: "Close books" });
  await dialog.getByLabel("Close books through").fill(date);
  // Four blocking checks and "Accounts reconciled", which is shown but never blocks.
  await expect(dialog.getByRole("list", { name: "Close checklist" }).getByRole("listitem")).toHaveCount(5);
  return dialog;
}

const checklistItem = (dialog: Locator, label: string): Locator =>
  dialog.getByRole("list", { name: "Close checklist" }).getByRole("listitem").filter({ hasText: label });

test("5. a close blocked by a transaction to review succeeds once reviewed; filed taxes then floor a reopen", async ({
  page,
}) => {
  await openTransactions(page);
  let dialog = await openCloseDialog(page, "2026-01-31");
  await expect(checklistItem(dialog, "Transactions to review")).toHaveText(/^✗ Transactions to review 1/);
  for (const ok of ["Open cleanup tasks 0", "Uncategorized balance 0", "Transfer clearing balance 0"]) {
    await expect(checklistItem(dialog, ok.replace(/ 0$/, ""))).toHaveText(`✓ ${ok}`);
  }
  await expect(dialog.getByRole("button", { name: "Close books", exact: true })).toBeDisabled();

  await checklistItem(dialog, "Transactions to review").getByRole("link", { name: "Review transactions" }).click();
  await expect(bodyRows(page)).toHaveCount(1);
  const e6 = await openEntry(page, "E6 Placeholder Software");
  // A controlled switch: it turns on once the server has saved the review, so click rather than check().
  await e6.getByRole("switch", { name: "Reviewed" }).click();
  await expect(e6.getByRole("switch", { name: "Reviewed" })).toBeChecked();
  await e6.getByRole("button", { name: "Close panel" }).click();

  dialog = await openCloseDialog(page, "2026-01-31");
  await expect(checklistItem(dialog, "Transactions to review")).toHaveText(/^✓ Transactions to review 0/);
  await dialog.getByRole("button", { name: "Close books", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const company = page.getByRole("region", { name: "Company" });
  const closedThrough = company.getByRole("term").filter({ hasText: "Books closed through" }).locator("..");
  await expect(closedThrough.getByRole("definition")).toHaveText("Jan 31, 2026");

  // Mark 2025's taxes filed (the default is the last Dec 31 closed): Reopen then stops at that date.
  const taxes = company.getByRole("term").filter({ hasText: "Taxes filed through" }).locator("..");
  await expect(taxes.getByRole("definition")).toContainText("Not set");
  await taxes.getByRole("button", { name: "Change taxes filed through" }).click();
  const taxesDialog = page.getByRole("dialog", { name: "Taxes filed through" });
  await expect(taxesDialog.getByLabel("Taxes filed through")).toHaveValue("2025-12-31");
  await taxesDialog.getByRole("button", { name: "Save" }).click();
  await expect(taxesDialog).toHaveCount(0);
  await expect(taxes.getByRole("definition")).toContainText("Dec 31, 2025");
  await page.getByRole("button", { name: "Reopen period" }).click();
  const reopen = page.getByRole("dialog", { name: "Reopen period" });
  await expect(reopen.getByText("Taxes are filed through Dec 31, 2025; earlier years stay locked.")).toBeVisible();
  await expect(reopen.getByLabel("Keep books closed through")).toHaveAttribute("min", "2025-12-31");
  await reopen.getByRole("button", { name: "Cancel" }).click();

  // In-app navigation (no reload), so this also checks the client dropped its cached, editable E6.
  await page.getByRole("navigation", { name: "Books" }).getByRole("link", { name: "Transactions" }).click();
  await expectReadOnlyEntry(await openEntry(page, "E6 Placeholder Software"), "Jan 31, 2026");
});

/** The Reports nav entries; each page's heading is its nav label. */
const REPORTS = ["Balance sheet", "Profit & loss", "Cash flow", "General ledger", "Trial balance"];

test("6. every report opens, and a balance sheet drill ties out to the clicked cell", async ({ page }) => {
  await page.goto("/reports/balance-sheet?from=2026-01-01&to=2026-03-31");
  const nav = page.getByRole("navigation", { name: "Books" });
  for (const report of REPORTS) {
    await nav.getByRole("link", { name: report, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: report })).toBeVisible();
  }
  for (const statement of ["Profit & loss", "Cash flow", "Balance sheet"]) {
    await nav.getByRole("link", { name: statement, exact: true }).click();
    await expect(page.getByRole("table", { name: statement })).toBeVisible();
  }

  const cell = page
    .getByRole("table", { name: "Balance sheet" })
    .getByRole("button", { name: /^Checking, / })
    .last();
  const clicked = parseCents((await cell.textContent()) ?? "");
  expect(clicked).not.toBe(0n);
  await cell.click();
  const drawer = panel(page, "Checking");
  const lines = drawer.getByRole("grid", { name: "Lines" }).locator("tbody").getByRole("row");
  await expect(lines.first()).toBeVisible();
  // The last line's running balance (the grid's last column) ends at the clicked cell.
  const running = lines.last().getByRole("gridcell").last();
  await expect.poll(async () => parseCents((await running.textContent()) ?? "")).toBe(clicked);
  await expect(drawer.getByText(/^The lines end at/)).toHaveCount(0);
});

test("7. the Mercury mirror is read-only: banner shown, no save or review controls", async ({ page }) => {
  await openTransactions(page);
  await page
    .getByRole("combobox", { name: "Company" })
    .selectOption({ label: "Mercury mirror (Mercury mirror, read-only)" });
  await expect(page.getByRole("note")).toHaveText("Mercury mirror — read-only copy for comparison");
  await expect(txRow(page, "E9 Owner deposit")).toBeVisible();
  await expect(bodyRows(page)).toHaveCount(8);

  await expect(page.getByRole("checkbox", { name: /^Select/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Change category/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark reviewed" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);

  const dialog = await openEntry(page, "E9 Owner deposit");
  await expect(dialog.getByText("Money in", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("group", { name: "Splits" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Save splits" })).toHaveCount(0);
  await expect(dialog.getByRole("switch", { name: "Reviewed" })).toHaveCount(0);
});

/** Presses Tab until a Transactions grid row has focus (the page starts with nothing focused). */
async function tabToGrid(page: Page): Promise<void> {
  const focusedRow = bodyRows(page).and(page.locator(":focus"));
  for (let i = 0; i < 60; i++) {
    if ((await focusedRow.count()) > 0) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached a Transactions grid row");
}

test("8. keyboard only: Tab to the grid, ArrowDown, Enter opens the panel, Esc returns to the row", async ({
  page,
}) => {
  await openTransactions(page);
  await tabToGrid(page);
  await expect(txRow(page, "E9 Owner deposit")).toBeFocused();

  await page.keyboard.press("ArrowDown");
  const e8 = txRow(page, "E8 Unknown Merchant");
  await expect(e8).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = panel(page, "E8 Unknown Merchant");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(e8).toBeFocused();
});

test("9. create a business from the keyboard: Enter submits, Esc returns focus to the Businesses button", async ({
  page,
}) => {
  await page.goto("/");
  const businesses = page.getByRole("banner").getByRole("button", { name: "Businesses" });
  await businesses.click();
  await page.getByRole("menuitem", { name: "Create a business…" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a business" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(businesses).toBeFocused();

  await businesses.click();
  await page.getByRole("menuitem", { name: "Create a business…" }).click();
  await dialog.getByLabel("Business name").fill("Fictional Studio");
  await dialog.getByLabel("Business name").press("Enter");
  await expect(page).toHaveURL(/\/onboarding\/details$/);
  const company = page.getByRole("banner").getByRole("combobox", { name: "Company" });
  await expect(company.locator("option:checked")).toHaveText(/^Fictional Studio/);
});

test("10. open the demo business: built offline, in demo mode, with real books behind the exit", async ({ page }) => {
  await page.goto("/");
  const banner = page.getByRole("banner");
  await banner.getByRole("button", { name: "Businesses" }).click();
  await page.getByRole("menuitem", { name: "Open the demo business" }).click();
  await expect(page.getByText("Demo business — sample data, not real books")).toBeVisible({ timeout: 60_000 });
  await expect(banner.getByText("Riverbend Studio (Demo)", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();

  // The last statement month waits for review; the receipts inbox holds the two unmatched receipts.
  await page.goto("/transactions?review=unreviewed&from=2000-01-01&to=2099-12-31");
  await expect(bodyRows(page).first()).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Books" }).getByText("2 to match")).toBeVisible();

  await page.getByRole("button", { name: "Exit demo mode" }).click();
  await expect(page.getByText("Demo business — sample data, not real books")).toHaveCount(0);
  await expect(banner.getByRole("combobox", { name: "Company" }).locator("option:checked")).toHaveText(
    /^Working books/,
  );
});
