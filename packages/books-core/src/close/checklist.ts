import { type SQL, sql } from "drizzle-orm";
import { CLEARING_LEDGER_SQL, UNCATEGORIZED_LEDGER_SQL } from "../cleanup/detectors.ts";
import type { BooksDb } from "../db/client.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { getCloseDate, setCloseDate } from "../ledger/close.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { validateDate } from "../ledger/entry-validation.ts";
import { EntryValidationError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";

export interface ChecklistItem {
  key: "unreviewed" | "openTasks" | "uncategorized" | "clearing";
  label: string;
  count: number;
  amountCents: Cents | null;
  ok: boolean;
}

export interface CloseChecklist {
  date: string;
  currentCloseDate: string | null;
  items: ChecklistItem[];
  canClose: boolean;
}

export class CloseBlockedError extends Error {
  readonly code = "CLOSE_BLOCKED";
  readonly items: ChecklistItem[];
  constructor(items: ChecklistItem[]) {
    super(
      `Cannot close: ${items
        .filter((i) => !i.ok)
        .map((i) => i.label)
        .join(", ")}`,
    );
    this.name = "CloseBlockedError";
    this.items = items;
  }
}

async function count(db: DbOrTx, query: SQL): Promise<number> {
  const r = await db.execute<{ n: string }>(query);
  return Number(r.rows[0]?.n ?? 0);
}

/** Unreviewed bank-feed entries dated after `after` (exclusive) through `to` (inclusive). */
export async function countUnreviewed(db: DbOrTx, companyId: string, after: string, to: string): Promise<number> {
  return count(
    db,
    sql`select count(*) as n from journal_entries e
      where e.company_id = ${companyId} and e.review_status = 'unreviewed'
        and e.entry_date > ${after}::date and e.entry_date <= ${to}::date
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

/** The four readiness checks for closing the books through `date` (the window is after the current close). */
export async function closeChecklist(db: DbOrTx, companyId: string, date: string): Promise<CloseChecklist> {
  validateDate(date);
  const current = await getCloseDate(db, companyId);
  const from = current ?? "0001-01-01";
  const unreviewed = await countUnreviewed(db, companyId, from, date);
  const openTasks = await count(
    db,
    sql`select count(*) as n from tasks t
      where t.company_id = ${companyId} and t.status = 'open'
        and t.period_date > ${from}::date and t.period_date <= ${date}::date
        and coalesce(t.detail->>'priorPeriod', 'false') <> 'true'`,
  );
  const uncat = await ledgerBalances(db, companyId, date, UNCATEGORIZED_LEDGER_SQL);
  const clearing = await ledgerBalances(db, companyId, date, CLEARING_LEDGER_SQL);
  const items: ChecklistItem[] = [
    { key: "unreviewed", label: "Transactions to review", count: unreviewed, amountCents: null, ok: unreviewed === 0 },
    { key: "openTasks", label: "Open cleanup tasks", count: openTasks, amountCents: null, ok: openTasks === 0 },
    {
      key: "uncategorized",
      label: "Uncategorized balance",
      count: uncat.count,
      amountCents: uncat.amount,
      ok: uncat.count === 0,
    },
    {
      key: "clearing",
      label: "Transfer clearing balance",
      count: clearing.count,
      amountCents: clearing.amount,
      ok: clearing.count === 0,
    },
  ];
  return { date, currentCloseDate: current, items, canClose: items.every((i) => i.ok) };
}

/**
 * Close the books through `date`. Checks, in order: READ_ONLY_COMPANY, CLOSE_NOT_FORWARD (date must be after the
 * current close), CLOSE_BLOCKED (the checklist has open items; `.items` says which).
 */
export async function closeBooks(db: BooksDb, companyId: string, date: string, actor: string): Promise<void> {
  validateDate(date);
  await db.transaction(async (tx) => {
    const { closeDate } = await loadWritableCompany(tx, companyId);
    if (closeDate !== null && date <= closeDate) {
      throw new EntryValidationError("CLOSE_NOT_FORWARD", `${date} is not after the close date ${closeDate}`);
    }
    const checklist = await closeChecklist(tx, companyId, date);
    if (!checklist.canClose) throw new CloseBlockedError(checklist.items);
    await setCloseDate(tx, companyId, date, actor);
  });
}
