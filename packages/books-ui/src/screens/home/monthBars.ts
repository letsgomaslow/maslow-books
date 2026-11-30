import type { CentsString, Dashboard, DateRange, IsoDate } from "../../api/types";
import { addMonths, firstDay, formatDate, formatMonth, lastDay, monthOf } from "../../format/date";
import { dollars, signedDollars, toBigCents } from "../../format/money";
import { formatChange } from "./periodText";

/** One month's bar. `cents` null is a gap (before the books start), never a zero bar. */
export interface MonthBar {
  /** `YYYY-MM`. */
  month: string;
  cents: bigint | null;
  /** The books' start, on the month they start in: the bar covers only the days from it. */
  from?: IsoDate;
}

/** "Oct", from `2026-10`. */
export const shortMonth = (month: string): string => formatMonth(monthOf(`${month}-01`)).slice(0, 3);

/** Kept: money in less money out (the dashboard has no net figure). Negative in a losing period. */
export const keptOf = (d: Dashboard): bigint => toBigCents(d.revenue.totalCents) - toBigCents(d.expenses.totalCents);

/** Kept as a screen reader hears it (B12): a loss in words, "Lost $40.00", where the figure shows "-$40.00". */
export const keptWords = (cents: bigint): string => (cents < 0n ? `Lost ${dollars(-cents)}` : dollars(cents));

/** One of the six months: `YYYY-MM` and the days to read, or null before the books start (a gap, never $0). */
export interface MonthSlot {
  month: string;
  range: DateRange | null;
}

/**
 * The last five full months and this month so far (spec §5.2), oldest first. The month the books start in is read
 * from their start (so a month that coincides with another read on Home shares it); months before it are gaps.
 */
export function lastSixMonths(today: IsoDate, booksStart: IsoDate | null): MonthSlot[] {
  const slots: MonthSlot[] = [];
  for (let back = 5; back >= 0; back--) {
    const ym = addMonths(monthOf(today), -back);
    const first = firstDay(ym);
    const to = back === 0 ? today : lastDay(ym);
    const month = first.slice(0, 7);
    if (booksStart !== null && booksStart > to) slots.push({ month, range: null });
    else slots.push({ month, range: { from: booksStart !== null && booksStart > first ? booksStart : first, to } });
  }
  return slots;
}

/**
 * Each slot's bar from its read (`reads[i]` for `slots[i]`), with `pick` choosing the total. Null, so no bars show,
 * while any month's read is missing (loading or failed: never a $0 bar in its place), or when every month is a gap.
 */
export function barsFrom(
  slots: MonthSlot[],
  booksStart: IsoDate | null,
  reads: (Dashboard | undefined)[],
  pick: (d: Dashboard) => CentsString,
): MonthBar[] | null {
  const bars: MonthBar[] = [];
  for (const [i, slot] of slots.entries()) {
    if (slot.range === null) {
      bars.push({ month: slot.month, cents: null });
      continue;
    }
    const read = reads[i];
    if (!read) return null;
    const starts = booksStart !== null && booksStart.slice(0, 7) === slot.month;
    bars.push({ month: slot.month, cents: toBigCents(pick(read)), ...(starts ? { from: booksStart } : {}) });
  }
  return bars.some((b) => b.cents !== null) ? bars : null;
}

/** Kept per month: money in less money out; a gap in either is a gap. It can be negative (a losing month). */
export function keptBars(revenue: MonthBar[], expenses: MonthBar[]): MonthBar[] {
  return revenue.map((r, i) => {
    const e = expenses[i]?.cents ?? null;
    return { ...r, cents: r.cents === null || e === null ? null : r.cents - e };
  });
}

/**
 * "+12% vs the same days in Oct", by Money › Overview's rule (never "−100%"). Null when the same days last month had
 * nothing to compare with: the line is left out.
 */
export function changeLine(pct: number | null, lastMonth: string): string | null {
  return pct === null ? null : formatChange(pct, `the same days in ${lastMonth}`);
}

/** Kept's change in dollars against the same days last month: "+$264.50 vs the same days in Oct". Null without both. */
export function keptChange(nowCents: bigint, priorCents: bigint | null, lastMonth: string): string | null {
  if (priorCents === null) return null;
  const against = `vs the same days in ${lastMonth}`;
  const change = nowCents - priorCents;
  return change === 0n ? `No change ${against}` : `${signedDollars(change)} ${against}`;
}

/**
 * The same days last month that the tiles compare with (their read's `prior`), or null unless the books cover every
 * one of them (B13): days before the start read as $0 and would inflate the change, so no tile shows a change line.
 */
export function priorRange(prior: DateRange, booksStart: IsoDate | null): DateRange | null {
  return booksStart === null || booksStart <= prior.from ? prior : null;
}

/**
 * The bars' text alternative (spec §5.2, §10a.5): "Kept, last 6 months: Jun before the books start, Aug from Aug 15
 * $300.00, Oct lost $40.00, Nov so far $1,214.50". The last bar is this month so far; `lost` says a negative in words.
 */
export function barsSummary(label: string, bars: MonthBar[], lost: boolean): string {
  const parts = bars.map((b, i) => {
    const name = i === bars.length - 1 ? `${shortMonth(b.month)} so far` : shortMonth(b.month);
    if (b.cents === null) return `${name} before the books start`;
    const from = b.from ? ` from ${formatDate(b.from, "short")}` : "";
    const amount = lost && b.cents < 0n ? `lost ${dollars(-b.cents)}` : dollars(b.cents);
    return `${name}${from} ${amount}`;
  });
  return `${label}, last ${bars.length} months: ${parts.join(", ")}`;
}
