import { useState } from "react";
import { useQuickBooksFiles } from "../../api/hooks";
import type { IsoDate } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { downloadBlob } from "../reports/csv";
import { TaxYearPicker, useTaxYear } from "../taxes/TaxYearPicker";

/** Downloads the year's files for QuickBooks: an `aria-live` status line and a plain error. */
function useQuickBooksDownload() {
  const fetchFiles = useQuickBooksFiles();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const download = async (year: number) => {
    if (pending) return;
    setPending(true);
    setError(null);
    setStatus(`Preparing the files for QuickBooks, ${year}…`);
    try {
      const { fileName, blob } = await fetchFiles({ from: `${year}-01-01`, to: `${year}-12-31` });
      const name = fileName ?? `${year}-quickbooks.zip`;
      downloadBlob(name, blob);
      setStatus(`Downloaded ${name}`);
    } catch (e) {
      setError(`Could not download the files: ${e instanceof Error ? e.message : String(e)}`);
      setStatus("The files for QuickBooks could not be downloaded.");
    } finally {
      setPending(false);
    }
  };
  return { pending, status, error, download };
}

/**
 * Files for QuickBooks (For your accountant): the tax year's categorized transactions as a zip of files the
 * accountant brings into QuickBooks Online or Desktop. `today` pins the default year (tests).
 */
export function QuickBooksFiles({ today }: { today?: IsoDate }) {
  const { year, setYear, years } = useTaxYear(today);
  const { pending, status, error, download } = useQuickBooksDownload();
  return (
    <div className="mb-accountant__quickbooks">
      <p className="mb-accountant__text">
        Your categorized transactions for the year, as files your accountant can bring into QuickBooks. For QuickBooks
        Online and QuickBooks Desktop.
      </p>
      <TaxYearPicker years={years} value={year} onChange={setYear} />
      <Button variant="primary" aria-disabled={pending || undefined} onClick={() => download(year)}>
        Download files for QuickBooks
      </Button>
      <p className="mb-accountant__text">
        Send the whole file to your accountant. The note inside says how to bring it in.
      </p>
      <span role="status" aria-live="polite" aria-label="Files for QuickBooks download">
        {status}
      </span>
      <ErrorAlert message={error} />
    </div>
  );
}
