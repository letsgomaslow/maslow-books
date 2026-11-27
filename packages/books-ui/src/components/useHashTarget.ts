import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/**
 * When the URL's hash names `id` (`/settings#taxes`, `/cleanup-tasks#task-<id>`), scrolls that element into view once
 * `ready` (its content has rendered) and moves keyboard focus to it, once per navigation: to its first heading, or,
 * with no heading inside, to the element itself (give it `tabIndex={-1}`). The SPA has no hash handling of its own: a
 * client-side link doesn't scroll, and on a fresh load the element isn't there yet. Other hashes and routes are
 * untouched.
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
    const heading = target.querySelector<HTMLElement>("h1, h2, h3, h4");
    (heading ?? (target.hasAttribute("tabindex") ? target : null))?.focus({ preventScroll: true });
  }, [id, ready, hash, key]);
}

/**
 * A link that names no item moves focus to the page title (the `h1`): one with no hash, on arrival, or one whose hash
 * starts with `prefix` but names nothing on the page (a task already gone). A link that does name an item is
 * `useHashTarget`'s. Waits for `ready`, so the item has had its chance to render; `skip` leaves focus alone (a dialog
 * the link opened has it).
 */
export function useTitleFocusWhenNoTarget(prefix: string, ready: boolean, skip = false): void {
  const { hash } = useLocation();
  const arrived = useRef(false);
  useEffect(() => {
    if (!ready || skip) return;
    const first = !arrived.current;
    arrived.current = true;
    const named = hash.startsWith(`#${prefix}`);
    if (named ? document.getElementById(hash.slice(1)) : !first) return;
    document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [prefix, ready, skip, hash]);
}
