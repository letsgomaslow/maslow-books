import { type ReactNode, useId, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  useAcknowledgeImportSkips,
  useDiscardImport,
  useImportCsvPreview,
  useImportReview,
  useLedgers,
  usePostImport,
  useSourceAccounts,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { BatchReview, ImportBlocker, ImportPostResult } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { withoutLedgers } from "../../components/LedgerPicker";
import { PageHeader } from "../../components/shell/PageHeader";
import { useToast } from "../../components/Toast";
import { formatDate, todayIso } from "../../format/date";
import { AiOfferAction } from "./AiOfferAction";
import { DecisionsPanel } from "./DecisionsPanel";
import { GroupsPanel } from "./GroupsPanel";
import { HeldRows } from "./HeldRows";
import { MappingStep } from "./MappingStep";
import { RowsTable } from "./RowsTable";
import { TieOutPanel } from "./TieOutPanel";

const BLOCKER_TEXT: Record<ImportBlocker, string> = {
  PARSE_FAILED: "The file hasn't been read yet.",
  NEEDS_BALANCES: "Enter the statement's beginning and ending balances.",
  NOT_TIED_OUT: "The statement doesn't tie out yet.",
  UNDECIDED_ROWS: "Choose Post anyway or Skip for each possible duplicate.",
  TRANSFER_TAKEN: "Another import has taken a transfer's other side: review the transfers.",
  UNACKNOWLEDGED_SKIPS: "Acknowledge the skipped lines.",
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Panel(props: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="mb-import__panel" aria-labelledby={id}>
      <h2 id={id} className="mb-section-title">
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

/** Why the file couldn't be read (a scan says so, ruling D-4), and "Read with <provider>" or the Settings hint. */
function ReadProblem({ review, editable }: { review: BatchReview; editable: boolean }) {
  const { parse } = review;
  if (parse.ok || parse.reason === "needsMapping") return null;
  const why =
    parse.reason === "imageOnly"
      ? "This PDF looks like a scan: it has no text this computer can read."
      : parse.reason === "unrecognized"
        ? `This computer couldn't find the transactions in this PDF. ${parse.message}`
        : parse.message;
  return (
    <Panel title="Can't read it">
      <p>{why}</p>
      {editable ? <AiOfferAction review={review} /> : null}
    </Panel>
  );
}

/** Skipped lines that may be transactions (ruling D-2): listed, and acknowledged with one click. */
function SkippedLines({ review, editable }: { review: BatchReview; editable: boolean }) {
  const ack = useAcknowledgeImportSkips();
  const { items, acknowledgedAt } = review.acknowledge;
  if (items.length === 0) return null;
  return (
    <Panel title="Skipped lines">
      <p className="mb-muted">
        These lines weren't read as transactions. Check that none is a missing transaction (add it as a row if one is).
      </p>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      {acknowledgedAt ? (
        <p>Acknowledged</p>
      ) : editable ? (
        <Button size="sm" onClick={() => ack.mutate({ batchId: review.batch.id })} disabled={ack.isPending}>
          Acknowledge
        </Button>
      ) : null}
      <ErrorAlert message={ack.error ? `Could not acknowledge: ${ack.error.message}` : null} />
    </Panel>
  );
}

/** "Posted 42 · skipped 3 duplicates · 2 transfers matched · 1 earlier payment moved to …". */
export function postSummary(r: ImportPostResult): string {
  const parts = [`Posted ${r.posted}`];
  if (r.skipped > 0) parts.push(`skipped ${plural(r.skipped, "duplicate")}`);
  if (r.transfersMatched > 0) parts.push(`${plural(r.transfersMatched, "transfer")} matched`);
  if (r.entriesRepointed > 0) {
    parts.push(`${plural(r.entriesRepointed, "earlier payment")} moved to Credit Card Payments in Transit`);
  }
  if (r.held > 0) parts.push(`${r.held} held`);
  return parts.join(" · ");
}

function PostedSummary({ result, batchId }: { result: ImportPostResult; batchId: string }) {
  return (
    <div className="mb-import__panel" role="status">
      <p>
        <strong>{postSummary(result)}</strong>
      </p>
      {result.warnings.map((w) => (
        <p key={w} className="mb-report__warning">
          {w}
        </p>
      ))}
      <p>
        <Link to={`/transactions?batch=${encodeURIComponent(batchId)}`}>View these transactions</Link>
      </p>
      {result.needsCorrection.length > 0 ? (
        <>
          <p>{`Post correcting entries (${result.needsCorrection.length})`}</p>
          <ul>
            {result.needsCorrection.map((n, i) => (
              <li key={n.entryId}>
                <Link to={n.link}>Correct earlier entry {i + 1}</Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/** Counts, "Post N transactions" (disabled with the reason while it can't post) and Discard. */
function Footer({ review, onPosted }: { review: BatchReview; onPosted: (r: ImportPostResult) => void }) {
  const post = usePostImport();
  const [discarding, setDiscarding] = useState(false);
  const reasonId = useId();
  const { counts } = review;
  const why = review.blockers.map((b) => BLOCKER_TEXT[b]).join(" ");
  // The promise, not a per-call `onSuccess`: posting refetches the review, which unmounts this footer first.
  const run = () => post.mutateAsync({ batchId: review.batch.id }).then(onPosted, () => {});
  return (
    <footer className="mb-import__footer">
      <p className="mb-muted">
        {`${plural(counts.toPost, "row")} to post · ${counts.duplicates} duplicates · ${counts.probable} possible duplicates · ${counts.held} held`}
      </p>
      {review.canPost ? null : <p id={reasonId} className="mb-report__warning">{`Can't post yet: ${why}`}</p>}
      <ErrorAlert message={post.error ? `Could not post: ${post.error.message}` : null} />
      <div className="mb-settings__actions">
        <Button onClick={() => setDiscarding(true)}>Discard</Button>
        <Button
          variant="primary"
          disabled={!review.canPost || post.isPending}
          aria-describedby={review.canPost ? undefined : reasonId}
          onClick={run}
        >
          {`Post ${plural(counts.toPost, "transaction")}`}
        </Button>
      </div>
      <DiscardDialog open={discarding} review={review} onClose={() => setDiscarding(false)} />
    </footer>
  );
}

/**
 * What Discard does, in words (final review C I2): a Mercury sync batch's transactions come back on the next sync, and
 * a correction already posted for a held row stays in the books.
 */
function discardText(review: BatchReview): string {
  const sync = review.batch.format === "mercuryApi";
  if (review.rows.some((r) => r.correctionEntryId !== null)) {
    // The corrected held row stays out of the sync (N1); the batch's other transactions come back.
    const again = sync
      ? "The other Mercury transactions come back on the next sync."
      : "You can upload the file again later.";
    return `The rest of it never reaches the books, but the correction you posted for a held row stays in the books. ${again}`;
  }
  const again = sync
    ? "These Mercury transactions come back on the next sync."
    : "You can upload the file again later.";
  return `Nothing from it reaches the books. ${again}`;
}

function DiscardDialog(props: { open: boolean; review: BatchReview; onClose: () => void }) {
  const discard = useDiscardImport();
  const navigate = useNavigate();
  // As for Post: the refetched (discarded) review unmounts this dialog before a per-call `onSuccess` would run.
  const run = () =>
    discard.mutateAsync({ batchId: props.review.batch.id }).then(
      () => navigate(backTo(props.review.batch)),
      () => {},
    );
  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title="Discard this import?"
      description={discardText(props.review)}
      size="sm"
      footer={
        <>
          <Button onClick={props.onClose}>Keep it</Button>
          <Button variant="primary" onClick={run} disabled={discard.isPending}>
            Discard import
          </Button>
        </>
      }
    >
      <ErrorAlert message={discard.error ? `Could not discard: ${discard.error.message}` : null} />
    </Dialog>
  );
}

function ReviewBody({ review, onPosted }: { review: BatchReview; onPosted: (r: ImportPostResult) => void }) {
  const { readOnly } = useCompany();
  const ledgers = useLedgers();
  const accounts = useSourceAccounts();
  const editable = !readOnly && review.batch.status === "staged";
  // Rows never book back onto the statement's own account (final review A I3).
  const own = accounts.data?.find((a) => a.id === review.batch.sourceAccountId)?.ledgerId ?? null;
  const nodes = withoutLedgers(ledgers.data ?? [], [own]);
  return (
    <>
      <TieOutPanel review={review} editable={editable} />
      <ReadProblem review={review} editable={editable} />
      {review.aiAttempt ? <p role="status" className="mb-report__note">{`Note: ${review.aiAttempt.message}`}</p> : null}
      {review.warnings
        .filter((w) => !review.acknowledge.items.includes(w))
        .map((w) => (
          <p key={w} className="mb-report__warning">
            {w}
          </p>
        ))}
      <SkippedLines review={review} editable={editable} />
      <DecisionsPanel review={review} editable={editable} />
      <GroupsPanel review={review} ledgers={nodes} editable={editable} />
      <RowsTable review={review} ledgers={nodes} editable={editable} />
      <HeldRows review={review} ledgers={nodes} editable={editable} />
      {editable ? <Footer review={review} onPosted={onPosted} /> : null}
    </>
  );
}

/** "Change columns" for a staged CSV: the file's first rows (read again) and the mapping in use. */
function Remap({ batchId, onDone }: { batchId: string; onDone: () => void }) {
  const preview = useImportCsvPreview(batchId);
  if (preview.error) return <ErrorAlert message={`Could not read the file's columns: ${preview.error.message}`} />;
  if (!preview.data) return <p className="mb-report__loading">Reading the file…</p>;
  return <MappingStep batchId={batchId} preview={preview.data} onDone={onDone} onCancel={onDone} />;
}

const STATUS_TEXT = { staged: "In review", posted: "Posted", discarded: "Discarded", undone: "Undone" } as const;

/** Where Post and Discard return to: a Mercury sync batch's list in Settings; a file import's chooser. */
const MERCURY_REVIEW = "/settings#mercury-review";
const backTo = (batch: BatchReview["batch"]): string => (batch.format === "mercuryApi" ? MERCURY_REVIEW : "/import");

const statusOf = (batch: BatchReview["batch"]): string =>
  batch.status === "staged" && batch.format === "mercuryApi" ? "Waiting for your OK" : STATUS_TEXT[batch.status];

/** The same file (same SHA-256) was uploaded before: "You uploaded this file on Mar 3, 2026", on the local calendar. */
function SameFileNote({ earlier }: { earlier: { id: string; createdAt: string } }) {
  const day = formatDate(todayIso(new Date(earlier.createdAt)), "long");
  return (
    <p className="mb-report__warning">
      {`You uploaded this file on ${day}. `}
      <Link to={`/import/${encodeURIComponent(earlier.id)}`}>Open that import</Link>
    </p>
  );
}

/** `/import/:batchId`: the statement review, top to bottom, ending with Post. */
export function ReviewScreen() {
  const { batchId = "" } = useParams();
  // Keyed by batch: another batch's review never inherits this one's post summary or "Change columns" state.
  return <Review key={batchId} batchId={batchId} />;
}

function Review({ batchId }: { batchId: string }) {
  const { readOnly } = useCompany();
  const navigate = useNavigate();
  const toast = useToast();
  const review = useImportReview(batchId);
  const [remapping, setRemapping] = useState(false);
  const [posted, setPosted] = useState<ImportPostResult | null>(null);
  const r = review.data;
  const needsMapping = r && !r.parse.ok && r.parse.reason === "needsMapping";
  const canRemap = r && !readOnly && r.batch.status === "staged" && r.batch.format === "csv" && !needsMapping;
  const sync = r?.batch.format === "mercuryApi";
  const meta = r && !sync ? (r.batch.fileName ?? "Mercury sync") : null;
  const title = r && sync ? `Mercury sync for ${r.batch.sourceAccountName}: check and post` : "Review import";
  // A Mercury batch goes back to its Settings list. One with more to show (a correction to post, a warning, a held
  // row's explanation) stays on the page.
  const onPosted = (result: ImportPostResult) => {
    const clean = result.needsCorrection.length === 0 && result.warnings.length === 0 && result.held === 0;
    if (r && sync && clean) {
      toast.show(postSummary(result), { tone: "success" });
      navigate(MERCURY_REVIEW);
    } else setPosted(result);
  };
  let body: ReactNode;
  if (review.error) body = <ErrorAlert message={`Could not load the import: ${review.error.message}`} />;
  else if (!r) body = <p className="mb-report__loading">Loading the import…</p>;
  else if (needsMapping && r.csv && !readOnly)
    body = <MappingStep batchId={batchId} preview={r.csv} onDone={() => {}} />;
  else if (remapping) body = <Remap batchId={batchId} onDone={() => setRemapping(false)} />;
  else body = <ReviewBody review={r} onPosted={onPosted} />;
  return (
    <div className="mb-report mb-import">
      <PageHeader
        title={title}
        meta={meta}
        actions={canRemap && !remapping ? <Button onClick={() => setRemapping(true)}>Change columns</Button> : null}
      />
      {r ? <p className="mb-muted">{`${r.batch.sourceAccountName} · ${statusOf(r.batch)}`}</p> : null}
      {r?.batch.sameFileBatch ? <SameFileNote earlier={r.batch.sameFileBatch} /> : null}
      {posted ? <PostedSummary result={posted} batchId={batchId} /> : null}
      {body}
    </div>
  );
}
