import { type RefObject, useEffect, useRef } from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export function focusableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest("[inert], [hidden]"),
  );
}

/**
 * While `active`: moves focus into `ref` (its first focusable, else the container), keeps Tab and Shift+Tab
 * cycling inside, calls `onEscape` on Esc, and on deactivation returns focus to whatever had it before
 * (the trigger), if that element is still in the document.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, onEscape: () => void): void {
  const onEscapeRef = useRef(onEscape);
  useEffect(() => {
    onEscapeRef.current = onEscape;
  });

  useEffect(() => {
    const container = ref.current;
    if (!active || !container) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (container.querySelector<HTMLElement>("[data-autofocus]") ?? focusableIn(container)[0] ?? container).focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && ownsOpenPopup(container, e.target)) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onEscapeRef.current();
      } else if (e.key === "Tab") {
        wrapTab(container, e);
      }
    };
    container.addEventListener("keydown", onKeyDown);
    return () => {
      container.removeEventListener("keydown", onKeyDown);
      if (previous?.isConnected) previous.focus();
    };
  }, [active, ref]);
}

/**
 * Esc belongs to an open popup inside the trap first (a combobox, menu or disclosure marks itself with
 * `aria-expanded="true"`). This native listener runs before React's delegated handlers, so it must step
 * aside rather than close the whole panel and discard its edits.
 */
function ownsOpenPopup(container: HTMLElement, target: EventTarget | null): boolean {
  const owner = target instanceof Element ? target.closest('[aria-expanded="true"]') : null;
  return owner !== null && owner !== container && container.contains(owner);
}

function wrapTab(container: HTMLElement, e: KeyboardEvent): void {
  const items = focusableIn(container);
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) {
    e.preventDefault();
    return;
  }
  const current = document.activeElement;
  if (e.shiftKey && (current === first || current === container)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && current === last) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * When a dialog or panel keyed by `openValue` closes and focus had nowhere to return (it opened from a link,
 * or its trigger left the page), focus the screen's heading. Runs after the overlay's own focus return.
 */
export function useFocusHeadingOnClose(openValue: string | null): void {
  const wasOpen = useRef(false);
  useEffect(() => {
    if (openValue !== null) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) document.querySelector<HTMLElement>("h1")?.focus();
  }, [openValue]);
}
