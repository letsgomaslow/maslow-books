import type { Dashboard, DateRange, IsoDate } from "../../api/types";
import { addDays, addMonths, dayNumber, firstDay, formatDate, lastDay, monthOf } from "../../format/date";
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

/**
 * The ranges the switch offers (spec §5.1): each only when it reads other days than the shorter one before it, so
 * books under 90 days old get 30D and 90D (1Y would draw 90D again) and books of 30 days or fewer get one range (no
 * switch). Empty when the books start after today.
 */
export function offeredRanges(today: IsoDate, booksStart: IsoDate | null): ChartRange[] {
  const offered: ChartRange[] = [];
  let shorter: IsoDate | null = null;
  for (const r of CHART_RANGES) {
    const from = rangeFor(r, today, booksStart)?.from;
    if (from === undefined) return [];
    if (from !== shorter) offered.push(r);
    shorter = from;
  }
  return offered;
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

/** The runway line: the months in bold (when cash is going down), then the rest; `text` is the whole line. */
export interface RunwayLine {
  months: string | null;
  rest: string;
  text: string;
}

/** Days from `from` through `to`, both included. */
const daysIn = (r: DateRange): bigint => BigInt(dayNumber(r.to) - dayNumber(r.from) + 1);

/**
 * Months of cash at a clipped read's own pace (ruling B11): ending ÷ (|net| × 30.4375 ÷ days), to one decimal, half
 * away from zero. The dashboard's coverage rounds the period to whole months (at least one), which misstates a young
 * book. In bigint: ending × days × 10000 ÷ (|net| × 304375).
 */
function monthsAtOwnPace(d: Dashboard): number {
  const net = toBigCents(d.cash.netCents);
  const num = toBigCents(d.cash.endingCents) * daysIn(d.period) * 10000n * 20n;
  const den = (net < 0n ? -net : net) * 304375n;
  return Number((num + (num < 0n ? -den : den)) / (2n * den)) / 10;
}

/** A clipped read shorter than this says too little about a pace to give a runway (ruling B11). */
const MIN_PACE_DAYS = 30n;

/**
 * The runway from the 90-day read (spec §5.1, §10a.3): "7.4 months of cash at the last 3 months' pace", or when the
 * books start inside the 90 days, "… at the pace since Sep 3" worked from the read itself (and nothing while that read
 * covers under 30 days). When cash went up: "Cash grew over the last 3 months" / "Cash grew since Sep 3", past tense,
 * with its basis. Null with no read, no cash, nothing moving (ruling B10), or cash below zero and falling.
 */
export function runwayText(d: Dashboard | undefined, clippedFrom: IsoDate | null): RunwayLine | null {
  const now = cashCents(d);
  if (!d || now === null) return null;
  const net = toBigCents(d.cash.netCents);
  if (net === 0n || (clippedFrom && daysIn(d.period) < MIN_PACE_DAYS)) return null;
  // Cash already below zero and still falling has no months left to count: no runway, never a negative one.
  if (net < 0n && now < 0n) return null;
  const since = clippedFrom ? `since ${formatDate(clippedFrom, "short")}` : null;
  if (net > 0n) {
    const text = since ? `Cash grew ${since}` : "Cash grew over the last 3 months";
    return { months: null, rest: text, text };
  }
  const value = clippedFrom ? monthsAtOwnPace(d) : d.cash.coverageMonths;
  if (value === null) return null;
  const months = `${value} ${value === 1 ? "month" : "months"}`;
  const rest = `of cash at ${since ? `the pace ${since}` : "the last 3 months' pace"}`;
  return { months, rest, text: `${months} ${rest}` };
}

/** The change chip: which way cash moved since last month end, as shown and as spoken. */
export interface ChangeChip {
  direction: "up" | "down" | "none";
  /** "▲ $3,420.00 since Oct 31": the arrow is the visible word. */
  text: string;
  /** "Up $3,420.00 since Oct 31": the same in words, for screen readers. */
  spoken: string;
}

/** "▲ $3,420.00 since Oct 31" / "▼ …" / "No change since Oct 31": never colour alone. Null when a value is missing. */
export function changeChip(
  nowCents: bigint | null,
  lastMonthEndCents: bigint | null,
  lastMonthEnd: IsoDate,
): ChangeChip | null {
  if (nowCents === null || lastMonthEndCents === null) return null;
  const since = `since ${formatDate(lastMonthEnd, "short")}`;
  const change = nowCents - lastMonthEndCents;
  if (change === 0n) return { direction: "none", text: `No change ${since}`, spoken: `No change ${since}` };
  const amount = `${dollars(change > 0n ? change : -change)} ${since}`;
  return change > 0n
    ? { direction: "up", text: `▲ ${amount}`, spoken: `Up ${amount}` }
    : { direction: "down", text: `▼ ${amount}`, spoken: `Down ${amount}` };
}
