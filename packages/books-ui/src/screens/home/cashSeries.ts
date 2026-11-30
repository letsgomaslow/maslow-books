import type { Dashboard, DateRange, IsoDate } from "../../api/types";
import { addDays, addMonths, firstDay, formatDate, lastDay, monthOf } from "../../format/date";
import { dollars, toBigCents } from "../../format/money";

/** The Cash on hand chart's ranges (spec §5.1). */
export type ChartRange = "30D" | "90D" | "1Y";
export const CHART_RANGES: readonly ChartRange[] = ["30D", "90D", "1Y"];
const DAYS: Record<ChartRange, number> = { "30D": 30, "90D": 90, "1Y": 365 };

/** One point of the cash line: the balance at the end of `date`. */
export interface CashPoint {
  date: IsoDate;
  cents: bigint;
}

// ISO dates sort as strings.
const later = (a: IsoDate, b: IsoDate): IsoDate => (a > b ? a : b);

/** The last `range` of days through today, starting no earlier than the books do; null when the books start after today. */
export function rangeFor(range: ChartRange, today: IsoDate, booksStart: IsoDate | null): DateRange | null {
  if (booksStart !== null && booksStart > today) return null;
  const from = addDays(today, 1 - DAYS[range]);
  return { from: booksStart === null ? from : later(from, booksStart), to: today };
}

/** The books' start when it cut `range` short (the runway then says "since" it), else null. */
export function clippedStart(range: ChartRange, today: IsoDate, booksStart: IsoDate | null): IsoDate | null {
  const clipped = rangeFor(range, today, booksStart);
  return clipped && clipped.from !== addDays(today, 1 - DAYS[range]) ? clipped.from : null;
}

/** The last day of the month before today's: what the change chip compares with. */
export const lastMonthEnd = (today: IsoDate): IsoDate => lastDay(addMonths(monthOf(today), -1));

/**
 * The change chip's read: last month through its last day, from the books' start if later. Null when the books start
 * after that day: there is no balance then to compare with (never a $0 one).
 */
export function chipRange(today: IsoDate, booksStart: IsoDate | null): DateRange | null {
  const to = lastMonthEnd(today);
  if (booksStart !== null && booksStart > to) return null;
  const from = firstDay(addMonths(monthOf(today), -1));
  return { from: booksStart === null ? from : later(from, booksStart), to };
}

/**
 * The cash on hand a read ends with, or null when it says nothing about cash: no cash account, or a zero balance with
 * nothing moving in the period (new books). Missing data is never shown as $0.
 */
export function cashCents(d: Dashboard | undefined): bigint | null {
  if (!d || d.cash.byAccount.length === 0) return null;
  const { endingCents, inCents, outCents } = d.cash;
  if (toBigCents(endingCents) === 0n && toBigCents(inCents) === 0n && toBigCents(outCents) === 0n) return null;
  return toBigCents(endingCents);
}

/**
 * The balance at the end of each week of the read (spec §5.1): today's balance less the nets of every later week. Only
 * the weekly nets reconcile, so in/out are not used. Each point is the week's Sunday, or today for the week running.
 */
export function cashPoints(d: Dashboard, today: IsoDate): CashPoint[] {
  let balance = toBigCents(d.cash.endingCents);
  const points: CashPoint[] = [];
  for (let i = d.cash.weekly.length - 1; i >= 0; i--) {
    const w = d.cash.weekly[i];
    if (!w) continue;
    const end = addDays(w.weekStart, 6);
    points.unshift({ date: end > today ? today : end, cents: balance });
    balance -= toBigCents(w.netCents);
  }
  return points;
}

/**
 * "7.4 months of cash at the last 3 months' pace" from the 90-day read (or "…at the pace since Sep 3" when the books
 * start inside it), "Cash is growing" when cash isn't going down. Null with no read, no cash, or nothing moving.
 */
export function runwayText(d: Dashboard | undefined, clippedFrom: IsoDate | null): string | null {
  if (!d || cashCents(d) === null || toBigCents(d.cash.netCents) === 0n) return null;
  const months = d.cash.coverageMonths;
  if (months === null) return "Cash is growing";
  const pace = clippedFrom ? `the pace since ${formatDate(clippedFrom, "short")}` : "the last 3 months' pace";
  return `${months} ${months === 1 ? "month" : "months"} of cash at ${pace}`;
}

/** "▲ $3,420.00 since Oct 31" / "▼ …": an arrow and a word, never colour alone. Null when either value is missing. */
export function changeChip(
  nowCents: bigint | null,
  lastMonthEndCents: bigint | null,
  lastMonthEnd: IsoDate,
): string | null {
  if (nowCents === null || lastMonthEndCents === null) return null;
  const since = `since ${formatDate(lastMonthEnd, "short")}`;
  const change = nowCents - lastMonthEndCents;
  if (change === 0n) return `No change ${since}`;
  return change > 0n ? `▲ ${dollars(change)} ${since}` : `▼ ${dollars(-change)} ${since}`;
}
