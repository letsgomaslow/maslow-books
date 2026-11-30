import { type ReactNode, useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router";
import { forgetCountedFigures } from "../CountUp";
import { usePrefersReducedMotion } from "../motion";

/** At most this many sections step in per visit (6 steps of `--coach-settle-step` plus the fade stay within 420ms). */
const MAX_STEPS = 6;

/** Sections that show up this long after the route changed (a page that loads first) still settle in. */
const LATE_MS = 600;

/** The page's top-level sections: the children of the routed content, looking through one wrapping element. */
function sectionsOf(host: HTMLElement): HTMLElement[] {
  let level = [...host.children];
  if (level.length === 1 && level[0]) level = [...level[0].children];
  return level.filter((el): el is HTMLElement => el instanceof HTMLElement);
}

/**
 * Makes each route's sections fade up one after another when the route is entered (spec §6 #7): `mb-settle` and a
 * step index (`--settle-i`) go on the first six, once per pathname. Sections that mount within 600ms after the route
 * changed (data-first pages show "Loading…" first) settle in too; after that, a refetch or a change of the query
 * string leaves everything alone. The host has no box of its own, so layout is unchanged. Nothing is added under
 * reduced motion. Leaving the route also lets the count-up figures count again on the next visit.
 */
export function PageSettle({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const reduced = usePrefersReducedMotion();
  const host = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the pathname is the trigger; the sections are read from the DOM
  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    const forget = () => forgetCountedFigures();
    if (reduced) return forget;
    const settled = new WeakSet<HTMLElement>();
    let steps = 0;
    const settle = () => {
      const fresh = sectionsOf(root)
        .filter((el) => !settled.has(el))
        .slice(0, MAX_STEPS - steps);
      fresh.forEach((el, index) => {
        settled.add(el);
        el.style.setProperty("--settle-i", String(index));
        el.classList.add("mb-settle");
      });
      steps += fresh.length;
    };
    settle();
    const observer = new MutationObserver(() => {
      if (steps >= MAX_STEPS) observer.disconnect();
      else settle();
    });
    observer.observe(root, { childList: true, subtree: true });
    const stop = setTimeout(() => observer.disconnect(), LATE_MS);
    return () => {
      clearTimeout(stop);
      observer.disconnect();
      forget();
    };
  }, [pathname, reduced]);
  return (
    <div ref={host} className="mb-settle-host">
      {children}
    </div>
  );
}
