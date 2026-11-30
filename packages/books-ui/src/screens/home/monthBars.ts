import type { CentsString, Dashboard, DateRange, IsoDate } from "../../api/types";
import type { MonthBar } from "../../components/MiniBars";
import { addMonths, firstDay, lastDay, monthOf } from "../../format/date";
import { toBigCents } from "../../format/money";
import { formatChange, signedDollars } from "../money/PeriodFigures";

export type { MonthBar } from "../../components/MiniBars";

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
 * The read behind Kept's change: the same days last month the tiles' read compared with (its `prior`), from the books'
 * start. Null when those days are all before the start: there is nothing to compare with.
 */
export function priorRange(prior: DateRange, booksStart: IsoDate | null): DateRange | null {
  if (booksStart === null) return prior;
  if (booksStart > prior.to) return null;
  return { from: booksStart > prior.from ? booksStart : prior.from, to: prior.to };
}
