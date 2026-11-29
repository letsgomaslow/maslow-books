import type { Locator, Page } from "@playwright/test";
import { renderCsv } from "../../../packages/books-core/src/synth/csv.ts";
import { expect, test } from "./fixtures.ts";
import {
  accountantLink,
  mainNav,
  openArea,
  openPage,
  openQuestion,
  openReport,
  postImport,
  uploadStatement,
} from "./setup.ts";
import type { UploadFile } from "./synth-files.ts";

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
  await expect(
    dialog.getByText(`Locked through ${closedThrough}. Transactions on or before this date can't change.`),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Fix in a later month" })).toBeVisible();
  await expect(dialog.getByRole("group", { name: "Splits" })).toHaveCount(0);
  await expect(dialog.getByRole("switch", { name: "Reviewed" })).toHaveCount(0);
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
}

test("1. inline categorize and save shows the new category with the Manual badge", async ({ page }) => {
  // E8 waits in Uncategorized (it is also under Home's "Needs a category"); the grid's pick moves it out.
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

  // Nothing is left in Uncategorized to block locking February.
  const dialog = await openCloseDialog(page, "2026-02-28");
  await expect(checklistItem(dialog, "Things to fix")).toHaveText("✓ Things to fix 0");
  await expect(checklistItem(dialog, "Uncategorized balance")).toHaveText("✓ Uncategorized balance 0");
});

test("2. a split into two categories posts a balanced three-line journal entry", async ({ page }) => {
  await openTransactions(page);
  const dialog = await openEntry(page, "E9 Owner deposit");
  const splits = dialog.getByRole("group", { name: "Splits" });
  await splits.getByRole("textbox", { name: "Amount, split 1" }).fill("200.00");
  await splits.getByRole("button", { name: "Add split" }).click();
  await splits.getByRole("combobox", { name: "Category, split 2" }).fill("Sales Revenue");
  await page.keyboard.press("Enter");
  await expect(splits.getByRole("textbox", { name: "Amount, split 2" })).toHaveValue("50.00");
  await expect(splits.getByText("Remaining 0.00")).toBeVisible();
  await splits.getByRole("button", { name: "Save splits" }).click();
  await expect(splits.getByRole("button", { name: "Discard" })).toHaveCount(0);

  await dialog.getByText("Accounting view").click();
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
  // Not E9: its earlier pick (method `ai`) was approved at start-up by Wave 1's one-time backfill.
  await page.goto(`/transactions?${ALL}&review=unreviewed`);
  await expect(txRow(page, "E8 Unknown Merchant")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Review" })).toHaveValue("unreviewed");
  const rows = bodyRows(page);
  await expect(rows).toHaveCount(3);

  await page.getByRole("checkbox", { name: "Select E7 Transfer to Savings" }).check();
  await page.getByRole("checkbox", { name: "Select E6 Placeholder Software" }).check();
  await expect(page.getByText("2 selected")).toBeVisible();
  await page.getByRole("button", { name: "Mark reviewed" }).click();

  await expect(txRow(page, "E7 Transfer to Savings")).toHaveCount(0);
  await expect(txRow(page, "E6 Placeholder Software")).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  await expect(txRow(page, "E8 Unknown Merchant")).toBeVisible();
});

test("4. a closed 2025 entry is corrected from its cleanup task and shows as a Correction", async ({ page }) => {
  await openTransactions(page);
  const e4 = await openEntry(page, "E4 Mercury Credit payment");
  await expectReadOnlyEntry(e4, "Dec 31, 2025");
  await e4.getByRole("button", { name: "Close panel" }).click();

  // No Mercury here, so no Sync: the lock checklist checks for things to fix (as Sync and every write do).
  const close = await openCloseDialog(page, "2026-01-31");
  await close.getByRole("button", { name: "Cancel" }).click();
  await openQuestion(page, "To fix");
  const fix = page.getByRole("button", { name: "Fix in a later month E4 Mercury Credit payment" });
  await fix.click();

  const dialog = page.getByRole("dialog", { name: "Fix in a later month" });
  // The plain form: one Move row for E4's one category line (the debit/credit editor stays in Accounting view).
  await dialog.getByRole("combobox", { name: "Move $300.00 from Credit Cards Payable to" }).fill("Transfers Between");
  await page.keyboard.press("Enter");
  await dialog.getByRole("textbox", { name: "Note" }).fill("Card payment is a transfer, not a payable");
  const add = dialog.getByRole("button", { name: "Add the fix" });
  await expect(add).toBeEnabled();
  await add.click();
  await expect(dialog).toHaveCount(0);

  await expect(fix).toHaveCount(0);
  await page.getByRole("tab", { name: /^Resolved/ }).click();
  await expect(
    page.getByRole("tabpanel").getByRole("row").filter({ hasText: "E4 Mercury Credit payment" }),
  ).toBeVisible();

  await accountantLink(page, "Journal entries");
  // The fold link keeps the period Transactions opened on (last month); the fix is posted today, in this year.
  await page.getByRole("main").getByRole("button", { name: "This year", exact: true }).click();
  const journal = page.getByRole("table", { name: "Journal entries" });
  const correction = journal.getByRole("row").filter({ hasText: "Correction" });
  await expect(correction).toHaveCount(1);
  await expect(correction).toContainText("Transfers Between Accounts");
});

/** Questions › Wrap up → "Lock [Month]" (named for the month it offers) for `date`; returns the dialog once its checklist has loaded. */
async function openCloseDialog(page: Page, date: string): Promise<Locator> {
  await openQuestion(page, "Wrap up a month");
  await page.getByRole("button", { name: /^Lock [A-Z][a-z]+( \d{4})?$/ }).click();
  const dialog = page.getByRole("dialog", { name: "Lock a month" });
  await dialog.getByLabel("Lock through").fill(date);
  // Five blocking checks and "Months with no statement", which is shown but never blocks.
  await expect(dialog.getByRole("list", { name: "Before locking" }).getByRole("listitem")).toHaveCount(6);
  return dialog;
}

const checklistItem = (dialog: Locator, label: string): Locator =>
  dialog.getByRole("list", { name: "Before locking" }).getByRole("listitem").filter({ hasText: label });

test("5. a close blocked by a transaction to review succeeds once reviewed; filed taxes then floor a reopen", async ({
  page,
}) => {
  await openTransactions(page);
  let dialog = await openCloseDialog(page, "2026-01-31");
  await expect(checklistItem(dialog, "Transactions to review")).toHaveText(/^✗ Transactions to review 1/);
  for (const ok of ["Things to fix 0", "Uncategorized balance 0", "Transfers that don't match up 0"]) {
    await expect(checklistItem(dialog, ok.replace(/ 0$/, ""))).toHaveText(`✓ ${ok}`);
  }
  await expect(dialog.getByRole("button", { name: "Lock", exact: true })).toBeDisabled();

  await checklistItem(dialog, "Transactions to review").getByRole("link", { name: "Review transactions" }).click();
  await expect(bodyRows(page)).toHaveCount(1);
  const e6 = await openEntry(page, "E6 Placeholder Software");
  // A controlled switch: it turns on once the server has saved the review, so click rather than check().
  await e6.getByRole("switch", { name: "Reviewed" }).click();
  await expect(e6.getByRole("switch", { name: "Reviewed" })).toBeChecked();
  await e6.getByRole("button", { name: "Close panel" }).click();

  dialog = await openCloseDialog(page, "2026-01-31");
  await expect(checklistItem(dialog, "Transactions to review")).toHaveText(/^✓ Transactions to review 0/);
  await dialog.getByRole("button", { name: "Lock", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await openArea(page, "Settings");
  const business = page.getByRole("region", { name: "Your business" });
  const closedThrough = business.getByRole("term").filter({ hasText: "Books locked through" }).locator("..");
  await expect(closedThrough.getByRole("definition")).toHaveText("Jan 31, 2026");

  // Mark 2025's taxes filed (the default is the last Dec 31 closed): Reopen then stops at that date.
  const taxes = page
    .getByRole("region", { name: "Taxes" })
    .getByRole("term")
    .filter({ hasText: "Return filed for" })
    .locator("..");
  await expect(taxes.getByRole("definition")).toContainText("Not set");
  await taxes.getByRole("button", { name: "Change return filed for" }).click();
  const taxesDialog = page.getByRole("dialog", { name: "Return filed" });
  await expect(taxesDialog.getByLabel("Return filed through")).toHaveValue("2025-12-31");
  await taxesDialog.getByRole("button", { name: "Save" }).click();
  await expect(taxesDialog).toHaveCount(0);
  await expect(taxes.getByRole("definition")).toContainText("2025");
  await openQuestion(page, "Wrap up a month");
  await page.getByRole("button", { name: "Unlock", exact: true }).click();
  const reopen = page.getByRole("dialog", { name: "Unlock a month" });
  await expect(reopen.getByText("Return filed for 2025; earlier years stay locked.")).toBeVisible();
  await expect(reopen.getByLabel("Keep locked through")).toHaveAttribute("min", "2025-12-31");
  await reopen.getByRole("button", { name: "Cancel" }).click();

  // In-app navigation (no reload), so this also checks the client dropped its cached, editable E6. Money's Overview
  // opens on last month, which the pills keep: January, E6's month, is picked on the page's own period picker.
  await openPage(page, "Money", "Transactions");
  await page.getByRole("main").getByRole("button", { name: "Jan 2026" }).click();
  await expectReadOnlyEntry(await openEntry(page, "E6 Placeholder Software"), "Jan 31, 2026");
});

/**
 * Money's three reports: the page leads with the plain name, the accounting name under it (spec §9), and the table
 * keeps the accounting name. Then the accountant's two; each page's heading is its name.
 */
const REPORTS = [
  { term: "Profit & loss", name: "What you earned and spent" },
  { term: "Balance sheet", name: "What you own and owe" },
  { term: "Cash flow", name: "Where cash came from and went" },
] as const;
const ACCOUNTANT_REPORTS = ["General ledger", "Trial balance"];
const PERIOD = "from=2026-01-01&to=2026-03-31";

test("6. every report opens, and a balance sheet drill ties out to the clicked cell", async ({ page }) => {
  await page.goto(`/reports/balance-sheet?${PERIOD}`);
  // Overview's report links keep the period (R16), and so does the report switch on each report.
  await openReport(page, "Profit & loss");
  for (const report of REPORTS) {
    await page.getByRole("navigation", { name: "Reports" }).getByRole("link", { name: report.name }).click();
    const heading = page.getByRole("heading", { level: 1, name: report.name });
    await expect(heading).toBeVisible();
    await expect(page.getByRole("main").locator(".mb-page-header .mb-term")).toHaveText(report.term);
    await expect(page.getByRole("table", { name: report.term })).toBeVisible();
    expect(new URL(page.url()).search).toBe(`?${PERIOD}`);
  }
  for (const statement of ["Profit & loss", "Cash flow", "Balance sheet"] as const) {
    await openReport(page, statement);
    await expect(page.getByRole("table", { name: statement })).toBeVisible();
  }
  // The period reached the balance sheet through the tab and Overview's link, so the drill covers it.
  expect(new URL(page.url()).search).toBe(`?${PERIOD}`);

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
  await drawer.getByRole("button", { name: "Close panel" }).click();

  for (const report of ACCOUNTANT_REPORTS) {
    await accountantLink(page, report);
    await expect(page.getByRole("heading", { level: 1, name: report })).toBeVisible();
  }
});

test("7. the Mercury mirror isn't offered in the business picker, and its writes are refused", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("banner").getByText("Working books", { exact: true })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("combobox", { name: "Business" })).toHaveCount(0);

  const companies = (await (await page.request.get("/api/companies")).json()) as { id: string; kind: string }[];
  const mirror = companies.find((c) => c.kind === "mirror");
  if (!mirror) throw new Error("no mirror company");
  const accounts = (await (await page.request.get(`/api/companies/${mirror.id}/source-accounts`)).json()) as {
    id: string;
  }[];
  const first = accounts[0];
  if (!first) throw new Error("the mirror has no source accounts");
  // The account must exist: an unknown id answers 404 before the read-only check.
  const res = await page.request.put(`/api/companies/${mirror.id}/source-accounts/${first.id}`, {
    data: { name: "x" },
  });
  expect(res.status()).toBe(409);
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe("READ_ONLY_COMPANY");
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
  const company = page.getByRole("banner").getByRole("combobox", { name: "Business" });
  await expect(company.locator("option:checked")).toHaveText(/^Fictional Studio/);
});

test("10. open the demo business: built offline, in demo mode, with real books behind the exit", async ({ page }) => {
  await page.goto("/");
  const banner = page.getByRole("banner");
  await banner.getByRole("button", { name: "Businesses" }).click();
  await page.getByRole("menuitem", { name: "Open the demo business" }).click();
  await expect(page.getByText("Demo business — sample data, not real books")).toBeVisible({ timeout: 60_000 });
  await expect(banner.getByText("Riverbend Studio (Demo)", { exact: true })).toBeVisible();
  // Home's h1 is its letter: the page is known by its title.
  await expect(page).toHaveTitle(/^Home · /);

  // The last statement month waits for review; the receipts inbox holds the two unmatched receipts.
  await page.goto("/transactions?review=unreviewed&from=2000-01-01&to=2099-12-31");
  await expect(bodyRows(page).first()).toBeVisible();
  await expect(mainNav(page).getByRole("link", { name: /^Questions, \d+ waiting$/ })).toBeVisible();
  await openArea(page, "Questions");
  await expect(page.getByRole("region", { name: "Receipts to match" })).toContainText("2 to match");

  await page.getByRole("button", { name: "Exit demo mode" }).click();
  await expect(page.getByText("Demo business — sample data, not real books")).toHaveCount(0);
  await expect(banner.getByRole("combobox", { name: "Business" }).locator("option:checked")).toHaveText(
    /^Working books/,
  );
});

/** The fixture's checking account (Mercury's name for it, as the pickers list it). */
const CHECKING = "Mercury Checking";

/** The "Needs you" list, on Questions. */
const needsYou = (page: Page): Locator => page.getByRole("region", { name: "Needs you" });

/** The Questions page's "books ≠ bank" lines (`{Account}, {Month}: books $x, bank $y`), once the list has loaded. */
async function mismatchCount(page: Page): Promise<number> {
  await page.goto("/questions");
  const list = needsYou(page);
  await expect(list).toBeVisible();
  await expect(list.getByText("Loading…")).toHaveCount(0);
  return list
    .getByRole("listitem")
    .filter({ hasText: /: books -?\$[\d,.]+, bank -?\$[\d,.]+/ })
    .count();
}

/** A figure of the period summary (`Statement`, `Books`, `Difference`): its value, not the note under it. */
const figure = (summary: Locator, term: string): Locator =>
  summary.getByRole("term").filter({ hasText: term }).locator("..").getByRole("definition").first();

/** Types and saves a statement ending balance for the shown period. */
async function saveStatementBalance(page: Page, amount: string): Promise<void> {
  const form = page.getByRole("form", { name: "Type a statement balance" });
  await form.getByLabel("Statement ending balance").fill(amount);
  await form.getByRole("button", { name: "Save balance" }).click();
  await expect(form.getByRole("button", { name: "Save balance" })).toBeEnabled();
}

test("11. reconcile a month: a wrong statement balance shows on Questions as books ≠ bank, the diff finder finds it, and the right one clears it", async ({
  page,
}) => {
  // February 2026 (ruling G1): E8 Unknown Merchant 7.50 is dated 2026-02-10. The books end February at 942.50:
  // E1 1,000.00 + E2 500.00 − E4 300.00 − E5 100.00 − E7 150.00 − E8 7.50 (E9 is March's).
  const before = await mismatchCount(page);
  await openPage(page, "Money", "Accounts");
  await page.getByRole("main").getByRole("link", { name: "Check against the bank" }).click();
  await expect(page).toHaveURL(/\/reconciliation/);
  await page.getByLabel("Account").selectOption({ label: CHECKING });
  await page.getByRole("group", { name: "Year" }).getByRole("button", { name: "2026" }).click();
  await page
    .getByRole("group", { name: "Statement period" })
    .getByRole("button", { name: /^Feb\b/ })
    .click();
  const summary = page.getByRole("region", { name: "Period ending Feb 28, 2026" });
  await expect(figure(summary, "Books")).toHaveText("942.50");

  // Difference is books minus statement: 942.50 − 950.00.
  await saveStatementBalance(page, "950.00");
  await expect(figure(summary, "Difference")).toHaveText("-7.50");
  await summary.getByRole("button", { name: "Find the difference" }).click();
  const finder = page.getByRole("dialog", { name: "Find the difference" });
  const suspects = finder.getByRole("list", { name: "Rows that could explain it" }).getByRole("listitem");
  await expect(suspects.filter({ hasText: "Unknown Merchant" })).toContainText("7.50");
  await finder.getByRole("button", { name: "Close panel" }).click();
  await expect(finder).toHaveCount(0);

  // The wrong balance is a month that doesn't match its statement: Questions counts it. The period's URL is the way back.
  const periodUrl = page.url();
  expect(await mismatchCount(page)).toBe(before + 1);
  await page.goto(periodUrl);

  await saveStatementBalance(page, "942.50");
  await expect(figure(summary, "Difference")).toHaveText("0.00");
  // There's no Mark reconciled: a month that matches is marked by Sync, and with no Mercury here it simply matches.
  await expect(summary.getByText("Matches your statement", { exact: true })).toBeVisible();
  await expect(summary.getByRole("button", { name: "Mark reconciled" })).toHaveCount(0);

  // The period's URL (`?account=&year=&end=`), loaded afresh after Questions: the balance is stored, not screen state.
  expect(await mismatchCount(page)).toBe(before);
  await page.goto(periodUrl);
  await expect(summary.getByText("Matches your statement", { exact: true })).toBeVisible();
  await expect(figure(summary, "Difference")).toHaveText("0.00");
});

/** The April deposit that pays INV-0002 (all names and numbers fictional). */
const DEPOSIT = { date: "2026-04-20", from: "Example Customer LLC", amount: "1,250.00", long: "Apr 20, 2026" };

/** April 2026 checking as a one-row CSV: beginning 1,192.50 (the books' March 31 balance), ending 2,442.50. */
const aprilCsv = (): UploadFile => ({
  name: "mercury-checking-2026-04.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(
    renderCsv(
      {
        kind: "bank",
        periodStart: "2026-04-01",
        periodEnd: "2026-04-30",
        beginningCents: 119_250n,
        endingCents: 244_250n,
        rows: [{ date: DEPOSIT.date, description: DEPOSIT.from, amountCents: 125_000n }],
      },
      "chase-like",
    ),
  ),
});

/** Invoices → INV-0002's panel. */
async function openInv0002(page: Page): Promise<Locator> {
  await openPage(page, "Money", "Invoices");
  await page.getByRole("table", { name: "Invoices" }).getByRole("button", { name: "INV-0002" }).click();
  const invoice = page.getByRole("dialog", { name: "Invoice INV-0002" });
  await expect(invoice).toBeVisible();
  return invoice;
}

/** An invoice panel's Details fact (`Outstanding`, `Status`). */
const fact = (invoice: Locator, term: string): Locator =>
  invoice
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${term}$`) })
    .locator("..")
    .getByRole("definition");

/** The April deposit's row on Transactions (April only: E2 also names the customer), plus `query`'s filters. */
async function depositRow(page: Page, query = ""): Promise<Locator> {
  await page.goto(`/transactions?from=2026-04-01&to=2026-04-30${query}`);
  const row = txRow(page, DEPOSIT.from);
  await expect(row).toHaveCount(1);
  return row;
}

/** The deposit is on Uncategorized Cash Inflow, editable, with the Uncategorized badge. */
async function expectUncategorizedDeposit(page: Page): Promise<void> {
  const name = `Change category for ${DEPOSIT.from}, currently Uncategorized Cash Inflow (Uncategorized)`;
  await expect((await depositRow(page)).getByRole("button", { name, exact: true })).toBeVisible();
}

test("12. match an invoice payment: a deposit is matched to INV-0002 and unmatched again", async ({ page }) => {
  await page.goto("/");
  await uploadStatement(page, "bank", CHECKING, aprilCsv());
  await postImport(page, 1);
  await expectUncategorizedDeposit(page);

  let invoice = await openInv0002(page);
  await invoice.getByRole("tab", { name: "Suggested deposits" }).click();
  await invoice
    .getByRole("button", { name: `Match ${DEPOSIT.amount} from ${DEPOSIT.from} on ${DEPOSIT.long}` })
    .click();
  const match = page.getByRole("dialog", { name: "Match deposit to INV-0002" });
  await match.getByRole("button", { name: "Match payment" }).click();
  await expect(match).toHaveCount(0);
  await invoice.getByRole("tab", { name: "Details" }).click();
  await expect(fact(invoice, "Status")).toHaveText("Paid");
  await expect(fact(invoice, "Outstanding")).toHaveText("0.00");

  // A paying deposit's category cell shows "Pays INV-0002" in place of its method badge (the cell is read-only until
  // unmatched), so the Matched badge is checked through the Matched method filter, which filters on that badge.
  const matched = await depositRow(page, "&method=matched");
  await expect(matched.getByRole("link", { name: "Pays INV-0002" })).toBeVisible();
  await expect(matched.getByRole("gridcell").filter({ hasText: "Pays INV-0002" })).toContainText("Sales Revenue");

  invoice = await openInv0002(page);
  await invoice.getByRole("tab", { name: "Payments" }).click();
  await invoice.getByRole("button", { name: `Unmatch the payment of ${DEPOSIT.amount} on ${DEPOSIT.long}` }).click();
  const unmatch = page.getByRole("dialog", { name: "Unmatch this payment?" });
  await unmatch.getByRole("button", { name: "Unmatch payment" }).click();
  await expect(unmatch).toHaveCount(0);
  await invoice.getByRole("tab", { name: "Details" }).click();
  await expect(fact(invoice, "Outstanding")).toHaveText("1,250.00");
  // Unmatch puts paid back to open (G8); owed past its Apr 30 due date, the app shows that as Overdue (T19-m1).
  await expect(fact(invoice, "Status")).toHaveText("Overdue");
  await expectUncategorizedDeposit(page);
});
