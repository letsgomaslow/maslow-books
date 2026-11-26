// Reconciliation periods: one per statement end date in a month, else one ending on the month's last day. A card's
// statement closes on its billing day, so a period is keyed by its end date and the ledger is read on that day.
import { and, between, eq, sql } from "drizzle-orm";
import { localToday, nextDate } from "../dates.ts";
import { companies, reconciliations } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { addDays, buildPeriods } from "../reports/periods.ts";
import { addMonths } from "../synth/ledger.ts";
import { ReconcileError } from "./errors.ts";
import {
  loadReconcileAccount,
  type ReconcileAccount,
  type StatementBalance,
  type StatementSource,
  sourceStatements,
} from "./statements.ts";

export type PeriodStatus = "reconciled" | "stale" | "ready" | "different" | "noStatement" | "nothingToReconcile";

export interface ReconciliationPeriod {
  /** `YYYY-MM` of `endDate`. */
  month: string;
  /** The day after the previous period's end. */
  startDate: string;
  /** The statement's end date, else the month's last day. */
  endDate: string;
  statement: StatementBalance | null;
  /** The account ledger at `endDate`, in natural terms. */
  ledgerCents: Cents;
  /** Ledger minus statement; null without a statement. */
  differenceCents: Cents | null;
  status: PeriodStatus;
  reconciledAt: string | null;
  /** Who marked it: `sync` when the app marked a period that matches the bank; null when unmarked. */
  reconciledBy: string | null;
  /** On or before the close date (display only: reconciling is allowed there). */
  locked: boolean;
}

/** A period with whether any ledger line is dated inside it (the engine's count needs it; the screen's list doesn't). */
export type PeriodWithActivity = ReconciliationPeriod & { activity: boolean };

/** A `reconciliations` row: the typed balance and the mark, as stored. */
export interface ReconciliationRow {
  endDate: string;
  typedEndingCents: Cents | null;
  reconciledAt: Date | null;
  reconciledBy: string | null;
  reconciledLedgerCents: Cents | null;
  reconciledStatementCents: Cents | null;
  reconciledSource: StatementSource | null;
}

export interface CompanyFacts {
  booksStartDate: string;
  closeDate: string | null;
}

export async function companyFacts(db: DbOrTx, companyId: string): Promise<CompanyFacts> {
  const [row] = await db
    .select({ booksStartDate: companies.booksStartDate, closeDate: companies.closeDate })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (!row) throw new Error(`Unknown company ${companyId}`);
  return row;
}

/** The last day of month `YYYY-MM`. */
export const monthEnd = (month: string): string => addDays(addMonths(`${month}-01`, 1), -1);

/** The account's reconciliation rows ending from `from` through `to`, by end date. */
export async function reconciliationRows(
  db: DbOrTx,
  companyId: string,
  accountId: string,
  range: { from: string; to: string },
): Promise<Map<string, ReconciliationRow>> {
  const rows = await db
    .select({
      endDate: reconciliations.endDate,
      typedEndingCents: reconciliations.typedEndingCents,
      reconciledAt: reconciliations.reconciledAt,
      reconciledBy: reconciliations.reconciledBy,
      reconciledLedgerCents: reconciliations.reconciledLedgerCents,
      reconciledStatementCents: reconciliations.reconciledStatementCents,
      reconciledSource: reconciliations.reconciledSource,
    })
    .from(reconciliations)
    .where(
      and(
        eq(reconciliations.companyId, companyId),
        eq(reconciliations.sourceAccountId, accountId),
        between(reconciliations.endDate, range.from, range.to),
      ),
    );
  return new Map(rows.map((r) => [r.endDate, r]));
}

interface Span {
  startDate: string;
  endDate: string;
}

/**
 * For each span, the account ledger's natural balance at its end and whether any line is dated inside it. One query
 * for all spans: the ledger's daily sums, accumulated up to each end date.
 */
export async function ledgerAt(
  db: DbOrTx,
  companyId: string,
  account: ReconcileAccount,
  spans: Span[],
): Promise<{ ledgerCents: Cents; activity: boolean }[]> {
  if (spans.length === 0) return [];
  const values = sql.join(
    spans.map((s, i) => sql`(${i}::int, ${s.startDate}::date, ${s.endDate}::date)`),
    sql`, `,
  );
  const res = await db.execute<{ total: string; lines: number }>(sql`
    with spans(i, start_date, end_date) as (values ${values}),
    daily as (
      select e.entry_date as d, sum(l.amount_cents) as total, count(*) as n
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      where l.company_id = ${companyId} and l.ledger_id = ${account.ledgerId}
        and e.entry_date <= (select max(end_date) from spans)
      group by e.entry_date)
    select coalesce(sum(d.total), 0)::text as total,
      coalesce(sum(d.n) filter (where d.d >= s.start_date), 0)::int as lines
    from spans s left join daily d on d.d <= s.end_date
    group by s.i order by s.i`);
  return res.rows.map((r) => ({ ledgerCents: BigInt(r.total) * account.sign, activity: r.lines > 0 }));
}

/** Each month's period end dates from `fromMonth` through `toMonth`, with each period's start. */
function spansFor(fromMonth: string, toMonth: string, endDates: Iterable<string>): (Span & { month: string })[] {
  const byMonth = new Map<string, string[]>();
  for (const d of endDates) byMonth.set(d.slice(0, 7), [...(byMonth.get(d.slice(0, 7)) ?? []), d]);
  const before = addMonths(`${fromMonth}-01`, -1).slice(0, 7);
  let previous = (byMonth.get(before) ?? []).sort().at(-1) ?? monthEnd(before);
  const out: (Span & { month: string })[] = [];
  for (const { label: month } of buildPeriods(`${fromMonth}-01`, monthEnd(toMonth), "monthly")) {
    const ends = (byMonth.get(month) ?? []).sort();
    for (const endDate of ends.length > 0 ? ends : [monthEnd(month)]) {
      out.push({ month, startDate: nextDate(previous), endDate });
      previous = endDate;
    }
  }
  return out;
}

function statusOf(
  row: ReconciliationRow | undefined,
  statement: StatementBalance | null,
  ledger: Cents,
  activity: boolean,
): PeriodStatus {
  if (row?.reconciledAt) {
    const same = statement !== null && row.reconciledStatementCents === statement.endingCents;
    return same && row.reconciledLedgerCents === ledger ? "reconciled" : "stale";
  }
  if (!statement) return !activity && ledger === 0n ? "nothingToReconcile" : "noStatement";
  return ledger === statement.endingCents ? "ready" : "different";
}

/** A period's statement: Mercury's or a file's, else the typed balance. */
export function statementOf(
  endDate: string,
  sources: Map<string, StatementBalance>,
  row: ReconciliationRow | undefined,
): StatementBalance | null {
  const fromSource = sources.get(endDate);
  if (fromSource) return fromSource;
  const typed = row?.typedEndingCents ?? null;
  return typed === null ? null : { endDate, endingCents: typed, source: "typed" };
}

/**
 * The account's periods from `fromMonth` through `toMonth` (`YYYY-MM`). A period ends on each statement end date, each
 * typed end date and each reconciled mark's end date (so a mark whose statement went away still shows, as stale).
 */
export async function periodsBetween(
  db: DbOrTx,
  companyId: string,
  account: ReconcileAccount,
  months: { fromMonth: string; toMonth: string; closeDate: string | null },
): Promise<PeriodWithActivity[]> {
  const range = { from: `${addMonths(`${months.fromMonth}-01`, -1).slice(0, 7)}-01`, to: monthEnd(months.toMonth) };
  const sources = await sourceStatements(db, companyId, account, range);
  const rows = await reconciliationRows(db, companyId, account.id, range);
  const spans = spansFor(months.fromMonth, months.toMonth, new Set([...sources.keys(), ...rows.keys()]));
  const balances = await ledgerAt(db, companyId, account, spans);
  return spans.map((span, i) => {
    const { ledgerCents, activity } = balances[i] ?? { ledgerCents: 0n, activity: false };
    const row = rows.get(span.endDate);
    const statement = statementOf(span.endDate, sources, row);
    return {
      ...span,
      statement,
      ledgerCents,
      differenceCents: statement ? ledgerCents - statement.endingCents : null,
      status: statusOf(row, statement, ledgerCents, activity),
      reconciledAt: row?.reconciledAt?.toISOString() ?? null,
      reconciledBy: row?.reconciledAt ? row.reconciledBy : null,
      locked: months.closeDate !== null && span.endDate <= months.closeDate,
      activity,
    };
  });
}

/** Months from `from` through `to` (`YYYY-MM`), clipped to the books start; null when none are left. */
export function clipToBooks(
  facts: CompanyFacts,
  from: string,
  to: string,
): { fromMonth: string; toMonth: string } | null {
  const start = facts.booksStartDate.slice(0, 7);
  const fromMonth = from < start ? start : from;
  return fromMonth > to ? null : { fromMonth, toMonth: to };
}

/**
 * A year of the account's periods, through the month containing `today` and from the books start's month.
 * `UNKNOWN_ACCOUNT` for anything that isn't one of the company's bank or card accounts with a ledger.
 */
export async function reconciliationPeriods(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  year: number,
  today: string = localToday(),
): Promise<ReconciliationPeriod[]> {
  const account = await loadReconcileAccount(db, companyId, sourceAccountId);
  if (!Number.isInteger(year)) throw new ReconcileError("INVALID_DATE", "The year must be a whole number");
  const facts = await companyFacts(db, companyId);
  const y = String(year).padStart(4, "0");
  const todayMonth = today.slice(0, 7);
  const months = clipToBooks(facts, `${y}-01`, `${y}-12` < todayMonth ? `${y}-12` : todayMonth);
  if (!months) return [];
  const periods = await periodsBetween(db, companyId, account, { ...months, closeDate: facts.closeDate });
  return periods.map(({ activity: _activity, ...period }) => period);
}
