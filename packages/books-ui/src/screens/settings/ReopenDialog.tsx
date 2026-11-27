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
  /** The current lock date; the books are unlocked back to an earlier one. */
  closeDate: IsoDate;
  /** The return is filed through this date: the books can't be unlocked before it. */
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

/** Settings' words for the filed date: "Return filed for 2025" at a year end, else "Return filed through {date}". */
function returnFiled(floor: IsoDate): { label: string; value: string } {
  if (floor.endsWith("-12-31")) return { label: "Return filed for", value: floor.slice(0, 4) };
  return { label: "Return filed through", value: formatDate(floor, "long") };
}

/** The floor message: earlier years stay locked, or, when the floor reaches the lock date, nothing can unlock. */
function FloorNote({ floor, closeDate }: { floor: IsoDate; closeDate: IsoDate }) {
  const { label, value } = returnFiled(floor);
  const text =
    floor >= closeDate
      ? `${label} ${value}. Your books are locked through that date, so nothing can be unlocked. To unlock, change "${label}" in Settings first.`
      : `${label} ${value}; earlier years stay locked.`;
  return <p className="mb-settings__text">{text}</p>;
}

/**
 * Move the lock date back: transactions after the chosen date can change again. The user types the chosen date
 * (`YYYY-MM-DD`) before Unlock enables. Years whose return is filed stay locked: the date can't go before them,
 * and when they reach the lock date there is nothing to unlock (no date field, Unlock disabled).
 */
export function ReopenDialog({ closeDate, taxesFiledThrough: floor, onClose }: ReopenDialogProps) {
  const [date, setDate] = useState(() => {
    const start = previousMonthEnd(closeDate);
    return floor !== null && start < floor ? floor : start;
  });
  const [typed, setTyped] = useState("");
  const done = (d: IsoDate) => `Unlocked: now locked through ${formatDate(d, "long")}`;
  const reopen = useCloseDateWrite(useReopenBooks(), done, onClose);
  const locked = floor !== null && floor >= closeDate;
  const problem = problemWith(date, closeDate, floor);
  const ready = !locked && isIsoDate(date) && problem === null && typed === date;
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!ready || reopen.pending} onClick={() => reopen.run(date)}>
        {reopen.pending ? "Unlocking…" : "Unlock"}
      </Button>
    </>
  );
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title="Unlock a month"
      description={`Locked through ${formatDate(closeDate, "long")}.${locked ? "" : " Transactions after the date below can change again."}`}
      footer={footer}
    >
      {floor ? <FloorNote floor={floor} closeDate={closeDate} /> : null}
      {locked ? null : (
        <>
          <DateField
            label="Keep locked through"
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
