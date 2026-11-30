import { useEffect, useState, useSyncExternalStore } from "react";

/** Panels and toasts take this long to leave: `--coach-dur-sheet` in coach.css (a test keeps the two equal). */
export const SHEET_MS = 320;

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

const query = (): MediaQueryList | null =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(REDUCED_QUERY) : null;

function subscribe(onChange: () => void): () => void {
  const list = query();
  list?.addEventListener("change", onChange);
  return () => list?.removeEventListener("change", onChange);
}

/** True when the person asked for less motion, or when `matchMedia` is missing (jsdom): then nothing animates. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? true,
    () => true,
  );
}

/**
 * Keeps something mounted while its exit animation plays (spec §6). After `open` turns false it stays mounted with
 * `state: "closing"` for `exitMs + 50` ms, then unmounts; with reduced motion it unmounts at once.
 */
export function usePresence(open: boolean, exitMs: number): { mounted: boolean; state: "open" | "closing" } {
  const reduced = usePrefersReducedMotion();
  const [closingState, setClosing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  let closing = closingState;
  if (open !== wasOpen) {
    // This render already reports the new state, so not even a discarded render says "unmounted" mid-switch.
    closing = !open && !reduced;
    setWasOpen(open);
    setClosing(closing);
  }
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setClosing(false), exitMs + 50);
    return () => clearTimeout(timer);
  }, [closing, exitMs]);
  if (open) return { mounted: true, state: "open" };
  return { mounted: closing, state: "closing" };
}
