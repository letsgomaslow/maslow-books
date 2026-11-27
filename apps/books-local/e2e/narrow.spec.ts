import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// The nav at narrow widths (spec §5.1): below 800px the sidebar folds into a Menu button; at 800px it is back, and
// the header lines up with the sidebar brand and the period is never cut off.

const lockTitle = (page: Page): Locator => page.getByRole("heading", { name: "Lock a month", level: 1 });

/** Fails when any of the period's visible text is cut off by its box. */
async function expectNotTruncated(page: Page): Promise<void> {
  await expect(page.locator(".mb-period__range")).toBeVisible();
  for (const el of await page.locator(".mb-period__range, .mb-period .mb-chip").all()) {
    const fits = await el.evaluate((node) => node.scrollWidth <= node.clientWidth);
    expect(fits).toBe(true);
  }
}

test("at 375px the Menu button opens the nav, and Lock a month shows its title", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(page.locator(".mb-sidebar")).toHaveCount(0);
  await expectNotTruncated(page);
  const open = page.getByRole("button", { name: "Open menu" });
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await open.click();
  const nav = page.getByRole("navigation", { name: "Books" });
  await expect(nav.getByRole("link").first()).toBeFocused();
  await nav.getByRole("link", { name: "Lock a month" }).click();
  await expect(page).toHaveURL(/\/month-end\/lock/);
  await expect(lockTitle(page)).toBeVisible();
  await expect(nav).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(open).toHaveAttribute("aria-expanded", "false");
});

const bottom = (page: Page, selector: string): Promise<number> =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => el.getBoundingClientRect().bottom);

// The header may wrap onto a second row; the sidebar brand follows it, so the two borders meet at every width with a
// sidebar. The pages are the ones that show the period chip.
for (const width of [800, 960]) {
  for (const path of [
    "/",
    "/reports/profit-and-loss",
    "/reports/balance-sheet",
    "/reports/cash-flow",
    "/transactions",
  ]) {
    test(`at ${width}px ${path}: the header lines up with the brand and the period fits`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await expect(page.getByRole("button", { name: "Open menu" })).toHaveCount(0);
      await expectNotTruncated(page);
      expect(Math.abs((await bottom(page, ".mb-header")) - (await bottom(page, ".mb-brand")))).toBeLessThanOrEqual(1);
    });
  }
}

test("at 800px the sidebar reaches Lock a month", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Books" }).getByRole("link", { name: "Lock a month" }).click();
  await expect(lockTitle(page)).toBeVisible();
});

test("at 800px the brand follows a header that wraps onto a second row", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto("/reports/profit-and-loss");
  await page.locator(".mb-header__title").evaluate((el) => {
    const long = el.ownerDocument.createElement("p");
    long.textContent = "A very long screen title that has to wrap onto several lines in the header ".repeat(4);
    el.append(long);
  });
  const height = await page.locator(".mb-header").evaluate((el) => el.getBoundingClientRect().height);
  expect(height).toBeGreaterThan(56);
  await expect
    .poll(async () => Math.abs((await bottom(page, ".mb-header")) - (await bottom(page, ".mb-brand"))))
    .toBeLessThanOrEqual(1);
});
