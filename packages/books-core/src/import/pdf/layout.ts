// Layout heuristics: furniture, the column header, rows (with wrapped text), years, sections and balances.
import { daysBetween } from "../../dates.ts";
import type { Cents } from "../../money.ts";
import { hasExplicitSign, parseAmount } from "../csv/amounts.ts";
import { parseDateAs } from "../csv/dates.ts";
import type { ExtractResult, NormalizedRow, StatementBalances, StatementKind } from "../types.ts";
import type { Cell, Line } from "./extract.ts";
import { BEGINNING_LABEL, ENDING_LABEL, PERIOD_LABEL, sectionOf } from "./sections.ts";

export interface PageLines {
  number: number;
  /** Page height in points (the top and bottom 10% are the margins where headers and footers live). */
  height: number;
  lines: Line[];
}

type ColumnKey = "date" | "description" | "amount" | "withdrawals" | "deposits" | "balance";
type MoneyKey = Exclude<ColumnKey, "date" | "description">;
interface Column {
  key: ColumnKey;
  x0: number;
  x1: number;
}

const HEADER_CELLS: [ColumnKey, RegExp][] = [
  ["date", /^((transaction|posting|post|trans\.?) )?date$/i],
  ["description", /^(transaction )?(description|details|payee)$/i],
  ["amount", /^amount( \(\$\))?$/i],
  ["withdrawals", /^(withdrawals?|debits?)( \(-\))?$/i],
  ["deposits", /^(deposits?|credits?)( \(\+\))?$/i],
  ["balance", /^(running |daily )?balance$/i],
];
const MONEY_KEYS: readonly ColumnKey[] = ["amount", "withdrawals", "deposits", "balance"];
const DATE_CELL = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/;

const textOf = (line: Line): string => line.cells.map((c) => c.text).join(" ");
const isMoney = (text: string): boolean => /\d\.\d{2}\b/.test(text) && parseAmount(text, ".") !== null;

/** A column-header line (2 or more header words) as columns; null for any other line. */
function headerColumns(line: Line): Column[] | null {
  const columns = line.cells.flatMap((c) => {
    const key = HEADER_CELLS.find(([, re]) => re.test(c.text))?.[0];
    return key ? [{ key, x0: c.x0, x1: c.x1 }] : [];
  });
  return columns.length >= 2 && columns.length === line.cells.length ? columns : null;
}

interface Classified {
  date: RegExpExecArray | null;
  money: Partial<Record<MoneyKey, string>>;
  text: string;
}

/** Money cells go to the money column whose edge they line up with (right edge for right-aligned figures). */
function moneyColumn(cell: Cell, columns: readonly Column[]): MoneyKey | null {
  let best: Column | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const c of columns.filter((col) => MONEY_KEYS.includes(col.key))) {
    const d = Math.min(Math.abs(cell.x1 - c.x1), Math.abs(cell.x0 - c.x0));
    if (d < distance) [best, distance] = [c, d];
  }
  return (best?.key as MoneyKey | undefined) ?? null;
}

/** A line's leading date (left of the description column), its money cells by column, and its other text. */
function classify(line: Line, columns: readonly Column[]): Classified {
  const description = columns.find((c) => c.key === "description");
  const [first] = line.cells;
  const date = first && (!description || first.x1 <= description.x0 + 2) ? DATE_CELL.exec(first.text) : null;
  const money: Partial<Record<MoneyKey, string>> = {};
  const text: string[] = [];
  for (const cell of line.cells.slice(date ? 1 : 0)) {
    const key = isMoney(cell.text) ? moneyColumn(cell, columns) : null;
    if (key && money[key] === undefined) money[key] = cell.text;
    else text.push(cell.text);
  }
  return { date, money, text: text.join(" ") };
}

const hasMoney = (c: Classified): boolean => Object.keys(c.money).length > 0;

/** Row pitch: the median gap between consecutive dated lines on a page (14 pt when there are too few). */
function rowPitch(pages: readonly PageLines[], columns: readonly Column[]): number {
  const gaps: number[] = [];
  for (const page of pages) {
    const ys = page.lines.filter((l) => classify(l, columns).date).map((l) => l.y);
    for (let i = 1; i < ys.length; i++) gaps.push((ys[i - 1] ?? 0) - (ys[i] ?? 0));
  }
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] ?? 14;
}

/** Lines that hang under a dated line within `1.8 × pitch` (wrapped text, headings): never page furniture. */
function attachedLines(page: PageLines, columns: readonly Column[], pitch: number): Set<Line> {
  const attached = new Set<Line>();
  let previous: Line | null = null;
  for (const line of page.lines) {
    const dated = classify(line, columns).date !== null;
    if (!dated && previous && previous.y - line.y <= 1.8 * pitch) attached.add(line);
    previous = dated || attached.has(line) ? line : null;
  }
  return attached;
}

/** In the top or bottom 10% of the page. */
const inMargin = (line: Line, height: number): boolean => line.y < height * 0.1 || line.y > height * 0.9;

/**
 * Page furniture: a line (digits read as `#`) on at least half the pages (and 2 or more) within ±6 pt of the same y.
 * Dated lines and header lines are never furniture; nor is text hanging under a row (two rows' wrapped text can
 * match by chance) unless it sits in the page margin.
 */
function furniture(pages: readonly PageLines[], columns: readonly Column[], pitch: number): Set<Line> {
  const candidates = pages.map((page) => {
    const attached = attachedLines(page, columns, pitch);
    return page.lines.filter(
      (l) => (!attached.has(l) || inMargin(l, page.height)) && !headerColumns(l) && classify(l, columns).date === null,
    );
  });
  // Each key's y positions, page by page (sorted), so every line is checked against its own key only.
  const keys = new Map<Line, string>();
  const byKey = new Map<string, Map<number, number[]>>();
  for (const [page, lines] of candidates.entries()) {
    for (const line of lines) {
      const key = textOf(line).replace(/\d/g, "#");
      keys.set(line, key);
      const pagesOfKey = byKey.get(key) ?? new Map<number, number[]>();
      byKey.set(key, pagesOfKey);
      const ys = pagesOfKey.get(page) ?? [];
      pagesOfKey.set(page, ys);
      ys.push(line.y);
    }
  }
  for (const pagesOfKey of byKey.values()) for (const ys of pagesOfKey.values()) ys.sort((a, b) => a - b);
  const out = new Set<Line>();
  const needed = Math.max(2, Math.ceil(pages.length / 2));
  for (const [line, key] of keys) {
    let on = 0;
    for (const ys of byKey.get(key)?.values() ?? []) if (hasNear(ys, line.y, 6)) on++;
    if (on >= needed) out.add(line);
  }
  return out;
}

/** Whether sorted `ys` holds a value within `tolerance` of `y` (binary search). */
function hasNear(ys: readonly number[], y: number, tolerance: number): boolean {
  let [lo, hi] = [0, ys.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((ys[mid] ?? 0) < y - tolerance) lo = mid + 1;
    else hi = mid;
  }
  return lo < ys.length && (ys[lo] ?? 0) <= y + tolerance;
}

interface RawRow {
  month: number;
  day: number;
  year: string | undefined;
  description: string;
  money: Partial<Record<MoneyKey, string>>;
  section: 0 | 1 | -1;
  page: number;
}

interface PassState {
  columns: Column[] | null;
  section: 0 | 1 | -1;
  ended: boolean;
  open: { row: RawRow; y: number } | null;
  rows: RawRow[];
}

/** Wrapped text starts where the description column starts (a footer at the margin is not wrapped text). */
function underDescription(line: Line, columns: readonly Column[]): boolean {
  const description = columns.find((c) => c.key === "description");
  const x0 = line.cells[0]?.x0;
  return description !== undefined && x0 !== undefined && Math.abs(x0 - description.x0) <= 8;
}

/** One line of the transaction pass: header, heading, row, wrapped text, or nothing. */
function step(state: PassState, line: Line, page: number, pitch: number): void {
  const header = headerColumns(line);
  if (header) {
    state.columns ??= header;
    state.open = null;
    return;
  }
  if (!state.columns || /continued/i.test(textOf(line))) return;
  const c = classify(line, state.columns);
  if (c.date && hasMoney(c)) {
    state.open = null;
    if (state.ended) return;
    const [, month, day, year] = c.date;
    const row = {
      month: Number(month),
      day: Number(day),
      year,
      description: c.text,
      money: c.money,
      section: state.section,
      page,
    };
    state.rows.push(row);
    state.open = { row, y: line.y };
    return;
  }
  if (c.date || hasMoney(c)) {
    state.open = null;
    return;
  }
  const heading = sectionOf(c.text);
  if (heading) {
    if ("end" in heading) state.ended = true;
    else [state.section, state.ended] = [heading.sign, false];
    state.open = null;
  } else if (state.open && state.open.y - line.y <= 1.8 * pitch && underDescription(line, state.columns)) {
    state.open.row.description = `${state.open.row.description} ${c.text}`.trim();
    state.open.y = line.y;
  } else state.open = null;
}

/** A row's amount in account terms: split columns; a heading's sign for unsigned figures; a card's printed sign flips. */
function amountOf(r: RawRow, kind: StatementKind): Cents | null {
  const read = (t: string | undefined): Cents | null => (t === undefined ? null : parseAmount(t, "."));
  const abs = (c: Cents | null): Cents => (c === null ? 0n : c < 0n ? -c : c);
  if (r.money.withdrawals !== undefined || r.money.deposits !== undefined) {
    return abs(read(r.money.deposits)) - abs(read(r.money.withdrawals));
  }
  const value = read(r.money.amount);
  if (value === null || r.money.amount === undefined) return null;
  if (r.section !== 0 && !hasExplicitSign(r.money.amount)) return BigInt(r.section) * abs(value);
  return kind === "card" ? -value : value;
}

/** How far outside the statement period a row's date may fall (card transactions dated before the period opens). */
const PERIOD_TOLERANCE_DAYS = 45;

type Period = { periodStart: string | null; periodEnd: string | null };
type Dated = { date: string } | { skip: string };

/** Days from `date` to the period (0 inside it). */
const distance = (date: string, start: string, end: string): number =>
  date < start ? daysBetween(date, start) : date > end ? daysBetween(end, date) : 0;

/**
 * The row's date: `MM/DD` takes the year (around the period's years) that puts it nearest the period, so 12/31 on a
 * January statement is the December before. A date more than 45 days outside the period is skipped, not guessed.
 */
function dateOf(r: RawRow, period: Period): Dated {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const printed = `${pad(r.month)}/${pad(r.day)}${r.year === undefined ? "" : `/${r.year}`}`;
  const { periodStart: start, periodEnd: end } = period;
  if (r.year !== undefined) {
    const date = parseDateAs(`${r.month}/${r.day}/${r.year}`, r.year.length === 4 ? "MM/DD/YYYY" : "M/D/YY");
    if (date === null) return { skip: `${printed} is not a date` };
    if (!start || !end || distance(date, start, end) <= PERIOD_TOLERANCE_DAYS) return { date };
    return { skip: `${printed} is outside the statement period ${start} to ${end}` };
  }
  if (!start || !end) return { skip: `${printed} has no year and the statement period wasn't found` };
  const [first, last] = [Number(start.slice(0, 4)), Number(end.slice(0, 4))];
  const years = [first - 1, first, last, last + 1];
  const candidates = years.flatMap((y) => parseDateAs(`${pad(r.month)}/${pad(r.day)}/${y}`, "MM/DD/YYYY") ?? []);
  const nearest = candidates.sort((a, b) => distance(a, start, end) - distance(b, start, end))[0];
  if (nearest !== undefined && distance(nearest, start, end) <= PERIOD_TOLERANCE_DAYS) return { date: nearest };
  return { skip: `${printed} is outside the statement period ${start} to ${end}` };
}

/** The first money figure on the first line carrying `label`. */
function labelled(lines: readonly Line[], label: RegExp): Cents | null {
  const line = lines.find((l) => label.test(textOf(l)) && l.cells.some((c) => isMoney(c.text)));
  const figure = line?.cells.filter((c) => isMoney(c.text)).at(-1);
  return figure ? parseAmount(figure.text, ".") : null;
}

/** Beginning, ending and period from their labels, anywhere in the document. */
export function balancesOf(pages: readonly PageLines[]): StatementBalances {
  const lines = pages.flatMap((p) => p.lines);
  const periodLine = lines.find((l) => PERIOD_LABEL.test(textOf(l)));
  const dates = (periodLine ? textOf(periodLine).match(/\d{1,2}\/\d{1,2}\/\d{2,4}/g) : null) ?? [];
  const iso = (d: string | undefined): string | null =>
    d === undefined ? null : (parseDateAs(d, "MM/DD/YYYY") ?? parseDateAs(d, "M/D/YY"));
  const beginningCents = labelled(lines, BEGINNING_LABEL);
  const endingCents = labelled(lines, ENDING_LABEL);
  const found = beginningCents !== null || endingCents !== null;
  return {
    periodStart: iso(dates[0]),
    periodEnd: iso(dates[1]),
    beginningCents,
    endingCents,
    source: found ? "file" : null,
  };
}

/** Rows and balances from a text PDF's lines, or `unrecognized` with the reason (never a guess). */
export function readStatement(pages: readonly PageLines[], kind: StatementKind): ExtractResult {
  const columns = pages
    .flatMap((p) => p.lines)
    .map(headerColumns)
    .find((c) => c !== null);
  if (!columns) return { kind: "unrecognized", reason: "No column header found" };
  const pitch = rowPitch(pages, columns);
  const skip = furniture(pages, columns, pitch);
  const state: PassState = { columns: null, section: 0, ended: false, open: null, rows: [] };
  for (const page of pages) {
    state.open = null;
    for (const line of page.lines) if (!skip.has(line)) step(state, line, page.number, pitch);
  }
  if (state.rows.length === 0) return { kind: "unrecognized", reason: "No transactions found under the column header" };
  const balances = balancesOf(pages);
  const rows: NormalizedRow[] = [];
  const skipped: string[] = [];
  for (const r of state.rows) {
    const dated = dateOf(r, balances);
    const amountCents = amountOf(r, kind);
    const balance = r.money.balance === undefined ? null : parseAmount(r.money.balance, ".");
    if ("skip" in dated || amountCents === null) {
      skipped.push(`Page ${r.page}: skipped "${r.description}" (${"skip" in dated ? dated.skip : "no amount"})`);
      continue;
    }
    rows.push({
      index: rows.length,
      date: dated.date,
      description: r.description,
      amountCents,
      runningBalanceCents: balance,
      bankRef: null,
      page: r.page,
    });
  }
  if (rows.length === 0) {
    return { kind: "unrecognized", reason: `No transaction could be read: ${skipped.length} dated lines were skipped` };
  }
  // Every skipped line here was dated and carried money: each may be a transaction, so posting waits for the user.
  return { kind: "rows", rows, balances, warnings: skipped, mustAcknowledge: skipped, extractor: "pdfLocal" };
}
