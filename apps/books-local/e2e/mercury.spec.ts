import type { Locator, Page } from "@playwright/test";
// Deep imports, never the books-core barrel: it would load PGlite in the Playwright runner (ruling G16).
import { localToday } from "../../../packages/books-core/src/dates.ts";
import { MERCURY_BOOKS_END } from "../../../packages/books-core/src/mercury/books-pull.ts";
import type { MercuryMock } from "../../../packages/books-core/test/support/mock-server.ts";
import { expect, test } from "./fixtures.ts";
import {
  booksEntry,
  CARD,
  CHECKING,
  exportTxns,
  type MercuryWorld,
  ORG_NAME,
  ORGANIZATION,
  paid,
  serveWorld,
} from "./mock-mercury.ts";

// The mini fixture's working books (its latest export entry is Mar 1, 2026, so the daily sync starts Mar 2) and a
// local mock Mercury. Never the real API: the server's BOOKS_MERCURY_BASE_URL is the mock, the token a fake.
test.use({ mercury: true });

/** Fake, and only ever sent to the mock. */
const TOKEN = "secret-token:e2e-not-real-0000abcd";
/** Three checking payments after the export: what the sync brings in. */
const NEW = [
  paid("m-e2e-1", CHECKING, "2026-03-05", -42, "Northwind Cloud"),
  paid("m-e2e-2", CHECKING, "2026-03-10", -18.5, "Maplewood Print Shop"),
  paid("m-e2e-3", CHECKING, "2026-03-15", -99, "Bluebird Office Supply"),
];

function checkingWorld(): MercuryWorld {
  return {
    depository: [{ id: CHECKING, name: "Mercury Checking", kind: "checking" }],
    credit: [],
    txns: [...exportTxns(CHECKING), ...NEW],
    statements: {},
    ignoreAccountFilter: false,
    ignoreDates: false,
    organization: ORGANIZATION,
    booksEntries: [],
  };
}

function mock(m: MercuryMock | null): MercuryMock {
  if (!m) throw new Error("this spec needs the mock Mercury (test.use({ mercury: true }))");
  return m;
}

const mercurySection = (page: Page): Locator => page.getByRole("region", { name: "Mercury connection" });

/** The first sync mapped Checking by its overlap with the export, and confirmed its sign; resolves with the table. */
async function expectCheckingMapped(section: Locator): Promise<Locator> {
  const table = section.getByRole("table", { name: "Mercury accounts" });
  await expect(table.getByRole("row").filter({ hasText: "Mercury Checking" })).toContainText(
    /Amounts confirmed against \d+ transactions already in your books/,
  );
  return table;
}

/**
 * Settings → Mercury connection: paste the token, which starts the first sync (it lists Mercury's accounts, maps
 * Checking by its overlap with the export, and brings in what's new), then Test connection reads the organization.
 * The mock answers the look back over the export whatever its dates during that first sync (the fixture's dates are
 * fixed; the look back moves with today). Resolves with the section once the first sync has said what it brought.
 */
async function connect(page: Page, world: MercuryWorld): Promise<Locator> {
  await page.goto("/settings");
  const section = mercurySection(page);
  await section.getByRole("button", { name: "Add token" }).click();
  const dialog = page.getByRole("dialog", { name: "Connect Mercury" });
  await dialog.getByLabel("Mercury API token").fill(TOKEN);
  world.ignoreDates = true;
  await dialog.getByRole("button", { name: "Save token" }).click();
  await expect(section).toContainText("Token saved · token ••••abcd");
  await expect(section.getByRole("status").filter({ hasText: /^Connected\./ })).toBeVisible();
  world.ignoreDates = false;
  await section.getByRole("button", { name: "Test connection" }).click();
  await expect(section).toContainText(`Connected to ${ORG_NAME} · token ••••abcd`);
  return section;
}

/** Transactions from Feb 1, 2026 on: the header's count. */
async function countSinceFebruary(page: Page): Promise<string> {
  await page.goto("/transactions?from=2026-02-01&to=2099-12-31");
  const count = page.getByRole("banner").getByText(/^\d+ transactions?$/);
  await expect(count).toBeVisible();
  return (await count.textContent()) ?? "";
}

/** The header's Sync, on Settings: waits for the run, then Daily sync's headline says how many it brought. */
async function sync(page: Page, expected: string): Promise<void> {
  await page.goto("/settings");
  const done = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/mercury/sync"));
  await page.getByRole("banner").getByRole("button", { name: "Sync", exact: true }).click();
  expect((await done).ok()).toBe(true);
  const daily = page.getByRole("region", { name: "Daily sync" });
  await expect(daily.getByText(/^Last synced /)).toHaveText(new RegExp(` · ${expected}$`));
}

test("8. Mercury daily sync: connect, map by overlap, sync 3 new, the export's rows are not booked twice", async ({
  page,
  mercuryMock,
}) => {
  test.setTimeout(120_000);
  const world = checkingWorld();
  serveWorld(mock(mercuryMock), world);
  // E7, E8 and E9 (Feb 1, Feb 10, Mar 1) are the export's checking rows from Feb on.
  expect(await countSinceFebruary(page)).toBe("3 transactions");

  // Saving the token is the first sync: it brings the 3 new payments in.
  const section = await connect(page, world);
  await expectCheckingMapped(section);
  await expect(section.getByRole("status").filter({ hasText: /^Connected\./ })).toHaveText(
    "Connected. 1 account, 3 transactions waiting for your OK.",
  );
  await expect(section.getByRole("listitem").filter({ hasText: "Mercury Checking:" })).toHaveText(
    "Mercury Checking: Synced",
  );
  // The overlap re-read Mar 1's E9 (and the window before it): recognized by its banking id, not booked again.
  expect(await countSinceFebruary(page)).toBe("6 transactions");
  for (const t of NEW)
    await expect(page.getByRole("grid", { name: "Transactions" })).toContainText(t.counterpartyName ?? "");

  await sync(page, "0 new transactions");
  expect(await countSinceFebruary(page)).toBe("6 transactions");
});

test("8. Fill from Mercury: the legal name from Mercury, the EIN shown masked", async ({ page, mercuryMock }) => {
  const world = checkingWorld();
  serveWorld(mock(mercuryMock), world);
  await connect(page, world);
  const business = page.getByRole("region", { name: "Business details" });
  await business.getByRole("button", { name: "Fill from Mercury" }).click();
  const dialog = page.getByRole("dialog", { name: "Fill from Mercury" });
  await expect(dialog.getByRole("row").filter({ hasText: "Legal business name" })).toContainText(ORG_NAME);
  await expect(dialog.getByRole("row").filter({ hasText: "EIN" })).toContainText("••-•••6789");
  await expect(dialog).not.toContainText("12-3456789");
  await expect(dialog.getByRole("checkbox", { name: "Use Mercury's EIN" })).toBeChecked();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(business).toContainText(ORG_NAME);
  await expect(business).toContainText("••-•••6789");
  await expect(business).not.toContainText("12-3456789");
});

/**
 * After Mercury Books ends (Dec 31, 2026) the daily sync no longer pulls its categorizations: "Pull again" reads
 * them once more, and the comparison says it is final.
 */
async function pullAfterBooksEnded(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Pull again" }).click();
  const final = page.getByRole("note").filter({ hasText: "Mercury Books ended" });
  await expect(final).toHaveText("Mercury Books ended on Dec 31, 2026; this comparison is final.");
}

test("8. Mercury comparison: the agreement headline, and Use Mercury's recategorizes one row", async ({
  page,
  mercuryMock,
}) => {
  test.setTimeout(120_000);
  const world = checkingWorld();
  // Mercury Books put all three on Software and Subscriptions; the sync leaves them uncategorized.
  world.booksEntries = NEW.map((t) => booksEntry(t, "54020"));
  serveWorld(mock(mercuryMock), world);
  await expectCheckingMapped(await connect(page, world));

  await page.getByRole("navigation", { name: "Books" }).getByRole("link", { name: "Mercury comparison" }).click();
  if (localToday() > MERCURY_BOOKS_END) await pullAfterBooksEnded(page);
  await expect(page.getByText("We agree with Mercury Books on 0% of 3 transactions")).toBeVisible();
  const rows = page.getByRole("table", { name: "Transactions compared" }).getByRole("row");
  await page.getByRole("button", { name: "Use Mercury's for Northwind Cloud" }).click();
  await expect(rows.filter({ hasText: "Northwind Cloud" })).toContainText("Used Mercury's");
  await expect(page.getByText("We agree with Mercury Books on 33.3% of 3 transactions")).toBeVisible();

  await page.goto("/transactions?from=2026-03-01&to=2026-03-31");
  await expect(
    page.getByRole("button", { name: /^Change category for Northwind Cloud, currently Software and Subscriptions/ }),
  ).toBeVisible();
});

test("9. card sign stop: a card whose amounts flip against the overlap is paused, and nothing posts for it", async ({
  page,
  mercuryMock,
}) => {
  test.setTimeout(120_000);
  const world = checkingWorld();
  const [bistro, software] = exportTxns(CARD);
  if (!bistro || !software) throw new Error("the mini fixture has two card transactions");
  world.credit = [{ id: CARD, name: "Mercury Credit" }];
  // Mercury now lists the card's export rows with the opposite sign, and one new charge.
  const flipped = [bistro, software].map((t) => ({ ...t, amount: -t.amount }));
  world.txns.push(...flipped, paid("m-e2e-card", CARD, "2026-03-08", -12, "Kestrel Analytics"));
  // A closed statement that ties out with the amounts as the books hold them: the two methods disagree.
  world.statements[CARD] = [
    {
      startDate: "2026-01-01",
      endDate: "2026-01-31",
      startingBalance: -100,
      endingBalance: -100 + software.amount,
      transactions: [{ id: software.id, amount: software.amount }],
    },
  ];
  serveWorld(mock(mercuryMock), world);
  const table = await expectCheckingMapped(await connect(page, world));
  // Two card rows overlap the books (too few to map on their own): the card is suggested by name, and confirmed.
  world.ignoreDates = true;
  await table.getByRole("button", { name: "Confirm Mercury Credit for Mercury Credit" }).click();
  await expect(table.getByRole("row").filter({ hasText: "Mercury Credit" })).toContainText(
    "Card sync paused: we couldn't confirm how Mercury signs this card's amounts. Nothing was posted for Mercury Credit.",
  );
  world.ignoreDates = false;
  // The first sync brought Checking's 3; this one brings nothing for the paused card.
  await sync(page, "0 new transactions");
  const accounts = mercurySection(page).getByRole("list").filter({ hasText: "Mercury Credit:" });
  await expect(accounts.getByRole("listitem").filter({ hasText: "Mercury Credit:" })).toHaveText(
    "Mercury Credit: Paused: card sign",
  );
  await page.goto("/transactions?from=2026-03-01&to=2026-03-31");
  await expect(page.getByRole("grid", { name: "Transactions" })).toContainText("Northwind Cloud");
  await expect(page.getByRole("grid", { name: "Transactions" })).not.toContainText("Kestrel Analytics");
});
