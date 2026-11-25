import { useId } from "react";
import { useMercuryConnection, type useSyncInvoices } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { InvoiceSyncResult } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { SKIP_TEXT, syncCountsText } from "./invoiceText";

/** Whether this business can sync invoices: a working (non-demo) business with a saved Mercury token. */
export function useCanSyncInvoices(): boolean {
  const { company, readOnly } = useCompany();
  const eligible = company?.kind === "working" && !company.isDemo && !readOnly;
  const connection = useMercuryConnection(eligible);
  return eligible && connection.data?.connected === true;
}

/** "Sync invoices from Mercury": reads Mercury Invoicing only when pressed. */
export function SyncInvoicesButton({ sync }: { sync: ReturnType<typeof useSyncInvoices> }) {
  return (
    <Button disabled={sync.isPending} onClick={() => sync.mutate(undefined)}>
      {sync.isPending ? "Syncing invoices…" : "Sync invoices from Mercury"}
    </Button>
  );
}

/** What the last press of the button did: the counts and the invoices left out, or why Mercury said no. */
export function SyncInvoicesResult({ sync }: { sync: ReturnType<typeof useSyncInvoices> }) {
  if (sync.error) return <ErrorAlert message={`Could not sync invoices: ${sync.error.message}`} />;
  if (!sync.data) return null;
  return (
    <div role="status" aria-label="What the invoice sync did" className="mb-invoices__sync">
      <SyncOutcome result={sync.data} />
    </div>
  );
}

function SyncOutcome({ result }: { result: InvoiceSyncResult }) {
  const skippedId = useId();
  if (result.status === "unavailable") return <p>{result.message}</p>;
  if (result.status === "notConnected") return <p>No Mercury token is saved for this business.</p>;
  const { skipped } = result.invoices;
  return (
    <>
      <p>{syncCountsText(result)}</p>
      {skipped.length > 0 ? (
        <>
          <p id={skippedId}>Left out of the sync (nothing changed for these)</p>
          <ul aria-labelledby={skippedId}>
            {skipped.map((s) => (
              <li key={`${s.invoiceNumber}-${s.reason}`}>{`${s.invoiceNumber}: ${SKIP_TEXT[s.reason]}`}</li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}
