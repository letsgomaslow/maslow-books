import { type ReactNode, useId, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  useAcknowledgeImportSkips,
  useImportCsvPreview,
  useImportReview,
  useLedgers,
  usePostImport,
  useSourceAccounts,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { BatchReview, ImportBlocker, ImportPostResult } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { HelpTerm } from "../../components/HelpTerm";
import { withoutLedgers } from "../../components/LedgerPicker";
import { PageHeader } from "../../components/shell/PageHeader";
import { useToast } from "../../components/Toast";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatDate, todayIso } from "../../format/date";
import { AiOfferAction } from "./AiOfferAction";
import { DecisionsPanel } from "./DecisionsPanel";
import { DiscardFileDialog } from "./DiscardFileDialog";
import { GroupsPanel } from "./GroupsPanel";
import { HeldRows } from "./HeldRows";
import { MappingStep } from "./MappingStep";
import { RowsTable } from "./RowsTable";
import { TieOutPanel } from "./TieOutPanel";

const BLOCKER_TEXT: Record<ImportBlocker, string> = {
  PARSE_FAILED: "The file hasn't been read yet.",
  NEEDS_BALANCES: "Enter the statement's beginning and ending balances.",
  NOT_TIED_OUT: "The file doesn't match your statement yet.",
  UNDECIDED_ROWS: "Choose Add anyway or Skip for each possible duplicate.",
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

/** "Added 42 · skipped 3 duplicates · 2 transfers matched · 1 earlier payment moved to …". */
export function postSummary(r: ImportPostResult): string {
  const parts = [`Added ${r.posted}`];
  if (r.skipped > 0) parts.push(`skipped ${plural(r.skipped, "duplicate")}`);
  if (r.transfersMatched > 0) parts.push(`${plural(r.transfersMatched, "transfer")} matched`);
  if (r.entriesRepointed > 0) {
    parts.push(`${plural(r.entriesRepointed, "earlier payment")} moved to Credit Card Payments in Transit`);
  }
  if (r.held > 0) parts.push(`${r.held} too old to add`);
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
          <p>{`Fix in a later month (${result.needsCorrection.length})`}</p>
          <ul>
            {result.needsCorrection.map((n, i) => (
              <li key={n.entryId}>
                <Link to={n.link}>Fix earlier transaction {i + 1}</Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/** Counts, "Add N transactions" (disabled with the reason while it can't add) and Discard. */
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
        {`${plural(counts.toPost, "row")} to add · ${counts.duplicates} duplicates · ${counts.probable} possible duplicates · ${counts.held} too old to add`}
      </p>
      {review.canPost ? null : <p id={reasonId} className="mb-report__warning">{`Can't add yet: ${why}`}</p>}
      <ErrorAlert message={post.error ? `Could not add: ${post.error.message}` : null} />
      <div className="mb-settings__actions">
        <Button onClick={() => setDiscarding(true)}>Discard</Button>
        <Button
          variant="primary"
          disabled={!review.canPost || post.isPending}
          aria-describedby={review.canPost ? undefined : reasonId}
          onClick={run}
        >
          {`Add ${plural(counts.toPost, "transaction")}`}
        </Button>
      </div>
      {discarding ? <DiscardReview review={review} onClose={() => setDiscarding(false)} /> : null}
    </footer>
  );
}

/**
 * What Discard says beyond the default (final review C I2): a bank sync batch's transactions come back on the next
 * sync, and a fix already added for a row that was too old to add stays in the books. `undefined`: the default sentence.
 */
function discardText(review: BatchReview): string | undefined {
  const sync = review.batch.format === "mercuryApi";
  if (review.rows.some((r) => r.correctionEntryId !== null)) {
    // The corrected held row stays out of the sync (N1); the batch's other transactions come back.
    const again = sync
      ? `The other ${BANK_CONNECTION_NAME} transactions come back on the next sync.`
      : "You can upload the file again later.";
    return `The rest of it never reaches the books, but the fix you added for a row that was too old to add stays in the books. ${again}`;
  }
  return sync
    ? `Nothing from it reaches the books. These ${BANK_CONNECTION_NAME} transactions come back on the next sync.`
    : undefined;
}

function DiscardReview(props: { review: BatchReview; onClose: () => void }) {
  const { batch } = props.review;
  const navigate = useNavigate();
  return (
    <DiscardFileDialog
      batchId={batch.id}
      fileName={batch.fileName ?? `${BANK_CONNECTION_NAME} sync`}
      description={discardText(props.review)}
      onClose={props.onClose}
      onDiscarded={() => navigate(backTo(batch))}
    />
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

const STATUS_TEXT = {
  staged: "Waiting for your OK",
  posted: "Added",
  discarded: "Discarded",
  undone: "Undone",
} as const;

/** Where Post and Discard return to: a Mercury sync batch's list in Settings; a file import's chooser. */
const MERCURY_REVIEW = "/settings#mercury-review";
const backTo = (batch: BatchReview["batch"]): string => (batch.format === "mercuryApi" ? MERCURY_REVIEW : "/import");

const statusOf = (batch: BatchReview["batch"]): string => STATUS_TEXT[batch.status];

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

type AddedEarlier = { state: "no" } | { state: "checking" } | { state: "yes"; on: string };

/**
 * A9: a staged batch of a file whose earlier batch was added. The earlier batch is read for the day it was added; a
 * copy still waiting (or undone) isn't "already added", so that case keeps the ordinary review.
 */
function useAddedEarlier(review: BatchReview | undefined): AddedEarlier {
  const same = review && review.batch.status === "staged" ? review.batch.sameFileBatch : null;
  const earlier = useImportReview(same?.id ?? null);
  if (!same) return { state: "no" };
  if (earlier.isPending) return { state: "checking" };
  const batch = earlier.data?.batch;
  if (batch?.status !== "posted") return { state: "no" };
  return { state: "yes", on: batch.postedAt ?? same.createdAt };
}

/** "Already added on Feb 3, 2026. Nothing new in this file." and no review: the copy this upload made can go. */
function AlreadyAdded(props: { review: BatchReview; earlierId: string; on: string }) {
  const { readOnly } = useCompany();
  const [discarding, setDiscarding] = useState(false);
  const day = formatDate(todayIso(new Date(props.on)), "long");
  return (
    <section className="mb-import__panel" aria-label="Already added">
      <p role="status">
        {`Already added on ${day}. Nothing new in this file. `}
        <Link to={`/import/${encodeURIComponent(props.earlierId)}`}>Open that import</Link>
      </p>
      {readOnly ? null : (
        <div className="mb-settings__actions">
          <Button onClick={() => setDiscarding(true)}>Discard</Button>
        </div>
      )}
      {discarding ? <DiscardReview review={props.review} onClose={() => setDiscarding(false)} /> : null}
    </section>
  );
}

/** `/import/:batchId`: the statement review, top to bottom, ending with Add. */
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
  const meta = r && !sync ? (r.batch.fileName ?? `${BANK_CONNECTION_NAME} sync`) : null;
  const title =
    r && sync ? `${BANK_CONNECTION_NAME} sync for ${r.batch.sourceAccountName}: check and add` : "Review import";
  const added = useAddedEarlier(r);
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
  else if (!r || added.state === "checking") body = <p className="mb-report__loading">Loading the import…</p>;
  else if (added.state === "yes" && r.batch.sameFileBatch)
    body = <AlreadyAdded review={r} earlierId={r.batch.sameFileBatch.id} on={added.on} />;
  else if (needsMapping && r.csv && !readOnly)
    body = (
      <MappingStep
        batchId={batchId}
        preview={r.csv}
        onDone={() => {}}
        discard={{ fileName: r.batch.fileName ?? "this file" }}
      />
    );
  else if (remapping) body = <Remap batchId={batchId} onDone={() => setRemapping(false)} />;
  else body = <ReviewBody review={r} onPosted={onPosted} />;
  return (
    <div className="mb-report mb-import">
      <PageHeader
        title={title}
        meta={meta}
        actions={canRemap && !remapping ? <Button onClick={() => setRemapping(true)}>Change columns</Button> : null}
      />
      {r ? (
        <p className="mb-muted">
          {`${r.batch.sourceAccountName} · ${statusOf(r.batch)}`}
          {r.batch.status === "staged" ? <HelpTerm id="waiting-for-your-ok" /> : null}
        </p>
      ) : null}
      {r?.batch.sameFileBatch && added.state === "no" ? <SameFileNote earlier={r.batch.sameFileBatch} /> : null}
      {posted ? <PostedSummary result={posted} batchId={batchId} /> : null}
      {body}
    </div>
  );
}
