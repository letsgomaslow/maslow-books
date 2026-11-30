import { useEffect, useState } from "react";
import { usePrefersReducedMotion } from "./motion";

const FALLBACK_MS = 900;

/** `--coach-dur-count` in milliseconds (0 when reduced motion zeroed it); 900 when the page has no such token. */
function countMs(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--coach-dur-count").trim();
  const value = Number.parseFloat(raw);
  if (Number.isNaN(value)) return FALLBACK_MS;
  return raw.endsWith("ms") ? value : value * 1000;
}

/** The figures that have counted (or shown once) on this visit, as `runKey` + id. Cleared when the route is left. */
const counted = new Set<string>();
const countedKey = (runKey: string, id: string): string => `${runKey}\u0000${id}`;

/** Forgets what has counted: the shell calls it when the route changes, so a later visit counts again (tests too). */
export function forgetCountedFigures(): void {
  counted.clear();
}

/**
 * True the first time `id` shows for `runKey` on this visit, then false for every later mount on the visit (a retry, a
 * business switch), as a figure's count-up is; for things that animate once on mount, such as bars growing in.
 */
export function useFirstOnVisit(runKey: string, id: string): boolean {
  const key = countedKey(runKey, id);
  const [first] = useState(() => !counted.has(key));
  useEffect(() => {
    counted.add(key);
  }, [key]);
  return first;
}

const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

export interface CountUpProps {
  cents: bigint;
  format: (cents: bigint) => string;
  /** The count runs the first time this key is seen on a visit, then never again; pass the route's pathname. */
  runKey: string;
  /** Names the figure on its page, so a remount on the same visit (a retry, a switch) doesn't count it again. */
  id: string;
}

/**
 * A money figure that counts up from 0 over `--coach-dur-count` (spec §6 #6), the first time it shows for a `runKey`.
 * Screen readers get the final value at once in a visually hidden span; the counting digits are `aria-hidden`. The
 * count is display-only: it interpolates in `Number`, and the figure always ends on `format(cents)` itself. A new
 * value for the same key (a refetch, a period change), or the same figure mounting again on the visit, shows at once. Under reduced motion only the final value shows.
 */
export function CountUp({ cents, format, runKey, id }: CountUpProps) {
  const reduced = usePrefersReducedMotion();
  const [progress, setProgress] = useState<{ key: string; t: number }>({ key: runKey, t: 0 });
  const key = countedKey(runKey, id);
  const counting = !reduced && !counted.has(key);
  useEffect(() => {
    if (!counting) return;
    const total = countMs();
    const start = performance.now();
    let frame = 0;
    const step = () => {
      const t = total <= 0 ? 1 : Math.min(1, (performance.now() - start) / total);
      setProgress({ key: runKey, t });
      if (t >= 1) counted.add(key);
      else frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [counting, runKey, key]);
  if (!counting) return <>{format(cents)}</>;
  const t = progress.key === runKey ? progress.t : 0;
  const shown = BigInt(Math.round(Number(cents) * easeOutCubic(t)));
  return (
    <>
      <span className="mb-sr-only">{format(cents)}</span>
      <span aria-hidden="true">{format(shown)}</span>
    </>
  );
}
