import { type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import { downloadBlob } from "../screens/reports/csv";
import type { Sheet } from "./sheet";
import { AmountTooLargeError, sheetToXlsx } from "./xlsx";

export interface XlsxExport {
  fileName: string;
  sheets: Sheet[];
}

export interface ExportXlsxButtonProps {
  /** Names the export's status line for assistive tech, e.g. `Transactions export`. */
  label: string;
  /** What to save (it may fetch first); null while there is nothing to export (the button is disabled). */
  build: (() => XlsxExport | Promise<XlsxExport>) | null;
  /** Id of a note that says what the export holds (e.g. which page of lines). */
  describedBy?: string;
}

/** Plain words for a failed export: only a too-large amount gets its own (and its value is never echoed). */
export function failureText(error: unknown): string {
  if (error instanceof AmountTooLargeError) return "Could not export: an amount is too large for a spreadsheet.";
  return `Could not export: ${error instanceof Error ? error.message : "something went wrong."}`;
}

/**
 * "Export XLSX": builds the workbook and saves it. While it works the button is disabled and the status
 * says "Exporting…"; a failure shows as an alert beside it. Focus returns to the button if disabling dropped it.
 */
export function ExportXlsxButton({ label, build, describedBy }: ExportXlsxButtonProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const run = async (make: NonNullable<ExportXlsxButtonProps["build"]>) => {
    setBusy(true);
    setError(null);
    try {
      const { fileName, sheets } = await make();
      downloadBlob(fileName, await sheetToXlsx(sheets));
    } catch (e) {
      setError(failureText(e));
    } finally {
      setBusy(false);
    }
  };
  useRefocusAfter(busy, button);
  return (
    <>
      <Button
        ref={button}
        size="sm"
        disabled={!build || busy}
        aria-describedby={describedBy}
        onClick={() => build && void run(build)}
      >
        Export XLSX
      </Button>
      {/* Always in the tree (a live region must exist before it speaks); out of the layout while idle. */}
      <span className={busy ? "mb-export__status" : "mb-sr-only"} role="status" aria-label={label}>
        {busy ? "Exporting…" : ""}
      </span>
      {error ? (
        <span className="mb-export__error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

/** When `busy` ends, puts focus back on the button if disabling it sent focus to the page body. */
function useRefocusAfter(busy: boolean, button: RefObject<HTMLButtonElement | null>): void {
  const wasBusy = useRef(false);
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      return;
    }
    if (!wasBusy.current) return;
    wasBusy.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) button.current?.focus();
  }, [busy, button]);
}
