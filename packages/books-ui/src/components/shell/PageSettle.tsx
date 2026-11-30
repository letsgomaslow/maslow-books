import { type ReactNode, useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router";
import { usePrefersReducedMotion } from "../motion";

/** At most this many sections step in; the rest appear with the last one (6 × 70ms keeps it under 420ms). */
const MAX_STEPS = 6;

/** The page's top-level sections: the children of the routed content, looking through one wrapping element. */
function sectionsOf(host: HTMLElement): HTMLElement[] {
  let level = [...host.children];
  if (level.length === 1 && level[0]) level = [...level[0].children];
  return level.filter((el): el is HTMLElement => el instanceof HTMLElement);
}

/**
 * Makes each route's sections fade up one after another when the route is entered (spec §6 #7): `mb-settle` and a
 * step index (`--settle-i`) go on the first six, once per pathname. A change of the query string or a refetch leaves
 * them alone. The host has no box of its own, so layout is unchanged. Nothing is added under reduced motion.
 */
export function PageSettle({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const reduced = usePrefersReducedMotion();
  const host = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the pathname is the trigger; the sections are read from the DOM
  useLayoutEffect(() => {
    if (reduced || !host.current) return;
    sectionsOf(host.current)
      .slice(0, MAX_STEPS)
      .forEach((el, index) => {
        el.style.setProperty("--settle-i", String(index));
        el.classList.add("mb-settle");
      });
  }, [pathname, reduced]);
  return (
    <div ref={host} className="mb-settle-host">
      {children}
    </div>
  );
}
