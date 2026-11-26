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
  "Tax ID numbers in the files Maslow Books writes show only the last 4 digits. Receipts are copied exactly as you " +
  "uploaded them: check them for full card, account or tax ID numbers before you send this file.";

export interface PackageDialogProps {
  taxYear: number;
  /** Whether the year's checklist is all done; the dialog says so beside the download. */
  ready: boolean;
  /** How many checklist items are still to do. */
  toDo: number;
  onClose: () => void;
  /** Called with the saved file's name once the download is handed to the browser. */
  onDownloaded: (fileName: string) => void;
  /** The status line outside the dialog (an `aria-live` region) reads this while the package is prepared. */
  onStatus: (status: string) => void;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One radio with its label; neither of a pair starts chosen. */
function RadioChoice({
  name,
  label,
  checked,
  onPick,
}: {
  name: string;
  label: string;
  checked: boolean;
  onPick: () => void;
}) {
  const id = useId();
  return (
    <div>
      <input id={id} type="radio" name={name} checked={checked} onChange={onPick} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** Asks for the year's CPA package and whether to include receipts (never assumed), then saves it. */
export function PackageDialog({ taxYear, ready, toDo, onClose, onDownloaded, onStatus }: PackageDialogProps) {
  const fetchPackage = useCpaPackage();
  const name = useId();
  const [includeReceipts, setIncludeReceipts] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    if (includeReceipts === null || pending) return;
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
      <Button variant="primary" aria-disabled={includeReceipts === null || pending || undefined} onClick={download}>
        {pending ? "Preparing…" : "Download"}
      </Button>
    </>
  );
  return (
    <Dialog open onClose={onClose} size="sm" title={`CPA package for ${taxYear}`} footer={footer}>
      <p>
        {ready
          ? "Ready for your CPA"
          : `Not ready: ${plural(toDo, "check")} still to do. The README inside says so too.`}
      </p>
      <fieldset className="mb-settings__check" disabled={pending}>
        <legend>Include receipts?</legend>
        <RadioChoice
          name={name}
          label="Leave receipts out"
          checked={includeReceipts === false}
          onPick={() => setIncludeReceipts(false)}
        />
        <RadioChoice
          name={name}
          label="Include receipts"
          checked={includeReceipts === true}
          onPick={() => setIncludeReceipts(true)}
        />
      </fieldset>
      <div className="mb-tax-note" role="note">
        <p>{MASKED_TAX_IDS_NOTE}</p>
      </div>
      <ErrorAlert message={error} />
    </Dialog>
  );
}

/**
 * The package's trigger, its dialog and the download status (an `aria-live` region that stays after the dialog
 * closes). `ready` false labels it "Download anyway (not ready)"; true makes it the primary action.
 */
export function PackageButton({ taxYear, ready, toDo }: { taxYear: number; ready: boolean; toDo: number }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const label = ready ? "Download CPA package" : "Download anyway (not ready)";
  return (
    <>
      <Button size="sm" variant={ready ? "primary" : "secondary"} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <span className="mb-tax__status" role="status" aria-live="polite" aria-label="CPA package download">
        {status}
      </span>
      {open ? (
        <PackageDialog
          taxYear={taxYear}
          ready={ready}
          toDo={toDo}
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
