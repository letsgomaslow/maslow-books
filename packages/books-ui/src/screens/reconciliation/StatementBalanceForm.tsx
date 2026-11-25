import { type FormEvent, useId, useState } from "react";
import { useSetStatementBalance } from "../../api/hooks";
import type { IsoDate, ReconciliationAccount, ReconciliationPeriod } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { ErrorAlert } from "../../components/ErrorAlert";
import { isIsoDate } from "../../format/date";
import { formatCents, parseDecimalCents, toBigCents } from "../../format/money";

export interface StatementBalanceFormProps {
  account: ReconciliationAccount;
  /** A period with no statement, or with a typed one (Mercury's and a file's can't be typed over). */
  period: ReconciliationPeriod;
  /** After a save or clear: the end date whose period to show (a typed end date is a period of its own). */
  onSaved: (endDate: IsoDate) => void;
}

/** The difference the typed balance would make, while the end date is still this period's. */
function preview(period: ReconciliationPeriod, endDate: IsoDate, cents: bigint | null): string | null {
  if (cents === null) return null;
  if (endDate !== period.endDate) return "The books balance on that date shows once it's saved.";
  return `Difference if saved: ${formatCents(toBigCents(period.ledgerCents) - cents, { sign: "always" })}`;
}

/**
 * A statement balance the owner types from a paper or PDF statement, for a period Mercury or a statement file doesn't
 * cover. Its end date may differ from the month's end (a card's billing day); that date then becomes the period.
 */
export function StatementBalanceForm({ account, period, onSaved }: StatementBalanceFormProps) {
  const typed = period.statement?.source === "typed" ? period.statement.endingCents : null;
  const [endDate, setEndDate] = useState(period.endDate);
  const [text, setText] = useState(typed === null ? "" : formatCents(typed));
  const [error, setError] = useState<string | null>(null);
  const save = useSetStatementBalance();
  const amountId = useId();
  const cents = parseDecimalCents(text);
  const run = (at: IsoDate, endingCents: string | null) => {
    setError(null);
    save.mutate(
      { sourceAccountId: account.sourceAccountId, endDate: at, endingCents },
      { onSuccess: () => onSaved(at), onError: (e) => setError(e.message) },
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (cents === null) return setError("Enter the balance as dollars and cents, for example 1,234.56.");
    if (!isIsoDate(endDate)) return setError("Choose the statement's end date.");
    run(endDate, cents.toString());
  };
  const hint =
    account.kind === "card"
      ? "The amount owed on the statement, as a positive number."
      : "The ending balance printed on the statement.";
  return (
    <form className="mb-recon__form" aria-label="Type a statement balance" onSubmit={submit}>
      <DateField label="Statement end date" value={endDate} onChange={setEndDate} />
      <div className="mb-field">
        <label htmlFor={amountId} className="mb-field__label">
          Statement ending balance
        </label>
        <input
          id={amountId}
          className="mb-input mb-num"
          inputMode="decimal"
          autoComplete="off"
          aria-describedby={`${amountId}-hint`}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <p id={`${amountId}-hint`} className="mb-field__hint">
          {hint}
        </p>
      </div>
      <p className="mb-recon__preview" aria-live="polite">
        {preview(period, endDate, cents)}
      </p>
      <div className="mb-recon__actions">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save balance"}
        </Button>
        {typed !== null ? (
          <Button variant="ghost" disabled={save.isPending} onClick={() => run(period.endDate, null)}>
            Clear typed balance
          </Button>
        ) : null}
      </div>
      <ErrorAlert message={error} />
    </form>
  );
}
