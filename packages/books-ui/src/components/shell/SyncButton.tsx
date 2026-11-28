import { useEffect, useRef } from "react";
import { Link } from "react-router";
import {
  isSyncAlreadyRunning,
  useMercuryConnection,
  useMercurySyncStatus,
  useNeedsYou,
  useRefreshCompany,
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
      <Link className="mb-sync__line" to="/questions">
        Sync stopped. See Needs you
      </Link>
    );
  }
  if (!status.lastOkAt) return null;
  return <span className="mb-sync__line">{`Synced ${syncedWhen(status.lastOkAt, now)}`}</span>;
}

/** "Needs you · N", a link to Questions; nothing when nothing needs the owner. */
function NeedsYouCount() {
  const count = useNeedsYou().data?.count ?? 0;
  if (count === 0) return null;
  return (
    <Link className="mb-sync__needs" to="/questions">
      {`Needs you · ${count}`}
    </Link>
  );
}

/**
 * Review I1: when a run this app didn't wait on ends (the start-up run, the schedule's, or one a press joined), Home
 * and every figure are read again: on `running` going back to none, or on a new latest run. The first status seen is
 * only remembered, and a Sync this app is waiting on refreshes the company itself.
 */
function useRefreshAfterRun(status: MercurySyncStatus | undefined, pending: boolean) {
  const refresh = useRefreshCompany();
  const seen = useRef<{ running: MercurySyncStatus["running"]; runId: string | null } | null>(null);
  const running = status?.running ?? null;
  const runId = status?.lastRun?.id ?? null;
  useEffect(() => {
    if (!status) return;
    const before = seen.current;
    seen.current = { running, runId };
    if (!before || pending) return;
    const ended = before.running !== null && running === null;
    if (ended || (runId !== null && runId !== before.runId)) void refresh();
  }, [status, running, runId, pending, refresh]);
}

/**
 * The one Sync, its last run and "Needs you · N". A run started anywhere (here, Home, a saved token, the schedule) shows
 * as "Syncing…" or "Categorizing…", and the button then waits (`aria-disabled`, a press does nothing). A press that
 * finds a run already going joins it (#70): "Syncing…", never an error.
 */
function ConnectedSync({ now }: { now: Date }) {
  const sync = useSyncMercury();
  const pending = useSyncPending();
  const status = useMercurySyncStatus(true, pending).data;
  useRefreshAfterRun(status, pending);
  const toast = useToast();
  const running = status?.running ?? null;
  const busy = pending || running !== null;
  const press = () => {
    if (busy) return;
    sync.mutate(undefined, {
      onError: (e) => {
        if (!isSyncAlreadyRunning(e)) toast.show(`Could not sync: ${e.message}`, { tone: "error" });
      },
    });
  };
  return (
    <div className="mb-sync">
      <Button size="sm" aria-disabled={busy || undefined} onClick={press}>
        {syncLabel(running, pending)}
      </Button>
      {status ? <LastSync status={status} now={now} /> : null}
      <NeedsYouCount />
    </div>
  );
}

/**
 * The header's Sync, for a connected working business; a working business without a token shows only "Needs you · N"
 * (review M4: the same list, a file-only business too). Nothing for the mirror or a demo.
 */
export function SyncButton({ now = new Date() }: { now?: Date }) {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working);
  if (!working) return null;
  if (connection.data?.connected === true) return <ConnectedSync now={now} />;
  return (
    <div className="mb-sync">
      <NeedsYouCount />
    </div>
  );
}
