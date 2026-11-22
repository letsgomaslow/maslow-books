import { useState } from "react";
import { useReopenBooks } from "../../api/hooks";
import type { IsoDate } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { formatDate, isIsoDate } from "../../format/date";
import { previousMonthEnd } from "./CloseDialog";
import { ConfirmField, useCloseDateWrite } from "./closeShared";

export interface ReopenDialogProps {
  /** The current close date; the books are reopened back to an earlier one. */
  closeDate: IsoDate;
  /** Tax returns are filed through this date: the books can't be reopened before it. */
  taxesFiledThrough: IsoDate | null;
  onClose: () => void;
}

/** Why `date` can't be the new close date, or null when it can. */
function problemWith(date: string, closeDate: IsoDate, floor: IsoDate | null): string | null {
  if (!isIsoDate(date)) return null;
  if (date >= closeDate) return `Choose a date before ${formatDate(closeDate, "long")}.`;
  if (floor !== null && date < floor) return `Choose a date on or after ${formatDate(floor, "long")}.`;
  return null;
}

/** The floor message: earlier years stay locked, or, when the floor is the close date, nothing can reopen. */
function FloorNote({ floor, closeDate }: { floor: IsoDate; closeDate: IsoDate }) {
  const filed = `Taxes are filed through ${formatDate(floor, "long")}`;
  const text =
    floor >= closeDate
      ? `${filed}, the close date, so nothing can be reopened. To reopen, change "Taxes filed through" first.`
      : `${filed}; earlier years stay locked.`;
  return <p className="mb-settings__text">{text}</p>;
}

/**
 * Move the close date back: entries after the chosen date become editable. The user types the chosen date
 * (`YYYY-MM-DD`) before Reopen enables. Years whose taxes are filed stay locked: the date can't go before them,
 * and when they reach the close date there is nothing to reopen (no date field, Reopen disabled).
 */
export function ReopenDialog({ closeDate, taxesFiledThrough: floor, onClose }: ReopenDialogProps) {
  const [date, setDate] = useState(() => {
    const start = previousMonthEnd(closeDate);
    return floor !== null && start < floor ? floor : start;
  });
  const [typed, setTyped] = useState("");
  const done = (d: IsoDate) => `Books reopened: now closed through ${formatDate(d, "long")}`;
  const reopen = useCloseDateWrite(useReopenBooks(), done, onClose);
  const locked = floor !== null && floor >= closeDate;
  const problem = problemWith(date, closeDate, floor);
  const ready = !locked && isIsoDate(date) && problem === null && typed === date;
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!ready || reopen.pending} onClick={() => reopen.run(date)}>
        {reopen.pending ? "Reopening…" : "Reopen"}
      </Button>
    </>
  );
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title="Reopen period"
      description={`Books are closed through ${formatDate(closeDate, "long")}.${locked ? "" : " Entries after the date below become editable again."}`}
      footer={footer}
    >
      {floor ? <FloorNote floor={floor} closeDate={closeDate} /> : null}
      {locked ? null : (
        <>
          <DateField
            label="Keep books closed through"
            value={date}
            min={floor ?? undefined}
            max={closeDate}
            onChange={(next) => {
              setDate(next);
              setTyped("");
              reopen.clearError();
            }}
          />
          {problem ? <p className="mb-correction__hint">{problem}</p> : null}
          <ConfirmField date={date} value={typed} onChange={setTyped} />
        </>
      )}
      <ErrorAlert message={reopen.error} />
    </Dialog>
  );
}
