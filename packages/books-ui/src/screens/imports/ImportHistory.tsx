import { useState } from "react";
import { Link } from "react-router";
import { useImportHistory, useUndoImport } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { ImportHistoryRow, SourceAccount } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { useToast } from "../../components/Toast";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatDate } from "../../format/date";
import { plainError } from "../../format/plainError";
import { DiscardFileDialog } from "./DiscardFileDialog";

const STATUS_TEXT: Record<ImportHistoryRow["status"], string> = {
  staged: "Waiting for your OK",
  posted: "Added",
  discarded: "Discarded",
  undone: "Undone",
};

const nameOf = (b: ImportHistoryRow): string => b.fileName ?? `${BANK_CONNECTION_NAME} sync`;

function period(b: ImportHistoryRow): string {
  if (!b.periodStart || !b.periodEnd) return "—";
  return `${formatDate(b.periodStart, "grid")} – ${formatDate(b.periodEnd, "grid")}`;
}

/** What Undo does (final review C I2): a bank sync batch's transactions come back on the next sync. */
function undoText(b: ImportHistoryRow): string {
  if (b.format === "mercuryApi") {
    return `The ${b.posted} transactions this ${BANK_CONNECTION_NAME} sync added leave the books. They come back on the next sync.`;
  }
  return `The ${b.posted} transactions ${nameOf(b)} added leave the books. You can import the file again.`;
}

/** "Undo this import?": takes its transactions back out of the books; a locked one says why (`UNDO_LOCKED`). */
function UndoDialog({ batch, onClose }: { batch: ImportHistoryRow; onClose: () => void }) {
  const undo = useUndoImport();
  const toast = useToast();
  const failed = undo.error ? plainError(undo.error) : null;
  const run = () =>
    undo.mutateAsync({ batchId: batch.id }).then(
      ({ removed }) => {
        toast.show(`Undid ${nameOf(batch)}: removed ${removed} entries`, { tone: "success" });
        onClose();
      },
      () => {},
    );
  return (
    <Dialog
      open
      onClose={onClose}
      title="Undo this import?"
      description={undoText(batch)}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={run} disabled={undo.isPending}>
            Undo import
          </Button>
        </>
      }
    >
      <ErrorAlert message={failed?.message} fix={failed?.fix} />
    </Dialog>
  );
}

function Actions(props: { batch: ImportHistoryRow; onUndo: () => void; onDiscard: () => void }) {
  const { batch } = props;
  const { readOnly } = useCompany();
  if (batch.status === "staged") {
    if (batch.format === "mercuryApi") return <Link to={`/import/${batch.id}`}>Review and add</Link>;
    return (
      <>
        <Link to={`/import/${batch.id}`}>Continue</Link>
        {readOnly ? null : (
          <Button size="sm" variant="ghost" aria-label={`Discard ${nameOf(batch)}`} onClick={props.onDiscard}>
            Discard
          </Button>
        )}
      </>
    );
  }
  if (batch.status !== "posted" || readOnly) return null;
  return (
    <Button size="sm" variant="ghost" aria-label={`Undo ${nameOf(batch)}`} onClick={props.onUndo}>
      Undo
    </Button>
  );
}

/** An account's imports, newest first: file, period, status, added count, and Undo, or Continue and Discard for a file waiting for the owner's OK. */
export function ImportHistory({ account }: { account: SourceAccount }) {
  const history = useImportHistory(account.id);
  const [undoing, setUndoing] = useState<ImportHistoryRow | null>(null);
  const [discarding, setDiscarding] = useState<ImportHistoryRow | null>(null);
  const load = loadState(history);
  if (load.kind === "failed") return <ErrorAlert message={`Could not load the imports: ${load.error.message}`} />;
  if (!history.data) return <p className="mb-report__loading">Loading imports…</p>;
  if (history.data.length === 0) {
    return (
      <EmptyState
        title="No imports yet"
        description="Statements you import into this account will be listed here."
        action={<Link to="/import">Import a statement</Link>}
      />
    );
  }
  return (
    <>
      <StackTable className="mb-journal mb-stack" aria-label="Imports">
        <StackHead>
          <StackRow>
            <StackTh scope="col">File</StackTh>
            <StackTh scope="col">Period</StackTh>
            <StackTh scope="col">Status</StackTh>
            <StackTh scope="col" className="mb-num">
              Added
            </StackTh>
            <StackTh scope="col">
              <span className="mb-sr-only">Actions</span>
            </StackTh>
          </StackRow>
        </StackHead>
        <StackBody>
          {history.data.map((b) => (
            <StackRow key={b.id}>
              <StackTh scope="row" className="mb-stack__lead">
                {nameOf(b)}
              </StackTh>
              <StackCell>{period(b)}</StackCell>
              <StackCell>{STATUS_TEXT[b.status]}</StackCell>
              <StackCell className="mb-num mb-stack__end" data-label="Added">
                {b.posted}
              </StackCell>
              <StackCell>
                <Actions batch={b} onUndo={() => setUndoing(b)} onDiscard={() => setDiscarding(b)} />
              </StackCell>
            </StackRow>
          ))}
        </StackBody>
      </StackTable>
      {undoing ? <UndoDialog batch={undoing} onClose={() => setUndoing(null)} /> : null}
      {discarding ? (
        <DiscardFileDialog
          batchId={discarding.id}
          fileName={nameOf(discarding)}
          onClose={() => setDiscarding(null)}
          onDiscarded={() => setDiscarding(null)}
        />
      ) : null}
    </>
  );
}
