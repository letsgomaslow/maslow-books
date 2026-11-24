import { useId, useState } from "react";
import { useCpaPackage } from "../../api/hooks";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { downloadBlob } from "../reports/csv";

/**
 * The dialog's fixed line: there is no option to include tax IDs (owner decision O2). Masking covers the files Maslow
 * Books writes; receipts are the owner's uploads, copied as they are.
 */
export const MASKED_TAX_IDS_NOTE =
  "The files Maslow Books writes show tax ID numbers masked (last 4 digits). Receipts are copied as uploaded and " +
  "are not masked: a W-9 or payment confirmation may show a full number, so review them before sharing, or leave " +
  "them out. Your tax professional will ask you for the full numbers directly.";

export interface PackageDialogProps {
  taxYear: number;
  onClose: () => void;
  /** Called with the saved file's name once the download is handed to the browser. */
  onDownloaded: (fileName: string) => void;
  /** The status line outside the dialog (an `aria-live` region) reads this while the package is prepared. */
  onStatus: (status: string) => void;
}

/** Asks for the year's CPA package (receipts optional, on by default) and saves it. */
export function PackageDialog({ taxYear, onClose, onDownloaded, onStatus }: PackageDialogProps) {
  const fetchPackage = useCpaPackage();
  const checkboxId = useId();
  const [includeReceipts, setIncludeReceipts] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setPending(true);
    setError(null);
    onStatus(`Preparing the CPA package for ${taxYear}…`);
    try {
      const { fileName, blob } = await fetchPackage({ year: taxYear, includeReceipts });
      const name = fileName ?? `cpa-package-${taxYear}.zip`;
      downloadBlob(name, blob);
      onDownloaded(name);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(`Could not download the package: ${message}`);
      onStatus("The CPA package could not be downloaded.");
      setPending(false);
    }
  };
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={pending} onClick={download}>
        {pending ? "Preparing…" : "Download"}
      </Button>
    </>
  );
  return (
    <Dialog open onClose={onClose} size="sm" title={`CPA package for ${taxYear}`} footer={footer}>
      <div className="mb-settings__check">
        <input
          id={checkboxId}
          type="checkbox"
          checked={includeReceipts}
          disabled={pending}
          onChange={(e) => setIncludeReceipts(e.target.checked)}
        />
        <label htmlFor={checkboxId}>Include receipts</label>
      </div>
      <div className="mb-tax-note" role="note">
        <p>{MASKED_TAX_IDS_NOTE}</p>
      </div>
      <ErrorAlert message={error} />
    </Dialog>
  );
}

/**
 * The package's trigger, its dialog and the download status (an `aria-live` region that stays after the dialog
 * closes). `ready` false labels it "Download anyway (not ready)"; true makes it the primary action; null (unknown,
 * as on Tax summary) is a plain "Download CPA package".
 */
export function PackageButton({ taxYear, ready }: { taxYear: number; ready: boolean | null }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const label = ready === false ? "Download anyway (not ready)" : "Download CPA package";
  return (
    <>
      <Button size="sm" variant={ready === true ? "primary" : "secondary"} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <span className="mb-tax__status" role="status" aria-live="polite" aria-label="CPA package download">
        {status}
      </span>
      {open ? (
        <PackageDialog
          taxYear={taxYear}
          onClose={() => setOpen(false)}
          onStatus={setStatus}
          onDownloaded={(name) => {
            setStatus(`Downloaded ${name}.`);
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
