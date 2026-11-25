import { useBooksApi, useCompany } from "../../api/provider";
import type { TransactionFilter } from "../../api/types";
import { usePeriod } from "../../components/shell/period";
import { ExportXlsxButton } from "../../export/ExportXlsxButton";
import { exportFileName, transactionsSheet } from "../../export/sheet";
import { fetchAllTransactions } from "../../export/transactions";

/**
 * Transactions' Export XLSX, in the toolbar: every row the grid's `filter` matches (tags included), fetched page
 * by page, named by the shell's period (an import's filter has no dates of its own). A read, so the Mercury
 * mirror may export.
 */
export function TransactionsExportButton({ filter }: { filter: Omit<TransactionFilter, "limit" | "offset"> }) {
  const client = useBooksApi();
  const companyId = useCompany().company?.id;
  const { from, to } = usePeriod();
  const build = companyId
    ? async () => ({
        fileName: exportFileName("transactions", from, to, "xlsx"),
        sheets: [transactionsSheet(await fetchAllTransactions(client, companyId, filter))],
      })
    : null;
  return <ExportXlsxButton label="Transactions export" build={build} />;
}
