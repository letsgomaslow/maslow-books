// The starting-balance offer (design §4 A1): when the books differ from the bank by the same amount in every statement
// from a date on, a missing or wrong starting balance is the likely cause, and changing it is offered as one click (the
// existing `PUT /source-accounts/:id` with `openingBalance`). Every surface asks this one engine rule.
import { and, desc, eq, gt, gte, lte, min, ne, notInArray, sql } from "drizzle-orm";
import { localToday } from "../dates.ts";
import { importBatches, journalEntries, journalLines } from "../db/schema.ts";
import { ledgerBalanceBefore } from "../import/gate.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import {
  type CompanyFacts,
  clipToBooks,
  companyFacts,
  type PeriodWithActivity,
  periodsBetween,
} from "../reconcile/periods.ts";
import { loadReconcileAccount, type ReconcileAccount, reconcileAccounts } from "../reconcile/statements.ts";
import { addDays } from "../reports/periods.ts";
import { type AccountClass, loadSourceAccountView, openingEntryIds } from "./source-accounts.ts";

export interface StartingBalanceFix {
  sourceAccountId: string;
  accountName: string;
  accountClass: AccountClass;
  /** The starting balance's date: the existing one's, else the day before the gap or the account's first line. */
  date: string;
  /** The starting balance that closes the gap, in statement terms (a card's or loan's amount owed). */
  amountCents: Cents;
  /** The starting balance today, in statement terms; null when the account has none. */
  currentCents: Cents | null;
  /** Books minus statement, in statement terms. */
  differenceCents: Cents;
  /** The close date when `date` is on or before it (the offer can't be applied there), else null. */
  lockedThrough: string | null;
}

/** Books minus statement, in statement terms, as of the end of `on`. */
export interface BalanceGap {
  on: string;
  booksMinusStatementCents: Cents;
}

/** The account's periods that have a statement, from the books start's month through `today`'s. */
async function statementPeriods(
  db: DbOrTx,
  companyId: string,
  account: ReconcileAccount,
  facts: CompanyFacts,
  today: string,
): Promise<PeriodWithActivity[]> {
  const months = clipToBooks(facts, facts.booksStartDate.slice(0, 7), today.slice(0, 7));
  if (!months) return [];
  const periods = await periodsBetween(db, companyId, account, { ...months, closeDate: facts.closeDate });
  return periods.filter((p) => p.statement !== null);
}

/** The date of the earliest line on the ledger; null with none. */
async function firstLineDate(db: DbOrTx, companyId: string, ledgerId: string): Promise<string | null> {
  const [row] = await db
    .select({ first: min(journalEntries.entryDate) })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .where(and(eq(journalLines.ledgerId, ledgerId), eq(journalEntries.companyId, companyId)));
  return row?.first ?? null;
}

/** With no starting balance: the gap's day, or the day before the account's first line when that is earlier. */
async function newStartDate(db: DbOrTx, companyId: string, ledgerId: string, on: string): Promise<string> {
  const first = await firstLineDate(db, companyId, ledgerId);
  const before = first === null ? on : addDays(first, -1);
  return before < on ? before : on;
}

/**
 * The starting balance that would close `gap`, or null when it isn't offered: no gap; not a bank or card account with
 * a ledger; a shared starting balance; a gap before the existing starting balance's date (changing it can't reach
 * there); a statement period ending on or after the fix's date that is off by a different amount; or an existing
 * starting balance with no evidence against it (`openingExplainsGap`). `gap` is measured before `gap.on`'s next day (an
 * import's continuity: the books before the statement's period start).
 */
export async function startingBalanceFix(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  gap: BalanceGap,
  today: string = localToday(),
): Promise<StartingBalanceFix | null> {
  return fixFor(db, companyId, sourceAccountId, gap, { latestOpening: gap.on, changeNeedsEvidence: true, today });
}

/**
 * Where the gap was measured decides which existing starting balance can still close it: one dated on or before
 * `latestOpening`. A gap measured before a period start (`startingBalanceFix`) can't be reached by an opening dated on
 * that start; one measured at a statement period's end (`constantGapFix`) can, as the ledger there counts lines dated on
 * or before the end. `changeNeedsEvidence` (the import path) offers to change an existing starting balance only when
 * `openingExplainsGap`; the reconcile path already has its evidence (every statement off by the same amount).
 */
interface GapReach {
  latestOpening: string;
  changeNeedsEvidence: boolean;
  today: string;
}

/** Whether the ledger has a line inside `period`, dated after `after`, outside the entries `exclude`. */
async function lineAfter(
  db: DbOrTx,
  companyId: string,
  ledgerId: string,
  period: PeriodWithActivity,
  after: string,
  exclude: string[],
): Promise<boolean> {
  const [hit] = await db
    .select({ id: journalLines.id })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .where(
      and(
        eq(journalLines.ledgerId, ledgerId),
        eq(journalEntries.companyId, companyId),
        gte(journalEntries.entryDate, period.startDate),
        lte(journalEntries.entryDate, period.endDate),
        gt(journalEntries.entryDate, after),
        exclude.length > 0 ? notInArray(journalEntries.id, exclude) : undefined,
      ),
    )
    .limit(1);
  return hit !== undefined;
}

/** An existing starting balance: its date, on the account's ledger. */
interface Opening {
  ledgerId: string;
  date: string;
}

/**
 * On import, a gap above an existing starting balance is as likely a missed month as a wrong opening, so changing the
 * opening needs evidence: it is dated the day before the file starts (no room for a missed month), or a stored
 * statement period ending on or after it is off by the same amount AND has a line of the account's own after the
 * opening's date that isn't the opening entry. A statement for a stretch with no such line (a typed balance, say, or
 * a month whose only line is the opening itself) is no evidence: that stretch may be the missed activity itself.
 * With neither, nothing is offered.
 */
async function openingExplainsGap(
  db: DbOrTx,
  companyId: string,
  opening: Opening,
  gap: BalanceGap,
  periods: readonly PeriodWithActivity[],
): Promise<boolean> {
  if (opening.date === gap.on) return true;
  const same = (p: PeriodWithActivity) => p.differenceCents === gap.booksMinusStatementCents;
  const candidates = periods.filter((p) => p.activity && p.endDate >= opening.date && same(p));
  if (candidates.length === 0) return false;
  const exclude = await openingEntryIds(db, companyId, opening.ledgerId);
  for (const p of candidates) {
    if (await lineAfter(db, companyId, opening.ledgerId, p, opening.date, exclude)) return true;
  }
  return false;
}

async function fixFor(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  gap: BalanceGap,
  reach: GapReach,
): Promise<StartingBalanceFix | null> {
  const difference = gap.booksMinusStatementCents;
  if (difference === 0n) return null;
  const [account] = await reconcileAccounts(db, companyId, sourceAccountId);
  if (!account) return null;
  const view = await loadSourceAccountView(db, companyId, account.id);
  const current = view.startingBalance;
  if (current?.shared || (current && current.date > reach.latestOpening)) return null;
  const date = current?.date ?? (await newStartDate(db, companyId, account.ledgerId, gap.on));
  const facts = await companyFacts(db, companyId);
  const periods = await statementPeriods(db, companyId, account, facts, reach.today);
  if (periods.some((p) => p.endDate >= date && p.differenceCents !== difference)) return null;
  if (current && reach.changeNeedsEvidence) {
    const opening = { ledgerId: account.ledgerId, date: current.date };
    if (!(await openingExplainsGap(db, companyId, opening, gap, periods))) return null;
  }
  return {
    sourceAccountId: account.id,
    accountName: view.name,
    accountClass: view.accountClass,
    date,
    amountCents: (current?.amountCents ?? 0n) - difference,
    currentCents: current?.amountCents ?? null,
    differenceCents: difference,
    lockedThrough: facts.closeDate !== null && date <= facts.closeDate ? facts.closeDate : null,
  };
}

/**
 * The period start and beginning balance of the posted statement file that gives the account's statement ending
 * `endDate`: the latest posted one, as `sourceStatements` picks it. Null when it has neither.
 */
async function postedStatementFileStart(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  endDate: string,
): Promise<{ periodStart: string; beginningCents: Cents } | null> {
  const [batch] = await db
    .select({ periodStart: importBatches.periodStart, beginningCents: importBatches.beginningCents })
    .from(importBatches)
    .where(
      and(
        eq(importBatches.companyId, companyId),
        eq(importBatches.sourceAccountId, sourceAccountId),
        eq(importBatches.status, "posted"),
        ne(importBatches.format, "mercuryApi"),
        eq(importBatches.periodEnd, endDate),
        sql`${importBatches.endingCents} is not null`,
      ),
    )
    .orderBy(sql`${importBatches.postedAt} desc nulls last`, desc(importBatches.id))
    .limit(1);
  if (!batch?.periodStart || batch.beginningCents === null) return null;
  return { periodStart: batch.periodStart, beginningCents: batch.beginningCents };
}

/** Whether a lone statement period is a posted file whose beginning balance already shows `difference` at its start. */
async function fileShowsGap(
  db: DbOrTx,
  companyId: string,
  account: ReconcileAccount,
  period: PeriodWithActivity,
  difference: Cents,
): Promise<boolean> {
  if (period.statement?.source !== "file") return false;
  const start = await postedStatementFileStart(db, companyId, account.id, period.endDate);
  if (!start) return false;
  const books = await ledgerBalanceBefore(db, companyId, account.ledgerId, start.periodStart, account.kind);
  return books - start.beginningCents === difference;
}

/**
 * The fix for an account whose statements are all off by the same non-zero amount: two or more statement periods, or
 * exactly one when it is a posted statement file whose beginning balance shows that gap. One month off on its own is
 * never offered. `UNKNOWN_ACCOUNT` for anything that isn't one of the company's bank or card accounts with a ledger.
 */
export async function constantGapFix(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  today: string = localToday(),
): Promise<StartingBalanceFix | null> {
  const account = await loadReconcileAccount(db, companyId, sourceAccountId);
  const periods = await statementPeriods(db, companyId, account, await companyFacts(db, companyId), today);
  const [first] = periods;
  const difference = first?.differenceCents ?? 0n;
  if (!first || difference === 0n || periods.some((p) => p.differenceCents !== difference)) return null;
  if (periods.length === 1 && !(await fileShowsGap(db, companyId, account, first, difference))) return null;
  const gap = { on: addDays(first.startDate, -1), booksMinusStatementCents: difference };
  // Measured at the first period's end: an existing starting balance dated inside that period still closes it.
  return fixFor(db, companyId, account.id, gap, { latestOpening: first.endDate, changeNeedsEvidence: false, today });
}
