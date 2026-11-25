// A bank transaction's amount in the books' terms: money in positive, which is what its own line on its source
// account's ledger books (debit-positive). Rows the books post themselves store exactly that. A Mercury Books export
// does not for card accounts: it keeps Mercury Books' charge-positive amount in `amount_cents` while its journal
// line credits the card (Plan 5 Task 7b, copy run 2: every exported Mercury card row has the opposite sign to its card
// line; other accounts agree). Every reader that compares, matches or classifies a bank row by its amount reads this,
// never `amount_cents` alone, so exported and synced rows of one card agree.
import { type SQL, sql } from "drizzle-orm";

/**
 * SQL for the books' amount of bank transaction `bt` (a table alias). The bank's magnitude, signed by the row's
 * original line on its source account's ledger (a correction or a later reversal linked to the same row never flips
 * it); a row with no such line keeps its stored amount. Signs are compared, never multiplied (bigint overflow).
 */
export function bookedCentsSql(bt: SQL): SQL {
  return sql`(case when coalesce((
      select (l.amount_cents < 0) <> (${bt}.amount_cents < 0)
      from journal_lines l
        join journal_entries e on e.id = l.journal_entry_id
        join source_accounts sa on sa.id = ${bt}.source_account_id and sa.ledger_id = l.ledger_id
      where l.bank_transaction_id = ${bt}.id and ${bt}.amount_cents <> 0
      order by (e.corrects_entry_id is not null), e.entry_date, e.id, l.sort_order, l.id
      limit 1), false)
    then -${bt}.amount_cents else ${bt}.amount_cents end)`;
}
