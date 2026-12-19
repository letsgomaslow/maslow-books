import { centsToDecimal, formulaSafe } from "../../tax/csv.ts";
import { cleanText } from "./names.ts";
import { type QbAccount, type QbEntry, type QbLine, usDate } from "./types.ts";

// The QuickBooks Desktop file (R8): Intuit's IIF import kit, general journal layout. Tab-separated, CRLF, ASCII.

const HEADERS = [
  ["!ACCNT", "NAME", "ACCNTTYPE", "DESC", "ACCNUM"],
  ["!TRNS", "TRNSID", "TRNSTYPE", "DATE", "ACCNT", "NAME", "AMOUNT", "DOCNUM", "MEMO"],
  ["!SPL", "SPLID", "TRNSTYPE", "DATE", "ACCNT", "NAME", "AMOUNT", "DOCNUM", "MEMO"],
  ["!ENDTRNS"],
];

/** A last guard on one field: no tab, CR or LF (each becomes a space) and no `"` (becomes `'`). */
export const iifField = (s: string): string => s.replace(/[\t\r\n]/g, " ").replaceAll('"', "'");

const row = (fields: string[]): string => `${fields.map(iifField).join("\t")}\r\n`;

function lineRow(kind: "TRNS" | "SPL", entry: QbEntry, l: QbLine, names: Map<string, string>): string {
  const account = names.get(l.ledgerId);
  if (account === undefined) throw new Error(`No QuickBooks account for ledger ${l.ledgerId}`);
  const memo = formulaSafe(cleanText(l.memo ?? entry.description));
  return row([
    kind,
    "",
    "GENERAL JOURNAL",
    usDate(entry.date),
    account,
    "",
    centsToDecimal(l.amountCents),
    entry.journalNo,
    memo,
  ]);
}

function entryBlock(entry: QbEntry, names: Map<string, string>): string {
  const lines = entry.lines.map((l, i) => lineRow(i === 0 ? "TRNS" : "SPL", entry, l, names));
  return `${lines.join("")}${row(["ENDTRNS"])}`;
}

/**
 * The whole range as one IIF file: the account list (parents first, `ACCNUM` = sort code), then each entry as a
 * `TRNS` row, `SPL` rows and `ENDTRNS`. Amounts are debit-positive, as the books keep them.
 */
export function iifFile(accounts: QbAccount[], entries: QbEntry[]): string {
  const names = new Map(accounts.map((a) => [a.ledgerId, a.fullName]));
  const head = HEADERS.slice(0, 1).map(row).join("");
  const list = accounts.map((a) => row(["ACCNT", a.fullName, a.qbType, "", a.sortCode])).join("");
  const txnHeads = HEADERS.slice(1).map(row).join("");
  return `${head}${list}${txnHeads}${entries.map((e) => entryBlock(e, names)).join("")}`;
}
