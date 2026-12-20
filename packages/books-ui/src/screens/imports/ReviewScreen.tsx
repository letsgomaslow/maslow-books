import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import {
  useAcknowledgeImportSkips,
  useCategorizeWaiting,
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
import { loadState } from "../../components/loadState";
import { PageHeader } from "../../components/shell/PageHeader";
import { useToast } from "../../components/Toast";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatDate, todayIso } from "../../format/date";
import { categorizeOutcomeText } from "../home/needsYouText";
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

/** A bank's QuickBooks file: its acknowledge lines are points to check (the account, corrections), not skipped lines. */
const isBankFile = (review: BatchReview): boolean => review.batch.format === "ofx";

const blockerText = (review: BatchReview, b: ImportBlocker): string =>
  b === "UNACKNOWLEDGED_SKIPS" && isBankFile(review)
    ? "Check the points about this file, then acknowledge them."
    : BLOCKER_TEXT[b];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Messages with a React key each. The same sentence can come twice (two rows on one day held for the same reason), so
 * the key is the text plus how many times it has come so far.
 */
export function keyedTexts(texts: readonly string[]): { key: string; text: string }[] {
  const seen = new Map<string, number>();
  return texts.map((text) => {
    const n = (seen.get(text) ?? 0) + 1;
    seen.set(text, n);
    return { key: `${n}:${text}`, text };
  });
}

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
  // A bank's QuickBooks file: the reader's own plain message says what is wrong; it is never "this PDF".
  const why = isBankFile(review)
    ? parse.message
    : parse.reason === "imageOnly"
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

/**
 * Skipped lines that may be transactions (ruling D-2): listed, and acknowledged with one click. A bank's QuickBooks
 * file lists points to check instead (the account it is for, corrections, other currencies) under "Check this file".
 */
function SkippedLines({ review, editable }: { review: BatchReview; editable: boolean }) {
  const ack = useAcknowledgeImportSkips();
  const { items, acknowledgedAt } = review.acknowledge;
  if (items.length === 0) return null;
  const bankFile = isBankFile(review);
  return (
    <Panel title={bankFile ? "Check this file" : "Skipped lines"}>
      <p className="mb-muted">
        {bankFile
          ? "Your bank's file needs a look before it is added. Check each point below."
          : "These lines weren't read as transactions. Check that none is a missing transaction (add it as a row if one is)."}
      </p>
      <ul>
        {keyedTexts(items).map((item) => (
          <li key={item.key}>{item.text}</li>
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

/**
 * "Categorize for you" right after adding a file, as Mercury's sync does: it runs once the rows are in, so adding never
 * waits on AI, and the line says it is working. Every row it fills still waits for the owner's OK in Questions.
 */
function CategorizeAfterAdd() {
  const categorize = useCategorizeWaiting();
  const started = useRef(false);
  const { mutate } = categorize;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    mutate({});
  }, [mutate]);
  if (categorize.isPending || categorize.isIdle) return <p>Suggesting categories…</p>;
  if (categorize.isError) return <p className="mb-report__warning">Could not suggest categories this time.</p>;
  const text = categorize.data ? categorizeOutcomeText(categorize.data) : null;
  return text ? (
    <p>
      {text} <Link to="/questions">Open Questions</Link>
    </p>
  ) : null;
}

function PostedSummary({ result, batchId }: { result: ImportPostResult; batchId: string }) {
  return (
    <div className="mb-import__panel" role="status">
      <p>
        <strong>{postSummary(result)}</strong>
      </p>
      {result.posted > 0 ? <CategorizeAfterAdd /> : null}
      {keyedTexts(result.warnings).map((w) => (
        <p key={w.key} className="mb-report__warning">
          {w.text}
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
  const why = review.blockers.map((b) => blockerText(review, b)).join(" ");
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
        <Button size="lg" onClick={() => setDiscarding(true)}>
          Discard
        </Button>
        <Button
          variant="primary"
          size="lg"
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
      {keyedTexts(review.warnings.filter((w) => !review.acknowledge.items.includes(w))).map((w) => (
        <p key={w.key} className="mb-report__warning">
          {w.text}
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
  const load = loadState(preview);
  if (load.kind === "failed") {
    return <ErrorAlert message={`Could not read the file's columns: ${load.error.message}`} />;
  }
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

/**
 * A9: a re-uploaded file stages nothing; the upload answers with the batch that already holds it, and the page opens
 * with `?reupload=1`. When that batch was added, this says so and no review starts.
 */
function AlreadyAdded({ batchId, on }: { batchId: string; on: string }) {
  const day = formatDate(todayIso(new Date(on)), "long");
  return (
    <section className="mb-import__panel" aria-label="Already added">
      <p role="status">
        {`Already added on ${day}. Nothing new in this file. `}
        <Link to={`/import/${encodeURIComponent(batchId)}`}>Open that import</Link>
      </p>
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
  const [params] = useSearchParams();
  const alreadyAdded = params.get("reupload") === "1" && r?.batch.status === "posted";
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
  const load = loadState(review);
  if (load.kind === "failed") body = <ErrorAlert message={`Could not load the import: ${load.error.message}`} />;
  else if (!r) body = <p className="mb-report__loading">Loading the import…</p>;
  else if (alreadyAdded) body = <AlreadyAdded batchId={batchId} on={r.batch.postedAt ?? r.batch.createdAt} />;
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
      {r && !alreadyAdded ? (
        <p className="mb-muted">
          {`${r.batch.sourceAccountName} · ${statusOf(r.batch)}`}
          {r.batch.status === "staged" ? <HelpTerm id="waiting-for-your-ok" /> : null}
        </p>
      ) : null}
      {r?.batch.sameFileBatch && !alreadyAdded ? <SameFileNote earlier={r.batch.sameFileBatch} /> : null}
      {posted ? <PostedSummary result={posted} batchId={batchId} /> : null}
      {body}
    </div>
  );
}
