// Bank match: how many calendar months don't match the bank, and how many have no statement yet. Only a month with
// a statement and a non-zero difference is a problem; a month without a statement is a quiet to-do, never a mismatch.
import { nextDate } from "../dates.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { type CompanyFacts, clipToBooks, companyFacts, type PeriodWithActivity, periodsBetween } from "./periods.ts";
import { type ReconcileAccount, reconcileAccounts } from "./statements.ts";

export interface AccountBankMatch {
  sourceAccountId: string;
  name: string;
  /** End dates of periods with a statement the books don't match. */
  mismatchedEnds: string[];
  /** End dates of periods with no statement yet. */
  noStatementEnds: string[];
}

export interface BankMatch {
  /**
   * Distinct calendar months (`YYYY-MM` of the end dates, across accounts) with a statement the books don't match: 18
   * accounts off in October are 1 month.
   */
  mismatched: number;
  /** Distinct calendar months with a period that has no statement yet, counted the same way. */
  noStatement: number;
  /** Accounts with at least one end date, in `reconcileAccounts` order. */
  accounts: AccountBankMatch[];
}

export interface BankMatchWindow {
  after: string | null;
  through: string;
}

const doesntMatch = (p: PeriodWithActivity): boolean => p.statement !== null && p.differenceCents !== 0n;

/** How many distinct calendar months (`YYYY-MM`) the end dates fall in. */
const distinctMonths = (ends: string[]): number => new Set(ends.map((e) => e.slice(0, 7))).size;

/** The account's periods ending after `after` (if any) and on or before `through`. */
export async function periodsIn(
  db: DbOrTx,
  companyId: string,
  account: ReconcileAccount,
  facts: CompanyFacts,
  window: BankMatchWindow,
): Promise<PeriodWithActivity[]> {
  const from = window.after === null ? facts.booksStartDate : nextDate(window.after);
  const months = clipToBooks(facts, from.slice(0, 7), window.through.slice(0, 7));
  if (!months) return [];
  const periods = await periodsBetween(db, companyId, account, { ...months, closeDate: facts.closeDate });
  return periods.filter((p) => (window.after === null || p.endDate > window.after) && p.endDate <= window.through);
}

/**
 * The non-archived accounts' periods ending after `window.after` and on or before `window.through`, split into those
 * that don't match their statement and those with no statement yet. Ready, reconciled, idle $0 and a stale mark whose
 * books and statement are level count as neither. The two counts are distinct calendar months; `accounts` keeps each
 * account's own end dates.
 */
export async function bankMatch(db: DbOrTx, companyId: string, window: BankMatchWindow): Promise<BankMatch> {
  const facts = await companyFacts(db, companyId);
  const accounts: AccountBankMatch[] = [];
  for (const account of await reconcileAccounts(db, companyId)) {
    if (account.archived) continue;
    const periods = await periodsIn(db, companyId, account, facts, window);
    const mismatchedEnds = periods.filter(doesntMatch).map((p) => p.endDate);
    const noStatementEnds = periods.filter((p) => p.status === "noStatement").map((p) => p.endDate);
    if (mismatchedEnds.length + noStatementEnds.length === 0) continue;
    accounts.push({ sourceAccountId: account.id, name: account.name, mismatchedEnds, noStatementEnds });
  }
  return {
    mismatched: distinctMonths(accounts.flatMap((a) => a.mismatchedEnds)),
    noStatement: distinctMonths(accounts.flatMap((a) => a.noStatementEnds)),
    accounts,
  };
}
