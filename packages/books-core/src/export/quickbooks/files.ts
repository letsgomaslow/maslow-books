import { formatLongDate, localToday } from "../../dates.ts";
import type { BooksDb } from "../../db/client.ts";
import { writeAudit } from "../../ledger/audit.ts";
import { type LedgerRecord, loadLedgers } from "../../reports/activity.ts";
import { csvLine, formulaSafe } from "../../tax/csv.ts";
import { loadBusiness, type PackageFile, slugOf, text, zip } from "../../tax/package-files.ts";
import { loadQuickBooksEntries, postedLedgerIds } from "./entries.ts";
import { iifFile } from "./iif.ts";
import { cleanText, quickBooksAccounts } from "./names.ts";
import { onlineChartCsv, onlineJournalFiles } from "./qbo-csv.ts";
import { type QbAccount, type QbEntry, usDate } from "./types.ts";

// The `quickbooks/` folder (R1, R13, R14): the README, the Desktop IIF, the Online CSVs and the entry-number list.
// The standalone download and the CPA package both build it here.

export interface QuickBooksRange {
  from: string;
  to: string;
}

export interface QuickBooksFilesOptions {
  /** The day the README says the files were made (default `localToday()`); the CPA package passes its own. */
  today?: string;
  /** Data rows per Online journal-entry file (default 998, so a file with its header is under 1,000 lines; R9). */
  maxRows?: number;
}

interface Bundle {
  files: PackageFile[];
  entryCount: number;
  /** The business name as a file-name slug, for the zip's name. */
  slug: string;
}

interface ReadmeInput {
  name: string;
  range: QuickBooksRange;
  today: string;
  iifPath: string;
  entries: QbEntry[];
  accounts: QbAccount[];
  ledgers: LedgerRecord[];
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The counts: entries, lines and how many are not reviewed yet; or that the range has none. */
function countLines(entries: QbEntry[]): string[] {
  if (entries.length === 0) return ["No entries in this range: the files hold the account headers only."];
  const lines = entries.reduce((n, e) => n + e.lines.length, 0);
  const unreviewed = entries.filter((e) => !e.reviewed).length;
  return [
    `${plural(entries.length, "entry", "entries")}, ${plural(lines, "line", "lines")}.`,
    unreviewed === 0
      ? "Every entry is reviewed in Maslow Books."
      : `${unreviewed === 1 ? "1 entry is" : `${unreviewed} entries are`} not reviewed yet in Maslow Books.`,
  ];
}

/** R6: what the files leave out: balances before the range, and opening balances kept outside the entries. */
function balanceLines(r: ReadmeInput): string[] {
  const from = formatLongDate(r.range.from);
  const lines = [
    `These files hold the entries dated ${from} to ${formatLongDate(r.range.to)}. Balances from before ${from} are not included: import the earlier years first, or enter opening balances in QuickBooks.`,
  ];
  const exported = new Set(r.accounts.map((a) => a.ledgerId));
  const opening = r.ledgers.filter((l) => exported.has(l.id) && l.openingBalanceCents !== 0n);
  if (opening.length > 0) {
    lines.push(
      "These accounts also carry an opening balance in Maslow Books that is not an entry, so it is not in these files:",
      ...opening.map((l) => `  ${l.sortCode} ${l.name}`),
    );
  }
  return lines;
}

/** R14: how to import, Online first, then Desktop. */
function importLines(iifPath: string): string[] {
  return [
    "QuickBooks Online",
    "1. Turn off account numbers (Settings > Account and settings > Advanced > Chart of accounts) before importing.",
    "2. Import online/chart-of-accounts.csv (Settings > Import data > Accounts).",
    "3. Skip any account QuickBooks says already exists.",
    "4. Import each online/journal-entries-*.csv in month order (Settings > Import data > Journal entries), choosing the date format MM/DD/YYYY.",
    "",
    "QuickBooks Desktop",
    `Back up the company file, then File > Utilities > Import > IIF Files and choose ${iifPath}.`,
    "The file lists its accounts first, then the journal entries. ACCNUM is the Maslow Books account code; Desktop uses it only when account numbers are turned on.",
  ];
}

/** R4: journal numbers, the duplicate warning, and the entry-number list. Exported for its test. */
export function journalNumberLines(entries: QbEntry[]): string[] {
  const lines = [
    "Each entry has a journal number, MB + year and month + a sequence (MB2601-0007). entry-numbers.csv maps each number to its date, description and Maslow Books entry id.",
    'Importing the same file twice makes duplicate entries: turn on "Warn if duplicate journal number is used" in QuickBooks Online (Settings > Account and settings > Advanced), and import each range once.',
    "Journal numbers can change if the books change after a download (an entry added or back-dated), so re-import a year whole, from a fresh download, rather than adding to an earlier import.",
    "Account names and types can also change for every year when the chart changes, or when an account gets its first entry (a card's parent account used directly, or a new kind of account under the bank accounts). If an account's name or type differs from an earlier import, rename it in QuickBooks, or download and import the earlier years again.",
  ];
  if (entries.some((e) => e.journalNo.length > 11)) {
    lines.push("A month has more than 9,999 entries, so its journal numbers use a 5-digit sequence.");
  }
  return lines;
}

/** R5 and R7: names that differ from the books, and children listed without their parent. */
function nameLines(r: ReadmeInput): string[] {
  const shortened = r.accounts.filter((a) => a.shortenedFrom !== null);
  const flat = r.accounts.filter((a) => a.flat);
  const byId = new Map(r.ledgers.map((l) => [l.id, l]));
  const parentOf = (a: QbAccount) => byId.get(byId.get(a.ledgerId)?.parentId ?? "");
  return [
    "Names that differ from the books",
    "QuickBooks Desktop allows 31 characters in an account name and no colon inside one, and each name must be unique, so these names differ from the books. Both files use the same names.",
    ...(shortened.length === 0
      ? ["  None."]
      : shortened.map((a) => `  ${a.fullName} (was ${a.sortCode} ${a.shortenedFrom})`)),
    "",
    "Accounts listed without their parent",
    "QuickBooks needs a sub-account to have its parent's type, so these are listed at the top level.",
    ...(flat.length === 0
      ? ["  None."]
      : flat.map((a) => `  ${a.fullName} (${a.sortCode}; parent in the books: ${parentOf(a)?.name ?? "none"})`)),
  ];
}

/** `quickbooks/README.txt`: the accountant's file, so accounting words are fine (R14). */
function readme(r: ReadmeInput): string {
  const sections = [
    [
      `${r.name}: files for QuickBooks`,
      `Entries dated ${formatLongDate(r.range.from)} to ${formatLongDate(r.range.to)}`,
    ],
    [
      `Made by Maslow Books on ${formatLongDate(r.today)}. These are journal entries, not bank feed transactions: they are not matched to QuickBooks bank feeds.`,
    ],
    countLines(r.entries),
    balanceLines(r),
    importLines(r.iifPath),
    journalNumberLines(r.entries),
    nameLines(r),
  ];
  return `${sections.map((s) => s.join("\n")).join("\n\n")}\n`;
}

/** `entry-numbers.csv`: each journal number with its date, description and Maslow Books entry id. */
function entryNumbersCsv(entries: QbEntry[]): string {
  const rows = entries.map((e) =>
    csvLine([e.journalNo, usDate(e.date), formulaSafe(cleanText(e.description)), e.entryId]),
  );
  return `${csvLine(["Journal No.", "Date", "Description", "Entry ID"])}${rows.join("")}`;
}

/** The folder's files in order: README, Desktop IIF, Online chart, Online journal CSVs by month, entry numbers. */
function folderFiles(input: ReadmeInput, maxRows: number | undefined): PackageFile[] {
  const { accounts, entries, range } = input;
  const dates = `dated ${formatLongDate(range.from)} to ${formatLongDate(range.to)}`;
  const online = onlineJournalFiles(accounts, entries, { maxRows }).map((f) => ({
    path: f.path,
    about: `Journal entries for QuickBooks Online, ${f.path.slice("online/journal-entries-".length, -4)}`,
    bytes: text(f.text),
  }));
  return [
    {
      path: "README.txt",
      about: "How to import the files for QuickBooks, and what they leave out",
      bytes: text(readme(input)),
    },
    {
      path: input.iifPath,
      about: `Every journal entry ${dates}, for QuickBooks Desktop (IIF)`,
      bytes: text(iifFile(accounts, entries)),
    },
    {
      path: "online/chart-of-accounts.csv",
      about: "The accounts the entries use, for QuickBooks Online",
      bytes: text(onlineChartCsv(accounts)),
    },
    ...online,
    {
      path: "entry-numbers.csv",
      about: "Each journal number with its date, description and entry id",
      bytes: text(entryNumbersCsv(entries)),
    },
  ];
}

async function bundle(
  db: BooksDb,
  companyId: string,
  range: QuickBooksRange,
  opts: QuickBooksFilesOptions,
): Promise<Bundle> {
  const entries = await loadQuickBooksEntries(db, companyId, range);
  const business = await loadBusiness(db, companyId);
  const ledgers = await loadLedgers(db, companyId);
  const used = new Set(entries.flatMap((e) => e.lines.map((l) => l.ledgerId)));
  const accounts = quickBooksAccounts(ledgers, used, await postedLedgerIds(db, companyId));
  const slug = slugOf(business.name);
  const iifPath = `desktop/${slug}-${range.from}-to-${range.to}.iif`;
  const today = opts.today ?? localToday();
  const input = { name: business.name, range, today, iifPath, entries, accounts, ledgers };
  return { files: folderFiles(input, opts.maxRows), entryCount: entries.length, slug };
}

/**
 * The files for QuickBooks for a date range, paths relative to the `quickbooks/` folder: `README.txt`, the Desktop
 * IIF, the Online chart of accounts and journal-entry CSVs, and `entry-numbers.csv`. Reads the books only.
 */
export async function quickBooksFiles(
  db: BooksDb,
  companyId: string,
  range: QuickBooksRange,
  opts: QuickBooksFilesOptions = {},
): Promise<PackageFile[]> {
  return (await bundle(db, companyId, range, opts)).files;
}

/** The standalone download: the files under `quickbooks/` in one zip, audited `quickbooks_files.download` (R13). */
export async function buildQuickBooksZip(
  db: BooksDb,
  companyId: string,
  range: QuickBooksRange,
  actor: string,
  opts: QuickBooksFilesOptions = {},
): Promise<{ fileName: string; bytes: Uint8Array }> {
  const today = opts.today ?? localToday();
  const { files, entryCount, slug } = await bundle(db, companyId, range, { ...opts, today });
  await db.transaction(async (tx) => {
    const after = { from: range.from, to: range.to, entryCount, fileCount: files.length };
    await writeAudit(tx, companyId, {
      actor,
      action: "quickbooks_files.download",
      entityType: "company",
      entityId: companyId,
      after,
    });
  });
  const folder = files.map((f) => ({ ...f, path: `quickbooks/${f.path}` }));
  return {
    fileName: `${slug}-${range.from}-to-${range.to}-quickbooks.zip`,
    bytes: zip(folder, today),
  };
}
