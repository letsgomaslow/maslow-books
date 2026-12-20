// Shared steps for the import, AI and receipt specs: a business made through the app's own API (onboarding itself is
// spec 1's subject), and the UI steps an owner takes to import a statement or turn on an AI provider.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect } from "./fixtures.ts";
import { BOOKS_START, CARD_NAME, CHECKING_NAME, statementFiles, type UploadFile } from "./synth-files.ts";

export interface Books {
  companyId: string;
  checkingId: string;
  cardId: string;
}

async function postJson<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(path, { data });
  if (!res.ok()) throw new Error(`POST ${path}: ${res.status()} ${await res.text()}`);
  return (await res.json()) as T;
}

/** The day before the books start: each account's opening balance is dated there, so the first statement connects. */
const OPENING_DATE = "2025-12-31";

/**
 * "Acme Design LLC" with Everyday Checking and Summit Card, opened at the statements' beginning balances; with `null`,
 * both accounts have no starting balance.
 */
export async function createBooks(
  request: APIRequestContext,
  opening: { checkingCents: bigint; cardCents: bigint } | null,
): Promise<Books> {
  const company = await postJson<{ id: string }>(request, "/api/companies", {
    name: "Acme Design LLC",
    booksStartDate: BOOKS_START,
  });
  const account = (kind: string, name: string, cents: bigint | null) =>
    postJson<{ id: string }>(request, `/api/companies/${company.id}/source-accounts`, {
      kind,
      name,
      ...(cents === null ? {} : { openingBalance: { date: OPENING_DATE, amountCents: cents.toString() } }),
    });
  const checking = await account("checking", CHECKING_NAME, opening?.checkingCents ?? null);
  const card = await account("creditCard", CARD_NAME, opening?.cardCents ?? null);
  return { companyId: company.id, checkingId: checking.id, cardId: card.id };
}

export type AreaName = "Home" | "Questions" | "Money" | "Taxes" | "Settings";

/** The five tabs: in the header when wide, in the bottom bar below 800px (only one is in the page at a time). */
export const mainNav = (page: Page): Locator => page.getByRole("navigation", { name: "Main" });

/** Opens an area by its tab. The Questions tab's name may carry its count ("Questions, 2 waiting"). */
export async function openArea(page: Page, area: AreaName): Promise<void> {
  await mainNav(page)
    .getByRole("link", { name: new RegExp(`^${area}(, \\d+ waiting)?$`) })
    .click();
}

/** Questions → a section's link: "To fix", "Receipts to match" or "Wrap up a month" (its card or "Open Wrap up"). */
export async function openQuestion(page: Page, section: "To fix" | "Receipts to match" | "Wrap up a month") {
  await openArea(page, "Questions");
  await page.getByRole("region", { name: section }).getByRole("link").first().click();
}

/** An area's pill ("In this section", under the page title): opens the area by its tab, then the pill. */
export async function openPage(page: Page, area: AreaName, pill: string): Promise<void> {
  await openArea(page, area);
  await page
    .getByRole("navigation", { name: "In this section" })
    .getByRole("link", { name: pill, exact: true })
    .click();
}

/** One of Money's three reports by its accounting name: Money › Overview, then that report's link. */
export async function openReport(page: Page, name: "Profit & loss" | "Balance sheet" | "Cash flow"): Promise<void> {
  await openPage(page, "Money", "Overview");
  await page.getByRole("main").getByRole("link").filter({ hasText: name }).click();
}

/**
 * One of the accountant's pages: Money › For your accountant, then that page's fold and its "Open …" link. Tax
 * categories moved to Taxes, so it opens from its pill there.
 */
export async function accountantLink(page: Page, name: string): Promise<void> {
  if (name === "Tax categories") return openPage(page, "Taxes", name);
  await openPage(page, "Money", "For your accountant");
  await page.locator("summary").filter({ hasText: name }).first().click();
  await page.getByRole("link", { name: `Open ${name}`, exact: true }).click();
}

/** Money › Transactions → "Add transactions" in its page header (the empty list offers the same link). */
export async function openImport(page: Page): Promise<void> {
  await openPage(page, "Money", "Transactions");
  await page.getByRole("main").getByRole("link", { name: "Add transactions" }).first().click();
}

/** Import → the statement kind → the account → the file. Resolves once the file is chosen. */
export async function chooseStatement(page: Page, kind: "bank" | "card", account: string, file: UploadFile) {
  await openImport(page);
  const choice = kind === "bank" ? "Bank account statement" : "Credit card statement";
  await page.getByRole("button", { name: new RegExp(`^${choice}`) }).click();
  await page.getByRole("radio", { name: account }).check();
  await page.getByLabel("Choose statement files (QuickBooks file, CSV or PDF)").setInputFiles(file);
}

/** `chooseStatement`, then resolves on the review, once "Matches your statement" has loaded. */
export async function uploadStatement(page: Page, kind: "bank" | "card", account: string, file: UploadFile) {
  await chooseStatement(page, kind, account, file);
  await expect(page.getByRole("heading", { level: 1, name: "Review import" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Matches your statement" })).toBeVisible();
}

/** "Add N transactions" on the review; resolves once the summary shows "Added N". */
export async function postImport(page: Page, n: number): Promise<void> {
  await page.getByRole("button", { name: `Add ${n} transaction${n === 1 ? "" : "s"}` }).click();
  await expect(page.getByRole("status").filter({ hasText: `Added ${n}` })).toBeVisible();
}

/** The review's rows table. */
export const reviewRows = (page: Page): Locator => page.getByRole("region", { name: "Rows" }).getByRole("row");

/** Settings → AI providers. */
export async function openAiSettings(page: Page): Promise<Locator> {
  await openArea(page, "Settings");
  const section = page.getByRole("region", { name: "AI providers" });
  await expect(section).toBeVisible();
  return section;
}

/**
 * The test provider: "Check again" (the listing never claims Connected unasked, rulings P17 and E-4), then
 * "Connected", turned on and made the default provider.
 */
export async function useTestProvider(section: Locator): Promise<void> {
  const row = section.getByRole("group", { name: "Test provider" });
  await expect(row).toContainText("Not checked yet");
  await row.getByRole("button", { name: "Check again" }).click();
  await expect(row).toContainText("Connected");
  const toggle = row.getByRole("switch", { name: "Use Test provider" });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await section.getByLabel("Default provider").selectOption({ label: "Test provider" });
  await expect(section.getByLabel("Default provider")).toHaveValue("fake");
}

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
export async function stagedBatch(base: string): Promise<string> {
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

/**
 * Sets the working books' tax form (the business profile's tax classification), so the Taxes pages have lines. `api`
 * is the API's base: `/api` from a page's request (its baseURL), or the server's URL plus `/api` from a worker.
 */
export async function setTaxForm(request: APIRequestContext, api: string, form: string): Promise<void> {
  const companies = (await (await request.get(`${api}/companies`)).json()) as Company[];
  const working = companies.find((c) => c.kind === "working" && !c.isDemo);
  if (!working) throw new Error("the seed has no working business");
  const res = await request.put(`${api}/companies/${working.id}/business-profile`, {
    data: { taxClassification: form },
  });
  if (!res.ok()) throw new Error(`setting the tax form: ${res.status()} ${await res.text()}`);
}
