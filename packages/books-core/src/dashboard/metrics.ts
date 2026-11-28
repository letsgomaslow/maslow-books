import { sql } from "drizzle-orm";
import { UNCATEGORIZED_LEDGER_SQL } from "../cleanup/detectors.ts";
import { countUnreviewed, ledgerBalances } from "../close/checklist.ts";
import { lastMonthEnd, localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { getCloseDate } from "../ledger/close.ts";
import type { Cents } from "../money.ts";
import { bankMatch } from "../reconcile/bank-match.ts";
import { type LedgerRecord, ledgerActivity, loadLedgers } from "../reports/activity.ts";
import { counterLedgerFlows } from "../reports/cash-flow.ts";
import { addDays, assertIsoDate } from "../reports/periods.ts";

export interface DateRange {
  from: string;
  to: string;
}
export interface LedgerShare {
  ledgerId: string;
  name: string;
  cents: Cents;
  sharePct: number;
}
/**
 * Home screen data. Weekly cash in/out are netted per counter-ledger per week, so only the weekly
 * nets reconcile to the period net; never sum weekly in/out to get the period in/out.
 */
export interface Dashboard {
  period: DateRange;
  prior: DateRange;
  cash: {
    netCents: Cents;
    inCents: Cents;
    outCents: Cents;
    netChangePct: number | null;
    endingCents: Cents;
    coverageMonths: number | null;
    monthlyBuildCents: Cents;
    weekly: { weekStart: string; netCents: Cents; inCents: Cents; outCents: Cents }[];
    byAccount: { ledgerId: string; name: string; balanceCents: Cents }[];
  };
  expenses: {
    totalCents: Cents;
    changePct: number | null;
    netMarginPct: number | null;
    expenseRatioPct: number | null;
    byLedger: LedgerShare[];
  };
  revenue: {
    totalCents: Cents;
    changePct: number | null;
    weekly: { weekStart: string; cents: Cents }[];
    byLedger: LedgerShare[];
  };
  attention: {
    unreviewed: number;
    openTasks: number;
    uncategorizedCents: Cents;
    /** Periods with a statement the books don't match, after the close date through the end of last month. */
    bankMismatch: number;
    /** Periods in that window with no statement yet: a quiet line, not a problem. */
    noStatement: number;
  };
}

const TOP_LEDGERS = 15;
const DAY_MS = 86_400_000;

/** `num / |den|` to one decimal, rounded half away from zero in bigint, then converted; null when `den` is 0. */
function ratio1(num: Cents, den: Cents): number | null {
  if (den === 0n) return null;
  const abs = den < 0n ? -den : den;
  const scaled = num * 20n;
  return Number((scaled + (scaled < 0n ? -abs : abs)) / (2n * abs)) / 10;
}

/** `num / |den| × 100` to one decimal; null when `den` is 0. */
const pct = (num: Cents, den: Cents): number | null => ratio1(num * 100n, den);

const absCents = (v: Cents): Cents => (v < 0n ? -v : v);
const sum = (values: Cents[]): Cents => values.reduce((a, b) => a + b, 0n);

/** ISO weeks (Monday starts) overlapping the period; `start`/`end` are the week clipped to the period. */
export function weeksOf(range: DateRange): { weekStart: string; start: string; end: string }[] {
  const dow = new Date(Date.parse(`${range.from}T00:00:00Z`)).getUTCDay();
  const weeks: { weekStart: string; start: string; end: string }[] = [];
  for (let ws = addDays(range.from, -((dow + 6) % 7)); ws <= range.to; ws = addDays(ws, 7)) {
    const we = addDays(ws, 6);
    // biome-ignore lint/complexity/useMathMinMax: ISO date strings, not numbers (Math.min would give NaN)
    const start = ws < range.from ? range.from : ws;
    // biome-ignore lint/complexity/useMathMinMax: ISO date strings, not numbers
    const end = we > range.to ? range.to : we;
    weeks.push({ weekStart: ws, start, end });
  }
  return weeks;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** `date` one calendar month earlier, its day kept or, in a shorter month, moved to that month's last day. */
function monthBefore(date: string): string {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) - 1;
  const [year, month] = [Math.floor(total / 12), (total % 12) + 1];
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(Math.min(d, last))}`;
}

const isMonthEnd = (date: string): boolean => addDays(date, 1).slice(8) === "01";

/**
 * `compare: "sameDays"`: the period from its first day through today (when today falls inside it), against the same
 * days of the month before; a period ending on a month's last day is against that whole month before.
 * Nov 1-30 on Nov 27 gives Nov 1-27 against Oct 1-27; Oct 1-31 gives Oct 1-31 against Sep 1-30.
 */
function sameDaysOf(range: DateRange, today: string): { period: DateRange; prior: DateRange } {
  const to = range.to > today && range.from <= today ? today : range.to;
  const from = monthBefore(range.from);
  const priorTo = isMonthEnd(to) ? addDays(`${to.slice(0, 8)}01`, -1) : monthBefore(to);
  // biome-ignore lint/complexity/useMathMinMax: ISO date strings, not numbers
  const priorEnd = priorTo < from ? from : priorTo;
  return { period: { from: range.from, to }, prior: { from, to: priorEnd } };
}

/** Same length as `range`, ending the day before it starts. */
function priorOf(range: DateRange): DateRange {
  const days = Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / DAY_MS) + 1;
  return { from: addDays(range.from, -days), to: addDays(range.from, -1) };
}

/**
 * Months in the period: `max(1, round(inclusiveDays / 30.4375))`, half-up, in bigint
 * (`(days * 10000 + 152188) / 304375`, where 152188 is half of 304375 rounded up).
 * Whole calendar months give 1 (28-31 days), a quarter 3 and a year 12; arbitrary ranges
 * such as 02-15..03-15 give 1, not the 2 calendar months they touch.
 */
function monthsSpanned(range: DateRange): bigint {
  const days = BigInt(
    Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / DAY_MS) + 1,
  );
  const months = (days * 10000n + 152188n) / 304375n;
  return months < 1n ? 1n : months;
}

/** Natural-side (own, not rolled-up) activity of `type` ledgers in column `idx`. */
function naturalActivity(
  ledgers: LedgerRecord[],
  activity: Map<string, Cents[]>,
  type: string,
  idx: number,
): { ledger: LedgerRecord; cents: Cents }[] {
  return ledgers
    .filter((l) => l.type === type)
    .map((ledger) => {
      const raw = activity.get(ledger.id)?.[idx] ?? 0n;
      return { ledger, cents: ledger.normalSide === "credit" ? -raw : raw };
    });
}

/**
 * Top ledgers by own activity. Ranking uses each ledger's OWN activity (leaf-level figures from
 * `ledgerActivity`, never rolled-up parent totals), so a parent never outranks its children;
 * `sharePct` is the ledger's share of the overall total.
 */
function topLedgers(rows: { ledger: LedgerRecord; cents: Cents }[], total: Cents): LedgerShare[] {
  return rows
    .filter((r) => r.cents !== 0n)
    .sort((a, b) => (a.cents === b.cents ? 0 : a.cents > b.cents ? -1 : 1))
    .slice(0, TOP_LEDGERS)
    .map((r) => ({ ledgerId: r.ledger.id, name: r.ledger.name, cents: r.cents, sharePct: pct(r.cents, total) ?? 0 }));
}

async function cashSection(db: BooksDb, companyId: string, range: DateRange, prior: DateRange, all: LedgerRecord[]) {
  const weeks = weeksOf(range);
  const columns = [
    { startDate: range.from, endDate: range.to },
    { startDate: prior.from, endDate: prior.to },
    ...weeks.map((w) => ({ startDate: w.start, endDate: w.end })),
  ];
  const cashLedgers = all.filter((l) => l.reportCashFlow);
  const [flows, balances] = await Promise.all([
    counterLedgerFlows(db, companyId, columns),
    ledgerActivity(db, companyId, [{ startDate: range.from, endDate: range.to }], "balance"),
  ]);
  /** Inflow (positive counter-ledger nets) and outflow (|negative| nets) in column `idx`. */
  const inOut = (idx: number) => {
    let inCents = 0n;
    let outCents = 0n;
    for (const v of flows.values()) {
      const c = v[idx] ?? 0n;
      if (c > 0n) inCents += c;
      else outCents += absCents(c);
    }
    return { inCents, outCents, netCents: inCents - outCents };
  };
  const main = inOut(0);
  // Group ledgers (a cash ledger with cash children) hold no balance of their own; list the accounts.
  const parents = new Set(cashLedgers.map((l) => l.parentId));
  const byAccount = cashLedgers
    .filter((l) => !parents.has(l.id))
    .map((l) => {
      const raw = balances.get(l.id)?.[0] ?? 0n;
      return { ledgerId: l.id, name: l.name, balanceCents: l.normalSide === "credit" ? -raw : raw };
    });
  const endingCents = sum(byAccount.map((a) => a.balanceCents));
  const monthlyBuildCents = main.netCents / monthsSpanned(range);
  return {
    ...main,
    netChangePct: pct(main.netCents - inOut(1).netCents, inOut(1).netCents),
    endingCents,
    coverageMonths: main.netCents < 0n ? ratio1(endingCents, absCents(monthlyBuildCents)) : null,
    monthlyBuildCents,
    weekly: weeks.map((w, i) => ({ weekStart: w.weekStart, ...inOut(i + 2) })),
    byAccount,
  };
}

/**
 * Everything the Home screen shows for `range` (inclusive ISO dates), versus the equal-length period before it.
 * `today` (default `localToday()`) sets the bank-match window: through the end of the month before it.
 * `options.compare: "sameDays"` compares with the same days of the month before instead (see `sameDaysOf`).
 */
export async function dashboardMetrics(
  db: BooksDb,
  companyId: string,
  range: DateRange,
  today: string = localToday(),
  options: { compare?: "sameDays" } = {},
): Promise<Dashboard> {
  assertIsoDate(range.from);
  assertIsoDate(range.to);
  const { period, prior } =
    options.compare === "sameDays"
      ? sameDaysOf(range, today)
      : { period: { from: range.from, to: range.to }, prior: priorOf(range) };
  const weeks = weeksOf(period);
  const all = await loadLedgers(db, companyId);
  const activity = await ledgerActivity(
    db,
    companyId,
    [
      { startDate: period.from, endDate: period.to },
      { startDate: prior.from, endDate: prior.to },
      ...weeks.map((w) => ({ startDate: w.start, endDate: w.end })),
    ],
    "activity",
  );
  const exp = naturalActivity(all, activity, "expense", 0);
  const rev = naturalActivity(all, activity, "revenue", 0);
  const expTotal = sum(exp.map((r) => r.cents));
  const revTotal = sum(rev.map((r) => r.cents));
  const priorExp = sum(naturalActivity(all, activity, "expense", 1).map((r) => r.cents));
  const priorRev = sum(naturalActivity(all, activity, "revenue", 1).map((r) => r.cents));
  return {
    period,
    prior,
    cash: await cashSection(db, companyId, period, prior, all),
    expenses: {
      totalCents: expTotal,
      changePct: pct(expTotal - priorExp, priorExp),
      netMarginPct: pct(revTotal - expTotal, revTotal),
      expenseRatioPct: pct(expTotal, revTotal),
      byLedger: topLedgers(exp, expTotal),
    },
    revenue: {
      totalCents: revTotal,
      changePct: pct(revTotal - priorRev, priorRev),
      weekly: weeks.map((w, i) => ({
        weekStart: w.weekStart,
        cents: sum(naturalActivity(all, activity, "revenue", i + 2).map((r) => r.cents)),
      })),
      byLedger: topLedgers(rev, revTotal),
    },
    attention: await attentionOf(db, companyId, period, today),
  };
}

/**
 * Needs attention: unreviewed bank entries in the period, open tasks, the uncategorized balance at its end, and the
 * bank-match counts over the periods after the close date through the end of the month before `today`.
 */
async function attentionOf(
  db: BooksDb,
  companyId: string,
  period: DateRange,
  today: string,
): Promise<Dashboard["attention"]> {
  const openTasks = await db.execute<{ n: string }>(
    sql`select count(*) as n from tasks where company_id = ${companyId} and status = 'open'`,
  );
  const uncat = await ledgerBalances(db, companyId, period.to, UNCATEGORIZED_LEDGER_SQL);
  const match = await bankMatch(db, companyId, {
    after: await getCloseDate(db, companyId),
    through: lastMonthEnd(today),
  });
  return {
    unreviewed: await countUnreviewed(db, companyId, addDays(period.from, -1), period.to),
    openTasks: Number(openTasks.rows[0]?.n ?? 0),
    uncategorizedCents: uncat.amount,
    bankMismatch: match.mismatched,
    noStatement: match.noStatement,
  };
}
