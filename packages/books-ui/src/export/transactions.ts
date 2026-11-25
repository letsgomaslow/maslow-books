import type { BooksClient } from "../api/client";
import type { TransactionFilter, TransactionRow } from "../api/types";

/** The API's largest Transactions page. */
export const EXPORT_PAGE_SIZE = 500;

/**
 * Every row `filter` matches, fetched in pages of 500 until the server's `total` is held. An empty page ends
 * the loop too (rows can vanish between pages), so it never runs forever.
 */
export async function fetchAllTransactions(
  client: Pick<BooksClient, "transactions">,
  companyId: string,
  filter: TransactionFilter,
): Promise<TransactionRow[]> {
  const rows: TransactionRow[] = [];
  let total = Number.POSITIVE_INFINITY;
  while (rows.length < total) {
    const page = await client.transactions(companyId, { ...filter, limit: EXPORT_PAGE_SIZE, offset: rows.length });
    total = page.total;
    if (page.rows.length === 0) break;
    rows.push(...page.rows);
  }
  return rows;
}
