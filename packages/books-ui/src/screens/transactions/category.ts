import type { TransactionRow } from "../../api/types";

/**
 * The category as the row reports it: `Split (n)`, the ledger's name, or `Uncategorized`. Read from the row
 * (not the chart), so an archived ledger still shows its name; the grid and the XLSX export both use it.
 */
export function categoryName(row: TransactionRow): string {
  if (row.categories.length > 1) return `Split (${row.categories.length})`;
  return row.categories[0]?.ledgerName ?? "Uncategorized";
}
