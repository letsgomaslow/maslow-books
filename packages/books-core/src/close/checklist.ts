import { type SQL, sql } from "drizzle-orm";
import { constantGapFix, type StartingBalanceFix } from "../accounts/starting-balance.ts";
import { NOT_A_CORRECTION_SQL, NOT_CORRECTED_SQL } from "../categorize/waiting.ts";
import { CLEARING_LEDGER_SQL, detectInTransaction, UNCATEGORIZED_LEDGER_SQL } from "../cleanup/detectors.ts";
import { localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { setCloseDate } from "../ledger/close.ts";
import { loadCompany, loadWritableCompany, tryLockCompany } from "../ledger/company-state.ts";
import { validateDate } from "../ledger/entry-validation.ts";
import { EntryValidationError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { type BankMatch, bankMatch } from "../reconcile/bank-match.ts";

export interface ChecklistItem {
  key: "unreviewed" | "openTasks" | "uncategorized" | "clearing" | "bankMatch" | "noStatement";
  label: string;
  count: number;
  amountCents: Cents | null;
  /**
   * Balance items only (null otherwise): Σ |balance| the ledgers carry over from closed periods, net of
   * prior-period corrections since. Shown, but never blocks: it is fixed with a correcting entry.
   */
  carryOverCents: Cents | null;
  /** Balance items: the one ledger with activity in the window (null when none, or several, or for the counts). */
  ledgerId: string | null;
  ok: boolean;
  /**
   * Whether a failing item stops the close. "Months with no statement" is shown but never blocks (a missing
   * statement is a to-do, not a mismatch); the other five do.
   */
  blocks: boolean;
}

export interface CloseChecklist {
  date: string;
  currentCloseDate: string | null;
  items: ChecklistItem[];
  /** The one-click starting-balance offer for each account whose statements are all off by the same amount. */
  startingBalanceFixes: StartingBalanceFix[];
  /** Every blocking item passes; a failing non-blocking item doesn't stop the close. */
  canClose: boolean;
}

/** An item that stops the close: failing and blocking. */
const blocking = (i: ChecklistItem): boolean => !i.ok && i.blocks;

const plural = (n: number, word: string): string => `${n} ${n === 1 ? word : `${word}s`}`;
const things = (n: number): string => `${plural(n, "thing")} to fix`;

/**
 * What a failing item counts, in plain words: `2 months don't match your bank`. Never the item's label, which names
 * the check and so reads as the opposite after "Can't lock yet:". A balance item counts ledgers with activity in the
 * window, whose balance at the date can still be zero, so it says what to clear rather than "isn't zero".
 */
function problemText(item: ChecklistItem): string {
  const n = item.count;
  switch (item.key) {
    case "unreviewed":
      return `${plural(n, "transaction")} to review`;
    case "openTasks":
      return things(n);
    case "uncategorized":
      return `${plural(n, "uncategorized account")} to clear`;
    case "clearing":
      return `${plural(n, "set")} of transfers that don't match up`;
    case "bankMatch":
      return `${plural(n, "month")} ${n === 1 ? "doesn't" : "don't"} match your bank`;
    case "noStatement":
      return `${plural(n, "month")} with no statement`;
  }
}

export class CloseBlockedError extends Error {
  readonly code = "CLOSE_BLOCKED";
  readonly items: ChecklistItem[];
  constructor(items: ChecklistItem[]) {
    super(`Can't lock yet: ${items.filter(blocking).map(problemText).join(", ")}`);
    this.name = "CloseBlockedError";
    this.items = items;
  }
}

async function count(db: DbOrTx, query: SQL): Promise<number> {
  const r = await db.execute<{ n: string }>(query);
  return Number(r.rows[0]?.n ?? 0);
}

/**
 * Unreviewed bank-feed entries dated after `after` (exclusive) through `to` (inclusive), the same ones Home asks the
 * owner to review: a correction, and an original a correction points at, need no review.
 */
export async function countUnreviewed(db: DbOrTx, companyId: string, after: string, to: string): Promise<number> {
  return count(
    db,
    sql`select count(*) as n from journal_entries e
      where e.company_id = ${companyId} and e.review_status = 'unreviewed'
        and e.entry_date > ${after}::date and e.entry_date <= ${to}::date
        and ${NOT_A_CORRECTION_SQL} and ${NOT_CORRECTED_SQL}
        and exists (select 1 from journal_lines l where l.journal_entry_id = e.id and l.bank_transaction_id is not null)`,
  );
}

/** Ledgers (alias `lg`, matched by `where`) with a non-zero balance at `date`: how many, and the sum of |balance|. */
export async function ledgerBalances(
  db: DbOrTx,
  companyId: string,
  date: string,
  where: SQL,
): Promise<{ count: number; amount: Cents }> {
  const r = await db.execute<{ n: string; total: string | null }>(sql`
    select count(*) as n, coalesce(sum(abs(b.bal)), 0)::text as total from ledgers lg
    cross join lateral (
      select coalesce(sum(l.amount_cents), 0) as bal from journal_lines l
      join journal_entries e on e.id = l.journal_entry_id
      where l.ledger_id = lg.id and e.company_id = ${companyId} and e.entry_date <= ${date}::date) b
    where lg.company_id = ${companyId} and b.bal <> 0 and ${where}`);
  return { count: Number(r.rows[0]?.n ?? 0), amount: BigInt(r.rows[0]?.total ?? "0") };
}

/**
 * Balance items for the window (`after`, `date`] over ledgers `lg` matched by `where`. The window part is each
 * ledger's activity in the window, excluding prior-period corrections: `count` ledgers with non-zero activity and
 * `amount` = Σ |activity|; only this blocks the close (spec §14: only open periods block). The rest of the balance
 * at `date` (what the closed periods left, plus corrections posted against it) is the `carryOver`, Σ |…|.
 */
async function windowBalances(
  db: DbOrTx,
  companyId: string,
  after: string,
  date: string,
  where: SQL,
): Promise<{ count: number; amount: Cents; carryOver: Cents; ledgerId: string | null }> {
  const r = await db.execute<{ n: string; total: string; carry: string; one: string | null }>(sql`
    select count(*) filter (where b.win <> 0) as n, (array_agg(lg.id::text) filter (where b.win <> 0))[1] as one, coalesce(sum(abs(b.win)), 0)::text as total,
      coalesce(sum(abs(b.bal - b.win)), 0)::text as carry
    from ledgers lg
    cross join lateral (
      select coalesce(sum(l.amount_cents), 0) as bal,
        coalesce(sum(l.amount_cents) filter (where e.entry_date > ${after}::date and not e.prior_period_correction), 0)
          as win
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      where l.ledger_id = lg.id and e.company_id = ${companyId} and e.entry_date <= ${date}::date) b
    where lg.company_id = ${companyId} and ${where}`);
  const row = r.rows[0];
  return {
    count: Number(row?.n ?? 0),
    amount: BigInt(row?.total ?? "0"),
    carryOver: BigInt(row?.carry ?? "0"),
    ledgerId: Number(row?.n ?? 0) === 1 ? (row?.one ?? null) : null,
  };
}

function balanceItem(
  key: "uncategorized" | "clearing",
  label: string,
  b: { count: number; amount: Cents; carryOver: Cents; ledgerId: string | null },
): ChecklistItem {
  return {
    key,
    label,
    count: b.count,
    amountCents: b.amount,
    carryOverCents: b.carryOver,
    ledgerId: b.ledgerId,
    ok: b.count === 0,
    blocks: true,
  };
}

/** A count item: `ok` at zero, no amounts. */
function countItem(key: ChecklistItem["key"], label: string, n: number, blocks: boolean): ChecklistItem {
  return { key, label, count: n, amountCents: null, carryOverCents: null, ledgerId: null, ok: n === 0, blocks };
}

/** Options for the checklist and close: `today` is the date detection runs as of (default: `localToday()`). */
export interface CloseOptions {
  today?: string;
}

/**
 * Open tasks in the window (`after`, `to`]. An entry task's period is its date, so the window alone decides it
 * (live, from the current close date); a balance task is prior-period when its ledger already had the balance at
 * the close date (`detail.priorPeriod`, as of the last detection).
 */
function countOpenTasks(db: DbOrTx, companyId: string, after: string, to: string): Promise<number> {
  return count(
    db,
    sql`select count(*) as n from tasks t
      where t.company_id = ${companyId} and t.status = 'open'
        and t.period_date > ${after}::date and t.period_date <= ${to}::date
        and (t.journal_entry_id is not null or coalesce(t.detail->>'priorPeriod', 'false') <> 'true')`,
  );
}

/** The checklist without the fixes, and the bank match it counted (for the fixes). */
type StoredChecklist = Omit<CloseChecklist, "startingBalanceFixes"> & { match: BankMatch };

/** The checklist from the stored state, with no detection. */
async function computeChecklist(
  db: DbOrTx,
  companyId: string,
  date: string,
  current: string | null,
): Promise<StoredChecklist> {
  const from = current ?? "0001-01-01";
  const unreviewed = await countUnreviewed(db, companyId, from, date);
  const openTasks = await countOpenTasks(db, companyId, from, date);
  const uncat = await windowBalances(db, companyId, from, date, UNCATEGORIZED_LEDGER_SQL);
  const clearing = await windowBalances(db, companyId, from, date, CLEARING_LEDGER_SQL);
  // Statement months ending in the window: one that doesn't match the bank blocks; one with no statement doesn't.
  const match = await bankMatch(db, companyId, { after: current, through: date });
  const items: ChecklistItem[] = [
    countItem("unreviewed", "Transactions to review", unreviewed, true),
    countItem("openTasks", "Things to fix", openTasks, true),
    balanceItem("uncategorized", "Uncategorized balance", uncat),
    balanceItem("clearing", "Transfers that don't match up", clearing),
    countItem("bankMatch", "Bank statements match", match.mismatched, true),
    countItem("noStatement", "Months with no statement", match.noStatement, false),
  ];
  return { date, currentCloseDate: current, items, canClose: !items.some(blocking), match };
}

/**
 * Re-detects cleanup tasks for a read (Home, the close checklist), in a short transaction of its own: never on the
 * read-only mirror, and not while someone is writing. A read doesn't wait for an import, and an import doesn't wait for
 * a checklist. The tasks shown are then as of the last detection, and the next read catches up.
 */
async function detectUnlessBusy(db: DbOrTx, companyId: string, asOf: string): Promise<void> {
  await db.transaction(async (tx) => {
    const company = await tryLockCompany(tx, companyId);
    if (company?.kind === "working") await detectInTransaction(tx, companyId, asOf);
  });
}

/**
 * The readiness checks for closing the books through `date` (the window is after the current close): five that
 * block (the fifth, "Bank statements match", on any month with a statement the books don't match), and "Months with
 * no statement", which is shown but never blocks. Alongside, the starting-balance fix for each account whose
 * statements are all off by the same amount.
 * For a working company, cleanup tasks are re-detected (as of `opts.today`) first, unless someone is writing right now
 * (`detectUnlessBusy`). The read-only mirror is never written: its checklist uses the stored tasks.
 */
export async function closeChecklist(
  db: DbOrTx,
  companyId: string,
  date: string,
  opts: CloseOptions = {},
): Promise<CloseChecklist> {
  validateDate(date);
  const today = opts.today ?? localToday();
  await detectUnlessBusy(db, companyId, today);
  const { closeDate } = await loadCompany(db, companyId);
  const { match, ...checklist } = await computeChecklist(db, companyId, date, closeDate);
  const fixes: StartingBalanceFix[] = [];
  for (const account of match.accounts.filter((a) => a.mismatchedEnds.length > 0)) {
    const fix = await constantGapFix(db, companyId, account.sourceAccountId, today);
    if (fix) fixes.push(fix);
  }
  return { ...checklist, startingBalanceFixes: fixes };
}

/**
 * The first of `dates` (ascending) the books could close through now, else null: cleanup tasks are re-detected once (as
 * of `opts.today`; never on the read-only mirror, nor while someone is writing), then each date's checklist is read from
 * the stored state, as `closeChecklist` would answer it. "Needs you" asks it which month is ready to lock.
 */
export async function firstClosableDate(
  db: DbOrTx,
  companyId: string,
  dates: readonly string[],
  opts: CloseOptions = {},
): Promise<string | null> {
  for (const date of dates) validateDate(date);
  await detectUnlessBusy(db, companyId, opts.today ?? localToday());
  const { closeDate } = await loadCompany(db, companyId);
  for (const date of dates) {
    if ((await computeChecklist(db, companyId, date, closeDate)).canClose) return date;
  }
  return null;
}

/**
 * Close the books through `date`. Checks, in order: READ_ONLY_COMPANY, CLOSE_NOT_FORWARD (date must be after the
 * current close), CLOSE_BLOCKED (the checklist has open items; `.items` says which). Cleanup tasks are re-detected
 * (as of `opts.today`) and the checklist computed in the same transaction, which waits for the lock and holds it
 * throughout: unlike the reads above, this one must be exact.
 */
export async function closeBooks(
  db: BooksDb,
  companyId: string,
  date: string,
  actor: string,
  opts: CloseOptions = {},
): Promise<void> {
  validateDate(date);
  await db.transaction(async (tx) => {
    const { closeDate } = await loadWritableCompany(tx, companyId);
    if (closeDate !== null && date <= closeDate) {
      throw new EntryValidationError("CLOSE_NOT_FORWARD", `${date} is not after the close date ${closeDate}`);
    }
    await detectInTransaction(tx, companyId, opts.today ?? localToday());
    const checklist = await computeChecklist(tx, companyId, date, closeDate);
    if (!checklist.canClose) throw new CloseBlockedError(checklist.items);
    await setCloseDate(tx, companyId, date, actor);
  });
}
