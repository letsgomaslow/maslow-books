import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/**
 * When the URL's hash names `id` (`/settings#tax-money`), scrolls that element into view once `ready` (its content
 * has rendered) and moves focus to its first heading (give it `tabIndex={-1}`), once per navigation. The SPA has no
 * hash handling of its own: a client-side link doesn't scroll, and on a fresh load the element isn't there yet.
 * Other hashes and routes are untouched.
 */
export function useHashTarget(id: string, ready: boolean): void {
  const { hash, key } = useLocation();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || hash !== `#${id}` || handled.current === key) return;
    const target = document.getElementById(id);
    if (!target) return;
    handled.current = key;
    target.scrollIntoView({ block: "start" });
    target.querySelector<HTMLElement>("h1, h2, h3, h4")?.focus({ preventScroll: true });
  }, [id, ready, hash, key]);
}
