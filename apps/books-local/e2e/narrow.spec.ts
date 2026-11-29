import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { mainNav, openQuestion } from "./setup.ts";

// The Coach shell at narrow widths (spec §6.2, §6.3): below 800px the five tabs move to a bottom bar after the page;
// from 800px they sit in the header and there is no bottom bar. There is no Menu button at any width.

/** The page body never scrolls sideways (the Wave 2 floor). */
async function expectNoSideScroll(page: Page): Promise<void> {
  const overflow = await page.locator("html").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test("at 375px the bottom tab bar reaches Questions and Wrap up", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /menu/i })).toHaveCount(0);
  await expect(mainNav(page)).toHaveCount(1);
  await expect(page.getByRole("banner").getByRole("navigation", { name: "Main" })).toHaveCount(0);
  const tabs = mainNav(page).getByRole("link");
  await expect(tabs).toHaveCount(5);
  for (const tab of await tabs.all()) {
    expect((await tab.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  // The bar sits at the bottom of the window, under the page.
  const bar = await mainNav(page).boundingBox();
  expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBeGreaterThan(812 - 2);
  await expectNoSideScroll(page);

  await openQuestion(page, "Wrap up a month");
  await expect(page).toHaveURL(/\/month-end\/lock/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(mainNav(page).getByRole("link", { name: /^Questions/ })).toHaveAttribute("aria-current", "page");
  await expectNoSideScroll(page);
});

test("at 800px the header tabs show and there is no bottom bar", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /menu/i })).toHaveCount(0);
  await expect(mainNav(page)).toHaveCount(1);
  const tabs = page.getByRole("banner").getByRole("navigation", { name: "Main" });
  await expect(tabs.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: "Money" }).click();
  await expect(page).toHaveURL(/\/money(\?|$)/);
  await expect(tabs.getByRole("link", { name: "Money" })).toHaveAttribute("aria-current", "page");
  await expectNoSideScroll(page);
});

/** Fails when any of the period's visible text is cut off by its box. */
async function expectPeriodNotTruncated(page: Page): Promise<void> {
  await expect(page.locator(".mb-period__range")).toBeVisible();
  for (const el of await page.locator(".mb-period__range, .mb-period .mb-chip").all()) {
    const fits = await el.evaluate((node) => node.scrollWidth <= node.clientWidth);
    expect(fits).toBe(true);
  }
}

// The period picker now sits in the pages that cover a range, under the pills (spec §5.2); it still never cuts off.
for (const width of [800, 960]) {
  for (const path of ["/reports/profit-and-loss", "/reports/balance-sheet", "/reports/cash-flow", "/transactions"]) {
    test(`at ${width}px ${path}: the period sits in the page and fits`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await expect(page.getByRole("banner").locator(".mb-period")).toHaveCount(0);
      await expect(page.getByRole("main").locator(".mb-period")).toHaveCount(1);
      await expectPeriodNotTruncated(page);
    });
  }
}

test("at 390px the Money pills scroll in their own row and the page does not", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/transactions");
  const pills = page.getByRole("navigation", { name: "In this section" });
  await expect(pills.getByRole("link", { name: "Transactions" })).toHaveAttribute("aria-current", "page");
  const row = await pills.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(row.scroll).toBeGreaterThan(row.client);
  for (const pill of await pills.getByRole("link").all()) {
    expect((await pill.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expectNoSideScroll(page);
});
