import { useId } from "react";
import { Link } from "react-router";
import { useEditImportRow, useSetImportTransfer } from "../../api/hooks";
import type { BatchReview, ImportReviewRow } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";

const line = (date: string, description: string, cents: string): string =>
  `${formatDate(date, "grid")} · ${description} · ${formatCents(cents)}`;

const DECISION_TEXT = { post: "Posting", skip: "Skipping" } as const;

/** A probable duplicate beside the transaction it may repeat: Post anyway / Skip. */
function DuplicateChoice({ row, batchId, editable }: { row: ImportReviewRow; batchId: string; editable: boolean }) {
  const edit = useEditImportRow();
  const dup = row.duplicateOf;
  const decide = (decision: "post" | "skip") => edit.mutate({ batchId, rowId: row.id, patch: { decision } });
  return (
    <li className="mb-import__decision">
      <div className="mb-import__pair">
        <p>
          <span className="mb-muted">On this statement: </span>
          {line(row.date, row.description, row.amountCents)}
        </p>
        <p>
          <span className="mb-muted">{dup?.bankTransactionId ? "Already in your books: " : "In another import: "}</span>
          {dup ? line(dup.date, dup.description, dup.amountCents) : "—"}
        </p>
      </div>
      <p>{row.decision ? DECISION_TEXT[row.decision] : "Not decided yet"}</p>
      {editable ? (
        <div className="mb-settings__actions">
          <Button size="sm" aria-label={`Post anyway: ${row.description}`} onClick={() => decide("post")}>
            Post anyway
          </Button>
          <Button size="sm" aria-label={`Skip: ${row.description}`} onClick={() => decide("skip")}>
            Skip
          </Button>
        </div>
      ) : null}
      <ErrorAlert message={edit.error ? `Could not save the choice: ${edit.error.message}` : null} />
    </li>
  );
}

/** A transfer the matcher proposes (Confirm / Not a transfer), with what it does to an existing entry spelled out. */
function TransferChoice({ row, batchId, editable }: { row: ImportReviewRow; batchId: string; editable: boolean }) {
  const set = useSetImportTransfer();
  const t = row.transfer;
  if (!t) return null;
  const other = t.counterpart;
  const choose = (counterpartId: string | null) => set.mutate({ batchId, rowId: row.id, counterpartId });
  return (
    <li className="mb-import__decision">
      <p>
        {line(row.date, row.description, row.amountCents)} ↔ {other.accountName}:{" "}
        {line(other.date, other.description, other.amountCents)}
      </p>
      <p>{t.confirmed ? "Confirmed transfer" : "Proposed transfer"}</p>
      {t.note ? <p>{t.note}</p> : null}
      {t.correctionLink ? <Link to={t.correctionLink}>Open the correction for the existing entry</Link> : null}
      {editable && !t.confirmed ? (
        <div className="mb-settings__actions">
          <Button size="sm" aria-label={`Confirm transfer: ${row.description}`} onClick={() => choose(other.id)}>
            Confirm
          </Button>
          <Button size="sm" aria-label={`Not a transfer: ${row.description}`} onClick={() => choose(null)}>
            Not a transfer
          </Button>
        </div>
      ) : null}
      <ErrorAlert message={set.error ? `Could not save the transfer: ${set.error.message}` : null} />
    </li>
  );
}

const needsDuplicateChoice = (r: ImportReviewRow): boolean => !r.excluded && r.status === "probableDuplicate";
const needsTransferNote = (r: ImportReviewRow): boolean =>
  !r.excluded && r.transfer !== null && (!r.transfer.confirmed || r.transfer.note !== null);

/** "Needs your decision": probable duplicates, proposed transfers, and existing entries a transfer would move. */
export function DecisionsPanel({ review, editable }: { review: BatchReview; editable: boolean }) {
  const headingId = useId();
  const duplicates = review.rows.filter(needsDuplicateChoice);
  const transfers = review.rows.filter(needsTransferNote);
  if (duplicates.length === 0 && transfers.length === 0) return null;
  const batchId = review.batch.id;
  return (
    <section className="mb-import__panel" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-section-title">
        Needs your decision
      </h2>
      <ul className="mb-import__decisions">
        {duplicates.map((r) => (
          <DuplicateChoice key={r.id} row={r} batchId={batchId} editable={editable} />
        ))}
        {transfers.map((r) => (
          <TransferChoice key={r.id} row={r} batchId={batchId} editable={editable} />
        ))}
      </ul>
    </section>
  );
}
