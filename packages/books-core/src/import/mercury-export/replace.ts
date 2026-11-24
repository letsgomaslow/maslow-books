// Mirror refresh: the stored mirror is replaced by each new export rather than merged with it.
import { eq, sql } from "drizzle-orm";
import {
  autocatResults,
  bankTransactions,
  customers,
  invoiceLines,
  invoices,
  journalEntries,
  journalLines,
  lineTags,
  paymentApplications,
  sourceAccounts,
  tagGroups,
  tags,
  tasks,
} from "../../db/schema.ts";
import type { Tx } from "../../ledger/audit.ts";

/** Everything a mirror import writes except ledgers (upserted, so their ids stay stable), children first. */
const MIRROR_TABLES = [
  paymentApplications,
  invoiceLines,
  invoices,
  customers,
  lineTags,
  autocatResults,
  tasks,
  journalLines,
  journalEntries,
  bankTransactions,
  sourceAccounts,
  tags,
  tagGroups,
];

/**
 * Delete a mirror company's imported data before re-importing (period lock bypass must be on).
 * Returns the ext ids of the entries it held, or null when it held none (nothing to replace).
 */
export async function clearMirror(tx: Tx, companyId: string): Promise<Set<string> | null> {
  const stored = await tx
    .select({ ext: journalEntries.extBooksId })
    .from(journalEntries)
    .where(eq(journalEntries.companyId, companyId));
  if (stored.length === 0) return null;
  for (const table of MIRROR_TABLES) await tx.execute(sql`delete from ${table} where company_id = ${companyId}`);
  return new Set(stored.flatMap((r) => (r.ext ? [r.ext] : [])));
}

/** Remove Mercury ledgers the export no longer lists, once nothing references them (children before parents). */
export async function removeDroppedLedgers(tx: Tx, companyId: string, exportLedgerIds: string[]): Promise<number> {
  let removed = 0;
  for (;;) {
    const result = await tx.execute<{ id: string }>(sql`
      delete from ledgers l
      where l.company_id = ${companyId} and l.ext_books_id is not null
        and l.ext_books_id <> all(${sql.param(exportLedgerIds)}::text[])
        and not exists (select 1 from journal_lines x where x.ledger_id = l.id)
        and not exists (select 1 from source_accounts x where x.ledger_id = l.id)
        and not exists (select 1 from autocat_results x where x.ledger_id = l.id)
        and not exists (select 1 from invoice_lines x where x.ledger_id = l.id)
        and not exists (select 1 from tasks x where x.ledger_id = l.id)
        and not exists (select 1 from ledger_tax_lines x where x.ledger_id = l.id)
        and not exists (select 1 from ledgers x where x.parent_id = l.id)
      returning l.id`);
    if (result.rows.length === 0) return removed;
    removed += result.rows.length;
  }
}
