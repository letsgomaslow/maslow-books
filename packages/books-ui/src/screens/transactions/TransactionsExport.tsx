import { useBooksApi, useCompany } from "../../api/provider";
import { usePeriod } from "../../components/shell/period";
import { ExportXlsxButton } from "../../export/ExportXlsxButton";
import { exportFileName, transactionsSheet } from "../../export/sheet";
import { fetchAllTransactions } from "../../export/transactions";
import { useTransactionFilters } from "./TransactionsFilters";

/**
 * Transactions' Export XLSX: every row the grid's filters match (read from the same URL, tags included), fetched
 * page by page, named by the shell's period (an import's filter has no dates of its own). A read, so the Mercury
 * mirror may export.
 */
export function TransactionsExportButton() {
  const client = useBooksApi();
  const companyId = useCompany().company?.id;
  const { filter } = useTransactionFilters();
  const { from, to } = usePeriod();
  const build = companyId
    ? async () => ({
        fileName: exportFileName("transactions", from, to, "xlsx"),
        sheets: [transactionsSheet(await fetchAllTransactions(client, companyId, filter))],
      })
    : null;
  return <ExportXlsxButton label="Transactions export" build={build} />;
}
