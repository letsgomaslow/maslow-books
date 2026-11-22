import { useState } from "react";
import type { useCloseBooks } from "../../api/hooks";
import type { IsoDate } from "../../api/types";
import { useToast } from "../../components/Toast";

/** Closing and reopening share one mutation shape: `{ date }` in, the new close date out. */
type CloseDateWrite = ReturnType<typeof useCloseBooks>;

/** Runs a close-date write; success toasts `done(date)` and closes the dialog, a refusal keeps the server's message. */
export function useCloseDateWrite(write: CloseDateWrite, done: (date: IsoDate) => string, onClose: () => void) {
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const run = (date: IsoDate) => {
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

export function ErrorAlert({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="mb-report__error">
      {message}
    </p>
  ) : null;
}
