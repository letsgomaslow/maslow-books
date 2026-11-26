/** Whether `date` is a real calendar date written exactly as `YYYY-MM-DD`. */
export function isIsoDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === date;
}

/**
 * Today as `YYYY-MM-DD` on the owner's wall clock (the machine's local calendar date). The books are kept by one
 * person on one machine, so this is "today" everywhere: the server and the UI agree on it. `now` is a test seam.
 */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** `2025-12-31` → `Dec 31, 2025`, for messages the owner reads; string math only (no time zone involved). */
export function formatLongDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return `${MONTHS[(month ?? 1) - 1]} ${day}, ${year}`;
}

/** Whole days from `a` to `b` (`YYYY-MM-DD`), negative when `b` is earlier; string dates read as UTC midnights. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Saturday or Sunday (string date read as a UTC midnight). */
export const isWeekend = (date: string): boolean => {
  const day = new Date(Date.parse(`${date}T00:00:00Z`)).getUTCDay();
  return day === 0 || day === 6;
};

/** `date` moved forward by `n` business days (Monday to Friday; bank holidays are not known here). */
export function addBusinessDays(date: string, n: number): string {
  let d = date;
  for (let left = n; left > 0; ) {
    d = nextDate(d);
    if (!isWeekend(d)) left--;
  }
  return d;
}

/** Business days from the earlier of `a` and `b` to the later: the weekdays after the first, up to the second. */
export function businessDaysBetween(a: string, b: string): number {
  const [from, to] = a <= b ? [a, b] : [b, a];
  let n = 0;
  for (let d = nextDate(from); d <= to; d = nextDate(d)) if (!isWeekend(d)) n++;
  return n;
}

/** The calendar day after `date` (`YYYY-MM-DD`). */
export function nextDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** The last day of the month before `today`'s (`2026-11-26` → `2026-10-31`): "through last month" everywhere. */
export function lastMonthEnd(today: string): string {
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  return new Date(Date.parse(`${firstOfMonth}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}
