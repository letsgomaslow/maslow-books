import { centsToDecimal, csvLine, formulaSafe } from "../../tax/csv.ts";
import { cleanText } from "./names.ts";
import { type QbAccount, type QbEntry, type QbLine, QuickBooksExportError, usDate } from "./types.ts";

// The QuickBooks Online files (R9): Intuit's US journal-entry import columns, one file per month and under 1,000 rows
// each, plus a chart-of-accounts list. CSV with CRLF lines, ASCII.

const JOURNAL_HEADER = ["Journal No.", "Journal Date", "Account Name", "Debits", "Credits", "Description", "Name"];
const CHART_HEADER = ["Account Name", "Type", "Detail Type"];

/** Online's import takes under 1,000 rows a file; 998 data rows plus the header is 999 lines, under it however the
 * header is counted (R9). */
export const ONLINE_MAX_ROWS = 998;

export interface OnlineFile {
  /** Relative to the `quickbooks/` folder, e.g. `online/journal-entries-2026-01.csv`. */
  path: string;
  text: string;
  /** Data rows, the header not counted. */
  rows: number;
}

/** The chart of accounts for Online: `Account Name,Type,Detail Type`, parents first (the list's own order). */
export function onlineChartCsv(accounts: QbAccount[]): string {
  const rows = accounts.map((a) => csvLine([a.fullName, a.onlineType, a.onlineDetail]));
  return `${csvLine(CHART_HEADER)}${rows.join("")}`;
}

function lineRow(entry: QbEntry, l: QbLine, names: Map<string, string>): string {
  const account = names.get(l.ledgerId);
  if (account === undefined) throw new Error(`No QuickBooks account for ledger ${l.ledgerId}`);
  const amount = centsToDecimal(l.amountCents < 0n ? -l.amountCents : l.amountCents);
  const debit = l.amountCents >= 0n ? amount : "";
  const credit = l.amountCents < 0n ? amount : "";
  const description = formulaSafe(cleanText(l.memo ?? entry.description));
  return csvLine([entry.journalNo, usDate(entry.date), account, debit, credit, description, ""]);
}

/** The entries of one month, packed greedily at entry boundaries into chunks of at most `maxRows` lines. */
function packMonth(entries: QbEntry[], maxRows: number): QbEntry[][] {
  const chunks: QbEntry[][] = [];
  let current: QbEntry[] = [];
  let rows = 0;
  for (const entry of entries) {
    const n = entry.lines.length;
    if (n > maxRows) throw QuickBooksExportError.entryTooLong(entry.date, cleanText(entry.description), maxRows);
    if (rows + n > maxRows && current.length > 0) {
      chunks.push(current);
      current = [];
      rows = 0;
    }
    current.push(entry);
    rows += n;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function byMonth(entries: QbEntry[]): Map<string, QbEntry[]> {
  const months = new Map<string, QbEntry[]>();
  for (const e of entries) {
    const key = e.date.slice(0, 7);
    const list = months.get(key);
    if (list) list.push(e);
    else months.set(key, [e]);
  }
  return new Map([...months].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The range's journal entries as Online CSVs: one file per month with entries (`online/journal-entries-YYYY-MM.csv`),
 * split at entry boundaries into `-part-n` files when a month has more than `maxRows` lines. Debits and Credits are
 * positive with the other cell empty; `Name` is always empty (R9).
 */
export function onlineJournalFiles(
  accounts: QbAccount[],
  entries: QbEntry[],
  opts: { maxRows?: number } = {},
): OnlineFile[] {
  const maxRows = opts.maxRows ?? ONLINE_MAX_ROWS;
  const names = new Map(accounts.map((a) => [a.ledgerId, a.fullName]));
  const files: OnlineFile[] = [];
  for (const [month, monthEntries] of byMonth(entries)) {
    const chunks = packMonth(monthEntries, maxRows);
    chunks.forEach((chunk, i) => {
      const part = chunks.length > 1 ? `-part-${i + 1}` : "";
      const lines = chunk.flatMap((e) => e.lines.map((l) => lineRow(e, l, names)));
      files.push({
        path: `online/journal-entries-${month}${part}.csv`,
        text: `${csvLine(JOURNAL_HEADER)}${lines.join("")}`,
        rows: lines.length,
      });
    });
  }
  return files;
}
