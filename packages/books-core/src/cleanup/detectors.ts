import { and, eq, type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { tasks } from "../db/schema.ts";
import { getCloseDate } from "../ledger/close.ts";

export type TaskRow = typeof tasks.$inferSelect;

interface Ctx {
  db: BooksDb;
  companyId: string;
  asOf: string;
  closeDate: string | null;
}

/** SQL for the `detail.priorPeriod` flag of a task dated `dateExpr`. */
function prior(ctx: Ctx, dateExpr: SQL): SQL {
  return sql`coalesce(${dateExpr} <= ${ctx.closeDate}::date, false)`;
}

/**
 * Runs an `insert … select … on conflict do nothing` into `tasks`; `select` yields
 * (kind, period_date, title, detail, journal_entry_id, ledger_id). Returns rows created.
 */
async function insertTasks(ctx: Ctx, select: SQL): Promise<number> {
  const result = await ctx.db.execute(sql`
    insert into tasks (id, company_id, kind, period_date, title, detail, journal_entry_id, ledger_id)
    select gen_random_uuid()::text, ${ctx.companyId}, s.kind, s.period_date, s.title, s.detail, s.journal_entry_id, s.ledger_id
    from (${select}) s
    on conflict (company_id, kind, (coalesce(journal_entry_id, ledger_id))) do nothing
    returning id`);
  return result.rows.length;
}

/** Entry paid from a non-card source account but posted to a card liability ledger. */
function cardPaymentToCardPayable(ctx: Ctx): Promise<number> {
  return insertTasks(
    ctx,
    sql`
    select 'cardPaymentToCardPayable' as kind, e.entry_date as period_date,
      'Card payment posted to card liability: ' || coalesce(e.description, e.id) as title,
      jsonb_build_object('amountCents', abs(sum(l.amount_cents))::text, 'ledgerName', min(lg.name),
        'priorPeriod', ${prior(ctx, sql`e.entry_date`)}) as detail,
      e.id as journal_entry_id, null::text as ledger_id
    from journal_entries e
    join journal_lines l on l.journal_entry_id = e.id
    join ledgers lg on lg.id = l.ledger_id
    where e.company_id = ${ctx.companyId} and e.creation_source = 'transaction' and e.entry_date <= ${ctx.asOf}::date
      and (lg.financial_account_type = 'creditCard' or lg.sort_code = '21000')
      and exists (
        select 1 from journal_lines sl
        join bank_transactions bt on bt.id = sl.bank_transaction_id
        join source_accounts sa on sa.id = bt.source_account_id
        left join ledgers sg on sg.id = sa.ledger_id
        where sl.journal_entry_id = e.id
          and not (coalesce(sg.financial_account_type, '') = 'creditCard' or coalesce(sg.sort_code, '') in ('21000', '21990')))
    group by e.id, e.entry_date, e.description`,
  );
}

/** One task per clearing ledger whose natural balance is non-zero at asOf. */
function clearingBalanceNonZero(ctx: Ctx): Promise<number> {
  return insertTasks(
    ctx,
    sql`
    select 'clearingBalanceNonZero' as kind, ${ctx.asOf}::date as period_date,
      'Clearing balance not zero: ' || lg.name as title,
      jsonb_build_object('amountCents', bal.natural::text, 'ledgerName', lg.name,
        'priorPeriod', ${prior(ctx, sql`${ctx.asOf}::date`)}) as detail,
      null::text as journal_entry_id, lg.id as ledger_id
    from ledgers lg
    cross join lateral (
      select coalesce(sum(l.amount_cents), 0) * (case when lg.normal_side = 'credit' then -1 else 1 end) as natural
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      where l.ledger_id = lg.id and e.company_id = ${ctx.companyId} and e.entry_date <= ${ctx.asOf}::date) bal
    where lg.company_id = ${ctx.companyId} and bal.natural <> 0
      and (lg.sub_type = 'transfersBetweenAccounts' or lg.required_purpose = 'accountTransfers'
        or (lg.type = 'asset' and lg.sort_code = '10400'))`,
  );
}

/** One task per entry with activity on an uncategorized inflow/outflow ledger. */
function uncategorizedBalance(ctx: Ctx): Promise<number> {
  return insertTasks(
    ctx,
    sql`
    select 'uncategorizedBalance' as kind, e.entry_date as period_date,
      'Uncategorized activity: ' || coalesce(e.description, e.id) as title,
      jsonb_build_object('amountCents', abs(sum(l.amount_cents))::text, 'ledgerName', min(lg.name),
        'priorPeriod', ${prior(ctx, sql`e.entry_date`)}) as detail,
      e.id as journal_entry_id, null::text as ledger_id
    from journal_entries e
    join journal_lines l on l.journal_entry_id = e.id
    join ledgers lg on lg.id = l.ledger_id
    where e.company_id = ${ctx.companyId} and e.entry_date <= ${ctx.asOf}::date
      and lg.required_purpose in ('uncatInflow', 'uncatOutflow')
    group by e.id, e.entry_date, e.description`,
  );
}

/** Non-card liability ledgers with a debit (negative natural) balance: repayments with no origination. */
function debtWithoutOrigination(ctx: Ctx): Promise<number> {
  return insertTasks(
    ctx,
    sql`
    select 'debtWithoutOrigination' as kind, ${ctx.asOf}::date as period_date,
      'Debt with no origination: ' || lg.name as title,
      jsonb_build_object('amountCents', bal.natural::text, 'ledgerName', lg.name,
        'priorPeriod', ${prior(ctx, sql`${ctx.asOf}::date`)}) as detail,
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
function automatedEquityCategorization(ctx: Ctx): Promise<number> {
  return insertTasks(
    ctx,
    sql`
    select 'automatedEquityCategorization' as kind, e.entry_date as period_date,
      'Equity categorized automatically: ' || coalesce(e.description, e.id) as title,
      jsonb_build_object('amountCents', abs(sum(l.amount_cents))::text, 'ledgerName', min(lg.name),
        'categorizationMethod', e.categorization_method, 'priorPeriod', ${prior(ctx, sql`e.entry_date`)}) as detail,
      e.id as journal_entry_id, null::text as ledger_id
    from journal_entries e
    join journal_lines l on l.journal_entry_id = e.id
    join ledgers lg on lg.id = l.ledger_id
    where e.company_id = ${ctx.companyId} and e.entry_date <= ${ctx.asOf}::date
      and e.creation_source = 'transaction'
      and e.categorization_method is distinct from 'user' and not e.is_opening_balance
      and lg.type = 'equity' and lg.required_purpose is null
    group by e.id, e.entry_date, e.description, e.categorization_method`,
  );
}

/**
 * Raises cleanup tasks for known Mercury categorization problems. Idempotent through the
 * tasks unique key; returns the number newly created and every open task for the company.
 */
export async function detectCleanupTasks(
  db: BooksDb,
  companyId: string,
  opts: { asOf: string },
): Promise<{ created: number; open: TaskRow[] }> {
  const ctx: Ctx = { db, companyId, asOf: opts.asOf, closeDate: await getCloseDate(db, companyId) };
  let created = 0;
  for (const detector of [
    cardPaymentToCardPayable,
    clearingBalanceNonZero,
    uncategorizedBalance,
    debtWithoutOrigination,
    automatedEquityCategorization,
  ]) {
    created += await detector(ctx);
  }
  const open = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.status, "open")));
  return { created, open };
}
