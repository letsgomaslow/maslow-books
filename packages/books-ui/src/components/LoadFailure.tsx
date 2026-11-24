import { useRef } from "react";
import { Button } from "./Button";
import { ErrorAlert } from "./ErrorAlert";

/** The parts of a query result a failed load needs. */
export interface Loadable {
  data: unknown;
  error: Error | null;
  errorUpdateCount: number;
  isFetching: boolean;
  isPlaceholderData: boolean;
  refetch: () => Promise<unknown>;
}

/** A failed load: its last message (empty when none was seen), whether "Try again" is running, and the retry. */
export interface LoadFailure {
  message: string;
  retrying: boolean;
  retry: () => void;
}

/** Failed and still without its own data (a placeholder from another key doesn't count). */
const failed = (q: Loadable): boolean => q.errorUpdateCount > 0 && (q.data === undefined || q.isPlaceholderData);

/**
 * The first failed load among `queries`, or null. It stays while "Try again" refetches: query-core clears `error`
 * when it refetches a query with no data, so gating on `error` would unmount the message and the focused button
 * mid-retry. The retry refetches every failed query.
 */
export function useLoadFailure(queries: Loadable[]): LoadFailure | null {
  const last = useRef("");
  const error = queries.find((q) => q.error)?.error;
  if (error) last.current = error.message;
  const down = queries.filter(failed);
  if (down.length === 0) return null;
  return {
    message: last.current,
    retrying: down.some((q) => q.isFetching),
    retry: () => {
      for (const q of down) void q.refetch();
    },
  };
}

/**
 * "Try again", then "Trying again…" while the retry runs. Disabled by `aria-disabled` (clicks are ignored) rather than
 * `disabled`, so the focused button keeps keyboard and screen-reader focus.
 */
export function RetryButton({ failure }: { failure: LoadFailure }) {
  return (
    <Button
      size="sm"
      aria-disabled={failure.retrying || undefined}
      onClick={() => {
        if (!failure.retrying) failure.retry();
      }}
    >
      {failure.retrying ? "Trying again…" : "Try again"}
    </Button>
  );
}

/** `<what>: <message>` as an alert, with "Try again"; nothing when the load hasn't failed. */
export function LoadFailureAlert({ what, failure }: { what: string; failure: LoadFailure | null }) {
  if (!failure) return null;
  return (
    <div className="mb-load-failure">
      <ErrorAlert message={failure.message ? `${what}: ${failure.message}` : `${what}.`} />
      <div>
        <RetryButton failure={failure} />
      </div>
    </div>
  );
}
