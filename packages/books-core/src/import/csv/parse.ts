import type { Cents } from "../../money.ts";
import type { ExtractResult, NormalizedRow, StatementBalances, StatementKind } from "../types.ts";
import { parseAmount } from "./amounts.ts";
import { DATE_FORMATS, parseDateAs } from "./dates.ts";
import { decodeText } from "./decode.ts";
import type { CsvMapping } from "./detect.ts";
import { type CsvRecord, parseRecordLines, sniffDelimiter } from "./sniff.ts";

/** A cell that reads as a date in any supported format. */
export const isDateLike = (cell: string): boolean => DATE_FORMATS.some((f) => parseDateAs(cell, f) !== null);
/** A cell that reads as money (with cents) under either decimal mark. */
export const isMoneyCell = (cell: string): boolean =>
  /\d[.,]\d{2}\b/.test(cell) && (parseAmount(cell, ".") !== null || parseAmount(cell, ",") !== null);

/** What a CSV may hold: larger files are refused before (bytes) or right after (rows, columns, cells) splitting. */
export const CSV_LIMITS = { bytes: 10 * 1024 * 1024, records: 100_000, columns: 64, cellChars: 1_000 } as const;

/** Why the split file is over a limit, or null. */
function overLimit(records: readonly CsvRecord[]): string | null {
  if (records.length > CSV_LIMITS.records) return "The file has more than 100,000 rows";
  for (const r of records) {
    if (r.cells.length > CSV_LIMITS.columns) return "A row has more than 64 columns";
    for (const c of r.cells) if (c.length > CSV_LIMITS.cellChars) return "A cell is longer than 1,000 characters";
  }
  return null;
}

/** The file's records, decoded and split (blank lines dropped), or why it is too big to read. */
export function readCsv(bytes: Uint8Array): { records: CsvRecord[] } | { error: string } {
  if (bytes.length > CSV_LIMITS.bytes) return { error: "The file is larger than 10 MB" };
  const { text } = decodeText(bytes);
  const records = parseRecordLines(text, sniffDelimiter(text));
  const error = overLimit(records);
  return error === null ? { records } : { error };
}

export interface CsvRow {
  date: string;
  description: string;
  amountCents: Cents;
  /** As printed: a card's balance is negated later if the file prints the amount owed as negative. */
  balanceCents: Cents | null;
  bankRef: string | null;
}

const cell = (cells: readonly string[], i: number): string => (cells[i] ?? "").trim();
const abs = (c: Cents): Cents => (c < 0n ? -c : c);

/** The row's amount in account terms (+ money in), or why it can't be read. */
function amountOf(cells: readonly string[], m: CsvMapping): Cents | string {
  const a = m.amount;
  if (a.mode === "debitCredit") {
    const [debit, credit] = [cell(cells, a.debit), cell(cells, a.credit)];
    if (debit === "" && credit === "") return "no amount";
    const [d, c] = [
      debit === "" ? 0n : parseAmount(debit, m.decimal),
      credit === "" ? 0n : parseAmount(credit, m.decimal),
    ];
    return d === null || c === null ? `unreadable amount "${debit || credit}"` : abs(c) - abs(d);
  }
  const raw = cell(cells, a.column);
  const value = parseAmount(raw, m.decimal);
  if (value === null) return raw === "" ? "no amount" : `unreadable amount "${raw}"`;
  if (a.mode === "amountWithType") {
    const type = cell(cells, a.typeColumn).toLowerCase();
    return a.debitWords.includes(type) ? -abs(value) : abs(value);
  }
  return m.signConvention === "moneyInPositive" ? value : -value;
}

/** One record read with the mapping, or the reason it was skipped. */
export function parseCsvRow(cells: readonly string[], m: CsvMapping): CsvRow | string {
  const rawDate = cell(cells, m.date);
  const date = parseDateAs(rawDate, m.dateFormat);
  if (date === null) return rawDate === "" ? "no date" : `unreadable date "${rawDate}"`;
  const amountCents = amountOf(cells, m);
  if (typeof amountCents === "string") return amountCents;
  const description = m.description
    .map((i) => cell(cells, i))
    .filter((t) => t !== "")
    .join(" ")
    .replace(/\s+/g, " ");
  const balanceCents = m.balance === null ? null : parseAmount(cell(cells, m.balance), m.decimal);
  const bankRef = m.reference === null ? null : cell(cells, m.reference) || null;
  return { date, description, amountCents, balanceCents, bankRef };
}

/** The share of non-blank data rows the mapping reads (0 when there are none). */
export function parsedShare(rows: readonly string[][], m: CsvMapping): number {
  if (rows.length === 0) return 0;
  return rows.filter((r) => typeof parseCsvRow(r, m) !== "string").length / rows.length;
}

/**
 * Statement balances from the balance column: the earliest row's balance before its amount, and the latest row's
 * balance (file order may be newest first). A card's balances are amounts owed.
 */
function balancesOf(rows: readonly CsvRow[], kind: StatementKind): StatementBalances {
  const dates = rows.map((r) => r.date).sort();
  const period = { periodStart: dates[0] ?? null, periodEnd: dates.at(-1) ?? null };
  const newestFirst = (rows[0]?.date ?? "") > (rows.at(-1)?.date ?? "");
  const [first, last] = newestFirst ? [rows.at(-1), rows[0]] : [rows[0], rows.at(-1)];
  const firstBalance = first?.balanceCents ?? null;
  const lastBalance = last?.balanceCents ?? null;
  if (!first || firstBalance === null || lastBalance === null) {
    return { ...period, beginningCents: null, endingCents: null, source: null };
  }
  const beginningCents = kind === "bank" ? firstBalance - first.amountCents : firstBalance + first.amountCents;
  return { ...period, beginningCents, endingCents: lastBalance, source: "file" };
}

/** A card file that prints the amount owed as negative: its balances flip into amounts owed. */
function owedPositive(rows: CsvRow[], kind: StatementKind): CsvRow[] {
  const balances = rows.flatMap((r) => (r.balanceCents === null ? [] : [r.balanceCents]));
  if (kind !== "card" || balances.filter((b) => b < 0n).length <= balances.length / 2) return rows;
  return rows.map((r) => ({ ...r, balanceCents: r.balanceCents === null ? null : -r.balanceCents }));
}

interface Skip {
  at: number;
  message: string;
  cells: readonly string[];
}

/**
 * Skipped records the user must acknowledge (ruling D-2): any that carries a date or an amount, and any past either
 * end of the rows read (the balances come from those ends, so a lost edge row would still tie out).
 */
function mustAcknowledge(skips: readonly Skip[], firstRead: number, lastRead: number): string[] {
  return skips
    .filter((s) => s.at < firstRead || s.at > lastRead || s.cells.some((c) => isDateLike(c.trim()) || isMoneyCell(c)))
    .map((s) => s.message);
}

/**
 * The file read with `mapping`: rows in file order, balances from the balance column; skipped rows are warnings, and
 * those that may be transactions must be acknowledged before posting.
 */
export function parseCsv(bytes: Uint8Array, mapping: CsvMapping, kind: StatementKind): ExtractResult {
  const file = readCsv(bytes);
  return "error" in file ? { kind: "unreadable", reason: file.error } : parseCsvRecords(file.records, mapping, kind);
}

/** `parseCsv` over records already read. */
export function parseCsvRecords(all: readonly CsvRecord[], mapping: CsvMapping, kind: StatementKind): ExtractResult {
  const records = all.slice(Math.max(0, mapping.headerRow + 1));
  const read: CsvRow[] = [];
  const readAt: number[] = [];
  const skips: Skip[] = [];
  for (const [at, r] of records.entries()) {
    const parsed = parseCsvRow(r.cells, mapping);
    if (typeof parsed === "string") skips.push({ at, message: `Line ${r.line} skipped: ${parsed}`, cells: r.cells });
    else {
      read.push(parsed);
      readAt.push(at);
    }
  }
  if (read.length === 0) return { kind: "unrecognized", reason: "No rows could be read with these columns" };
  const warnings = skips.map((s) => s.message);
  const blocking = mustAcknowledge(skips, readAt[0] ?? 0, readAt.at(-1) ?? 0);
  const csvRows = owedPositive(read, kind);
  const rows: NormalizedRow[] = csvRows.map((r, index) => ({
    index,
    date: r.date,
    description: r.description,
    amountCents: r.amountCents,
    runningBalanceCents: r.balanceCents,
    bankRef: r.bankRef,
    page: null,
  }));
  const balances = balancesOf(csvRows, kind);
  return { kind: "rows", rows, balances, warnings, mustAcknowledge: blocking, extractor: "csv" };
}
