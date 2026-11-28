import { useId } from "react";
import { Link } from "react-router";
import { useMercurySyncStatus } from "../../../api/hooks";
import type { MercuryReviewBatch, MercurySyncStatus } from "../../../api/types";
import { useHashTarget } from "../../../components/useHashTarget";
import { plainStoredError } from "../../../format/plainError";
import { newTransactions, syncedWhen, syncStatusText } from "./syncText";

/** A stored sync error in plain words: through its code when one was saved, so an old sentence isn't shown (spec §5.3). */
function stoppedBecause(run: { message: string | null; errorCode?: string | null }): string {
  return plainStoredError(run.errorCode ?? null, run.message ?? "").message;
}

function Headline({ status, now }: { status: MercurySyncStatus; now: Date }) {
  const { lastRun, lastOkAt } = status;
  if (!lastRun) return <p>Not synced yet</p>;
  if (lastRun.ok === null && lastRun.finishedAt === null) return <p>Syncing…</p>;
  const last = lastOkAt ? `Last synced ${syncedWhen(lastOkAt, now)} · ${newTransactions(status.accounts)}` : null;
  return (
    <>
      {last ? <p>{last}</p> : null}
      {lastRun.ok === false ? (
        <p className="mb-report__error">{`The last sync stopped: ${stoppedBecause(lastRun)}`}</p>
      ) : null}
    </>
  );
}

const transactions = (n: number) => `${n} ${n === 1 ? "transaction" : "transactions"}`;

/**
 * "Waiting for your OK": a link to each staged sync batch's review screen. Home links here (`#mercury-review`) when
 * several batches wait.
 */
function ReviewBatches({ batches }: { batches: MercuryReviewBatch[] }) {
  const headingId = useId();
  useHashTarget("mercury-review", batches.length > 0);
  if (batches.length === 0) return null;
  return (
    <div id="mercury-review">
      <h4 id={headingId} className="mb-section-title" tabIndex={-1}>
        Waiting for your OK
      </h4>
      <p>
        New accounts are added on their own once their first monthly statement matches. Until then you can check and add
        these yourself.
      </p>
      <ul aria-labelledby={headingId}>
        {batches.map((b) => (
          <li key={b.batchId}>
            <Link to={`/import/${encodeURIComponent(b.batchId)}`}>
              {`Review ${transactions(b.rows)} from ${b.accountName}`}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Settings → Mercury connection → Daily sync: the last sync, each account's status as text and the last error in
 * words. The header's Sync is the one way to sync now.
 */
export function SyncStatus({ now = new Date() }: { now?: Date }) {
  const id = useId();
  const status = useMercurySyncStatus();
  const s = status.data;
  return (
    <section className="mb-mercury__sync" aria-labelledby={id}>
      <h3 id={id} className="mb-section-title">
        Daily sync
      </h3>
      <p className="mb-settings__text">Syncs every day while Maslow Books is open.</p>
      {s ? <Headline status={s} now={now} /> : <p className="mb-report__loading">Loading the sync status…</p>}
      {s && s.accounts.length > 0 ? (
        <ul className="mb-mercury__sync-accounts">
          {s.accounts.map((a) => (
            <li key={a.mercuryAccountId}>{`${a.name}: ${syncStatusText(a)}`}</li>
          ))}
        </ul>
      ) : null}
      {s ? <ReviewBatches batches={s.reviewBatches} /> : null}
    </section>
  );
}
