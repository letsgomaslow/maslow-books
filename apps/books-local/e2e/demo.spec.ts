import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// The demo from the welcome screen (no business yet), and beside real books (the mini fixture; workflows.spec.ts
// test 10 covers its data).
const BANNER = "Demo business — sample data, not real books";
const DEMO = "Riverbend Studio (Demo)";
const switcher = (page: Page): Locator => page.getByRole("banner").getByRole("combobox", { name: "Business" });

/** In demo mode the switcher lists demos only: the one demo shows as text, with no choice of another business. */
async function expectOnlyTheDemoListed(page: Page): Promise<void> {
  await expect(page.getByRole("banner").getByText(DEMO, { exact: true })).toBeVisible();
  await expect(switcher(page)).toHaveCount(0);
}

test.describe("from the welcome screen (no business yet)", () => {
  test.use({ seedWith: "empty" });

  test("6. demo: explore it from Welcome, only the demo is listed, Home has activity, and Exit returns to Welcome", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Welcome to Maslow Books" })).toBeVisible();
    await page.getByRole("button", { name: "Explore the demo business" }).click();
    // Built offline on first use (statements, receipts and rules through the real pipeline): allow it the time.
    await expect(page.getByText(BANNER)).toBeVisible({ timeout: 60_000 });
    // Home's h1 is its letter: the page is known by its title.
    await expect(page).toHaveTitle(/^Home · /);
    await expectOnlyTheDemoListed(page);

    // The letter says what it is based on: the demo's statements, brought in through the real import pipeline.
    await expect(page.getByText(/^Based on .*Everyday Checking/)).toBeVisible();
    await page.goto("/money");
    await expect(page.getByRole("region", { name: "Cash today" })).toContainText("Everyday Checking");
    await page.goto("/transactions?from=2000-01-01&to=2099-12-31");
    await expect(
      page.getByRole("grid", { name: "Transactions" }).locator("tbody").getByRole("row").first(),
    ).toBeVisible();

    await page.getByRole("button", { name: "Exit demo mode" }).click();
    await expect(page.getByText(BANNER)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Welcome to Maslow Books" })).toBeVisible();
  });
});

test("6b. demo beside real books: only the demo is listed, and Exit returns to the real business", async ({ page }) => {
  await page.goto("/");
  // One real business (the mirror is never offered): its name shows as text, with no choice of another.
  await expect(switcher(page)).toHaveCount(0);
  await page.getByRole("banner").getByRole("button", { name: "Businesses" }).click();
  await page.getByRole("menuitem", { name: "Open the demo business" }).click();
  await expect(page.getByText(BANNER)).toBeVisible({ timeout: 60_000 });
  await expectOnlyTheDemoListed(page);
  await page.getByRole("button", { name: "Exit demo mode" }).click();
  await expect(page.getByText(BANNER)).toHaveCount(0);
  // Outside demo mode the demo is listed beside the business, so the select is back, on Working books.
  await expect(switcher(page).locator("option:checked")).toHaveText(/^Working books/);
});
