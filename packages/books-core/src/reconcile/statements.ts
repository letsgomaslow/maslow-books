// Where a reconciliation period's statement balance comes from, in precedence: a stored Mercury statement, then a
// posted statement file, then a balance the owner typed. Every balance here is in the account ledger's natural terms
// (a bank account's balance, a card's amount owed).
import { and, asc, eq, sql } from "drizzle-orm";
import { classOf } from "../accounts/source-accounts.ts";
import { ledgers, sourceAccounts } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { ReconcileError } from "./errors.ts";

export type StatementSource = "mercury" | "file" | "typed";

export interface StatementBalance {
  endDate: string;
  endingCents: Cents;
  source: StatementSource;
}

/** A source account that can be reconciled: a bank or card account with a ledger. */
export interface ReconcileAccount {
  id: string;
  name: string;
  kind: "bank" | "card";
  ledgerId: string;
  /** Turns the ledger's debit-positive sums into natural terms: 1 for a debit-normal ledger, -1 for credit-normal. */
  sign: Cents;
  archived: boolean;
}

/** The company's reconcilable accounts (archived last, then by ledger code and name); `onlyId` narrows to one. */
export async function reconcileAccounts(db: DbOrTx, companyId: string, onlyId?: string): Promise<ReconcileAccount[]> {
  const rows = await db
    .select({
      id: sourceAccounts.id,
      name: sourceAccounts.name,
      kind: sourceAccounts.kind,
      archived: sourceAccounts.archived,
      ledgerId: ledgers.id,
      normalSide: ledgers.normalSide,
      fat: ledgers.financialAccountType,
    })
    .from(sourceAccounts)
    .innerJoin(ledgers, and(eq(ledgers.id, sourceAccounts.ledgerId), eq(ledgers.companyId, companyId)))
    .where(
      and(eq(sourceAccounts.companyId, companyId), onlyId === undefined ? undefined : eq(sourceAccounts.id, onlyId)),
    )
    .orderBy(asc(sourceAccounts.archived), asc(ledgers.sortCode), asc(sourceAccounts.name));
  const out: ReconcileAccount[] = [];
  for (const r of rows) {
    const cls = classOf(r.kind, r.fat);
    if (cls === "loan") continue;
    const sign = r.normalSide === "credit" ? -1n : 1n;
    out.push({ id: r.id, name: r.name, kind: cls, ledgerId: r.ledgerId, sign, archived: r.archived });
  }
  return out;
}

/** One reconcilable account of the company (`UNKNOWN_ACCOUNT` otherwise, including another company's). */
export async function loadReconcileAccount(db: DbOrTx, companyId: string, id: string): Promise<ReconcileAccount> {
  const [account] = await reconcileAccounts(db, companyId, id);
  if (!account) throw new ReconcileError("UNKNOWN_ACCOUNT", "That account can't be reconciled here");
  return account;
}

/**
 * The Mercury and file statements ending from `from` through `to`, one per end date: Mercury's when both end that
 * day. A Mercury statement is stored debit-positive and is turned natural here; a file's ending balance already is.
 * A Mercury sync batch (`mercuryApi`) is never a statement, and only a posted batch counts.
 */
export async function sourceStatements(
  db: DbOrTx,
  companyId: string,
  account: ReconcileAccount,
  range: { from: string; to: string },
): Promise<Map<string, StatementBalance>> {
  const res = await db.execute<{ end_date: string; cents: string; source: "mercury" | "file" }>(sql`
    select distinct on (end_date) end_date::text as end_date, cents::text as cents, source from (
      select ms.end_date, ms.expected_cents * ${Number(account.sign)}::int as cents, 'mercury' as source, 1 as rank,
        ms.checked_at as at, ms.mercury_account_id as tie
      from mercury_statements ms
      where ms.company_id = ${companyId} and ms.ledger_id = ${account.ledgerId}
        and ms.end_date between ${range.from}::date and ${range.to}::date
      union all
      select b.period_end, b.ending_cents, 'file', 2, b.posted_at, b.id
      from import_batches b
      where b.company_id = ${companyId} and b.source_account_id = ${account.id} and b.status = 'posted'
        and b.format <> 'mercuryApi' and b.period_end is not null and b.ending_cents is not null
        and b.period_end between ${range.from}::date and ${range.to}::date
    ) s
    order by end_date, rank, at desc nulls last, tie`);
  const out = new Map<string, StatementBalance>();
  for (const r of res.rows)
    out.set(r.end_date, { endDate: r.end_date, endingCents: BigInt(r.cents), source: r.source });
  return out;
}

/** Whether any Mercury statement is stored for each ledger of the company. */
export async function ledgersWithMercuryStatements(db: DbOrTx, companyId: string): Promise<Set<string>> {
  const res = await db.execute<{ ledger_id: string }>(
    sql`select distinct ledger_id from mercury_statements where company_id = ${companyId}`,
  );
  return new Set(res.rows.map((r) => r.ledger_id));
}
