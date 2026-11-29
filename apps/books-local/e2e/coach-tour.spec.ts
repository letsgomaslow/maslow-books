import type { Page } from "@playwright/test";
import { expect, tourTest } from "./fixtures.ts";
import { statementFiles } from "./synth-files.ts";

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
];

interface Company {
  id: string;
  name: string;
  kind: string;
  isDemo: boolean;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/**
 * A real import batch in the working books: the first one there, else January's checking CSV staged on the
 * fixture's first bank account (staged only, never posted: the review page is all the tour needs).
 */
async function stagedBatch(base: string): Promise<string> {
  const companies = await getJson<Company[]>(`${base}/api/companies`);
  const working = companies.find((c) => c.kind === "working" && !c.isDemo);
  if (!working) throw new Error("the seed has no working business");
  const api = `${base}/api/companies/${working.id}`;
  const batches = await getJson<{ id: string }[]>(`${api}/imports`);
  if (batches[0]) return batches[0].id;
  const accounts = await getJson<{ id: string; accountClass: string }[]>(`${api}/source-accounts`);
  const checking = accounts.find((a) => a.accountClass === "bank");
  if (!checking) throw new Error("the seed has no bank account");
  const { checkingCsv } = await statementFiles();
  const res = await fetch(`${api}/imports?sourceAccountId=${checking.id}&kind=bank`, {
    method: "POST",
    headers: { "content-type": checkingCsv.mimeType, "x-file-name": encodeURIComponent(checkingCsv.name) },
    body: checkingCsv.buffer,
  });
  if (!res.ok) throw new Error(`staging a statement: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { batchId: string }).batchId;
}

const test = tourTest.extend<object, { batchId: string }>({
  batchId: [async ({ sharedApp }, use) => use(await stagedBatch(sharedApp.url)), { scope: "worker" }],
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

for (const width of [390, 1440]) {
  for (const path of ALL_PATHS) {
    test(`at ${width}px ${path} fits, logs no error, and has the right tabs`, async ({ page, batchId }) => {
      const errors = collectErrors(page);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(path === BATCH ? `/import/${batchId}` : path);
      await settle(page);

      // 1. The page body never scrolls sideways: not the document, and not <main>, which is the page's scroller.
      const [scroll, inner] = await page.evaluate<[number, number]>(
        "[document.documentElement.scrollWidth, window.innerWidth]",
      );
      expect(scroll, `scrollWidth ${scroll} > innerWidth ${inner}`).toBeLessThanOrEqual(inner);
      const main = await page.getByRole("main").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(main.scroll, `<main> scrollWidth ${main.scroll} > ${main.client}`).toBeLessThanOrEqual(main.client);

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
      }
    });
  }
}
