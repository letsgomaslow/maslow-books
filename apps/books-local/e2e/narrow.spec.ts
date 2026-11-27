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

test("at 800px the sidebar is back, the header lines up with its brand, and the period fits", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open menu" })).toHaveCount(0);
  const bottom = (selector: string): Promise<number> =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.getBoundingClientRect().bottom);
  expect(await bottom(".mb-header")).toBe(await bottom(".mb-brand"));
  await expectNotTruncated(page);
  await page.getByRole("navigation", { name: "Books" }).getByRole("link", { name: "Lock a month" }).click();
  await expect(lockTitle(page)).toBeVisible();
});
