import type { DateRange } from "../../api/types";
import { firstDay, formatDate, lastDay, monthOf, parseIsoDate } from "../../format/date";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Whether `range` is exactly one calendar month. */
export function isWholeMonth(range: DateRange): boolean {
  const month = monthOf(range.from);
  return range.from === firstDay(month) && range.to === lastDay(month);
}

/** `Nov 1–27`; across months `Aug 3 – Sep 2`; across years the long dates. */
export function rangeText(range: DateRange): string {
  const from = parseIsoDate(range.from);
  const to = parseIsoDate(range.to);
  if (from.year !== to.year) return `${formatDate(range.from, "long")} – ${formatDate(range.to, "long")}`;
  if (from.month === to.month) return `${formatDate(range.from, "short")}–${to.day}`;
  return `${formatDate(range.from, "short")} – ${formatDate(range.to, "short")}`;
}

/**
 * What a comparison is against, as the owner reads it after "vs": `September` (a whole month; with its year when that
 * is not the period's year), `2025` (a whole year), else the days (`Oct 1–27`).
 */
export function comparedWith(prior: DateRange, period: DateRange): string {
  const from = parseIsoDate(prior.from);
  if (isWholeMonth(prior)) {
    const name = MONTH_NAMES[from.month - 1] ?? "";
    // A whole month against the month before it is never ambiguous; any other range names the year if it differs.
    return isWholeMonth(period) || from.year === parseIsoDate(period.from).year ? name : `${name} ${from.year}`;
  }
  if (prior.from === `${from.year}-01-01` && prior.to === `${from.year}-12-31`) return String(from.year);
  return rangeText(prior);
}

/**
 * `+12% vs September`: always a sign and a word, never colour alone. Nothing against something is "None this period",
 * never −100%.
 */
export function formatChange(pct: number | null, against: string): string {
  if (pct === null) return `Nothing in ${against} to compare`;
  if (pct <= -100) return `None this period, vs ${against}`;
  const sign = pct > 0 ? "+" : pct < 0 ? "-" : "";
  return `${sign}${Math.abs(pct)}% vs ${against}`;
}
