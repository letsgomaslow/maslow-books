import { useSyncExternalStore } from "react";

/** Below this width the sidebar folds into a Menu button. */
export const NARROW_QUERY = "(max-width: 799px)";

const query = (): MediaQueryList | null =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(NARROW_QUERY) : null;

function subscribe(onChange: () => void): () => void {
  const list = query();
  list?.addEventListener("change", onChange);
  return () => list?.removeEventListener("change", onChange);
}

/** True while the window is narrower than 800px. Without `matchMedia` (jsdom) it is false: the wide layout. */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? false,
    () => false,
  );
}
