import { Link } from "react-router";
import {
  useMercuryConnection,
  useMercurySyncStatus,
  useNeedsYou,
  useSyncMercury,
  useSyncPending,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { MercurySyncStatus } from "../../api/types";
import { syncedWhen } from "../../screens/settings/mercury/syncText";
import { Button } from "../Button";
import { useToast } from "../Toast";

/** The button's words: the categorize step after "Synced", any other part of a run, or ready. */
function syncLabel(running: MercurySyncStatus["running"], pending: boolean): string {
  if (running === "categorize") return "Categorizing…";
  return pending || running === "sync" ? "Syncing…" : "Sync";
}

/** Beside the button: a stopped run (its reasons are in Needs you), else when it last synced. */
function LastSync({ status, now }: { status: MercurySyncStatus; now: Date }) {
  if (status.lastRun?.ok === false) {
    return (
      <Link className="mb-sync__line" to="/">
        Sync stopped. See Needs you
      </Link>
    );
  }
  if (!status.lastOkAt) return null;
  return <span className="mb-sync__line">{`Synced ${syncedWhen(status.lastOkAt, now)}`}</span>;
}

/**
 * The one Sync, its last run and "Needs you · N". A run started anywhere (here, Home, a saved token, the schedule) shows
 * as "Syncing…" or "Categorizing…", and the button then waits (`aria-disabled`, a press does nothing).
 */
function ConnectedSync({ now }: { now: Date }) {
  const sync = useSyncMercury();
  const pending = useSyncPending();
  const status = useMercurySyncStatus(true, pending).data;
  const count = useNeedsYou().data?.count ?? 0;
  const toast = useToast();
  const running = status?.running ?? null;
  const busy = pending || running !== null;
  const press = () => {
    if (busy) return;
    sync.mutate(undefined, { onError: (e) => toast.show(`Could not sync: ${e.message}`, { tone: "error" }) });
  };
  return (
    <div className="mb-sync">
      <Button size="sm" aria-disabled={busy || undefined} onClick={press}>
        {syncLabel(running, pending)}
      </Button>
      {status ? <LastSync status={status} now={now} /> : null}
      {count > 0 ? (
        <Link className="mb-sync__needs" to="/">
          {`Needs you · ${count}`}
        </Link>
      ) : null}
    </div>
  );
}

/** The header's Sync, for a connected working business only: nothing for the mirror, a demo, or before a token. */
export function SyncButton({ now = new Date() }: { now?: Date }) {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working);
  if (!working || connection.data?.connected !== true) return null;
  return <ConnectedSync now={now} />;
}
