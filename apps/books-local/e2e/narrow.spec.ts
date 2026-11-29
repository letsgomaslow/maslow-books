import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { mainNav, openQuestion, stagedBatch } from "./setup.ts";

// The Coach shell at narrow widths (spec §6.2, §6.3): below 800px the five tabs move to a bottom bar after the page;
// from 800px they sit in the header and there is no bottom bar. There is no Menu button at any width.

/** The page body never scrolls sideways (the Wave 2 floor): not the document, and not <main>, the page's scroller. */
async function expectNoSideScroll(page: Page): Promise<void> {
  for (const scroller of [page.locator("html"), page.getByRole("main")]) {
    const overflow = await scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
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

/** Fails when any two of `boxes` (named, for the message) overlap by more than a pixel either way. */
function expectNoOverlap(boxes: { name: string; box: { x: number; y: number; width: number; height: number } }[]) {
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      const across = Math.min(a.box.x + a.box.width, b.box.x + b.box.width) - Math.max(a.box.x, b.box.x);
      const down = Math.min(a.box.y + a.box.height, b.box.y + b.box.height) - Math.max(a.box.y, b.box.y);
      expect(across > 1 && down > 1, `${a.name} overlaps ${b.name}`).toBe(false);
    }
  }
}

/** The boxes of every element `elements` matches, each named by its text (or class) for the message. */
async function boxesOf(elements: Locator) {
  return elements.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        name: el.textContent?.trim() || el.className,
        box: { x: r.x, y: r.y, width: r.width, height: r.height },
      };
    }),
  );
}

test("at 390px the bottom bar reaches Wrap up October", async ({ page }) => {
  // The Wrap up page offers the month before today's: fix the browser's clock in November.
  await page.clock.setFixedTime(new Date("2026-11-15T12:00:00"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await openQuestion(page, "Wrap up a month");
  await expect(page).toHaveURL(/\/month-end\/lock/);
  await expect(page.getByRole("heading", { level: 1, name: "Wrap up October" })).toBeVisible();
  await expect(mainNav(page).getByRole("link", { name: /^Questions/ })).toHaveAttribute("aria-current", "page");
  await expectNoSideScroll(page);
});

const LONG_NAME = "Northwind Landscape Architecture & Garden Design Studio, LLC";

test("at 390px a 60-character business name doesn't widen the page", async ({ page }) => {
  expect(LONG_NAME).toHaveLength(60);
  const companies = (await (await page.request.get("/api/companies")).json()) as { id: string; name: string }[];
  const working = companies.find((c) => c.name === "Working books");
  if (!working) throw new Error("the seed has no Working books");
  const renamed = await page.request.put(`/api/companies/${working.id}/name`, { data: { name: LONG_NAME } });
  expect(renamed.ok()).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/", "/settings", "/transactions"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expectNoSideScroll(page);
    // The header stays one row: the switcher shortens, and its accessible name keeps every word.
    const header = await page.getByRole("banner").boundingBox();
    expect(header?.height ?? 0).toBeLessThanOrEqual(64);
    await expect(page.getByRole("banner").getByRole("button", { name: new RegExp(LONG_NAME) })).toBeVisible();
  }
});

test("at 390px the phone header is one row: mark, page name, switcher, Sync and ?", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  // The page may run under the status bar, so the header's and the bar's safe-area insets take effect.
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
  for (const path of ["/", "/transactions", "/reports/profit-and-loss"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    const header = await page.getByRole("banner").boundingBox();
    expect(header?.height ?? 0).toBeLessThanOrEqual(64);
    expectNoOverlap(await boxesOf(page.locator(".mb-header .mb-brand, .mb-header__page, .mb-header__tools > *")));
  }
});

test("at 390px /transactions: the period picker fits in the page and the page's buttons are 44px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/transactions");
  const period = page.getByRole("main").locator(".mb-period");
  await expect(period).toHaveCount(1);
  const box = await period.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  await expectNoSideScroll(page);
  const main = page.getByRole("main");
  for (const name of ["Keyboard shortcuts", "Add transactions"]) {
    const control = main.getByRole(name === "Add transactions" ? "link" : "button", { name }).first();
    expect((await control.boundingBox())?.height ?? 0, name).toBeGreaterThanOrEqual(44);
  }
});

test("at 800px the wide header wraps rather than overlapping", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  for (const path of ["/", "/transactions"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    expectNoOverlap(await boxesOf(page.locator(".mb-header .mb-brand, .mb-tabs__link, .mb-header__tools > *")));
    await expectNoSideScroll(page);
  }
});

/** Each row's parts neither overlap nor spill: a word wider than its column runs over the next even when boxes don't. */
async function expectRowsClear(rows: Locator): Promise<void> {
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) {
    const parts = row.locator(":scope > *");
    expectNoOverlap(await boxesOf(parts));
    const spills = await parts.evaluateAll((els) =>
      els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
    );
    expect(spills).toEqual([]);
  }
}

test("at 390px Home's Getting started rows don't draw over each other", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expectRowsClear(page.getByRole("region", { name: "Getting started" }).getByRole("listitem"));
  await expectNoSideScroll(page);
});

test("at 390px Send to your accountant's check rows don't draw over each other", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/taxes/year-end");
  await expectRowsClear(page.locator(".mb-year-end__item"));
  await expectNoSideScroll(page);
});

test("at 390px an owner table stacks each row into two lines: name and balance, then the rest", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/accounts");
  const row = page.getByRole("table", { name: "Bank & card accounts" }).locator("tbody tr").first();
  const top = async (cell: Locator) => (await cell.boundingBox())?.y ?? 0;
  const name = row.locator(".mb-stack__lead");
  const balance = row.locator(".mb-stack__end");
  const kind = row.locator("td").first();
  await expect(name).toBeVisible();
  expect(Math.abs((await top(name)) - (await top(balance)))).toBeLessThan(8);
  expect(await top(kind)).toBeGreaterThan((await top(name)) + 8);
  await expectNoSideScroll(page);
});

/** The grid's scroller fits its panel (no sideways scroll), and each rendered row's primary cell has two lines. */
async function expectTwoLineGrid(page: Page, name: string): Promise<Locator> {
  const grid = page.getByRole("grid", { name });
  const row = grid.locator("tbody tr").first();
  await expect(row).toBeVisible();
  const scroller = page.locator(".mb-grid--stacked").filter({ has: grid });
  const box = await scroller.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(box.scroll).toBeLessThanOrEqual(box.client);
  await expect(row.locator(".mb-grid__line")).toHaveCount(2);
  const [first, second] = await row.locator(".mb-grid__line").all();
  expect(((await second?.boundingBox())?.y ?? 0) > ((await first?.boundingBox())?.y ?? 0)).toBe(true);
  return row;
}

test("at 390px /transactions: each row is two lines and the list doesn't scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/transactions?from=2025-01-01&to=2026-12-31");
  const row = await expectTwoLineGrid(page, "Transactions");
  await expect(row.locator(".mb-grid__line--second")).toContainText("Mercury");
  // Date moved into the row, and still sorts from the Description header.
  await expect(page.getByRole("grid", { name: "Transactions" }).getByRole("button", { name: /^Date, / })).toBeVisible();
  await expectNoSideScroll(page);
});

test("at 390px the import review: each row is two lines with its actions, and doesn't scroll sideways", async ({
  page,
  app,
}) => {
  const batch = await stagedBatch(app.url);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/import/${batch}`);
  const row = await expectTwoLineGrid(page, "Statement rows");
  for (const button of await row.getByRole("button").all()) {
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expectNoSideScroll(page);
});
