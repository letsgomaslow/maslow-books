import type { Period, ReportColumn } from "./types.ts";

const DAY_MS = 86_400_000;

function toIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parse(date: string): number {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(ms) || toIso(ms) !== date) throw new Error(`Invalid date "${date}" (expected YYYY-MM-DD)`);
  return ms;
}

export function assertIsoDate(date: string): void {
  parse(date);
}

export function addDays(date: string, days: number): string {
  return toIso(parse(date) + days * DAY_MS);
}

/** The calendar period containing `date`: label and inclusive bounds. */
function bucketOf(date: string, period: Exclude<Period, "total">) {
  const d = new Date(parse(date));
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const [first, months, label] =
    period === "monthly"
      ? [month, 1, `${year}-${String(month + 1).padStart(2, "0")}`]
      : period === "quarterly"
        ? [month - (month % 3), 3, `${year}-Q${Math.floor(month / 3) + 1}`]
        : [0, 12, `${year}`];
  return {
    label,
    periodStart: toIso(Date.UTC(year, first, 1)),
    periodEnd: toIso(Date.UTC(year, first + months, 1) - DAY_MS),
  };
}

/**
 * Report columns from `start` to `end` (inclusive). `asOf` caps the last column, which is then partial.
 * A column is partial when it does not cover its whole calendar period.
 */
export function buildPeriods(start: string, end: string, period: Period, asOf?: string): ReportColumn[] {
  parse(start);
  const last = asOf !== undefined && asOf < end ? asOf : end;
  parse(last);
  if (start > last) return [];
  if (period === "total") return [{ label: "Total", startDate: start, endDate: last, isPartial: last < end }];
  const columns: ReportColumn[] = [];
  let cursor = start;
  while (cursor <= last) {
    const { label, periodStart, periodEnd } = bucketOf(cursor, period);
    // biome-ignore lint/complexity/useMathMinMax: ISO date strings, not numbers (Math.min would give NaN)
    const endDate = periodEnd < last ? periodEnd : last;
    columns.push({ label, startDate: cursor, endDate, isPartial: cursor > periodStart || endDate < periodEnd });
    cursor = addDays(periodEnd, 1);
  }
  return columns;
}
