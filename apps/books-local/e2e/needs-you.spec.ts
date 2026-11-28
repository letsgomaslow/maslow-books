import type { APIRequestContext, Locator, Page } from "@playwright/test";
// Deep imports, never the books-core barrel: it would load PGlite in the Playwright runner (ruling G16).
import { localToday } from "../../../packages/books-core/src/dates.ts";
import { expect, test } from "./fixtures.ts";
import { connect, mock } from "./mercury-steps.ts";
import { CHECKING, type MercuryWorld, ORGANIZATION, paid, serveWorld } from "./mock-mercury.ts";
import { openAiSettings, useTestProvider } from "./setup.ts";
import { writeSchemaAnswer } from "./synth-files.ts";

// A business that starts this month, so no month has ended: nothing is ready to lock and no year waits for the CPA,
// and an empty "Needs you" is "All caught up". The mini fixture can't get there (its cleanup tasks and 2025 year end).
test.use({ mercury: true, seedWith: "empty" });

const TODAY = localToday();
/** Three new checking payments from two payees. */
const NEW = [
  paid("m-ny-1", CHECKING, TODAY, -42, "Northwind Cloud"),
  paid("m-ny-2", CHECKING, TODAY, -42, "Northwind Cloud"),
  paid("m-ny-3", CHECKING, TODAY, -23.4, "Harbor Cafe"),
];
/** The payee groups as the list (and the AI) sees them: `groupKey` of the description. */
const NORTHWIND = "NORTHWIND CLOUD";
const HARBOR = "HARBOR CAFE";

/** The test provider's answer for the categorize step: both payee groups, sure. */
const AUTO_CATEGORIES = {
  suggestions: [
    { group: `${NORTHWIND} (out)`, ledgerName: "Software and Subscriptions", sure: true, why: "Cloud software" },
    { group: `${HARBOR} (out)`, ledgerName: "Meals", sure: true, why: "A cafe" },
  ],
};

function checkingWorld(): MercuryWorld {
  return {
    depository: [{ id: CHECKING, name: "Mercury Checking", kind: "checking" }],
    credit: [],
    txns: [],
    statements: {},
    ignoreAccountFilter: false,
    ignoreDates: false,
    organization: ORGANIZATION,
    booksEntries: [],
  };
}

async function createBusiness(request: APIRequestContext): Promise<void> {
  const res = await request.post("/api/companies", {
    data: { name: "Acme Design LLC", booksStartDate: `${TODAY.slice(0, 7)}-01` },
  });
  if (!res.ok()) throw new Error(`POST /api/companies: ${res.status()} ${await res.text()}`);
}

const needsYou = (page: Page): Locator => page.getByRole("region", { name: "Needs you" });
const banner = (page: Page): Locator => page.getByRole("banner");
const nav = (page: Page): Locator => page.getByRole("navigation", { name: "Books" });

/** The header's Sync; resolves once the run (its categorize step too) is over and the header says "Synced". */
async function syncFromHeader(page: Page): Promise<void> {
  const done = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/mercury/sync"));
  await banner(page).getByRole("button", { name: "Sync", exact: true }).click();
  expect((await done).ok()).toBe(true);
  await expect(banner(page).getByRole("button", { name: "Categorizing…" })).toHaveCount(0);
  await expect(banner(page).getByRole("button", { name: "Sync", exact: true })).toBeVisible();
  await expect(banner(page).getByText(/^Synced /)).toBeVisible();
}

/**
 * Connect Mercury and add its checking account from Needs you. A new account's sign has no evidence yet, so its first
 * rows wait for the owner's OK (ruling C2-4): the owner posts them, and they land in Uncategorized.
 */
async function postedUncategorized(page: Page, world: MercuryWorld): Promise<void> {
  await connect(page, world);
  await page.goto("/");
  await needsYou(page).getByRole("button", { name: "Add Mercury Checking" }).click();
  await expect(needsYou(page)).toContainText("All caught up.");
  world.txns.push(...NEW);
  await syncFromHeader(page);
  await needsYou(page)
    .getByRole("link", { name: "Continue where you left off: Mercury: Mercury Checking, 3 rows" })
    .click();
  await page.getByRole("button", { name: "Add 3 transactions" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added 3" })).toBeVisible();
  await nav(page).getByRole("link", { name: "Home" }).click();
  await expect(needsYou(page)).toContainText("3 need a category");
}

/** With the test provider on: its answer for both groups, then the header's Sync; resolves with Home's list. */
async function syncWithAi(page: Page, aiDir: string): Promise<Locator> {
  await writeSchemaAnswer(aiDir, "auto_categories", AUTO_CATEGORIES);
  await syncFromHeader(page);
  await nav(page).getByRole("link", { name: "Home" }).click();
  const list = needsYou(page);
  await expect(list.getByText("3 waiting for your OK: check and approve")).toBeVisible();
  return list;
}

/** One payee's group row (not the "check and approve" item around them all). */
const group = (list: Locator, label: string): Locator =>
  list.getByRole("listitem").filter({ hasText: label, hasNotText: "waiting for your OK" });

test("13. Sync categorizes new transactions and you approve them", async ({ page, mercuryMock, app }) => {
  test.setTimeout(120_000);
  const world = checkingWorld();
  serveWorld(mock(mercuryMock), world);
  await createBusiness(page.request);
  await postedUncategorized(page, world);
  await useTestProvider(await openAiSettings(page));
  const list = await syncWithAi(page, app.aiDir);

  await expect(group(list, NORTHWIND)).toContainText("Software and Subscriptions");
  await expect(group(list, NORTHWIND)).toContainText("AI");
  await expect(group(list, HARBOR)).toContainText("Meals");
  await expect(list.getByText("AI", { exact: true })).toHaveCount(2);
  await expect(list.getByRole("button", { name: `Approve 2 from ${NORTHWIND}` })).toBeVisible();

  await list.getByRole("button", { name: "Approve all 3" }).click();
  await expect(list).toContainText(/All caught up\. Synced /);
});

test("14. Change a group with Always do this, then Undo", async ({ page, mercuryMock, app }) => {
  test.setTimeout(120_000);
  const world = checkingWorld();
  serveWorld(mock(mercuryMock), world);
  await createBusiness(page.request);
  await postedUncategorized(page, world);
  await useTestProvider(await openAiSettings(page));
  const list = await syncWithAi(page, app.aiDir);

  await list.getByRole("button", { name: `Change ${NORTHWIND}` }).click();
  await list.getByRole("checkbox", { name: `Always do this for ${NORTHWIND}` }).check();
  await list.getByRole("combobox", { name: `Category for ${NORTHWIND}` }).fill("Computers and Hardware");
  await page.keyboard.press("Enter");
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(list.getByText("1 waiting for your OK: check and approve")).toBeVisible();

  // "Always do this" saved a rule from the payee; the toast's Undo (still up: Rules is a link away) takes both back.
  await nav(page).getByRole("link", { name: "Rules" }).click();
  const rule = page.getByRole("table", { name: "Rules" }).getByRole("row").filter({ hasText: "Northwind Cloud" });
  await expect(rule).toContainText(NORTHWIND);
  await expect(rule).toContainText("When a money out description contains");
  await expect(rule).toContainText("Computers and Hardware");
  await undo.click();
  await expect(page.getByText("Undone.", { exact: true })).toBeVisible();
  await expect(page.getByText("No rules yet")).toBeVisible();
  await expect(page.getByRole("table", { name: "Rules" })).toHaveCount(0);

  await nav(page).getByRole("link", { name: "Home" }).click();
  await expect(list.getByText("3 waiting for your OK: check and approve")).toBeVisible();
  await expect(group(list, NORTHWIND)).toContainText("Software and Subscriptions");
  await expect(group(list, NORTHWIND)).toContainText("AI");
  await expect(list.getByRole("button", { name: `Approve 2 from ${NORTHWIND}` })).toBeVisible();
});
