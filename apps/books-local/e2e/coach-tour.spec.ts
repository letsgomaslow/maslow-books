import type { Page } from "@playwright/test";
import { expect, tourTest } from "./fixtures.ts";
import { setTaxForm, stagedBatch } from "./setup.ts";

// The Coach tour (spec §6.3): every route at a phone (390px) and a desktop (1440px) width. On each, the page body
// never scrolls sideways and nothing logs a console error; at 390 the five tabs are the bottom bar, each 44px or taller.
// One seeded server per worker serves every visit; the tests only look.

/** Every route of the Coach map (Task 3's table in books-ui's coach-nav.test.ts); `BATCH` is the staged import's. */
const BATCH = "/import/:batch";
const ALL_PATHS = [
  "/",
  "/questions",
  "/cleanup-tasks",
  "/cleanup-tasks/card-payments",
  "/receipts",
  "/receipts/upload",
  "/reconciliation",
  "/month-end/lock",
  "/money",
  "/transactions",
  "/transactions/mercury-comparison",
  "/import",
  BATCH,
  "/reports/profit-and-loss",
  "/reports/balance-sheet",
  "/reports/cash-flow",
  "/reports/general-ledger",
  "/reports/trial-balance",
  "/reports/prior-period-corrections",
  "/accounts",
  "/invoices",
  "/journal-entries",
  "/for-your-accountant",
  "/taxes/tax-money",
  "/taxes/year-end",
  "/taxes/contractors",
  "/taxes/summary",
  "/taxes/mapping",
  "/settings",
  "/chart-of-accounts",
  "/rules",
  "/help",
  // The 404 page is inside the shell, so it has the tabs too.
  "/no-such-page",
];

/** Pages outside the tabs: the welcome screen (outside the shell) and the setup wizard (the shell hides the tabs). */
const NO_TABS: { path: string; url: RegExp; title: RegExp }[] = [
  { path: "/welcome", url: /\/welcome$/, title: /^Welcome to Maslow Books$/ },
  { path: "/onboarding", url: /\/onboarding(\/|$)/, title: /./ },
];

/**
 * The worker's books made ready for the tour: a tax form, so the Taxes pages show their tables (Tax categories
 * stacks on a phone), and a staged import, whose id this is.
 */
const test = tourTest.extend<object, { batchId: string }>({
  batchId: [
    async ({ sharedApp, playwright }, use) => {
      const request = await playwright.request.newContext();
      try {
        await setTaxForm(request, `${sharedApp.url}/api`, "schedule_c");
      } finally {
        await request.dispose();
      }
      await use(await stagedBatch(sharedApp.url));
    },
    { scope: "worker" },
  ],
});

/** Collects console errors and uncaught page errors from here on. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

/** Waits until the page has its title and nothing still says Loading…, so the measure is of the real content. */
async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0);
}

/** The page body never scrolls sideways: not the document, and not <main>, which is the page's scroller. */
async function expectNoSideScroll(page: Page): Promise<void> {
  const [scroll, inner] = await page.evaluate<[number, number]>(
    "[document.documentElement.scrollWidth, window.innerWidth]",
  );
  expect(scroll, `scrollWidth ${scroll} > innerWidth ${inner}`).toBeLessThanOrEqual(inner);
  const main = await page.getByRole("main").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(main.scroll, `<main> scrollWidth ${main.scroll} > ${main.client}`).toBeLessThanOrEqual(main.client);
}

for (const width of [390, 1440]) {
  for (const path of ALL_PATHS) {
    test(`at ${width}px ${path} fits, logs no error, and has the right tabs`, async ({ page, batchId }) => {
      const errors = collectErrors(page);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(path === BATCH ? `/import/${batchId}` : path);
      await settle(page);

      // 1. The page body never scrolls sideways.
      await expectNoSideScroll(page);

      // 2. No console errors.
      expect(errors).toEqual([]);

      // 3. At 390 the five tabs are the bottom bar (none in the header), each 44px or taller.
      if (width === 390) {
        const nav = page.locator("nav[aria-label=Main]");
        await expect(nav).toHaveCount(1);
        await expect(nav).toHaveClass(/mb-bottom-tabs/);
        await expect(page.getByRole("banner").locator("nav[aria-label=Main]")).toHaveCount(0);
        const links = nav.getByRole("link");
        await expect(links).toHaveCount(5);
        for (const link of await links.all()) {
          expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        }
        // An owner grid in its two-line phone layout fits its panel: no sideways scroll there either.
        for (const grid of await page.locator(".mb-grid--stacked").all()) {
          const box = await grid.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
          expect(box.scroll, "the grid scrolls sideways").toBeLessThanOrEqual(box.client);
        }
      }
    });
  }

  for (const { path, url, title } of NO_TABS) {
    test(`at ${width}px ${path} fits, logs no error, and shows no tabs`, async ({ page }) => {
      const errors = collectErrors(page);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(path);
      await settle(page);
      // The page measured is the one asked for (setup resumes at its step; nothing sends it elsewhere).
      await expect(page).toHaveURL(url);
      await expect(page.getByRole("heading", { level: 1 }).first()).toHaveText(title);
      await expectNoSideScroll(page);
      expect(errors).toEqual([]);
      await expect(page.locator("nav[aria-label=Main]")).toHaveCount(0);
    });
  }
}
