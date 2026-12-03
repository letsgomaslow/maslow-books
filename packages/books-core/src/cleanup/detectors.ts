import { and, eq, type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { tasks } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { getCloseDate } from "../ledger/close.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { BANK_CONNECTION_NAME } from "../mercury/name.ts";
import { inList } from "../queries/shared.ts";

export type TaskRow = typeof tasks.$inferSelect;

/** Ledger aliased `lg` that is a transfer-clearing ledger (shared with the close checklist). */
export const CLEARING_LEDGER_SQL = sql`(lg.sub_type = 'transfersBetweenAccounts' or lg.required_purpose = 'accountTransfers'
  or (lg.type = 'asset' and lg.sort_code = '10400'))`;

/** Ledger aliased `lg` that is a credit card liability: a card's own ledger or Credit Cards Payable (21000). */
export const CARD_PAYABLE_LEDGER_SQL = sql`(lg.financial_account_type = 'creditCard' or lg.sort_code = '21000')`;

/** The source account's ledger, aliased `sg` (left-joined), is not a card's: the side a card payment is paid from. */
export const NON_CARD_SOURCE_SQL = sql`not (coalesce(sg.financial_account_type, '') = 'creditCard'
  or coalesce(sg.sort_code, '') in ('21000', '21990'))`;

/** Ledger aliased `lg` that is an uncategorized inflow/outflow ledger. */
export const UNCATEGORIZED_LEDGER_SQL = sql`lg.required_purpose in ('uncatInflow', 'uncatOutflow')`;

interface Ctx {
  db: DbOrTx;
  companyId: string;
  asOf: string;
  closeDate: string | null;
}

/** SQL for the `detail.priorPeriod` flag of a task dated `dateExpr`. */
function prior(ctx: Ctx, dateExpr: SQL): SQL {
  return sql`coalesce(${dateExpr} <= ${ctx.closeDate}::date, false)`;
}

/** `detail.priorPeriod` of a balance task: the ledger `lg` has a non-zero balance at the close date. */
function priorBalance(ctx: Ctx): SQL {
  return sql`coalesce((select sum(pl.amount_cents) from journal_lines pl join journal_entries pe on pe.id = pl.journal_entry_id
    where pl.ledger_id = lg.id and pe.company_id = ${ctx.companyId} and pe.entry_date <= ${ctx.closeDate}::date) <> 0, false)`;
}

/** The entry aliased `e` has no posted correcting entry: a correction is the user's decision about that entry. */
const UNCORRECTED_SQL = sql`not exists (select 1 from journal_entries ce where ce.corrects_entry_id = e.id)`;

/** What one detector pass did: ids of every task whose condition holds, and how many rows were new. */
interface Pass {
  seen: string[];
  created: number;
}

/**
 * Upserts the rows of `select` (kind, period_date, title, detail, journal_entry_id, ledger_id) into `tasks`.
 * Open rows (a user-reopened one keeps `userSet`) and auto-resolved rows are refreshed (auto-resolved ones
 * reopen); rows the user resolved or dismissed are left alone.
 */
async function insertTasks(ctx: Ctx, select: SQL): Promise<Pass> {
  const result = await ctx.db.execute<{ id: string; inserted: boolean }>(sql`
    insert into tasks (id, company_id, kind, period_date, title, detail, journal_entry_id, ledger_id)
    select gen_random_uuid()::text, ${ctx.companyId}, s.kind, s.period_date, s.title, s.detail, s.journal_entry_id, s.ledger_id
    from (${select}) s
    on conflict (company_id, kind, (coalesce(journal_entry_id, ledger_id))) do update set
      title = excluded.title,
      period_date = excluded.period_date,
      detail = excluded.detail || (case when tasks.detail->>'userSet' = 'true' then '{"userSet": true}'::jsonb else '{}'::jsonb end),
      status = 'open',
      resolved_at = null
    where (tasks.status = 'open' or (tasks.status = 'resolved' and tasks.detail->>'autoResolved' = 'true'))
      and (tasks.journal_entry_id is not null or tasks.period_date is null or tasks.period_date <= excluded.period_date)
    returning id, (xmax = 0) as inserted`);
  return { seen: result.rows.map((r) => r.id), created: result.rows.filter((r) => r.inserted).length };
}

/** Entry paid from a non-card source account but posted to a card liability ledger. */
function cardPaymentToCardPayable(ctx: Ctx): Promise<Pass> {
  return insertTasks(
    ctx,
    sql`
    select 'cardPaymentToCardPayable' as kind, e.entry_date as period_date,
      'Card payment added to the card''s balance: ' || coalesce(e.description, e.id) as title,
      jsonb_build_object('amountCents', abs(sum(l.amount_cents))::text, 'ledgerName', min(lg.name),
        'priorPeriod', ${prior(ctx, sql`e.entry_date`)}) as detail,
      e.id as journal_entry_id, null::text as ledger_id
    from journal_entries e
    join journal_lines l on l.journal_entry_id = e.id
    join ledgers lg on lg.id = l.ledger_id
    where e.company_id = ${ctx.companyId} and e.creation_source = 'transaction' and e.entry_date <= ${ctx.asOf}::date
      and ${UNCORRECTED_SQL}
      and ${CARD_PAYABLE_LEDGER_SQL}
      and exists (
        select 1 from journal_lines sl
        join bank_transactions bt on bt.id = sl.bank_transaction_id
        join source_accounts sa on sa.id = bt.source_account_id
        left join ledgers sg on sg.id = sa.ledger_id
        where sl.journal_entry_id = e.id and ${NON_CARD_SOURCE_SQL})
    group by e.id, e.entry_date, e.description`,
  );
}

/** One task per clearing ledger whose natural balance is non-zero at asOf. */
function clearingBalanceNonZero(ctx: Ctx): Promise<Pass> {
  return insertTasks(
    ctx,
    sql`
    select 'clearingBalanceNonZero' as kind, ${ctx.asOf}::date as period_date,
      'Transfers that don''t match up: ' || lg.name as title,
      jsonb_build_object('amountCents', bal.natural::text, 'ledgerName', lg.name,
        'priorPeriod', ${priorBalance(ctx)}) as detail,
      null::text as journal_entry_id, lg.id as ledger_id
    from ledgers lg
    cross join lateral (
      select coalesce(sum(l.amount_cents), 0) * (case when lg.normal_side = 'credit' then -1 else 1 end) as natural
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      where l.ledger_id = lg.id and e.company_id = ${ctx.companyId} and e.entry_date <= ${ctx.asOf}::date) bal
    where lg.company_id = ${ctx.companyId} and bal.natural <> 0
      and ${CLEARING_LEDGER_SQL}`,
  );
}

/** Non-card liability ledgers with a debit (negative natural) balance: repayments with no origination. */
function debtWithoutOrigination(ctx: Ctx): Promise<Pass> {
  return insertTasks(
    ctx,
    sql`
    select 'debtWithoutOrigination' as kind, ${ctx.asOf}::date as period_date,
      'Debt with no recorded borrowing: ' || lg.name as title,
      jsonb_build_object('amountCents', bal.natural::text, 'ledgerName', lg.name,
        'priorPeriod', ${priorBalance(ctx)}) as detail,
      null::text as journal_entry_id, lg.id as ledger_id
    from ledgers lg
    cross join lateral (
      select coalesce(sum(l.amount_cents), 0) * (case when lg.normal_side = 'credit' then -1 else 1 end) as natural
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      where l.ledger_id = lg.id and e.company_id = ${ctx.companyId} and e.entry_date <= ${ctx.asOf}::date) bal
    where lg.company_id = ${ctx.companyId} and lg.type = 'liability' and bal.natural < 0
      and lg.sub_type in ('currentLiabilities', 'nonCurrentLiabilities')
      and lg.sort_code not in ('21000', '21990') and coalesce(lg.financial_account_type, '') <> 'creditCard'
      and not exists (
        select 1 from ledgers c where c.parent_id = lg.id
          and (c.financial_account_type = 'creditCard' or c.sort_code in ('21000', '21990')))`,
  );
}

/** Bank-feed entries not categorized by the user that hit a non-system equity ledger. */
function automatedEquityCategorization(ctx: Ctx): Promise<Pass> {
  return insertTasks(
    ctx,
    sql`
    select 'automatedEquityCategorization' as kind, e.entry_date as period_date,
      'Owner money categorized automatically: ' || coalesce(e.description, e.id) as title,
      jsonb_build_object('amountCents', abs(sum(l.amount_cents))::text, 'ledgerName', min(lg.name),
        'categorizationMethod', e.categorization_method, 'priorPeriod', ${prior(ctx, sql`e.entry_date`)}) as detail,
      e.id as journal_entry_id, null::text as ledger_id
    from journal_entries e
    join journal_lines l on l.journal_entry_id = e.id
    join ledgers lg on lg.id = l.ledger_id
    where e.company_id = ${ctx.companyId} and e.entry_date <= ${ctx.asOf}::date
      and e.creation_source = 'transaction'
      and ${UNCORRECTED_SQL}
      and e.categorization_method is distinct from 'user' and not e.is_opening_balance
      and lg.type = 'equity' and lg.required_purpose is null
    group by e.id, e.entry_date, e.description, e.categorization_method`,
  );
}

/**
 * A transaction the sync already booked (or found already booked) that Mercury changed since: one task per entry,
 * until the owner applies the change, resolves or dismisses the task (a correction resolves it), or Mercury changes it
 * back. A corrected entry still counts: a change Mercury makes after the correction is a new question (re-review N1).
 */
function mercuryChangedAfterPost(ctx: Ctx): Promise<Pass> {
  return insertTasks(
    ctx,
    sql`
    select distinct on (e.id) 'mercuryChangedAfterPost' as kind, e.entry_date as period_date,
      ${`${BANK_CONNECTION_NAME} changed a transaction you already have: `}::text || coalesce(mt.review->>'summary', 'see the details') as title,
      jsonb_build_object('mercuryId', mt.mercury_id, 'changes', mt.review->'changes',
        'priorPeriod', ${prior(ctx, sql`e.entry_date`)}) as detail,
      e.id as journal_entry_id, null::text as ledger_id
    from mercury_transactions mt
    join journal_lines l on l.bank_transaction_id = mt.bank_transaction_id
    join journal_entries e on e.id = l.journal_entry_id
    where mt.company_id = ${ctx.companyId} and mt.state = 'reviewNeeded' and e.entry_date <= ${ctx.asOf}::date
    order by e.id, mt.mercury_id`,
  );
}

/**
 * A synced account whose ledger, at a closed Mercury statement's end, disagrees with the statement's ending balance
 * (both in the ledger's natural terms). One task per account ledger: the latest statement that disagrees. Only the
 * months the sync owns count (ending on or after the connection's sync start; none without one): a history statement
 * that disagrees is a reconciliation finding, not a cleanup task (P5-2, Review Focus 3).
 */
function mercuryStatementMismatch(ctx: Ctx): Promise<Pass> {
  return insertTasks(
    ctx,
    sql`
    select distinct on (ms.ledger_id) 'mercuryStatementMismatch' as kind, ms.end_date as period_date,
      'Doesn''t match the bank: ' || lg.name || ' on ' || ms.end_date::text as title,
      jsonb_build_object('endDate', ms.end_date::text, 'ledgerName', lg.name,
        'mercuryCents', (ms.expected_cents * bal.sign)::text, 'booksCents', (bal.total * bal.sign)::text,
        'priorPeriod', ${prior(ctx, sql`ms.end_date`)}) as detail,
      null::text as journal_entry_id, ms.ledger_id as ledger_id
    from mercury_statements ms
    join ledgers lg on lg.id = ms.ledger_id
    cross join lateral (
      select coalesce(sum(l.amount_cents), 0) as total, (case when lg.normal_side = 'credit' then -1 else 1 end) as sign
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      where l.ledger_id = ms.ledger_id and e.company_id = ${ctx.companyId} and e.entry_date <= ms.end_date) bal
    where ms.company_id = ${ctx.companyId} and ms.end_date <= ${ctx.asOf}::date and bal.total <> ms.expected_cents
      and ms.end_date >= (select mc.sync_start from mercury_connections mc where mc.company_id = ${ctx.companyId})
    order by ms.ledger_id, ms.end_date desc`,
  );
}

export interface DetectResult {
  created: number;
  updated: number;
  autoResolved: number;
  reopened: number;
  open: TaskRow[];
}

const DETECTORS = [
  cardPaymentToCardPayable,
  clearingBalanceNonZero,
  debtWithoutOrigination,
  automatedEquityCategorization,
  mercuryChangedAfterPost,
  mercuryStatementMismatch,
];

/**
 * Task kinds no detector produces any more. Uncategorized rows are one "Needs you" list now, not a task each, so
 * an older version's `uncategorizedBalance` tasks are retired rather than left open with nothing to clear them.
 */
const RETIRED_KINDS = ["uncategorizedBalance"];

/**
 * Resolves the open tasks of a retired kind, one `task.status` audit each. Dismissed and already-resolved tasks, and
 * open ones the user set (`detail.userSet`), stay as they are; no row is deleted. Returns how many it resolved.
 */
async function retireKinds(db: DbOrTx, companyId: string): Promise<number> {
  return db.transaction(async (tx) => {
    const result = await tx.execute<{ id: string }>(sql`
      update tasks set status = 'resolved', resolved_at = now()
      where company_id = ${companyId} and status = 'open' and kind in ${inList(RETIRED_KINDS)}
        and coalesce(detail->>'userSet', 'false') <> 'true'
      returning id`);
    for (const { id } of result.rows) {
      await writeAudit(tx, companyId, {
        actor: "cleanup",
        action: "task.status",
        entityType: "task",
        entityId: id,
        before: { status: "open" },
        after: { status: "resolved", reason: "kindRetired" },
      });
    }
    return result.rows.length;
  });
}

/**
 * Open tasks whose condition no longer holds become resolved by the system (`detail.autoResolved`). A task the
 * user reopened (`detail.userSet`) is the user's call and stays open. Only tasks dated on/before `asOf` are
 * judged: the detectors cannot see later entries, and a balance task stamped later than `asOf` belongs to a
 * later run.
 */
async function autoResolve(tx: DbOrTx, companyId: string, asOf: string, seen: string[]): Promise<number> {
  const result = await tx.execute(sql`
    update tasks set status = 'resolved', resolved_at = now(),
      detail = coalesce(detail, '{}'::jsonb) || '{"autoResolved": true}'::jsonb
    where company_id = ${companyId} and status = 'open'
      and coalesce(detail->>'userSet', 'false') <> 'true'
      and (period_date is null or period_date <= ${asOf}::date) ${seen.length > 0 ? sql`and id not in ${inList(seen)}` : sql``}
    returning id`);
  return result.rows.length;
}

/**
 * Raises and maintains cleanup tasks for known Mercury categorization problems, in one transaction.
 * Open tasks that still apply are refreshed (title, date, detail); open tasks that no longer apply auto-resolve;
 * auto-resolved tasks reopen when they apply again. The user's status wins in both directions: a task the user
 * resolved or dismissed is never reopened, and one the user reopened is refreshed but never auto-resolved.
 * Entries with a posted correction are not detected again (the correction is the user's decision about them).
 * The Mercury mirror is read-only: `READ_ONLY_COMPANY`.
 */
export async function detectCleanupTasks(
  db: BooksDb,
  companyId: string,
  opts: { asOf: string },
): Promise<DetectResult> {
  return db.transaction((tx) => detectInTransaction(tx, companyId, opts.asOf));
}

/** `detectCleanupTasks` for a caller already inside a transaction (the close checklist and close). */
export async function detectInTransaction(tx: Tx, companyId: string, asOf: string): Promise<DetectResult> {
  await loadWritableCompany(tx, companyId);
  const ctx: Ctx = { db: tx, companyId, asOf, closeDate: await getCloseDate(tx, companyId) };
  const before = await tx
    .select({ id: tasks.id, status: tasks.status, detail: tasks.detail })
    .from(tasks)
    .where(eq(tasks.companyId, companyId));
  const wasAuto = new Set(
    before
      .filter((t) => t.status === "resolved" && (t.detail as { autoResolved?: boolean } | null)?.autoResolved)
      .map((t) => t.id),
  );
  const seen: string[] = [];
  let created = 0;
  for (const detector of DETECTORS) {
    const pass = await detector(ctx);
    created += pass.created;
    seen.push(...pass.seen);
  }
  const reopened = seen.filter((id) => wasAuto.has(id)).length;
  const autoResolved = (await retireKinds(tx, companyId)) + (await autoResolve(tx, companyId, asOf, seen));
  const open = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.status, "open")));
  return { created, updated: seen.length - created - reopened, autoResolved, reopened, open };
}
