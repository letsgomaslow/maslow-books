/**
 * OFX leaf values: dates, amounts and the statement period. Dates are read literally from their first 8 digits and
 * never converted between zones (R9); amounts are parsed from strings into cents, never through a float.
 */
import { isIsoDate } from "../../dates.ts";
import type { Cents } from "../../money.ts";
import { addDays } from "../../reports/periods.ts";
import { parseAmount } from "../csv/amounts.ts";

/** An amount in the bank's file that can't be read. `read.ts` turns it into an unreadable file. */
export class OfxAmountError extends Error {
  constructor(raw: string) {
    super(`Your bank's file has an amount that can't be read: "${raw.trim().slice(0, 40)}".`);
    this.name = "OfxAmountError";
  }
}

/** Date digits, then up to HHMMSS; milliseconds and the zone after them are ignored. */
const STAMP = /^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/;

/** The literal `YYYYMMDDHHMMSS` digits (missing time parts are zero), or null when there is no date part. */
function stampOf(raw: string): string | null {
  const m = STAMP.exec(raw.trim());
  if (!m) return null;
  return `${m[1]}${m[2]}${m[3]}${m[4] ?? "00"}${m[5] ?? "00"}${m[6] ?? "00"}`;
}

/** "YYYY-MM-DD" from the first 8 digits, literally; null if not a real date. Never converts zones (R9). */
export function ofxDate(raw: string): string | null {
  const m = STAMP.exec(raw.trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  return isIsoDate(iso) ? iso : null;
}

/** The time of day as `HHMMSS` (zero when absent). */
const timeOf = (raw: string): string => stampOf(raw)?.slice(8) ?? "000000";

/** True when there is no time part, or the time is 000000 (OFX DTEND is exclusive). */
export function isMidnight(raw: string): boolean {
  return timeOf(raw) === "000000";
}

/** An OFX amount once trimmed, a lone `,` swapped for `.` and trailing zeros past 2 decimals dropped. */
const PLAIN_AMOUNT = /^[+-]?(\d+(\.\d{0,2})?|\.\d{1,2})$/;

/** Cents, or null for "null"/"-null"; throws OfxAmountError on anything else unreadable. */
export function ofxAmount(raw: string): Cents | null {
  let v = raw.trim();
  if (/^-?null$/i.test(v)) return null;
  if (v.includes(",") && v.includes(".")) throw new OfxAmountError(raw);
  v = v.replace(",", ".");
  if (v.includes(",")) throw new OfxAmountError(raw);
  v = v.replace(/(\.\d{2})0+$/, "$1");
  if (!PLAIN_AMOUNT.test(v)) throw new OfxAmountError(raw);
  const cents = parseAmount(v, ".");
  if (cents === null) throw new OfxAmountError(raw);
  return cents;
}

const minOf = (dates: string[]): string | null =>
  dates.reduce<string | null>((a, d) => (a === null || d < a ? d : a), null);
const maxOf = (dates: string[]): string | null =>
  dates.reduce<string | null>((a, d) => (a === null || d > a ? d : a), null);

/** The last day a DTEND covers: the day before when it is midnight or date-only (exclusive), else its own day. */
function endDay(dtEnd: string | null): string | null {
  const day = dtEnd === null ? null : ofxDate(dtEnd);
  if (dtEnd === null || day === null) return null;
  return isMidnight(dtEnd) ? addDays(day, -1) : day;
}

/**
 * R3: DTSTART carries a time that isn't midnight, unless every date given has the same time of day and there is at
 * least one besides DTSTART (a bank that stamps every date at, say, noon GMT).
 */
function startsMidDayOf(dtStart: string, others: string[]): boolean {
  const start = timeOf(dtStart);
  if (start === "000000") return false;
  return others.length === 0 || others.some((d) => timeOf(d) !== start);
}

/** R3. Takes the raw OFX values (rowPosted: each DTPOSTED). `startsMidDay` is true when DTSTART carries a time that
 * isn't midnight, unless every date given (DTSTART, DTEND, each DTPOSTED, DTASOF; at least one besides DTSTART)
 * has the same time of day (R3). */
export function periodOf(
  dtStart: string | null,
  dtEnd: string | null,
  rowPosted: string[],
  dtAsOf: string | null,
): { periodStart: string | null; periodEnd: string | null; startsMidDay: boolean } {
  const rowDates = rowPosted.map(ofxDate).filter((d): d is string => d !== null);
  const start = dtStart === null ? null : ofxDate(dtStart);
  const periodStart = minOf([...(start === null ? [] : [start]), ...rowDates]);
  const end = endDay(dtEnd);
  let periodEnd = maxOf([...(end === null ? [] : [end]), ...rowDates]);
  // A DTEND at midnight on DTSTART's day leaves an empty window; never end before the start.
  if (periodStart !== null && periodEnd !== null && periodEnd < periodStart) periodEnd = periodStart;
  const others = [dtEnd, ...rowPosted, dtAsOf].filter((d): d is string => d !== null && stampOf(d) !== null);
  const startsMidDay = start !== null && dtStart !== null && startsMidDayOf(dtStart, others);
  return { periodStart, periodEnd, startsMidDay };
}

/**
 * R4: does DTASOF fit the statement (date lower bound, date-and-time upper bound)?
 *
 * Lower bound: DTASOF's date is no earlier than the last row's date (with no rows, `periodStart`). Upper bound: the
 * literal date-and-time digits, `DTASOF ≤ DTEND`, so midnight on an exclusive DTEND's day is the end of the day before
 * and any later time that day is after it. With no readable DTEND, DTASOF's date is no later than `periodEnd`. An
 * unreadable DTASOF never fits (it is reported as "after"); callers read `ofxDate(dtAsOf)` for the warning's day.
 */
export function asOfFits(
  dtAsOf: string,
  dtEnd: string | null,
  period: { periodStart: string; periodEnd: string },
  lastRowDate: string | null,
): "fits" | "after" | "before" {
  const asOfDay = ofxDate(dtAsOf);
  const asOfStamp = stampOf(dtAsOf);
  if (asOfDay === null || asOfStamp === null) return "after";
  if (asOfDay < (lastRowDate ?? period.periodStart)) return "before";
  const endStamp = dtEnd !== null && ofxDate(dtEnd) !== null ? stampOf(dtEnd) : null;
  if (endStamp !== null) return asOfStamp <= endStamp ? "fits" : "after";
  return asOfDay <= period.periodEnd ? "fits" : "after";
}
