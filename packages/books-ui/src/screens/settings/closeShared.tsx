import { useId, useState } from "react";
import type { IsoDate } from "../../api/types";
import { useToast } from "../../components/Toast";

/**
 * Locking, unlocking and the return-filed date share one mutation shape: `{ date }` in. Structural, so each
 * hook's `useMutation` result fits; `D` is `IsoDate`, or `IsoDate | null` where null clears the date.
 */
interface DateWrite<D> {
  mutate(vars: { date: D }, opts: { onSuccess: () => void; onError: (e: Error) => void }): void;
  isPending: boolean;
}

/** Runs a date write; success toasts `done(date)` and closes the dialog, a refusal keeps the server's message. */
export function useCloseDateWrite<D extends IsoDate | null>(
  write: DateWrite<D>,
  done: (date: D) => string,
  onClose: () => void,
) {
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const run = (date: D) => {
    setError(null);
    write.mutate(
      { date },
      {
        onSuccess: () => {
          toast.show(done(date), { tone: "success" });
          onClose();
        },
        onError: (e) => setError(e.message),
      },
    );
  };
  return { run, error, clearError: () => setError(null), pending: write.isPending };
}

/** The safeguard on a dangerous date change: the user types `date` (`YYYY-MM-DD`) exactly. */
export function ConfirmField({
  date,
  value,
  onChange,
}: {
  date: string;
  value: string;
  onChange: (v: string) => void;
}) {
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
