import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { mainNav, openQuestion, setTaxForm, stagedBatch } from "./setup.ts";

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
  for (const path of [
    "/money",
    "/reports/profit-and-loss",
    "/reports/balance-sheet",
    "/reports/cash-flow",
    "/transactions",
  ]) {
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

/** A value on a row's second line sits wholly inside that line's box: nothing of it is cut off. */
async function expectWithinLine(row: Locator, column: string): Promise<void> {
  const line = row.locator(".mb-grid__line--second");
  const [outer, inner] = [await line.boundingBox(), await line.locator(`[data-column="${column}"]`).boundingBox()];
  if (!outer || !inner) throw new Error(`no ${column} on line 2`);
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - 1);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + 1);
  expect(inner.y + inner.height, `${column} runs past line 2`).toBeLessThanOrEqual(outer.y + outer.height + 1);
}

test("at 390px /transactions: each row is two lines and the list doesn't scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/transactions?from=2025-01-01&to=2026-12-31");
  const grid = page.getByRole("grid", { name: "Transactions" });
  await expectTwoLineGrid(page, "Transactions");
  // Line 2 leads with the category and its review word, and every row shows them whole: the words sit inside the
  // line's box, which wraps once (a long category may push the date after them out of sight; never the reverse).
  for (const row of await grid.locator("tbody tr").all()) {
    const words = row.locator('.mb-grid__line--second [data-column="category"]');
    await expect(words).toHaveText(/ · (To review|Reviewed)/);
    await expectWithinLine(row, "category");
  }
  // The date fits after them too, on an ordinary row and on an uncategorized one (whose method word isn't repeated).
  for (const name of ["E9 Owner deposit", "E8 Unknown Merchant"]) {
    const row = grid.locator("tbody tr").filter({ hasText: name });
    await expect(row.locator('[data-column="category"]')).not.toHaveText(/Uncategorized · Uncategorized/);
    await expectWithinLine(row, "date");
  }
  // Date moved into the row, and still sorts from the Description header.
  await expect(grid.getByRole("button", { name: /^Date, / })).toBeVisible();
  // Ruling R21: with no filter on, the filters fold away under "Filters".
  const fold = page.locator("details.mb-tx-filters-fold");
  await expect(fold.locator("summary")).toHaveText(/^Filters/);
  await expect(fold).not.toHaveAttribute("open", "");
  await expectNoSideScroll(page);
});

test("at 390px the filters fold opens with a filter on and says how many", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/transactions?from=2025-01-01&to=2026-12-31&review=unreviewed");
  const fold = page.locator("details.mb-tx-filters-fold");
  await expect(fold.locator("summary")).toHaveText(/Filters \(1 on\)/);
  await expect(fold).toHaveAttribute("open", "");
  await expect(fold.getByLabel("Review")).toBeVisible();
});

const LONG_CUSTOMER = "Northwind Landscape Architecture & Garden Design Studio, LLC";

test("at 390px a 60-character customer name and rule don't widen the page (Review Focus 3)", async ({ page }) => {
  // Customers: the fixture's customer, renamed in the invoices the page reads.
  await page.route("**/api/companies/*/invoices**", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll("Example Customer LLC", LONG_CUSTOMER);
    await route.fulfill({ response, body });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/invoices");
  await expect(page.getByRole("table", { name: "Customers" }).getByText(LONG_CUSTOMER)).toBeVisible();
  await expectNoSideScroll(page);

  // Rules: a rule with a 60-character name and words to look for, made through the API.
  const companies = (await (await page.request.get("/api/companies")).json()) as { id: string; name: string }[];
  const working = companies.find((c) => c.name === "Working books");
  if (!working) throw new Error("the seed has no Working books");
  const api = `/api/companies/${working.id}`;
  const ledgers = (await (await page.request.get(`${api}/ledgers`)).json()) as { id: string }[];
  const ledgerId = ledgers[0]?.id;
  if (!ledgerId) throw new Error("the seed has no ledgers");
  const rule = { name: LONG_CUSTOMER, match: { descriptionContains: [LONG_CUSTOMER] }, ledgerId };
  expect((await page.request.post(`${api}/rules`, { data: rule })).ok()).toBe(true);
  await page.goto("/rules");
  await expect(page.locator("table.mb-rules__table").getByText(LONG_CUSTOMER).first()).toBeVisible();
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

test("at 390px Tax categories stack: name and activity, then code and source, then the line picker", async ({
  page,
}) => {
  await setTaxForm(page.request, "/api", "schedule_c");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/taxes/mapping?year=2026");
  const table = page.getByRole("table", { name: "Tax mapping" });
  const row = table.locator("tbody tr").first();
  await expect(row).toBeVisible();
  const top = async (cell: Locator) => (await cell.boundingBox())?.y ?? 0;
  const [name, activity, picker] = [
    row.locator(".mb-stack__lead"),
    row.locator(".mb-stack__end"),
    row.locator("select"),
  ];
  expect(Math.abs((await top(name)) - (await top(activity)))).toBeLessThan(8);
  const code = row.locator('[data-label="Code"]');
  expect(await top(code)).toBeGreaterThan((await top(name)) + 8);
  expect(await top(picker)).toBeGreaterThan(await top(code));
  expect((await picker.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const scroller = page.getByRole("region", { name: "Tax mapping, scrollable" });
  const box = await scroller.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(box.scroll).toBeLessThanOrEqual(box.client);
  await expectNoSideScroll(page);
});

// Review Focus 3 for the accountant's name: 60 characters with an unbroken word of 30, in every place it is spoken.
const LONG_ACCOUNTANT = `${"Wolfeschlegelsteinhausenbergerd".slice(0, 30)} Associates Tax and Advisory Group`.slice(
  0,
  60,
);
const NAME_PAGES = ["/settings", "/taxes/year-end", "/", "/taxes/tax-money"];

/** Saves the long name and an amount for the next estimated-tax date, so Tax money's hero says whose estimate it is. */
async function nameTheAccountant(page: Page): Promise<void> {
  const companies = (await (await page.request.get("/api/companies")).json()) as { id: string; name: string }[];
  const working = companies.find((c) => c.name === "Working books");
  if (!working) throw new Error("the seed has no Working books");
  const api = `/api/companies/${working.id}`;
  const money = (await (await page.request.get(`${api}/tax/money`)).json()) as {
    taxYear: number;
    dates: { installment: number; next: boolean }[];
  };
  const next = money.dates.find((d) => d.next);
  if (!next) throw new Error("the year shown has no next estimated-tax date");
  const saved = await page.request.put(`${api}/tax/money/settings`, {
    data: {
      taxYear: money.taxYear,
      accountantName: LONG_ACCOUNTANT,
      amounts: [{ installment: next.installment, amountCents: "420000" }],
    },
  });
  expect(saved.ok()).toBe(true);
}

test("at 390px a 60-character accountant name doesn't widen the page (Review Focus 3)", async ({ page }) => {
  expect(LONG_ACCOUNTANT).toHaveLength(60);
  await nameTheAccountant(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of NAME_PAGES) {
    await page.goto(path);
    await expect(page.getByRole("main")).toBeVisible();
    if (path === "/settings") {
      await expect(page.getByRole("textbox", { name: "Name (optional)" })).toHaveValue(LONG_ACCOUNTANT);
    }
    if (path === "/taxes/year-end") {
      await expect(page.getByText(`Everything ${LONG_ACCOUNTANT} needs`)).toBeVisible();
    }
    if (path === "/") {
      // Last year's package isn't sent yet, so Coming up names them: "Send to {name}: N steps left".
      await expect(page.getByRole("link", { name: `Send to ${LONG_ACCOUNTANT}:`, exact: false })).toBeVisible();
    }
    if (path === "/taxes/tax-money") {
      await expect(page.getByText(`The amounts come from ${LONG_ACCOUNTANT}.`)).toBeVisible();
      await expect(page.getByText(`${LONG_ACCOUNTANT}'s estimate, entered`, { exact: false })).toBeVisible();
    }
    await expectNoSideScroll(page);
    if (path === "/taxes/year-end") {
      // Ready or not, the header button holds the name or says "anyway"; the dialog title always names them.
      await page.getByRole("button", { name: /^Download (package for|anyway)/ }).click();
      await expect(page.getByRole("dialog", { name: `Package for ${LONG_ACCOUNTANT}`, exact: false })).toBeVisible();
      await expectNoSideScroll(page);
    }
    if (path === "/taxes/tax-money") {
      // The Mark paid form opens in the row, under the date: it fits too.
      await page.getByRole("button", { name: "Mark paid" }).first().click();
      await expect(page.getByLabel("Paid on")).toBeFocused();
      await expectNoSideScroll(page);
      await page.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByLabel("Paid on")).toHaveCount(0);
    }
  }
});
