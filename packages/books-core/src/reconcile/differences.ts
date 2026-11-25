// The diff finder: where the books and the statement part ways, and which of the period's bank rows could explain the
// difference. Everything here is evidence from the data (rows, dates, amounts), never a guess about what to do.
import { sql } from "drizzle-orm";
import { daysBetween } from "../dates.ts";
import { similarity } from "../import/dedupe.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import type { PeriodWithActivity } from "./periods.ts";
import { openingOf, type PeriodLine, periodEnding, periodLines } from "./register.ts";
import type { ReconcileAccount } from "./statements.ts";

export type SuspectKind = "duplicate" | "signFlip" | "equalsDifference";

export interface Suspect {
  kind: SuspectKind;
  date: string;
  /** Natural terms, as the row is booked. */
  amountCents: Cents;
  entryIds: string[];
  bankTransactionIds: string[];
  /** The (first) row's own text. */
  description: string;
}

export interface Divergence {
  date: string;
  booksCents: Cents;
  statementCents: Cents;
  /** A statement file's running balance at the end of that day, or a whole statement period. */
  basis: "runningBalance" | "statementPeriod";
}

export interface Differences {
  /** The period's books minus its statement; null without a statement. */
  differenceCents: Cents | null;
  /**
   * The statement balance is the books' balance with the opposite sign (both non-zero), so a sign reversal of the
   * whole balance accounts for the entire difference. Nothing here corrects it: `differenceCents` is as stored.
   */
  signReversed: boolean;
  firstDivergence: Divergence | null;
  suspects: Suspect[];
}

/** Rows this many days apart or closer can be one row imported twice. */
const DUPLICATE_DAYS = 3;
const DUPLICATE_SIMILARITY = 0.5;

interface StatedBalance {
  date: string;
  /** The day's closing running balance. */
  cents: Cents;
  /** The balance before the day's first row: its running balance less its step (`import/gate.ts`). */
  openingCents: Cents;
}

/**
 * Each day's running balances from the account's posted statement files, inside the period: the closing balance is
 * the day's chronologically last row (a file may list newest first), the opening is worked back from its first row,
 * both from the most recently posted file. Already in natural terms (a card's balance is the amount owed). One query.
 */
async function statedBalances(
  db: DbOrTx,
  companyId: string,
  account: ReconcileAccount,
  period: { startDate: string; endDate: string },
): Promise<StatedBalance[]> {
  const res = await db.execute<{ date: string; cents: string; opening: string }>(sql`
    with batches as (
      select b.id, b.posted_at, b.statement_kind from import_batches b
      where b.company_id = ${companyId} and b.source_account_id = ${account.id} and b.status = 'posted'),
    direction as (
      select r.batch_id,
        (array_agg(r.date order by r.idx))[1] > (array_agg(r.date order by r.idx desc))[1] as newest_first
      from import_rows r where r.company_id = ${companyId} and r.batch_id in (select id from batches)
      group by r.batch_id),
    stated as (
      select r.date, r.running_balance_cents as running,
        r.running_balance_cents - case when b.statement_kind = 'card' then -r.amount_cents else r.amount_cents end
          as before,
        row_number() over (partition by r.date order by b.posted_at desc nulls last, b.id,
          case when d.newest_first then r.idx else -r.idx end) as from_last,
        row_number() over (partition by r.date order by b.posted_at desc nulls last, b.id,
          case when d.newest_first then -r.idx else r.idx end) as from_first
      from import_rows r join batches b on b.id = r.batch_id join direction d on d.batch_id = r.batch_id
      where r.company_id = ${companyId} and not r.excluded and r.running_balance_cents is not null
        and r.date between ${period.startDate}::date and ${period.endDate}::date)
    select date::text as date, max(running) filter (where from_last = 1)::text as cents,
      max(before) filter (where from_first = 1)::text as opening
    from stated group by date order by date`);
  return res.rows.map((r) => ({ date: r.date, cents: BigInt(r.cents), openingCents: BigInt(r.opening) }));
}

/**
 * The first stated day whose closing books balance differs from the file's running balance. Null when the books
 * already differ from the file before its first row: the difference then began before the file, not on one of its days.
 */
function runningBreak(
  lines: readonly PeriodLine[],
  opening: Cents,
  stated: readonly StatedBalance[],
): Divergence | null {
  const first = stated[0];
  if (!first) return null;
  let books = opening;
  let i = 0;
  for (; i < lines.length && (lines[i]?.date ?? "") < first.date; i++) books += lines[i]?.amountCents ?? 0n;
  if (books !== first.openingCents) return null;
  for (const s of stated) {
    for (; i < lines.length && (lines[i]?.date ?? "") <= s.date; i++) books += lines[i]?.amountCents ?? 0n;
    if (books !== s.cents) return { date: s.date, booksCents: books, statementCents: s.cents, basis: "runningBalance" };
  }
  return null;
}

/**
 * The first period of the run of disagreeing statement periods that ends at the period asked for (the last one).
 * A period without a statement neither breaks nor joins the run; an agreeing one ends it.
 */
function runStart(periods: readonly PeriodWithActivity[]): Divergence | null {
  let start: PeriodWithActivity | null = null;
  for (const p of [...periods].reverse()) {
    if (p.differenceCents === null) continue;
    if (p.differenceCents === 0n) break;
    start = p;
  }
  if (!start?.statement) return null;
  return {
    date: start.endDate,
    booksCents: start.ledgerCents,
    statementCents: start.statement.endingCents,
    basis: "statementPeriod",
  };
}

const suspect = (kind: SuspectKind, rows: readonly PeriodLine[]): Suspect => ({
  kind,
  date: rows[0]?.date ?? "",
  amountCents: rows[0]?.amountCents ?? 0n,
  entryIds: rows.map((r) => r.entryId),
  bankTransactionIds: rows.flatMap((r) => (r.bankTransactionId === null ? [] : [r.bankTransactionId])),
  description: rows[0]?.description ?? "",
});

/**
 * Whether two same-amount lines can be one posting booked twice: two bank rows whose descriptions are at least half
 * alike, or a bank row and the far side of a transfer booked from another account (the two banks describe a transfer
 * from opposite ends, so their text is no evidence either way).
 */
function bookedTwice(a: PeriodLine, b: PeriodLine): boolean {
  if (a.entryId === b.entryId) return false;
  const aBank = a.bankTransactionId !== null;
  const bBank = b.bankTransactionId !== null;
  if (aBank && bBank) {
    return (
      a.bankTransactionId !== b.bankTransactionId && similarity(a.description, b.description) >= DUPLICATE_SIMILARITY
    );
  }
  return (aBank && b.transferLeg) || (bBank && a.transferLeg);
}

/**
 * Pairs of the same amount at most 3 days apart that `bookedTwice` accepts. Each line pairs with its nearest earlier
 * match, so three copies are two pairs.
 */
function duplicates(candidates: readonly PeriodLine[]): Suspect[] {
  const byAmount = new Map<Cents, PeriodLine[]>();
  for (const l of candidates) {
    const same = byAmount.get(l.amountCents);
    if (same) same.push(l);
    else byAmount.set(l.amountCents, [l]);
  }
  const out: Suspect[] = [];
  for (const rows of byAmount.values()) {
    for (const [j, later] of rows.entries()) {
      for (let i = j - 1; i >= 0; i--) {
        const earlier = rows[i];
        if (!earlier || daysBetween(earlier.date, later.date) > DUPLICATE_DAYS) break;
        if (bookedTwice(earlier, later)) {
          out.push(suspect("duplicate", [earlier, later]));
          break;
        }
      }
    }
  }
  return out;
}

/** Rows whose amount, flipped, accounts for the difference (`2 × amount`), or that equal it in size. */
function againstDifference(bank: readonly PeriodLine[], difference: Cents): Suspect[] {
  const out: Suspect[] = [];
  for (const l of bank) {
    if (2n * l.amountCents === difference) out.push(suspect("signFlip", [l]));
    const size = l.amountCents < 0n ? -l.amountCents : l.amountCents;
    if (size === (difference < 0n ? -difference : difference)) out.push(suspect("equalsDifference", [l]));
  }
  return out;
}

const KIND_ORDER: Record<SuspectKind, number> = { duplicate: 0, signFlip: 1, equalsDifference: 2 };

/** Whether taking the row out (or, for a sign flip, turning it over) leaves no difference. */
const closesExactly = (s: Suspect, difference: Cents | null): boolean =>
  s.kind === "signFlip" || (difference !== null && s.amountCents === difference);

/**
 * The period's suspects: none when it agrees; duplicates alone when it has no statement. Duplicates also look at the
 * far sides of transfers booked from other accounts; the other kinds look at bank rows only.
 */
function suspectsOf(lines: readonly PeriodLine[], difference: Cents | null): Suspect[] {
  if (difference === 0n) return [];
  const bank = lines.filter((l) => l.bankTransactionId !== null);
  const candidates = lines.filter((l) => l.bankTransactionId !== null || l.transferLeg);
  const found = [...duplicates(candidates), ...(difference === null ? [] : againstDifference(bank, difference))];
  const rank = (s: Suspect) => (closesExactly(s, difference) ? 0 : 1);
  return found.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      a.date.localeCompare(b.date) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      (a.entryIds[0] ?? "").localeCompare(b.entryIds[0] ?? ""),
  );
}

/** Whether the period's statement is its books balance turned over. */
const isSignReversed = (period: PeriodWithActivity): boolean =>
  period.statement !== null && period.ledgerCents !== 0n && period.statement.endingCents === -period.ledgerCents;

/**
 * The diff finder for the account's period ending on `endDate`. When that period agrees there is no divergence.
 * Otherwise the first divergence is the first day a statement file's running balance and the books differ inside the
 * period, when the books matched the file before its first row; failing that (Mercury statements carry no running
 * balances, or the difference came in from earlier), the first period of the run of disagreeing periods that ends here.
 */
export async function findDifferences(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  endDate: string,
): Promise<Differences> {
  const { account, period, periods } = await periodEnding(db, companyId, sourceAccountId, endDate, "history");
  const lines = await periodLines(db, companyId, account, period);
  const stated = await statedBalances(db, companyId, account, period);
  const firstDivergence =
    period.differenceCents === 0n ? null : (runningBreak(lines, openingOf(period, lines), stated) ?? runStart(periods));
  return {
    differenceCents: period.differenceCents,
    signReversed: isSignReversed(period),
    firstDivergence,
    suspects: suspectsOf(lines, period.differenceCents),
  };
}
