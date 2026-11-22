import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useDeleteManualEntry, useEntry } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { EntryDetail } from "../../api/types";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { focusableIn } from "../../components/focus";
import { Icon } from "../../components/icons";
import { SidePanel } from "../../components/SidePanel";
import { useToast } from "../../components/Toast";
import { formatDate, todayIso } from "../../format/date";
import { useOpenEntry } from "../reports/useOpenEntry";
import { JournalTab } from "../transactions/EntryPanel";
import { CORRECTION_PATH } from "../transactions/TransactionsScreen";
import { JournalEntryForm } from "./JournalEntryForm";

const SOURCE_LABEL: Record<string, string> = {
  manual: "Manual entry",
  correction: "Prior-period correction",
  transaction: "Bank transaction",
  accrual: "Accrual",
  scheduledAccrual: "Scheduled accrual",
  paymentApplication: "Invoice payment",
  import: "Imported",
  legacy: "Legacy entry",
};
export const sourceLabel = (source: string): string => SOURCE_LABEL[source] ?? source;

export const isCorrection = (e: EntryDetail["entry"]): boolean =>
  e.priorPeriodCorrection || e.correctsEntryId !== null || e.creationSource === "correction";

export interface EntryDetailPanelProps {
  /** `?entry=`: any journal entry, not only manual ones; null keeps the panel closed. */
  entryId: string | null;
  onClose: () => void;
}

/**
 * One journal entry: its facts and debit / credit lines. An unlocked manual entry can be edited (in place, in
 * `JournalEntryForm`) or deleted; a locked one only corrected; anything else, and everything on the mirror, is
 * read-only. Mount it keyed by `entryId` so an edit in progress never carries over to another entry.
 */
export function EntryDetailPanel({ entryId, onClose }: EntryDetailPanelProps) {
  const entry = useEntry(entryId);
  const detail = entry.data?.entry.id === entryId ? entry.data : undefined;
  const [editing, setEditing] = useState(false);
  const body = useFocusOnModeChange(editing);
  const title = editing
    ? "Edit journal entry"
    : detail?.entry.description || (entry.isError ? "Entry not found" : "Loading entry");
  return (
    <SidePanel
      open={entryId !== null}
      onClose={onClose}
      title={title}
      subtitle={detail ? formatDate(detail.entry.date, "long") : undefined}
      width={editing ? 820 : 560}
    >
      <div ref={body}>
        {/* A refetch that fails after a delete keeps the old data: only a first load's failure is shown. */}
        {entry.isError && !detail ? <p role="alert">{entry.error.message}</p> : null}
        {detail && editing ? (
          <JournalEntryForm
            entry={detail}
            defaultDate={todayIso()}
            onSaved={() => setEditing(false)}
            onCancel={() => setEditing(false)}
          />
        ) : null}
        {detail && !editing ? <EntryView detail={detail} onEdit={() => setEditing(true)} onDeleted={onClose} /> : null}
      </div>
    </SidePanel>
  );
}

/** Switching between viewing and editing unmounts the focused button: move focus to the new content's first control. */
function useFocusOnModeChange(editing: boolean) {
  const body = useRef<HTMLDivElement>(null);
  const previous = useRef(editing);
  useEffect(() => {
    if (previous.current === editing) return;
    previous.current = editing;
    if (body.current) focusableIn(body.current)[0]?.focus();
  }, [editing]);
  return body;
}

function EntryView({ detail, onEdit, onDeleted }: { detail: EntryDetail; onEdit: () => void; onDeleted: () => void }) {
  const { company, readOnly } = useCompany();
  const openEntry = useOpenEntry();
  const { entry } = detail;
  const correctsEntryId = entry.correctsEntryId;
  return (
    <div className="mb-entry">
      <dl className="mb-facts">
        <Fact term="Date" value={formatDate(entry.date, "long")} />
        <Fact term="Description" value={entry.description || "—"} />
        <Fact term="Source" value={sourceLabel(entry.creationSource)} />
      </dl>
      {isCorrection(entry) ? (
        <div className="mb-entry__flags">
          <Badge tone="warning">Correction</Badge>
          {correctsEntryId ? (
            <Button size="sm" variant="ghost" onClick={() => void openEntry(correctsEntryId)}>
              View corrected entry
            </Button>
          ) : null}
        </div>
      ) : null}
      {entry.locked ? (
        <p className="mb-entry__note">
          <Icon name="lock" />
          {`This period is closed (books closed through ${company?.closeDate ? formatDate(company.closeDate, "long") : "—"})`}
        </p>
      ) : null}
      <JournalTab detail={detail} />
      {readOnly ? null : <EntryActions detail={detail} onEdit={onEdit} onDeleted={onDeleted} />}
    </div>
  );
}

function Fact({ term, value }: { term: string; value: string }) {
  return (
    <div className="mb-facts__row">
      <dt>{term}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** Locked: only a correcting entry. Unlocked manual: edit or delete. Anything else: nothing. */
function EntryActions({
  detail,
  onEdit,
  onDeleted,
}: {
  detail: EntryDetail;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const navigate = useNavigate();
  const { id, locked, creationSource } = detail.entry;
  if (locked) {
    return (
      <div className="mb-form-actions">
        <Button variant="primary" onClick={() => navigate(`${CORRECTION_PATH}?correct=${encodeURIComponent(id)}`)}>
          Post correcting entry
        </Button>
      </div>
    );
  }
  if (creationSource !== "manual") return null;
  return (
    <div className="mb-form-actions">
      <DeleteEntry entryId={id} onDeleted={onDeleted} />
      <Button variant="primary" onClick={onEdit}>
        Edit
      </Button>
    </div>
  );
}

function DeleteEntry({ entryId, onDeleted }: { entryId: string; onDeleted: () => void }) {
  const remove = useDeleteManualEntry();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = () =>
    remove.mutate(
      { id: entryId },
      {
        onSuccess: () => {
          toast.show("Journal entry deleted", { tone: "success" });
          setConfirming(false);
          onDeleted();
        },
        onError: (e) => setError(`Could not delete the entry: ${e.message}`),
      },
    );
  const footer = (
    <>
      <Button onClick={() => setConfirming(false)}>Cancel</Button>
      <Button variant="primary" disabled={remove.isPending} onClick={run}>
        Delete entry
      </Button>
    </>
  );
  return (
    <>
      <Button variant="ghost" className="mb-form-actions__start" onClick={() => setConfirming(true)}>
        Delete
      </Button>
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        size="sm"
        title="Delete this journal entry?"
        description="It is removed from the books and every report. This cannot be undone."
        footer={footer}
      >
        {error ? (
          <p role="alert" className="mb-report__error">
            {error}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
