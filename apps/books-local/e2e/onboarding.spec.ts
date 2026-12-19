import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import {
  chooseStatement,
  createBooks,
  openArea,
  openImport,
  postImport,
  reviewRows,
  uploadStatement,
} from "./setup.ts";
import { BOOKS_START, CARD_NAME, CHECKING_NAME, money, type StatementFiles, statementFiles } from "./synth-files.ts";

// Every spec here starts with no business at all: the first run of the app.
test.use({ seedWith: "empty" });

const grid = (page: Page): Locator => page.getByRole("grid", { name: "Transactions" });

/** Step 1 and 2: the business, then its details with the EIN typed. */
async function setUpBusiness(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Welcome to Maslow Books" })).toBeVisible();
  await page.getByRole("button", { name: "Set up your business" }).click();
  await page.getByLabel("Business name").fill("Acme Design LLC");
  await page.getByLabel("Books start date").fill(BOOKS_START);
  await page.getByRole("radio", { name: "Not sure yet" }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Business details" })).toBeVisible();
  await page.getByLabel("EIN").fill("12-3456789");
  await page.getByRole("button", { name: "Save and continue" }).click();
}

/** Step 3: an account of `kind`, opened the day before the books start at the first statement's beginning balance. */
async function addAccount(page: Page, kind: "Checking" | "Credit card", name: string, openingCents: bigint) {
  await page.getByRole("button", { name: kind, exact: true }).click();
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("textbox", { name: "Starting balance", exact: true }).fill(money(openingCents));
  await page.getByLabel("Starting balance date").fill("2025-12-31");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("list", { name: "Added accounts" })).toContainText(name);
}

/** Home → "Finish setting up …": setup resumes at step 4, Bring in your transactions. */
async function backToSetup(page: Page): Promise<void> {
  await openArea(page, "Home");
  await page.getByRole("link", { name: "Finish setting up Acme Design LLC" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bring in your transactions" })).toBeVisible();
}

const tieOut = (page: Page): Locator => page.getByRole("region", { name: "Matches your statement" });

/** The checking CSV: ties out; its card payment waits on Credit Card Payments in Transit for the card's side. */
async function importChecking(page: Page, files: StatementFiles): Promise<void> {
  await page.getByRole("link", { name: "Upload a bank statement" }).click();
  await page.getByLabel("Choose statement files (QuickBooks file, CSV or PDF)").setInputFiles(files.checkingCsv);
  await expect(tieOut(page)).toContainText("✓ Matches your statement");
  // "Payment to Summit Rewards Card" groups past its bank prefix words (A4).
  const category = page.getByRole("combobox", { name: "Category for Summit Rewards" });
  await category.fill("Credit Card Payments in Transit");
  // The categories load apart from the review: Enter before they arrive picks nothing and Apply stays disabled.
  await expect(page.getByRole("option", { name: "Credit Card Payments in Transit", exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  const apply = page.getByRole("button", { name: "Apply to Summit Rewards" });
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(reviewRows(page).filter({ hasText: "Payment to Summit Rewards Card" })).toContainText(
    "Credit Card Payments in Transit",
  );
  await postImport(page, files.truth.checking.rows.length);
}

/** The card PDF (layout 3): ties out, and its payment pairs with the checking side already posted. */
async function importCard(page: Page, files: StatementFiles): Promise<void> {
  await page.getByRole("link", { name: "Upload a card statement" }).click();
  await page.getByLabel("Choose statement files (QuickBooks file, CSV or PDF)").setInputFiles(files.cardPdf);
  await expect(tieOut(page)).toContainText("✓ Matches your statement");
  await expect(reviewRows(page).filter({ hasText: "PAYMENT - THANK YOU" })).toContainText(
    `Transfer ↔ ${CHECKING_NAME}`,
  );
  await postImport(page, files.truth.card.rows.length);
  await expect(page.getByRole("status").filter({ hasText: "1 transfer matched" })).toBeVisible();
}

test("1. onboarding to reports: set up, import a CSV and a PDF, and the card payment nets to zero", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const files = await statementFiles();
  await setUpBusiness(page);
  await expect(page.getByRole("heading", { level: 1, name: "Which accounts does the business use?" })).toBeVisible();
  await addAccount(page, "Checking", CHECKING_NAME, files.truth.checking.beginningCents);
  await addAccount(page, "Credit card", CARD_NAME, files.truth.card.beginningCents);
  await page.getByRole("button", { name: "Continue" }).click();
  await importChecking(page, files);
  await backToSetup(page);
  await importCard(page, files);
  await backToSetup(page);
  await page.getByRole("button", { name: "Finish setup" }).click();
  // Home's h1 is its letter: the page is known by its title.
  await expect(page).toHaveTitle(/^Home · /);

  await page.goto("/transactions?from=2026-01-01&to=2026-01-31");
  await page.getByRole("searchbox", { name: "Search description" }).fill("payment");
  for (const d of ["Payment to Summit Rewards Card", "PAYMENT - THANK YOU"]) {
    const category = new RegExp(`^Change category for ${d}, currently Credit Card Payments in Transit`);
    await expect(grid(page).getByRole("button", { name: category })).toBeVisible();
  }
  await page.goto("/reports/balance-sheet?from=2026-01-01&to=2026-01-31");
  const sheet = page.getByRole("table", { name: "Balance sheet" });
  // A zero balance prints as "—" in the reports.
  await expect(sheet.getByRole("row").filter({ hasText: "Credit Card Payments in Transit" })).toHaveText(
    /^Credit Card Payments in Transit\s*—$/,
  );
  await expect(sheet.getByRole("row").filter({ hasText: CHECKING_NAME })).toContainText(
    money(files.truth.checking.endingCents),
  );

  // The EIN typed in step 2 shows masked; the full number isn't in the page.
  await openArea(page, "Settings");
  await expect(page.getByRole("main")).toContainText("••-•••6789");
  await expect(page.getByRole("main")).not.toContainText("12-3456789");
});

/** A business with the two accounts (through the API), and January's checking CSV posted through the import screen. */
async function booksWithChecking(page: Page, files: StatementFiles): Promise<void> {
  const opening = { checkingCents: files.truth.checking.beginningCents, cardCents: files.truth.card.beginningCents };
  await createBooks(page.request, opening);
  await page.goto("/");
  await uploadStatement(page, "bank", CHECKING_NAME, files.checkingCsv);
  await expect(tieOut(page)).toContainText("✓ Matches your statement");
  await postImport(page, files.truth.checking.rows.length);
}

test("2. dedupe: the same CSV again says it is already added, and nothing new is staged", async ({ page }) => {
  const files = await statementFiles();
  await booksWithChecking(page, files);
  await chooseStatement(page, "bank", CHECKING_NAME, files.checkingCsv);
  await expect(
    page.getByText(/^Already added on [A-Z][a-z]{2} \d{1,2}, \d{4}\. Nothing new in this file\./),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Open that import" })).toBeVisible();
  await expect(page.getByText("Waiting for your OK")).toHaveCount(0);
  // No review: no statement check, no rows, nothing to add.
  await expect(tieOut(page)).toHaveCount(0);
  await expect(page.getByRole("grid", { name: "Statement rows" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Add \d+ transactions?$/ })).toHaveCount(0);
  // A third upload says the same, and the chooser offers nothing to continue.
  await chooseStatement(page, "bank", CHECKING_NAME, files.checkingCsv);
  await expect(page.getByText(/^Already added on /)).toBeVisible();
  await openImport(page);
  await expect(page.getByText(/Continue where you left off/)).toHaveCount(0);
});

test("3. rule: one Corner Bistro saved as Meals becomes a rule that categorizes the rest", async ({ page }) => {
  const files = await statementFiles();
  await booksWithChecking(page, files);
  await uploadStatement(page, "card", CARD_NAME, files.cardPdf);
  await postImport(page, files.truth.card.rows.length);

  await page.goto("/transactions?from=2026-01-01&to=2026-01-31");
  await page.getByRole("searchbox", { name: "Search description" }).fill("Corner Bistro");
  const bistro = grid(page).locator("tbody").getByRole("row");
  await expect(bistro).toHaveCount(4);
  await bistro
    .first()
    .getByRole("button", { name: /^Change category for Corner Bistro/ })
    .click();
  await page.getByRole("combobox", { name: "Category for Corner Bistro" }).fill("Meals");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Create a rule for 'Corner Bistro' → Meals" }).click();
  const form = page.getByRole("dialog", { name: "New rule" });
  await form.getByRole("button", { name: "Save and apply to those 3" }).click();
  await expect(form).toHaveCount(0);
  await expect(bistro.getByText("Rule", { exact: true })).toHaveCount(3);
  await expect(bistro.getByText("Manual", { exact: true })).toHaveCount(1);
  await expect(bistro.getByRole("button", { name: /currently Meals/ })).toHaveCount(4);

  await page.goto("/reports/profit-and-loss?from=2026-01-01&to=2026-01-31");
  const meals = page
    .getByRole("table", { name: "Profit & loss" })
    .getByRole("row")
    .filter({ hasText: /^Meals/ });
  // The month's column and the total: both the generator's Corner Bistro spend on the two statements.
  const total = money(files.coffee.bothCents).replace(".", "\\.");
  await expect(meals).toHaveText(new RegExp(`^Meals(\\s*${total}){2}$`));
});

test('4. a first statement into an account with no starting balance: one press on "Start … at …" connects it', async ({
  page,
}) => {
  const files = await statementFiles();
  const { beginningCents, endingCents, rows } = files.truth.checking;
  await createBooks(page.request, null);
  await page.goto("/");
  await uploadStatement(page, "bank", CHECKING_NAME, files.checkingCsv);
  const region = tieOut(page);
  await expect(region).toContainText("✓ Matches your statement");
  const starts = money(beginningCents).replace(".", "\\.");
  await expect(region).toContainText(
    new RegExp(`Your books show 0\\.00 on [A-Z][a-z]{2} \\d{1,2}; this statement starts at ${starts}`),
  );
  const start = region.getByRole("button", { name: new RegExp(`^Start ${CHECKING_NAME} at ${starts} on `) });
  await start.click();
  await expect(region).toContainText("Starts where your books leave off");
  await expect(start).toHaveCount(0);
  await postImport(page, rows.length);

  await page.goto("/reports/balance-sheet?from=2026-01-01&to=2026-01-31");
  const sheet = page.getByRole("table", { name: "Balance sheet" });
  await expect(sheet.getByRole("row").filter({ hasText: CHECKING_NAME })).toContainText(money(endingCents));
});

test("5. a bank's QuickBooks file (.qbo) is brought in once", async ({ page }) => {
  const files = await statementFiles();
  const { beginningCents, rows } = files.truth.checking;
  // No starting balance and no January import: the file's rows are all new, and the books start at 0.00.
  const books = await createBooks(page.request, null);
  const account = `/api/companies/${books.companyId}/source-accounts/${books.checkingId}`;
  expect((await page.request.put(account, { data: { last4: "5678" } })).ok()).toBe(true);
  await page.goto("/");
  await chooseStatement(page, "bank", CHECKING_NAME, files.checkingQbo);
  await expect(page.getByRole("heading", { level: 1, name: "Review import" })).toBeVisible();

  const check = page.getByRole("region", { name: "Check this file" });
  await expect(check).toContainText(`This file is for the account ending 5678. Check it is ${CHECKING_NAME}`);
  await check.getByRole("button", { name: "Acknowledge" }).click();
  await expect(check).toContainText("Acknowledged");

  // The beginning comes from the books (0.00), so the bank's ending doesn't match until the real beginning is typed.
  const region = tieOut(page);
  await expect(region).toContainText("✗ Off by");
  await region.getByLabel("Statement beginning balance").fill(money(beginningCents));
  await region.getByRole("button", { name: "Save balances" }).click();
  await expect(region).toContainText("✓ Matches your statement");
  await postImport(page, rows.length);

  await chooseStatement(page, "bank", CHECKING_NAME, files.checkingQbo);
  await expect(
    page.getByText(/^Already added on [A-Z][a-z]{2} \d{1,2}, \d{4}\. Nothing new in this file\./),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Add \d+ transactions?$/ })).toHaveCount(0);

  await page.goto("/help");
  await expect(page.getByRole("main")).toContainText("Bank's QuickBooks file");
});
