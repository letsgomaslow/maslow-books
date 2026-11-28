import { useId, useState } from "react";
import { useSetTaxesFiledThrough } from "../../api/hooks";
import type { IsoDate } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { formatDate, isIsoDate, parseIsoDate } from "../../format/date";
import { returnFiled } from "../../format/returnFiled";
import { ConfirmField, useCloseDateWrite } from "./closeShared";

/** What the Settings row and the dialog say the date is for. */
export const TAXES_FILED_NOTE =
  "Years up to this date can't be unlocked. Update this each year after you file your taxes.";

export interface TaxesFiledDialogProps {
  /** The current lock date: only a locked month can be marked filed. */
  closeDate: IsoDate;
  /** The current return-filed date, or null when not set. */
  current: IsoDate | null;
  onClose: () => void;
}

/** The last Dec 31 on or before `iso`, by string date math. */
export function lastYearEndOnOrBefore(iso: IsoDate): IsoDate {
  const { year, month, day } = parseIsoDate(iso);
  return month === 12 && day === 31 ? iso : `${String(year - 1).padStart(4, "0")}-12-31`;
}

/** "Return filed for 2025" or "Return filed through Jun 30, 2025": the toast, in the words Settings uses. */
const returnFiledText = (date: IsoDate): string => {
  const { label, value } = returnFiled(date);
  return `${label} ${value}`;
};

/**
 * The form's rules. Moving the date earlier, or clearing it, lets filed years be unlocked: that direction needs
 * the current date typed. Moving it later only locks more, so it needs no confirmation.
 */
function useTaxesForm(closeDate: IsoDate, current: IsoDate | null) {
  const [date, setDate] = useState(() => lastYearEndOnOrBefore(closeDate));
  const [clearing, setClearing] = useState(false);
  const [typed, setTyped] = useState("");
  const tooLate = !clearing && isIsoDate(date) && date > closeDate;
  const valid = clearing ? current !== null : isIsoDate(date) && !tooLate && date !== current;
  const dangerous = current !== null && (clearing || (isIsoDate(date) && date < current));
  const confirmed = !dangerous || typed === current;
  return { date, setDate, clearing, setClearing, typed, setTyped, tooLate, dangerous, ready: valid && confirmed };
}

/** Set, move or clear the date the books can't be unlocked before. */
export function TaxesFiledDialog({ closeDate, current, onClose }: TaxesFiledDialogProps) {
  const form = useTaxesForm(closeDate, current);
  const done = (d: IsoDate | null) => (d ? returnFiledText(d) : "Return filed: cleared");
  const save = useCloseDateWrite(useSetTaxesFiledThrough(), done, onClose);
  const edit = (apply: () => void) => {
    apply();
    form.setTyped("");
    save.clearError();
  };
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button
        variant="primary"
        disabled={!form.ready || save.pending}
        onClick={() => save.run(form.clearing ? null : form.date)}
      >
        {save.pending ? "Saving…" : form.clearing ? "Clear date" : "Save"}
      </Button>
    </>
  );
  return (
    <Dialog open onClose={onClose} size="sm" title="Return filed" description={TAXES_FILED_NOTE} footer={footer}>
      <DateField
        label="Return filed through"
        value={form.date}
        max={closeDate}
        disabled={form.clearing}
        problem={form.tooLate ? `Choose a date on or before the lock date, ${formatDate(closeDate, "long")}.` : null}
        onChange={(next) => edit(() => form.setDate(next))}
      />
      {current ? <ClearToggle checked={form.clearing} onChange={(on) => edit(() => form.setClearing(on))} /> : null}
      {form.dangerous && current ? (
        <>
          <p className="mb-correction__hint">
            {form.clearing
              ? "Clearing it lets every locked year be unlocked."
              : `Moving it earlier lets the books after ${formatDate(form.date, "long")} be unlocked.`}
          </p>
          <ConfirmField date={current} value={form.typed} onChange={form.setTyped} />
        </>
      ) : null}
      <ErrorAlert message={save.error} />
    </Dialog>
  );
}

function ClearToggle({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="mb-settings__check">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id}>Clear the date</label>
    </div>
  );
}
