import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { mainNav } from "./setup.ts";

// The Classic style (spec R9): Settings › Look switches to the Classic sidebar, the choice survives a reload, the
// sidebar's Coach view button switches back, and a `?style=classic` link sets the style and leaves the address.

/** The Classic sidebar: the 2026-11-27 flat list, with Reports and Taxes as always-open groups (D3). */
const booksNav = (page: Page): Locator => page.getByRole("navigation", { name: "Books" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
});

test("Settings › Look switches to Classic, it sticks, and Coach view switches back", async ({ page }) => {
  await page.goto("/settings");
  await expect(mainNav(page)).toBeVisible();
  await expect(booksNav(page)).toHaveCount(0);

  await page.getByRole("radio", { name: "Classic" }).check();
  await expect(booksNav(page)).toBeVisible();
  await expect(mainNav(page)).toHaveCount(0);

  const ledger = booksNav(page).getByRole("link", { name: "General ledger" });
  await ledger.click();
  await expect(page).toHaveURL(/\/reports\/general-ledger/);
  await expect(page.getByRole("heading", { level: 1, name: "General ledger" })).toBeVisible();
  await expect(ledger).toHaveAttribute("aria-current", "page");

  await page.reload();
  await expect(booksNav(page)).toBeVisible();
  await expect(booksNav(page).getByRole("link", { name: "General ledger" })).toHaveAttribute("aria-current", "page");
  await expect(mainNav(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Coach view" }).click();
  await expect(mainNav(page)).toBeVisible();
  await expect(booksNav(page)).toHaveCount(0);

  await page.reload();
  await expect(mainNav(page)).toBeVisible();
  await expect(booksNav(page)).toHaveCount(0);
});

test("a ?style=classic link opens Classic and drops the param from the address", async ({ page }) => {
  await page.goto("/?style=classic");
  await expect(booksNav(page)).toBeVisible();
  await expect(mainNav(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/style=/);

  // The param was stored, not just read: a reload of the clean address is still Classic.
  await page.reload();
  await expect(booksNav(page)).toBeVisible();
  await expect(mainNav(page)).toHaveCount(0);
});
