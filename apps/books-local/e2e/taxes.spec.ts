import { readFile } from "node:fs/promises";
import type { Download, Locator, Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { expect, test } from "./fixtures.ts";
import { accountantLink, openArea, openPage } from "./setup.ts";

// A tax-ready year on the Demo business (an S corporation filing Form 1120-S, like the owner): Tax summary, Tax mapping,
// 1099 contractors, Year end with the CPA package, and the next estimated tax date on Home with the Tax money page.
// The demo's four months move with the calendar (the four full months before the month it is built in), so they can
// span two years, and the tax screens' default year may hold only part of them. Each step therefore picks the year
// its data is in, from the demo's own books start: Tax summary, Tax mapping, Year end and the CPA package use the year
// of the last month (left unreviewed, with a payee still uncategorized, and every month has meals); 1099 contractors
// uses the year of the first month (Ada's one card charge). Every amount is read off the page, never typed here.

const BANNER = "Demo business — sample data, not real books";
const DISCLAIMER = "Suggested mapping, not tax advice. Review it with your tax professional.";
/** Fictional tax IDs (constraints: `000-00-0000` / `00-0000000` patterns), with last 4 digits seen nowhere else. */
const TIN = "000-00-4321";
const TIN_MASKED = "•••-••-4321";
const EIN = "00-0001234";
const EIN_MASKED = "••-•••1234";
const TAX_AMOUNT = "1,234.00";

const h1 = (page: Page, name: string): Locator => page.getByRole("heading", { level: 1, name });

/** `12,921.21` / `-40.00` / `2,173.99 (50%)` → cents, by string math. */
function centsOf(text: string): bigint {
  const m = /(-?)([\d,]+)\.(\d{2})/.exec(text);
  if (!m) throw new Error(`no amount in "${text}"`);
  const cents = BigInt(`${(m[2] ?? "").replaceAll(",", "")}${m[3] ?? ""}`);
  return m[1] === "-" ? -cents : cents;
}

const amountIn = async (cell: Locator): Promise<bigint> => centsOf((await cell.textContent()) ?? "");

/** `1292121n` → `12,921.21`, as the screens write money. */
function moneyText(cents: bigint): string {
  const abs = cents < 0n ? -cents : cents;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0n ? "-" : ""}${whole}.${(abs % 100n).toString().padStart(2, "0")}`;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A tax summary line's row (`data-line` is the catalog key) and its Amount cell (the cell after the line number). */
const lineRow = (page: Page, key: string): Locator => page.locator(`tr[data-line="${key}"]`);
const amountCell = (row: Locator): Locator => row.getByRole("cell").nth(1);
/** The row whose header is `name` (the inner locator starts at the page: `has` is matched inside each row). */
const rowNamed = (page: Page, name: string, scope: Page | Locator = page): Locator =>
  scope.getByRole("row").filter({ has: page.getByRole("rowheader", { name, exact: true }) });

/** The seed's window: its books start on the first of its first month and cover four months (demo/seed.ts MONTHS). */
const DEMO_MONTHS = 4;

/** The demo business, and the years of its first and last months, read from its books start date. */
interface DemoYears {
  companyId: string;
  firstYear: number;
  lastYear: number;
}

async function demoYears(page: Page): Promise<DemoYears> {
  const res = await page.request.get("/api/companies");
  const demo = ((await res.json()) as { id: string; isDemo: boolean; booksStartDate: string }[]).find((c) => c.isDemo);
  if (!demo) throw new Error("no demo business");
  const firstYear = Number(demo.booksStartDate.slice(0, 4));
  const firstMonth = Number(demo.booksStartDate.slice(5, 7));
  const lastYear = firstYear + Math.floor((firstMonth - 1 + DEMO_MONTHS - 1) / 12);
  return { companyId: demo.id, firstYear, lastYear };
}

/** Chooses `year` in a tax screen's year picker (a nav link opens the screen on its default year). */
async function pickYear(page: Page, year: number): Promise<void> {
  await page.getByLabel("Tax year").selectOption(String(year));
  await expect(page.getByLabel("Tax year")).toHaveValue(String(year));
}

/** Welcome → Explore the demo business; resolves on its Home. */
async function openDemo(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Explore the demo business" }).click();
  // Built offline on first use through the real import pipeline: allow it the time.
  await expect(page.getByText(BANNER)).toBeVisible({ timeout: 90_000 });
  // Home's h1 is its letter: the page is known by its title.
  await expect(page).toHaveTitle(/^Home · /);
}

/** What step 2 compares against: the software ledger's amount, line 9 and the line 20 total before the move. */
interface Before {
  softwareCents: bigint;
  line9Cents: bigint;
  line20Cents: bigint;
}

/**
 * A line's amount once the summary has loaded: 0 when the line has no activity, so no row (a year holding only the
 * demo's last month has no repairs: Old Mill Hardware is left for review there).
 */
async function lineAmount(page: Page, key: string): Promise<bigint> {
  const row = lineRow(page, key);
  return (await row.count()) === 0 ? 0n : amountIn(amountCell(row));
}

/** Tax summary: form, caveat, disclaimer, meals at full and deductible amounts, K16c's half, and a line 20 drill. */
async function checkTaxSummary(page: Page, year: number): Promise<Before> {
  await openPage(page, "Taxes", "Tax summary");
  await expect(h1(page, "Tax summary")).toBeVisible();
  await pickYear(page, year);
  await expect(page.getByText(`Form 1120-S, ${year}`)).toBeVisible();
  const note = page.getByRole("note").filter({ hasText: DISCLAIMER });
  await expect(note).toBeVisible();
  await expect(note).toContainText("Based on the 2025 form; confirm against the final");

  const meals = lineRow(page, "s.otherDeductionsMeals");
  await expect(meals.getByRole("rowheader")).toContainText("Other deductions — meals");
  await expect(meals.getByRole("cell").nth(2)).toContainText("(50%)");
  const irs = meals.getByRole("link", { name: /^IRS source: Line 20\. Other Deductions/ });
  await expect(irs).toHaveAttribute("href", "https://www.irs.gov/pub/irs-pdf/i1120s.pdf");
  const fullCents = await amountIn(amountCell(meals));
  const deductibleCents = await amountIn(meals.getByRole("cell").nth(2));
  expect(fullCents).toBeGreaterThan(0n);
  expect(deductibleCents * 2n - fullCents).toBeGreaterThanOrEqual(-1n);
  expect(deductibleCents * 2n - fullCents).toBeLessThanOrEqual(1n);
  const k16c = rowNamed(page, "Meals — non-deductible part", page.getByRole("region", { name: "Schedule K" }));
  await expect(k16c.getByRole("cell").nth(1)).toHaveText(moneyText(fullCents - deductibleCents));

  // A line 20 ledger's amount opens the year's lines in the drill drawer.
  const drill = page.getByRole("button", { name: `Meals, ${year}: ${moneyText(fullCents)}` });
  await drill.click();
  const drawer = page.getByRole("dialog", { name: "Meals" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("grid").getByRole("row").nth(1)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  const software = page.getByRole("button", { name: new RegExp(`^Software and Subscriptions, ${year}: `) });
  const before = {
    softwareCents: await amountIn(software),
    line9Cents: await lineAmount(page, "s.repairs"),
    line20Cents: await amountIn(amountCell(rowNamed(page, "Line 20 total"))),
  };
  expect(before.softwareCents).toBeGreaterThan(0n);
  return before;
}

/** Tax mapping: Software and Subscriptions → line 9 for this year only; line 9 grows and line 20 shrinks by its amount. */
async function moveSoftwareToLine9(page: Page, year: number, before: Before): Promise<void> {
  await accountantLink(page, "Tax categories");
  await expect(h1(page, "Tax mapping")).toBeVisible();
  await pickYear(page, year);
  const name = "54020 Software and Subscriptions";
  await page.getByLabel(`Tax line for ${name}`).selectOption({ label: "9 Repairs and maintenance" });
  await expect(page.getByRole("radio", { name: `This year only (${year})` })).toBeChecked();
  await page.getByRole("button", { name: `Save line for ${name}` }).click();
  const row = page.getByRole("row").filter({ hasText: "54020" });
  await expect(row).toContainText("You chose");

  await openPage(page, "Taxes", "Tax summary");
  await expect(h1(page, "Tax summary")).toBeVisible();
  await pickYear(page, year);
  await expect(page.getByText(`Form 1120-S, ${year}`)).toBeVisible();
  const line9 = lineRow(page, "s.repairs");
  await expect(amountCell(line9)).toHaveText(moneyText(before.line9Cents + before.softwareCents));
  await expect(amountCell(rowNamed(page, "Line 20 total"))).toHaveText(
    moneyText(before.line20Cents - before.softwareCents),
  );
}

/** The contractors table's row for Ada Contracting. */
const adaRow = (page: Page): Locator =>
  page
    .getByRole("table", { name: "1099 contractors" })
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Ada Contracting", exact: true }) });

/** Opens Ada's 1099 details; resolves on the panel. */
async function openAda(page: Page): Promise<Locator> {
  await adaRow(page).getByRole("button", { name: "Ada Contracting", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Ada Contracting" });
  await expect(panel).toBeVisible();
  return panel;
}

/** Save payee; resolves once the panel has closed. */
async function savePayee(page: Page, panel: Locator): Promise<void> {
  await panel.getByRole("button", { name: "Save payee" }).click();
  await expect(page.getByText("Ada Contracting saved")).toBeVisible();
  await expect(panel).toHaveCount(0);
}

/**
 * 1099 contractors, in the year of the demo's first month (Ada's card charge; every month pays her over the 1099
 * threshold by ACH): mark Ada, then TIN and W-9, then address and entity type → "Needs a 1099"; the TIN stays masked.
 */
async function completeAda(page: Page, year: number): Promise<void> {
  await openPage(page, "Taxes", "1099 contractors");
  await expect(h1(page, "1099 contractors")).toBeVisible();
  await pickYear(page, year);
  await page.getByRole("button", { name: "Find contractors" }).click();
  const finder = page.getByRole("dialog", { name: "Find contractors" });
  await finder.getByRole("button", { name: "Mark Ada Contracting as contractor" }).click();
  await expect(page.getByText("Ada Contracting marked as a contractor")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(finder).toHaveCount(0);
  // Status order F20: what's missing, in the engine's order; the one card charge is excluded with its reason.
  await expect(adaRow(page)).toContainText("Missing: Tax ID, W-9, address, entity type");
  await expect(adaRow(page)).toContainText(/Card payment [\d,]+\.\d{2}/);

  let panel = await openAda(page);
  await panel.getByLabel("Tax ID type").selectOption({ label: "SSN" });
  await panel.getByLabel("Tax ID", { exact: true }).fill(TIN);
  await panel.getByLabel("W-9 received").fill(`${year}-01-15`);
  await savePayee(page, panel);
  await expect(adaRow(page)).toContainText("Missing: address, entity type");
  await expect(adaRow(page)).toContainText(TIN_MASKED);
  await expect(adaRow(page)).not.toContainText(TIN);

  panel = await openAda(page);
  await expect(panel.getByText(TIN_MASKED, { exact: true })).toBeVisible();
  await expect(panel.getByText(TIN)).toHaveCount(0);
  await panel.getByRole("button", { name: "Show tax ID" }).click();
  await expect(panel.getByText(TIN, { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Hide tax ID" }).click();
  await expect(panel.getByText(TIN)).toHaveCount(0);
  await panel.getByLabel("Entity type").selectOption({ label: "Individual" });
  await panel.getByLabel("Street").fill("1 Example Lane");
  await panel.getByLabel("City").fill("Sampletown");
  await panel.getByLabel("State").selectOption("OR");
  await panel.getByLabel("ZIP").fill("97000");
  await savePayee(page, panel);
  await expect(adaRow(page)).toContainText("Needs a 1099");
}

/** A year-end check by its label: its status word (with the glyph sighted readers see). */
const yearEndItem = (page: Page, label: string): Locator =>
  page.getByRole("listitem").filter({ has: page.getByRole("link", { name: label, exact: true }) });

/**
 * Year end, in the year of the demo's last month. What that month leaves open is ✗: it is unreviewed, Café Rouge (in
 * every month) is left uncategorized on Uncategorized Cash Outflow (which is never listed as needing a tax category), and the demo never closes
 * its books. The rest is ✓: card payments are matched, Ada was completed in step 3 (her ACH in every month is over
 * the threshold) and the demo's profile is whole.
 */
async function checkYearEnd(page: Page, year: number): Promise<void> {
  await openPage(page, "Taxes", "Send to your accountant");
  await pickYear(page, year);
  await expect(h1(page, "Send to your accountant")).toBeVisible();
  const todo = ["All transactions reviewed", "No uncategorized balance", "Books locked through Dec 31"];
  const done = [
    "Every category with activity has a tax category",
    "Transfers clear to zero",
    "Bank accounts match statements through Dec 31",
    "Business details complete",
  ];
  for (const label of todo) await expect(yearEndItem(page, label)).toContainText("✗ To do");
  for (const label of done) await expect(yearEndItem(page, label)).toContainText("✓ Done");
  // A5: the demo's other payees paid over the threshold are unchecked, so 1099 needs a look rather than counting as done.
  await expect(yearEndItem(page, "1099 contractors complete")).toContainText("Needs a look");
  await expect(page.getByText(`${todo.length} of ${todo.length + done.length + 1} checks still to do`)).toBeVisible();
  await expect(page.getByRole("link", { name: "No uncategorized balance", exact: true })).toHaveAttribute(
    "href",
    new RegExp(`^/reports/general-ledger\\?from=${year}-01-01&to=${year}-12-31&ledger=[0-9a-f-]{36}$`),
  );
}

/** Download anyway (not ready) → choose receipts (asked, never assumed) → Download; resolves with the zip's files by path. */
async function downloadPackage(page: Page, year: number): Promise<Record<string, Uint8Array>> {
  await page.getByRole("button", { name: "Download anyway (not ready)" }).click();
  const dialog = page.getByRole("dialog", { name: `Package for your accountant, ${year}` });
  const download = dialog.getByRole("button", { name: "Download", exact: true });
  await expect(download).toHaveAttribute("aria-disabled", "true");
  await dialog.getByRole("radio", { name: "Include receipts" }).check();
  const downloading: Promise<Download> = page.waitForEvent("download");
  await download.click();
  const saved = await downloading;
  expect(saved.suggestedFilename()).toMatch(new RegExp(`-${year}-cpa-package\\.zip$`));
  await expect(page.getByRole("status", { name: "Package for your accountant download" })).toContainText("Downloaded");
  const path = await saved.path();
  return unzipSync(new Uint8Array(await readFile(path)));
}

/** The package: README and tax summary present; the TIN and EIN only masked, in every file (decision O2). */
async function checkPackage(page: Page, year: number): Promise<void> {
  const files = await downloadPackage(page, year);
  const text = (path: string): string => {
    const bytes = files[path];
    if (!bytes) throw new Error(`${path} is not in the package (it has ${Object.keys(files).join(", ")})`);
    return strFromU8(bytes);
  };
  expect(text("README.txt")).toContain("Tax ID numbers are masked");
  const summary = text(`tax/tax-summary-s_corp_1120s-${year}.csv`);
  expect(summary).toContain(DISCLAIMER);
  // Step 2's choice reaches the package: the software ledger is on line 9.
  expect(summary).toMatch(new RegExp(`^s_corp_1120s,${year},9,Repairs and maintenance,.*54020 Software`, "m"));
  expect(text(`1099/contractors-${year}.csv`)).toContain(TIN_MASKED);
  expect(text("business-details.txt")).toContain(EIN_MASKED);
  const leaks = ["000-00-4321", "000004321", EIN, "000001234"];
  for (const [path, bytes] of Object.entries(files)) {
    // Latin-1 keeps every byte (receipt images included) as one character, so a match is the digits themselves.
    const all = strFromU8(bytes, true);
    for (const leak of leaks) expect(all.includes(leak), `${path} contains ${leak}`).toBe(false);
  }
}

/** The demo's own EIN is all zeros: a distinct fictional one makes "only masked" checkable in the package. */
async function setFictionalEin(page: Page, companyId: string): Promise<void> {
  const res = await page.request.put(`/api/companies/${companyId}/business-profile`, { data: { ein: EIN } });
  expect(res.ok()).toBe(true);
}

/** Reports → Prior-period corrections renders (the demo has none). */
async function checkCorrections(page: Page): Promise<void> {
  await accountantLink(page, "Fixes in a later month");
  await expect(h1(page, "Prior-period corrections")).toBeVisible();
  await expect(page.getByText("No prior-period corrections")).toBeVisible();
}

/** Home's Coming up line for the next estimated tax date, its link to Tax money, and the amount entered there. */
async function checkTaxMoney(page: Page): Promise<void> {
  await openArea(page, "Home");
  const coming = page.getByRole("region", { name: "Coming up" });
  const line = coming.getByRole("listitem").filter({ has: page.getByRole("link", { name: /^Estimated tax/ }) });
  await expect(line).toContainText("Estimated tax No amount entered yet.");
  // `Jan 15` in this year, else `Jan 15, 2027`; the Tax money panel labels each amount with the long date.
  const next = (await line.locator(".mb-coming__when").textContent()) ?? "";
  expect(next).toMatch(/^[A-Z][a-z]{2} \d{1,2}(, \d{4})?$/);
  await line.getByRole("link", { name: "Estimated tax" }).click();
  await expect(page).toHaveURL(/\/taxes\/tax-money$/);
  await expect(page.getByRole("heading", { level: 1, name: "Tax money" })).toBeVisible();
  // The next payment leads the page, which opens at its top (not at Home's scroll offset); with no amount yet its
  // button adds one.
  await expect(page.getByRole("heading", { level: 2, name: "No amount entered" })).toBeInViewport();

  await page.getByRole("button", { name: "Add your accountant's amount" }).click();
  const panel = page.getByRole("dialog", { name: "Change amounts" });
  await panel.getByLabel("Tax account").selectOption({ label: "Everyday Checking ••1111" });
  await panel.getByLabel(new RegExp(`^${escapeRe(next)}(, \\d{4})? \\(`)).fill(TAX_AMOUNT);
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Tax money saved")).toBeVisible();
  await expect(panel).toHaveCount(0);

  await openArea(page, "Home");
  const entered = coming.getByRole("listitem").filter({ hasText: next });
  await expect(entered.getByRole("link", { name: `Estimated tax, $${TAX_AMOUNT}` })).toBeVisible();
  await expect(entered).toContainText("set aside so far.");

  // Back on Tax money the hero shows the amount and the bar against the tax account.
  await entered.getByRole("link", { name: `Estimated tax, $${TAX_AMOUNT}` }).click();
  await expect(page.getByRole("heading", { level: 2, name: `Estimated tax: $${TAX_AMOUNT}` })).toBeVisible();
  await expect(page.getByRole("img", { name: /set aside/ })).toBeVisible();
}

test.describe("a tax-ready year on the demo business", () => {
  test.use({ seedWith: "empty" });

  test("11. taxes: summary, mapping, 1099 contractors, year end with the CPA package, and tax money on Home", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openDemo(page);
    const { companyId, firstYear, lastYear } = await demoYears(page);
    const before = await test.step("Tax summary", () => checkTaxSummary(page, lastYear));
    await test.step("Tax mapping", () => moveSoftwareToLine9(page, lastYear, before));
    await test.step("1099 contractors", () => completeAda(page, firstYear));
    await test.step("Year end", () => checkYearEnd(page, lastYear));
    await test.step("CPA package", async () => {
      await setFictionalEin(page, companyId);
      await checkPackage(page, lastYear);
    });
    await test.step("Prior-period corrections", () => checkCorrections(page));
    await test.step("Estimated tax dates and tax money", () => checkTaxMoney(page));
  });
});
