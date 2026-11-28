import { useId } from "react";
import { useMercuryConnection, useMercurySyncStatus, type useSyncInvoices } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { InvoiceSyncResult, MercurySyncStatus } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { type LoadFailure, LoadFailureAlert, useLoadFailure } from "../../components/LoadFailure";
import { syncedWhen } from "../settings/mercury/syncText";
import { SKIP_TEXT, skippedMessage, syncCountsText } from "./invoiceText";

type Sync = ReturnType<typeof useSyncInvoices>;
type SyncSkipped = Extract<InvoiceSyncResult, { status: "ok" }>["invoices"]["skipped"];

/**
 * Whether this business can sync invoices: a working (non-demo, writable) business with a saved Mercury token. A
 * failed connection check is a load failure to show (with Try again), never a silently missing button.
 */
export function useInvoiceSyncAccess(): { canSync: boolean; failure: LoadFailure | null } {
  const { company, readOnly } = useCompany();
  const eligible = company?.kind === "working" && !company.isDemo && !readOnly;
  const connection = useMercuryConnection(eligible);
  const failure = useLoadFailure([connection]);
  return { canSync: eligible && connection.data?.connected === true, failure: eligible ? failure : null };
}

/** "Sync invoices from Mercury": reads Mercury Invoicing only when pressed. */
export function SyncInvoicesButton({ sync }: { sync: Sync }) {
  return (
    <Button disabled={sync.isPending} onClick={() => sync.mutate(undefined)}>
      {sync.isPending ? "Syncing invoices…" : "Sync invoices from Mercury"}
    </Button>
  );
}

/**
 * What the invoice sync did: the last press of the button, else the latest daily run (so invoices it left out stay
 * visible after a reload). Each shows the counts and the invoices left out, or why Mercury said no.
 */
export function SyncInvoicesResult({ sync, access }: { sync: Sync; access: ReturnType<typeof useInvoiceSyncAccess> }) {
  const status = useMercurySyncStatus(access.canSync);
  const statusFailure = useLoadFailure([status]);
  if (access.failure)
    return <LoadFailureAlert what="Could not check the Mercury connection" failure={access.failure} />;
  if (sync.error) return <ErrorAlert message={`Could not sync invoices: ${sync.error.message}`} />;
  if (sync.data) {
    return (
      <div role="status" aria-label="What the invoice sync did" className="mb-invoices__sync">
        <SyncOutcome result={sync.data} />
      </div>
    );
  }
  if (!access.canSync) return null;
  if (statusFailure) return <LoadFailureAlert what="Could not load the last daily sync" failure={statusFailure} />;
  return <DailyOutcome last={status.data?.lastInvoiceSync ?? null} />;
}

/** The latest daily run's invoice sync, labelled with when it ran. */
function DailyOutcome({ last }: { last: MercurySyncStatus["lastInvoiceSync"] }) {
  const id = useId();
  if (!last) return null;
  return (
    <section aria-labelledby={id} className="mb-invoices__sync">
      <p id={id}>{`Last daily sync, ${syncedWhen(last.at, new Date())}:`}</p>
      {last.outcome.status === "error" ? (
        <p>The invoice sync didn't finish in that run, and it changed nothing.</p>
      ) : (
        <SyncOutcome result={last.outcome} />
      )}
    </section>
  );
}

function SyncOutcome({ result }: { result: InvoiceSyncResult }) {
  if (result.status === "unavailable") return <p>{result.message}</p>;
  if (result.status === "notConnected") return <p>No Mercury token is saved for this business.</p>;
  return (
    <>
      <p>{syncCountsText(result)}</p>
      <SkippedInvoices skipped={result.invoices.skipped} />
    </>
  );
}

/** What the sync couldn't add, in one sentence with "Open invoices", and which invoices (each with its reason if they differ). */
function SkippedInvoices({ skipped }: { skipped: SyncSkipped }) {
  if (skipped.length === 0) return null;
  const sameReason = new Set(skipped.map((s) => s.reason)).size === 1;
  return (
    <>
      <ErrorAlert message={skippedMessage(skipped)} fix={{ label: "Open invoices", to: "/invoices" }} />
      <ul aria-label="Not added (nothing changed for these)">
        {skipped.map((s) => (
          <li key={`${s.invoiceNumber}-${s.reason}`}>
            {sameReason ? s.invoiceNumber : `${s.invoiceNumber}: ${SKIP_TEXT[s.reason]}`}
          </li>
        ))}
      </ul>
    </>
  );
}
