import { type FormEvent, useId, useState } from "react";
import { useDismissHeldRow, usePostHeldCorrection } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { BatchReview, ImportReviewRow, LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { LedgerPicker } from "../../components/LedgerPicker";
import { formatDate, isIsoDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { TextField } from "../chart/fields";
import { tooOldToAdd } from "./RowsTable";

/** "Post as correction": books the held row in the open period against a category, with a note. */
function CorrectionDialog(props: {
  batchId: string;
  row: ImportReviewRow;
  ledgers: LedgerNode[];
  onClose: () => void;
}) {
  const post = usePostHeldCorrection();
  const [ledgerId, setLedgerId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [tried, setTried] = useState(false);
  const problem = !ledgerId ? "Choose a category" : note.trim() === "" ? "Say why it is corrected" : null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem || !ledgerId) return;
    const input = { ledgerId, note: note.trim(), ...(isIsoDate(date) ? { date } : {}) };
    const done = await post.mutateAsync({ batchId: props.batchId, rowId: props.row.id, input }).then(
      () => true,
      () => false,
    );
    if (done) props.onClose();
  };
  return (
    <Dialog
      open
      onClose={props.onClose}
      title="Post as correction"
      description={`${formatDate(props.row.date, "grid")} · ${props.row.description} · ${formatCents(props.row.amountCents)}`}
    >
      <form onSubmit={(e) => void submit(e)} className="mb-import__row-form">
        <LedgerPicker label="Category" ledgers={props.ledgers} value={ledgerId} onChange={setLedgerId} />
        <TextField label="Note" value={note} disabled={false} onChange={setNote} problem={tried ? problem : null} />
        <DateField label="Date" value={date} onChange={setDate} />
        <p className="mb-field__hint">Leave the date empty to use the first day after the close date.</p>
        <ErrorAlert message={post.error ? `Could not post the correction: ${post.error.message}` : null} />
        <div className="mb-settings__actions">
          <Button onClick={props.onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={post.isPending}>
            Post correction
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function heldState(r: ImportReviewRow): string {
  if (r.correctionEntryId) return "Corrected";
  if (r.decision === "skip") return "Dismissed";
  return r.alreadyInBooks ? "Already in your books: dismiss it" : "Waiting for your choice";
}

function HeldRow(props: { row: ImportReviewRow; batchId: string; editable: boolean; onCorrect: () => void }) {
  const dismiss = useDismissHeldRow();
  const { row } = props;
  const open = row.decision !== "skip" && !row.correctionEntryId;
  return (
    <li className="mb-import__decision">
      <p>
        {formatDate(row.date, "grid")} · {row.description} · {formatCents(row.amountCents)}
      </p>
      <p className="mb-muted">{heldState(row)}</p>
      {props.editable && open ? (
        <div className="mb-settings__actions">
          <Button
            size="sm"
            aria-label={`Dismiss: ${row.description}`}
            onClick={() => dismiss.mutate({ batchId: props.batchId, rowId: row.id })}
          >
            Dismiss
          </Button>
          {row.alreadyInBooks ? null : (
            <Button size="sm" aria-label={`Post as correction: ${row.description}`} onClick={props.onCorrect}>
              Post as correction
            </Button>
          )}
        </div>
      ) : null}
      <ErrorAlert message={dismiss.error ? `Could not dismiss: ${dismiss.error.message}` : null} />
    </li>
  );
}

/** Rows dated in a locked month: they are never added; each is dismissed or fixed in a later month. */
export function HeldRows(props: { review: BatchReview; ledgers: LedgerNode[]; editable: boolean }) {
  const headingId = useId();
  const [correcting, setCorrecting] = useState<ImportReviewRow | null>(null);
  const closeDate = useCompany().company?.closeDate;
  const held = props.review.rows.filter((r) => r.status === "held" && !r.excluded);
  if (held.length === 0) return null;
  const batchId = props.review.batch.id;
  return (
    <section className="mb-import__panel" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-section-title">
        {tooOldToAdd(closeDate)}
      </h2>
      <p className="mb-muted">
        These rows are dated on or before the day your books are locked through, so they can't be added. Dismiss a row
        the books already account for, or fix it in a later month.
      </p>
      <ul className="mb-import__decisions">
        {held.map((r) => (
          <HeldRow key={r.id} row={r} batchId={batchId} editable={props.editable} onCorrect={() => setCorrecting(r)} />
        ))}
      </ul>
      {correcting ? (
        <CorrectionDialog
          batchId={batchId}
          row={correcting}
          ledgers={props.ledgers}
          onClose={() => setCorrecting(null)}
        />
      ) : null}
    </section>
  );
}
