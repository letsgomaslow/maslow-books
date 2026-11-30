import type { CentsString, IsoDate, TaxMoneyDate } from "../../api/types";
import { dayNumber, formatDate, parseIsoDate } from "../../format/date";
import { dollars, formatCents, toBigCents } from "../../format/money";
import { plural } from "../reconciliation/reconcileText";

/**
 * Tax money's arithmetic and words (spec §10.2): plain arithmetic on the owner's amounts and the tax account's
 * balance, never a tax figure. Dates are compared as UTC days (no local-time drift; ruling T20).
 */

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** Whole weeks from `today` to `due`, rounded down: 0 when the due date is under a week away, today or past. */
export function weeksLeft(today: string, due: string): number {
  return Math.max(0, Math.floor((dayNumber(due) - dayNumber(today)) / 7));
}

/**
 * About how much to set aside a week to reach the amount by `due`, in cents rounded to whole dollars; null when
 * nothing is left to set aside, the due date is under a week away, or the figure rounds to $0 (ruling T22): no line,
 * never `$0`, `NaN` or `Infinity`.
 */
export function aboutPerWeek(toGoCents: number, today: string, due: string): number | null {
  const weeks = weeksLeft(today, due);
  if (toGoCents <= 0 || weeks < 1) return null;
  const perWeek = Math.round(toGoCents / weeks / 100) * 100;
  return perWeek > 0 ? perWeek : null;
}

/** `Friday, Jan 15, 2027`: the next payment's day, with its weekday. */
export function nextPaymentDay(due: IsoDate): string {
  const { year, month, day } = parseIsoDate(due);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${weekday}, ${formatDate(due, "long")}`;
}

/** `$179`: a figure already rounded to whole dollars, without the cents. */
const wholeDollars = (cents: number): string => `$${formatCents(BigInt(cents)).replace(/\.00$/, "")}`;

/** The line under the bar (ruling T13): to go, exactly covered, or more than the payment; never "$0 to go". */
export function progressWords(p: NonNullable<TaxMoneyDate["progress"]>): string {
  const setAside = toBigCents(p.setAsideCents);
  const first = setAside > 0n ? `${dollars(setAside)} set aside` : "Nothing set aside yet";
  if (toBigCents(p.toGoCents) > 0n) return `${first} · ${dollars(p.toGoCents)} to go`;
  if (toBigCents(p.overCents) > 0n) return `${first} · ${dollars(p.overCents)} more than this payment`;
  return `${first} · that covers it`;
}

/** How full the bar is: the share of `amount` set aside, from 0 to 100 (an overdrawn account reads as empty). */
export function barPercent(setAsideCents: CentsString, amountCents: CentsString): number {
  const amount = Number(toBigCents(amountCents));
  if (amount <= 0) return 0;
  return Math.min(100, Math.max(0, (Number(toBigCents(setAsideCents)) / amount) * 100));
}

/** `$1,250.00 over the 7 weeks left is about $179 a week.` */
export const weeklyWords = (toGoCents: CentsString, perWeekCents: number, weeks: number): string =>
  `${dollars(toGoCents)} over the ${plural(weeks, "week")} left is about ${wholeDollars(perWeekCents)} a week.`;
