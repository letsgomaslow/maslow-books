import { useEffect, useRef } from "react";
import { Link } from "react-router";
import {
  isSyncAlreadyRunning,
  useMercuryConnection,
  useMercurySyncStatus,
  useRefreshCompany,
  useSyncMercury,
  useSyncPending,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { MercurySyncStatus } from "../../api/types";
import { syncedWhen } from "../../screens/settings/mercury/syncText";
import { Button } from "../Button";
import { Icon } from "../icons";
import { useToast } from "../Toast";

/** The button's words: the categorize step after "Synced", any other part of a run, or ready. */
function syncLabel(running: MercurySyncStatus["running"], pending: boolean): string {
  if (running === "categorize") return "Categorizing…";
  return pending || running === "sync" ? "Syncing…" : "Sync";
}

/** Beside the button: a stopped run (its reasons are in Needs you), else when it last synced (not when compact). */
function LastSync({ status, now, compact }: { status: MercurySyncStatus; now: Date; compact: boolean }) {
  if (status.lastRun?.ok === false) {
    return (
      <Link className="mb-sync__line" to="/questions">
        Sync stopped. See Needs you
      </Link>
    );
  }
  if (!status.lastOkAt || compact) return null;
  return <span className="mb-sync__line">{`Synced ${syncedWhen(status.lastOkAt, now)}`}</span>;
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
 * The one Sync and its last run. A run started anywhere (here, Home, a saved token, the schedule) shows
 * as "Syncing…" or "Categorizing…", and the button then waits (`aria-disabled`, a press does nothing). A press that
 * finds a run already going joins it (#70): "Syncing…", never an error.
 */
function ConnectedSync({ now, compact }: { now: Date; compact: boolean }) {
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
      <Button size="sm" icon={<Icon name="sync" />} aria-disabled={busy || undefined} onClick={press}>
        {/* Icon only on a phone (spec §5.2); the words stay the button's name. */}
        <span className={compact ? "mb-sr-only" : undefined}>{syncLabel(running, pending)}</span>
      </Button>
      {status ? <LastSync status={status} now={now} compact={compact} /> : null}
    </div>
  );
}

/**
 * The header's Sync, for a connected working business only: nothing for a business without a token (file uploads
 * only), the mirror or a demo. `compact` (a phone): the icon alone, without when it last synced.
 */
export function SyncButton({ now = new Date(), compact = false }: { now?: Date; compact?: boolean }) {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working);
  if (!working || connection.data?.connected !== true) return null;
  return <ConnectedSync now={now} compact={compact} />;
}
