// Shared steps for the import, AI and receipt specs: a business made through the app's own API (onboarding itself is
// spec 1's subject), and the UI steps an owner takes to import a statement or turn on an AI provider.
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect } from "./fixtures.ts";
import { BOOKS_START, CARD_NAME, CHECKING_NAME, type UploadFile } from "./synth-files.ts";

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

const nav = (page: Page): Locator => page.getByRole("navigation", { name: "Books" });

/**
 * A link in the "For your accountant" nav group. The group starts folded (and remembers), so open it first unless it
 * says it is open: reads `aria-expanded`, which waits for the button, rather than guessing from the link's visibility.
 */
export async function accountantLink(page: Page, name: string): Promise<void> {
  const group = nav(page).getByRole("button", { name: "For your accountant" });
  if ((await group.getAttribute("aria-expanded")) !== "true") await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await nav(page).getByRole("link", { name, exact: true }).click();
}

/** Import → the statement kind → the account → the file. Resolves once the file is chosen. */
export async function chooseStatement(page: Page, kind: "bank" | "card", account: string, file: UploadFile) {
  await nav(page).getByRole("link", { name: "Add transactions" }).click();
  const choice = kind === "bank" ? "Bank account statement" : "Credit card statement";
  await page.getByRole("button", { name: new RegExp(`^${choice}`) }).click();
  await page.getByRole("radio", { name: account }).check();
  await page.getByLabel("Choose statement files (CSV or PDF)").setInputFiles(file);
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
  await nav(page).getByRole("link", { name: "Settings" }).click();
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
