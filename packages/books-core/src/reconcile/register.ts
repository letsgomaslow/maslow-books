// A reconciliation period's register: every line on the account's ledger from the period's start through its end
// (bank rows and journal-only lines alike), in natural terms, running from the opening balance to the period's ledger.
import { sql } from "drizzle-orm";
import { isIsoDate } from "../dates.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { ReconcileError } from "./errors.ts";
import { clipToBooks, companyFacts, type PeriodWithActivity, periodsBetween } from "./periods.ts";
import { loadReconcileAccount, type ReconcileAccount } from "./statements.ts";

export interface RegisterLine {
  date: string;
  entryId: string;
  bankTransactionId: string | null;
  description: string;
  /** Natural terms: a bank account's money in is positive, a card's charge is positive (it raises what is owed). */
  amountCents: Cents;
  runningCents: Cents;
}

export interface Register {
  startDate: string;
  endDate: string;
  openingCents: Cents;
  /** The period's ledger balance, even when the lines are truncated. */
  closingCents: Cents;
  lines: RegisterLine[];
  /** More than `REGISTER_LIMIT` lines: only the first ones are listed. */
  truncated: boolean;
}

export const REGISTER_LIMIT = 2_000;

/**
 * A ledger line of the period, before its running balance. `transferLeg`: a line with no bank row of its own whose
 * entry carries another account's bank row (the far side of a transfer booked from that account).
 */
export type PeriodLine = Omit<RegisterLine, "runningCents"> & { transferLeg: boolean };

export interface PeriodEnding {
  account: ReconcileAccount;
  /** The period ending on the date asked for. */
  period: PeriodWithActivity;
  /** The account's periods from `fromMonth` through that period's month, in order. */
  periods: PeriodWithActivity[];
}

/**
 * The account's period ending on `endDate`, with its periods from the books start (`history`) or from that month.
 * `INVALID_DATE` when `endDate` isn't a real date or no period of the account ends on it.
 */
export async function periodEnding(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  endDate: string,
  scope: "month" | "history",
): Promise<PeriodEnding> {
  if (!isIsoDate(endDate)) throw new ReconcileError("INVALID_DATE", "The end date must be a real date (YYYY-MM-DD)");
  const account = await loadReconcileAccount(db, companyId, sourceAccountId);
  const facts = await companyFacts(db, companyId);
  const month = endDate.slice(0, 7);
  const months = clipToBooks(facts, scope === "history" ? facts.booksStartDate.slice(0, 7) : month, month);
  const periods = months ? await periodsBetween(db, companyId, account, { ...months, closeDate: facts.closeDate }) : [];
  const period = periods.find((p) => p.endDate === endDate);
  if (!period) throw new ReconcileError("INVALID_DATE", "No reconciliation period of this account ends on that date");
  return { account, period, periods: periods.filter((p) => p.endDate <= endDate) };
}

/** Every line on the account's ledger dated inside the period, in register order. One query. */
export async function periodLines(
  db: DbOrTx,
  companyId: string,
  account: ReconcileAccount,
  period: { startDate: string; endDate: string },
): Promise<PeriodLine[]> {
  const res = await db.execute<{
    date: string;
    entry_id: string;
    bank_transaction_id: string | null;
    description: string;
    amount: string;
    transfer_leg: boolean;
  }>(sql`
    select e.entry_date::text as date, e.id as entry_id, l.bank_transaction_id,
      coalesce(nullif(bt.description, ''), nullif(bt.counterparty, ''), nullif(e.description, ''), l.memo, '')
        as description,
      l.amount_cents::text as amount,
      l.bank_transaction_id is null and exists (
        select 1 from journal_lines o
        where o.journal_entry_id = l.journal_entry_id and o.company_id = ${companyId}
          and o.bank_transaction_id is not null and o.ledger_id <> ${account.ledgerId}) as transfer_leg
    from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      left join bank_transactions bt on bt.id = l.bank_transaction_id
    where l.company_id = ${companyId} and e.company_id = ${companyId} and l.ledger_id = ${account.ledgerId}
      and e.entry_date between ${period.startDate}::date and ${period.endDate}::date
    order by e.entry_date, e.entry_at nulls last, e.id, l.sort_order, l.id`);
  return res.rows.map((r) => ({
    date: r.date,
    entryId: r.entry_id,
    bankTransactionId: r.bank_transaction_id,
    description: r.description,
    amountCents: BigInt(r.amount) * account.sign,
    transferLeg: r.transfer_leg,
  }));
}

/** The ledger the day before the period starts: its ledger at the end, less every line inside it. */
export const openingOf = (period: { ledgerCents: Cents }, lines: readonly PeriodLine[]): Cents =>
  lines.reduce((acc, l) => acc - l.amountCents, period.ledgerCents);

/**
 * The register of the account's period ending on `endDate` (at most `REGISTER_LIMIT` lines). `UNKNOWN_ACCOUNT` for
 * anything but a reconcilable account of the company; `INVALID_DATE` when no period of it ends on `endDate`.
 */
export async function accountRegister(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  endDate: string,
): Promise<Register> {
  const { account, period } = await periodEnding(db, companyId, sourceAccountId, endDate, "month");
  const all = await periodLines(db, companyId, account, period);
  const openingCents = openingOf(period, all);
  let running = openingCents;
  const lines = all.slice(0, REGISTER_LIMIT).map(({ transferLeg: _transferLeg, ...l }) => {
    running += l.amountCents;
    return { ...l, runningCents: running };
  });
  return {
    startDate: period.startDate,
    endDate: period.endDate,
    openingCents,
    closingCents: period.ledgerCents,
    lines,
    truncated: all.length > REGISTER_LIMIT,
  };
}
