import { useId, useState } from "react";
import { useReopenBooks } from "../../api/hooks";
import type { IsoDate } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { formatDate, isIsoDate } from "../../format/date";
import { previousMonthEnd } from "./CloseDialog";
import { useCloseDateWrite } from "./closeShared";

export interface ReopenDialogProps {
  /** The current close date; the books are reopened back to an earlier one. */
  closeDate: IsoDate;
  onClose: () => void;
}

/**
 * Move the close date back: entries after the chosen date become editable. The user types the chosen date
 * (`YYYY-MM-DD`) before Reopen enables.
 */
export function ReopenDialog({ closeDate, onClose }: ReopenDialogProps) {
  const [date, setDate] = useState(() => previousMonthEnd(closeDate));
  const [typed, setTyped] = useState("");
  const done = (d: IsoDate) => `Books reopened: now closed through ${formatDate(d, "long")}`;
  const reopen = useCloseDateWrite(useReopenBooks(), done, onClose);
  const valid = isIsoDate(date) && date < closeDate;
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!valid || typed !== date || reopen.pending} onClick={() => reopen.run(date)}>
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
      description={`Books are closed through ${formatDate(closeDate, "long")}. Entries after the date below become editable again.`}
      footer={footer}
    >
      <DateField
        label="Keep books closed through"
        value={date}
        max={closeDate}
        onChange={(next) => {
          setDate(next);
          setTyped("");
          reopen.clearError();
        }}
      />
      {isIsoDate(date) && !valid ? (
        <p className="mb-correction__hint">{`Choose a date before ${formatDate(closeDate, "long")}.`}</p>
      ) : null}
      <ConfirmField date={date} value={typed} onChange={setTyped} />
      <ErrorAlert message={reopen.error} />
    </Dialog>
  );
}

/** The safeguard: the user types the chosen date exactly. */
function ConfirmField({ date, value, onChange }: { date: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        {`Type ${date} to confirm`}
      </label>
      <input id={id} className="mb-input" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
