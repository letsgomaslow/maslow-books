// What else in the books leans on a posted batch's transactions: undo refuses while anything does (final review A C1).
import { sql } from "drizzle-orm";
import { formatLongDate } from "../dates.ts";
import type { Tx } from "../ledger/audit.ts";
import { ImportBatchError } from "./errors.ts";

type Dependent = {
  format: string;
  file_name: string | null;
  account: string;
  period_start: string | null;
  period_end: string | null;
};

/** A batch in the owner's words: its file, the Mercury sync of its account, or the account's import for its period. */
function labelOf(d: Dependent): string {
  if (d.format === "mercuryApi") return `the Mercury sync of ${d.account}`;
  if (d.file_name) return `"${d.file_name}" (${d.account})`;
  if (d.period_start && d.period_end) {
    return `the ${d.account} import for ${formatLongDate(d.period_start)} to ${formatLongDate(d.period_end)}`;
  }
  return `the later ${d.account} import`;
}

/** Other posted batches with a row left out (skipped, not posted) as a duplicate of one of this batch's transactions. */
async function laterBatches(tx: Tx, batchId: string): Promise<string[]> {
  const res = await tx.execute<Dependent>(sql`
    select distinct b.format, f.file_name, sa.name as account, b.period_start::text as period_start,
      b.period_end::text as period_end, b.created_at
    from import_rows r
    join import_batches b on b.id = r.batch_id
    join source_accounts sa on sa.id = b.source_account_id
    left join files f on f.id = b.file_id
    where b.status = 'posted' and b.id <> ${batchId} and r.posted_bank_transaction_id is null
      and r.duplicate_of_bank_transaction_id in (select id from bank_transactions where import_batch_id = ${batchId})
    order by b.created_at`);
  return res.rows.map(labelOf);
}

/** Synced Mercury transactions recognized as one of this batch's transactions (not the batch's own sync rows). */
async function syncedDuplicates(tx: Tx, batchId: string): Promise<boolean> {
  const res = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from mercury_transactions mt
    where mt.bank_transaction_id in (select id from bank_transactions where import_batch_id = ${batchId})
      and (mt.import_row_id is null or mt.import_row_id not in (select id from import_rows where batch_id = ${batchId}))`);
  return (res.rows[0]?.n ?? 0) > 0;
}

/**
 * UNDO_BLOCKED_BY_LATER_BATCH while a later posted batch (or the Mercury sync) left transactions out as duplicates of
 * this batch's: undoing it would take them out of the books with nothing to bring them back. The message names them.
 */
export async function assertNoDuplicateDependents(tx: Tx, batchId: string): Promise<void> {
  const names = await laterBatches(tx, batchId);
  const namedSync = names.some((n) => n.startsWith("the Mercury sync"));
  if (!namedSync && (await syncedDuplicates(tx, batchId))) names.push("the Mercury sync");
  const unique = [...new Set(names)];
  if (unique.length === 0) return;
  throw new ImportBatchError(
    "UNDO_BLOCKED_BY_LATER_BATCH",
    `Undo ${unique.join(" and ")} first: ${unique.length > 1 ? "they" : "it"} left out transactions as duplicates of this one`,
  );
}
