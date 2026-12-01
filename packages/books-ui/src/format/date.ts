/**
 * Calendar dates are `YYYY-MM-DD` strings and are handled by string arithmetic only. Nothing here calls
 * `new Date("YYYY-MM-DD")`, which parses as UTC midnight and shifts a day in timezones west of UTC.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface YearMonth {
  year: number;
  /** 1-12. */
  month: number;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");
const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeap(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Splits a real `YYYY-MM-DD` date into numbers; throws on malformed or impossible dates. */
export function parseIsoDate(iso: string): { year: number; month: number; day: number } {
  const m = ISO.exec(iso);
  if (!m) throw new Error(`Not a YYYY-MM-DD date: ${JSON.stringify(iso)}`);
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`Not a calendar date: ${iso}`);
  }
  return { year, month, day };
}

export function isIsoDate(value: string): boolean {
  try {
    parseIsoDate(value);
    return true;
  } catch {
    return false;
  }
}

/** `'grid'` → `03/01/2026`; `'long'` → `Mar 1, 2026`; `'short'` → `Mar 1`. */
export function formatDate(iso: string, style: "grid" | "long" | "short"): string {
  const { year, month, day } = parseIsoDate(iso);
  if (style === "grid") return `${pad(month)}/${pad(day)}/${pad(year, 4)}`;
  if (style === "short") return `${MONTHS[month - 1]} ${day}`;
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

/** `Jan 15` in today's year, else `Jan 15, 2027`: a day near today, with the year only when it isn't this one. */
export const dayInYear = (iso: string, today: string): string =>
  formatDate(iso, iso.slice(0, 4) === today.slice(0, 4) ? "short" : "long");

/** `Mar 2026`. */
export const formatMonth = (ym: YearMonth): string => `${MONTHS[ym.month - 1]} ${ym.year}`;

export const monthOf = (iso: string): YearMonth => {
  const { year, month } = parseIsoDate(iso);
  return { year, month };
};
export const firstDay = (ym: YearMonth): string => `${pad(ym.year, 4)}-${pad(ym.month)}-01`;
export const lastDay = (ym: YearMonth): string =>
  `${pad(ym.year, 4)}-${pad(ym.month)}-${pad(daysInMonth(ym.year, ym.month))}`;

export function addMonths(ym: YearMonth, n: number): YearMonth {
  const index = ym.year * 12 + (ym.month - 1) + n;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The calendar day after `iso`, e.g. the first open day after a close date. */
export function nextDay(iso: string): string {
  const { year, month, day } = parseIsoDate(iso);
  if (day < daysInMonth(year, month)) return `${pad(year, 4)}-${pad(month)}-${pad(day + 1)}`;
  return firstDay(addMonths({ year, month }, 1));
}

/** Whole days from 1970-01-01 to `iso`: two dates subtract to the days between them. */
export function dayNumber(iso: string): number {
  const { year, month, day } = parseIsoDate(iso);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/** `iso` moved by `n` calendar days (negative goes back), e.g. the start of "the last 30 days". */
export function addDays(iso: string, n: number): string {
  const { year, month, day } = parseIsoDate(iso);
  const moved = new Date(Date.UTC(year, month - 1, day + n));
  return `${pad(moved.getUTCFullYear(), 4)}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
}

/** Every month from `from` through `to`, inclusive. */
export function monthsBetween(from: YearMonth, to: YearMonth): YearMonth[] {
  const out: YearMonth[] = [];
  for (let ym = from; ym.year * 12 + ym.month <= to.year * 12 + to.month; ym = addMonths(ym, 1)) out.push(ym);
  return out;
}

/** Today's calendar date on this machine's clock: "now" is local, unlike stored dates. */
export function todayIso(now: Date = new Date()): string {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
