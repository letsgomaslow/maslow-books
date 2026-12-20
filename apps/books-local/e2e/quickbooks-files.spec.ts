import { readFile } from "node:fs/promises";
import type { Download, Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { expect, test } from "./fixtures.ts";
import { openPage } from "./setup.ts";

// Files for QuickBooks on the demo business: Money › For your accountant › "Files for QuickBooks" downloads one zip
// with the Desktop IIF and the Online journal-entry CSVs. Every IIF entry and every Online journal number balances,
// and no Online file reaches 1,000 lines, header included (plan 2026-12-19-quickbooks-export, Task 8).

const BANNER = "Demo business — sample data, not real books";
const IIF_ACCOUNT_HEADER = "!ACCNT\tNAME\tACCNTTYPE\tDESC\tACCNUM";
const ONLINE_HEADER = "Journal No.,Journal Date,Account Name,Debits,Credits,Description,Name";

/** The seed's window: its books start on the first of its first month and cover four months (demo/seed.ts MONTHS). */
const DEMO_MONTHS = 4;

/** The year of the demo's last month, read from its books start date (copied from taxes.spec.ts). */
async function demoLastYear(page: Page): Promise<number> {
  const res = await page.request.get("/api/companies");
  const demo = ((await res.json()) as { isDemo: boolean; booksStartDate: string }[]).find((c) => c.isDemo);
  if (!demo) throw new Error("no demo business");
  const firstYear = Number(demo.booksStartDate.slice(0, 4));
  const firstMonth = Number(demo.booksStartDate.slice(5, 7));
  return firstYear + Math.floor((firstMonth - 1 + DEMO_MONTHS - 1) / 12);
}

/** Welcome → Explore the demo business; resolves on its Home (copied from taxes.spec.ts). */
async function openDemo(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Explore the demo business" }).click();
  // Built offline on first use through the real import pipeline: allow it the time.
  await expect(page.getByText(BANNER)).toBeVisible({ timeout: 90_000 });
  await expect(page).toHaveTitle(/^Home · /);
}

/** `-1234.50` / `1234.50` → cents, by string math (the files write no thousands separators). */
function cents(text: string): bigint {
  const m = /^(-?)(\d+)\.(\d{2})$/.exec(text);
  if (!m) throw new Error(`not an amount: "${text}"`);
  const value = BigInt(`${m[2]}${m[3]}`);
  return m[1] === "-" ? -value : value;
}

/** One RFC 4180 line's fields (the files hold no line breaks inside a field). */
function csvFields(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted && ch === '"' && line[i + 1] === '"') {
      field += '"';
      i++;
    } else if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) {
      fields.push(field);
      field = "";
    } else field += ch;
  }
  fields.push(field);
  return fields;
}

/** The lines of a file whose every line ends CRLF (the last one too). */
function linesOf(text: string): string[] {
  expect(text.endsWith("\r\n"), "the file ends with CRLF").toBe(true);
  return text.slice(0, -2).split("\r\n");
}

/** Opens the "Files for QuickBooks" fold, downloads `year`'s zip and resolves with its files by path. */
async function downloadFiles(page: Page, year: number): Promise<Record<string, Uint8Array>> {
  await openPage(page, "Money", "For your accountant");
  await page.locator("summary").filter({ hasText: "Files for QuickBooks" }).first().click();
  await page.getByLabel("Tax year").selectOption(String(year));
  await expect(page.getByLabel("Tax year")).toHaveValue(String(year));
  const downloading: Promise<Download> = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download files for QuickBooks" }).click();
  const saved = await downloading;
  expect(saved.suggestedFilename()).toMatch(new RegExp(`-${year}-01-01-to-${year}-12-31-quickbooks\\.zip$`));
  await expect(page.getByRole("status", { name: "Files for QuickBooks download" })).toContainText("Downloaded");
  return unzipSync(new Uint8Array(await readFile(await saved.path())));
}

/** The Desktop file: the account list first, and every TRNS…ENDTRNS block sums to zero. Resolves with the count. */
function checkIif(text: string): number {
  expect(text.startsWith(`${IIF_ACCOUNT_HEADER}\r\n`)).toBe(true);
  let open: bigint | null = null;
  let blocks = 0;
  for (const line of linesOf(text)) {
    const fields = line.split("\t");
    const kind = fields[0];
    if (kind === "TRNS") {
      expect(open, "a TRNS inside an open entry").toBeNull();
      open = cents(fields[6] ?? "");
    } else if (kind === "SPL") {
      expect(open, "an SPL outside an entry").not.toBeNull();
      open = (open ?? 0n) + cents(fields[6] ?? "");
    } else if (kind === "ENDTRNS") {
      expect(open, `entry ${blocks + 1} sums to zero`).toBe(0n);
      open = null;
      blocks++;
    }
  }
  expect(open, "the last entry is closed").toBeNull();
  return blocks;
}

/** The Online files: the R9 header, under 1,000 lines each (header included), and debits equal credits per number. */
function checkOnline(files: [string, string][]): number {
  const totals = new Map<string, { debits: bigint; credits: bigint }>();
  for (const [path, text] of files) {
    const lines = linesOf(text);
    expect(lines[0], path).toBe(ONLINE_HEADER);
    expect(lines.length, `${path} lines with the header`).toBeLessThan(1000);
    for (const line of lines.slice(1)) {
      const [journalNo = "", , , debit = "", credit = ""] = csvFields(line);
      const t = totals.get(journalNo) ?? { debits: 0n, credits: 0n };
      if (debit !== "") t.debits += cents(debit);
      if (credit !== "") t.credits += cents(credit);
      totals.set(journalNo, t);
    }
  }
  for (const [journalNo, t] of totals) expect(t.debits, `${journalNo} balances`).toBe(t.credits);
  return totals.size;
}

test.describe("files for QuickBooks on the demo business", () => {
  test.use({ seedWith: "empty" });

  test("12. files for QuickBooks: one zip with the Desktop file and the Online files", async ({ page }) => {
    test.setTimeout(180_000);
    await openDemo(page);
    const year = await demoLastYear(page);
    const files = await downloadFiles(page, year);
    const text = (path: string): string => {
      const bytes = files[path];
      if (!bytes) throw new Error(`${path} is not in the zip (it has ${Object.keys(files).join(", ")})`);
      return strFromU8(bytes);
    };

    expect(text("quickbooks/README.txt")).toContain("Turn off account numbers");
    const iifPaths = Object.keys(files).filter((p) => /^quickbooks\/desktop\/[^/]+\.iif$/.test(p));
    expect(iifPaths).toHaveLength(1);
    const iifEntries = checkIif(text(iifPaths[0] ?? ""));
    expect(iifEntries).toBeGreaterThan(0);

    const onlinePaths = Object.keys(files).filter((p) => /^quickbooks\/online\/journal-entries-.+\.csv$/.test(p));
    expect(onlinePaths.length).toBeGreaterThan(0);
    const journalNumbers = checkOnline(onlinePaths.map((p) => [p, text(p)]));
    // One reader, two writers (R1): the same entries reach both formats.
    expect(journalNumbers).toBe(iifEntries);
  });
});
