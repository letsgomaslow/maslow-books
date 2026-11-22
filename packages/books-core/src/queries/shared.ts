import { type SQL, sql } from "drizzle-orm";
import type { Cents } from "../money.ts";

export function clampLimit(limit: number | undefined, fallback: number, max: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(limit)));
}

export function clampOffset(offset: number | undefined): number {
  return offset === undefined || !Number.isFinite(offset) ? 0 : Math.max(0, Math.floor(offset));
}

/** A parameterized `in (…)` list. */
export function inList(values: readonly string[]): SQL {
  return sql`(${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )})`;
}

export const toCents = (v: string | null | undefined): Cents => BigInt(v ?? "0");

/** `entry_date <= companies.close_date` for entry alias `e` and company alias `c`. */
export const lockedSql = sql`coalesce(e.entry_date <= c.close_date, false)`;

/** Renders a timestamptz column as an ISO-8601 UTC string. */
export const isoSql = (col: SQL): SQL => sql`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/**
 * Badge for the journal entry aliased `e`; first match wins:
 * uncategorized, matched, manual, rule, auto.
 */
export const badgeSql = sql`(case
  when exists (
    select 1 from journal_lines bl join ledgers bg on bg.id = bl.ledger_id
    where bl.journal_entry_id = e.id and bl.bank_transaction_id is null
      and bg.required_purpose in ('uncatInflow', 'uncatOutflow'))
    then 'uncategorized'
  when e.creation_source = 'paymentApplication' or e.categorization_method = 'matched' then 'matched'
  when e.categorization_method in ('user', 'manual') then 'manual'
  when exists (
    select 1 from autocat_results ar
    where ar.journal_entry_id = e.id and (ar.source = 'rule' or ar.method in ('rule', 'rules')))
    then 'rule'
  else 'auto' end)`;
