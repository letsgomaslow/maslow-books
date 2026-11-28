import { isUnreachable } from "../format/plainError";

/** The parts of a query result a screen branches on. */
export interface LoadableQuery<T> {
  data: T | undefined;
  error: Error | null;
  /** Data kept from another key while this one loads (it isn't this query's own). */
  isPlaceholderData?: boolean;
}

/** What a screen shows for a query: its data, its loading line, or its own alert. */
export type LoadState<T> = { kind: "ready"; data: T } | { kind: "loading" } | { kind: "failed"; error: Error };

/**
 * One rule for every screen's load (spec H3, the hard case "data on screen stays, one banner"):
 * - **ready:** the query has its own data. A failed refetch keeps it on screen with no alert of the screen's own;
 *   TanStack keeps `data` and sets `error`, and the app-wide banner speaks for a lost server.
 * - **failed:** no data of its own and an error that isn't `UNREACHABLE`: the screen keeps its alert.
 * - **loading:** still loading, or no data and the server can't be reached. The screen shows its loading line, never
 *   its empty state (with no data, "Nothing to fix" would be false), and the banner says what happened.
 *
 * Placeholder data (another filter's rows) is shown while loading, but a real failure still wins over it.
 */
export function loadState<T>(q: LoadableQuery<T>): LoadState<T> {
  const { data, error } = q;
  if (data !== undefined && !q.isPlaceholderData) return { kind: "ready", data };
  if (error && !isUnreachable(error)) return { kind: "failed", error };
  if (data !== undefined) return { kind: "ready", data };
  return { kind: "loading" };
}

/** The error a screen shows beside its data: only `loadState`'s "failed", else null (data stays, the banner speaks). */
export function screenError(q: LoadableQuery<unknown>): Error | null {
  const state = loadState(q);
  return state.kind === "failed" ? state.error : null;
}
