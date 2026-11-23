import { isIsoDate } from "../../dates.ts";
import { MAX_CELL_LENGTH } from "./amounts.ts";

export type DateFormat =
  | "YYYY-MM-DD"
  | "MM/DD/YYYY"
  | "DD/MM/YYYY"
  | "M/D/YY"
  | "D/M/YY"
  | "DD-Mon-YYYY"
  | "Mon DD, YYYY";

export const DATE_FORMATS: readonly DateFormat[] = [
  "YYYY-MM-DD",
  "MM/DD/YYYY",
  "DD/MM/YYYY",
  "M/D/YY",
  "D/M/YY",
  "DD-Mon-YYYY",
  "Mon DD, YYYY",
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number): string => String(n).padStart(2, "0");

/** A two-digit year: 00–69 is 20xx, 70–99 is 19xx. */
const fullYear = (yy: number): number => (yy < 70 ? 2000 + yy : 1900 + yy);

function iso(year: number, month: number, day: number): string | null {
  const date = `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`;
  return isIsoDate(date) ? date : null;
}

const monthOf = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/** `[a, b, year]` of a numeric date `a/b/year` (`/`, `-` or `.` between), with the year's digit count. */
function numericParts(value: string): { a: number; b: number; year: string } | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(value);
  return m ? { a: Number(m[1]), b: Number(m[2]), year: m[3] ?? "" } : null;
}

/** The cell with a trailing time (`10:30`, `10:30:15`, `10:30 AM`, `10:30PM`) dropped; split on spaces, no backtracking. */
function withoutTime(raw: string): string {
  const tokens = raw.trim().split(/\s+/);
  if (tokens.length > 1 && /^[AP]M$/i.test(tokens.at(-1) ?? "")) tokens.pop();
  if (tokens.length > 1 && /^\d{1,2}:\d{2}(:\d{2})?([AP]M)?$/i.test(tokens.at(-1) ?? "")) tokens.pop();
  return tokens.join(" ");
}

/** `value` read as `format`: an ISO date, or null when it doesn't fit the format or isn't a real date. */
export function parseDateAs(raw: string, format: DateFormat): string | null {
  if (raw.length > MAX_CELL_LENGTH) return null;
  const value = withoutTime(raw);
  if (format === "YYYY-MM-DD") {
    const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
    return m ? iso(Number(m[1]), Number(m[2]), Number(m[3])) : null;
  }
  if (format === "DD-Mon-YYYY") {
    const m = /^(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{4})$/.exec(value);
    return m && monthOf(m[2] ?? "") > 0 ? iso(Number(m[3]), monthOf(m[2] ?? ""), Number(m[1])) : null;
  }
  if (format === "Mon DD, YYYY") {
    const m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(value);
    return m && monthOf(m[1] ?? "") > 0 ? iso(Number(m[3]), monthOf(m[1] ?? ""), Number(m[2])) : null;
  }
  const parts = numericParts(value);
  if (!parts) return null;
  const longYear = format === "MM/DD/YYYY" || format === "DD/MM/YYYY";
  if (longYear !== (parts.year.length === 4)) return null;
  const year = longYear ? Number(parts.year) : fullYear(Number(parts.year));
  const monthFirst = format === "MM/DD/YYYY" || format === "M/D/YY";
  return monthFirst ? iso(year, parts.a, parts.b) : iso(year, parts.b, parts.a);
}

/**
 * The formats every (non-empty) value reads as a real date in; `ambiguous` when both a month-first and a day-first
 * format remain (every day 12 or less).
 */
export function inferDateFormat(values: readonly string[]): { candidates: DateFormat[]; ambiguous: boolean } {
  const present = values.map((v) => v.trim()).filter((v) => v !== "");
  if (present.length === 0) return { candidates: [], ambiguous: false };
  const candidates = DATE_FORMATS.filter((f) => present.every((v) => parseDateAs(v, f) !== null));
  const has = (f: DateFormat): boolean => candidates.includes(f);
  const ambiguous = (has("MM/DD/YYYY") && has("DD/MM/YYYY")) || (has("M/D/YY") && has("D/M/YY"));
  return { candidates, ambiguous };
}
