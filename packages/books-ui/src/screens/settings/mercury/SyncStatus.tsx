import { useId, useState } from "react";
import { useMercurySyncStatus, useSyncMercury } from "../../../api/hooks";
import type { MercurySyncResult, MercurySyncStatus } from "../../../api/types";
import { Button } from "../../../components/Button";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { newTransactions, syncedWhen, syncStatusText } from "./syncText";

function Headline({ status, now }: { status: MercurySyncStatus; now: Date }) {
  const { lastRun, lastOkAt } = status;
  if (!lastRun) return <p>Not synced yet</p>;
  if (lastRun.ok === null && lastRun.finishedAt === null) return <p>Syncing…</p>;
  const last = lastOkAt ? `Last synced ${syncedWhen(lastOkAt, now)} · ${newTransactions(status.accounts)}` : null;
  return (
    <>
      {last ? <p>{last}</p> : null}
      {lastRun.ok === false ? (
        <p className="mb-report__error">{`The last sync stopped: ${lastRun.message ?? ""}`}</p>
      ) : null}
    </>
  );
}

/** What "Sync now" just did, in one line. */
function resultText(r: MercurySyncResult): string {
  if (!r.ok) return `The sync stopped: ${r.message ?? ""}`;
  const done = `Synced: ${newTransactions(r.accounts)}`;
  return r.message ? `${done}. ${r.message}` : done;
}

/**
 * Settings → Mercury connection → Daily sync: the last sync, each account's status as text, the last error in words,
 * and Sync now.
 */
export function SyncStatus({ now = new Date() }: { now?: Date }) {
  const id = useId();
  const status = useMercurySyncStatus();
  const sync = useSyncMercury();
  const [result, setResult] = useState<MercurySyncResult | null>(null);
  const s = status.data;
  const run = async () => {
    setResult(await sync.mutateAsync(undefined).catch(() => null));
  };
  return (
    <section className="mb-mercury__sync" aria-labelledby={id}>
      <h3 id={id} className="mb-section-title">
        Daily sync
      </h3>
      {s ? <Headline status={s} now={now} /> : <p className="mb-report__loading">Loading the sync status…</p>}
      {s && s.accounts.length > 0 ? (
        <ul className="mb-mercury__sync-accounts">
          {s.accounts.map((a) => (
            <li key={a.mercuryAccountId}>{`${a.name}: ${syncStatusText(a.status)}`}</li>
          ))}
        </ul>
      ) : null}
      {s && s.pendingReviewBatches > 0 ? (
        <p>{`${s.pendingReviewBatches} synced ${s.pendingReviewBatches === 1 ? "batch needs" : "batches need"} your review`}</p>
      ) : null}
      {result ? <p role="status">{resultText(result)}</p> : null}
      <ErrorAlert message={sync.error ? `Sync now: ${sync.error.message}` : null} />
      <div className="mb-settings__actions">
        <Button disabled={sync.isPending} onClick={() => void run()}>
          {sync.isPending ? "Syncing…" : "Sync now"}
        </Button>
      </div>
    </section>
  );
}
