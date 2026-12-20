import { PageHeader } from "../../components/shell/PageHeader";
import { QuickBooksFiles } from "./QuickBooksFiles";

/**
 * Files for QuickBooks as a page of its own, so Classic's sidebar can list it under Reports. Coach reaches the same
 * download from the last fold of For your accountant.
 */
export function QuickBooksFilesScreen() {
  return (
    <div className="mb-accountant">
      <PageHeader
        title="Files for QuickBooks"
        subtitle="The year's categorized transactions, for QuickBooks Online or Desktop."
      />
      <QuickBooksFiles />
    </div>
  );
}
