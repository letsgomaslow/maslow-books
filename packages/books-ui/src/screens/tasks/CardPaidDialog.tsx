import { type ReactNode, useId, useMemo, useState } from "react";
import { useCardPaidPreview, useRecordCardPaid } from "../../api/hooks";
import type { CardAccount, CardPaidInput, CardPaidPreview, CardPaymentRow, SourceAccount } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useToast } from "../../components/Toast";
import { AccountForm } from "../accounts/AccountForm";
import {
  cardLabel,
  cardRowsText,
  describePlan,
  describePlans,
  recordedText,
  rowName,
  selectionLine,
} from "./cardPaymentCopy";

const TITLE = "Which card did this pay?";

export interface CardPaidDialogProps {
  /** The open payments being recorded: one row, or a payee group's open rows. */
  rows: CardPaymentRow[];
  cards: CardAccount[];
  onClose: () => void;
  /** After recording (the dialog has closed): the row's button may be gone, so the screen moves focus. */
  onRecorded: () => void;
  /** "Something else…": offered for a single row only (a correction or the entry panel instead). */
  onSomethingElse?: () => void;
}

interface Chosen {
  id: string;
  name: string;
}

/**
 * Records which card the payments paid. The owner picks a card (or adds one); the server's preview of that choice,
 * from the record's own plan, says what will be added, and Confirm stays off until that preview has settled.
 */
export function CardPaidDialog(props: CardPaidDialogProps) {
  const { rows, onClose } = props;
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [adding, setAdding] = useState(false);
  const input = useMemo<CardPaidInput | null>(
    () => (chosen ? { taskIds: rows.map((r) => r.taskId), cardSourceAccountId: chosen.id } : null),
    [chosen, rows],
  );
  const preview = useCardPaidPreview(input);
  // The query is per selection: its answer is never a previous choice's. Settled means answered and not refetching.
  const settled = input !== null && !preview.isFetching;
  const plans = settled && preview.isSuccess ? preview.data : undefined;
  const record = useRecord(() => {
    onClose();
    props.onRecorded();
  });
  const confirm = () => {
    if (input && chosen && plans) record.run(input, chosen.name);
  };
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!plans || record.isPending} onClick={confirm}>
        {record.isPending ? "Recording…" : "Confirm"}
      </Button>
    </>
  );
  return (
    <Dialog open onClose={onClose} title={TITLE} description={selectionLine(rows)} footer={footer} size="lg">
      <CardChoice cards={props.cards} chosen={chosen} onChoose={setChosen} />
      <div className="mb-card-paid__more">
        <Button size="sm" onClick={() => setAdding(true)}>
          Add a card…
        </Button>
        {props.onSomethingElse ? (
          <Button size="sm" variant="ghost" onClick={props.onSomethingElse}>
            Something else…
          </Button>
        ) : null}
      </div>
      <PreviewText chosen={chosen !== null} settled={settled} error={preview.error} plans={plans} rows={rows} />
      <ErrorAlert message={record.error ? `Could not record the payment: ${record.error.message}` : null} />
      {adding ? (
        <AddCardDialog
          onClose={() => setAdding(false)}
          onAdded={(card) => setChosen({ id: card.id, name: card.name })}
        />
      ) : null}
    </Dialog>
  );
}

/** Records the choice; on success, toasts the counts (corrected, moved, already there) and calls `onDone`. */
function useRecord(onDone: () => void) {
  const record = useRecordCardPaid();
  const toast = useToast();
  const run = (input: CardPaidInput, cardName: string) =>
    record.mutate(input, {
      onSuccess: (result) => {
        toast.show(recordedText(result, cardName), { tone: "success" });
        onDone();
      },
    });
  return { run, isPending: record.isPending, error: record.error };
}

function CardChoice(props: { cards: CardAccount[]; chosen: Chosen | null; onChoose: (c: Chosen) => void }) {
  const name = useId();
  if (props.cards.length === 0) return <p className="mb-muted">No credit cards yet. Add the card this paid.</p>;
  return (
    <div role="radiogroup" aria-label="Card" className="mb-card-paid__cards">
      {props.cards.map((c) => (
        <label key={c.sourceAccountId} className="mb-accounts__kind mb-card-paid__card">
          <input
            type="radio"
            name={name}
            checked={props.chosen?.id === c.sourceAccountId}
            onChange={() => props.onChoose({ id: c.sourceAccountId, name: c.name })}
          />
          <span className="mb-card-paid__card-name">{cardLabel(c)}</span>
          <span className="mb-muted mb-card-paid__card-rows">{cardRowsText(c)}</span>
        </label>
      ))}
    </div>
  );
}

interface PreviewTextProps {
  chosen: boolean;
  settled: boolean;
  error: Error | null;
  plans: CardPaidPreview[] | undefined;
  rows: CardPaymentRow[];
}

/** What will be added, in the server's terms; while a choice is worked out, only that it is being worked out. */
function PreviewText({ chosen, settled, error, plans, rows }: PreviewTextProps) {
  let body: ReactNode;
  if (!chosen) body = <p className="mb-muted">Choose the card to see what will be added.</p>;
  else if (!settled) body = <p className="mb-report__loading">Working out what will be added…</p>;
  else if (error) body = <ErrorAlert message={error.message} />;
  else if (plans) body = <PlanList plans={plans} rows={rows} />;
  return (
    <section className="mb-card-paid__preview" aria-live="polite" aria-label="What will be added">
      {body}
    </section>
  );
}

function PlanList({ plans, rows }: { plans: CardPaidPreview[]; rows: CardPaymentRow[] }) {
  const byId = new Map(rows.map((r) => [r.taskId, r]));
  return (
    <>
      <ul className="mb-card-paid__lines">
        {describePlans(plans).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {plans.length > 1 ? (
        <details className="mb-card-paid__each">
          <summary>{`Each payment (${plans.length})`}</summary>
          <ul>
            {plans.map((p) => {
              const r = byId.get(p.taskId);
              return <li key={p.taskId}>{`${r ? rowName(r) : ""}: ${describePlan(p)}`}</li>;
            })}
          </ul>
        </details>
      ) : null}
    </>
  );
}

/** The Accounts form in a dialog, the type fixed to Credit card (ruling G24). */
function AddCardDialog(props: { onClose: () => void; onAdded: (card: SourceAccount) => void }) {
  return (
    <Dialog open onClose={props.onClose} title="Add a card">
      <AccountForm
        initialKind="creditCard"
        kindFixed
        onDone={(saved) => {
          props.onClose();
          if (saved) props.onAdded(saved);
        }}
      />
    </Dialog>
  );
}
