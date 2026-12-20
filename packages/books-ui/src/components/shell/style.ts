import { useEffect, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router";

/** The app's look: Coach (plain words, area pills) or Classic (sidebar, accounting names first). */
export type BooksStyle = "coach" | "classic";

/** `localStorage` key holding the chosen style; anything else (or nothing) means Coach. */
export const STYLE_STORAGE_KEY = "maslow.books.style";

const STYLE_PARAM = "style";

function isBooksStyle(value: string | null): value is BooksStyle {
  return value === "coach" || value === "classic";
}

/**
 * The stored style, read fresh on every call (nothing is cached, so tests that clear storage start at Coach).
 * Storage can be unavailable (private mode, blocked site data): that reads as Coach.
 */
export function readStoredStyle(): BooksStyle {
  try {
    const value = localStorage.getItem(STYLE_STORAGE_KEY);
    return isBooksStyle(value) ? value : "coach";
  } catch {
    return "coach";
  }
}

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Stores `style` (ignoring storage errors) and re-renders every component using `useBooksStyle`. */
export function setBooksStyle(style: BooksStyle): void {
  try {
    localStorage.setItem(STYLE_STORAGE_KEY, style);
  } catch {
    // Ignored: see readStoredStyle.
  }
  notify();
}

let focusAfterSwitch = false;

/**
 * For the shells' switch buttons ("Classic view", "Coach view"): stores `style` like `setBooksStyle`, and asks the
 * new shell to move focus to its own switch button once it renders (see `takeSwitchFocus`), since the button that had
 * focus is gone with the old shell. Settings › Look uses `setBooksStyle`: its radio stays, so focus stays on it.
 */
export function switchStyle(style: BooksStyle): void {
  if (style === readStoredStyle()) return;
  focusAfterSwitch = true;
  setBooksStyle(style);
}

/** True once after `switchStyle` changed the style (then false until the next switch). */
export function takeSwitchFocus(): boolean {
  const take = focusAfterSwitch;
  focusAfterSwitch = false;
  return take;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changing the style: follow it. A `null` key means that tab cleared all storage.
  const onStorage = (event: StorageEvent) => {
    if (event.key === STYLE_STORAGE_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

const serverStyle = (): BooksStyle => "coach";

/** The current style; needs no provider, so a component rendered alone is Coach. */
export function useBooksStyle(): BooksStyle {
  return useSyncExternalStore(subscribe, readStoredStyle, serverStyle);
}

/**
 * `base` plus Classic's scope class (`mb-app--classic`, theme/classic.css) in Classic, or `base` alone in Coach. For
 * what is portalled to `<body>`, outside the app frame (dialogs, side panels, the category picker), so it takes the
 * same look as the page under it.
 */
export function useStyleScoped(base: string): string {
  return useBooksStyle() === "classic" ? `${base} mb-app--classic` : base;
}

/** True in Classic, where the accounting name comes first and the plain words go underneath. */
export function useAccountingFirst(): boolean {
  return useBooksStyle() === "classic";
}

/** The `style` param in `search`: a valid style, `"invalid"` for any other value, or null when it is absent. */
export function styleFromSearch(search: string): BooksStyle | "invalid" | null {
  const params = new URLSearchParams(search);
  if (!params.has(STYLE_PARAM)) return null;
  const value = params.get(STYLE_PARAM);
  return isBooksStyle(value) ? value : "invalid";
}

/**
 * Applies a `?style=coach|classic` link: stores a valid value, then replaces the address without the param,
 * keeping the path, the other params (the period, filters) and the hash. An unknown value is removed, not stored.
 */
export function StyleFromUrl(): null {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const style = styleFromSearch(search);
    if (style === null) return;
    if (style !== "invalid") setBooksStyle(style);
    const rest = new URLSearchParams(search);
    rest.delete(STYLE_PARAM);
    const query = rest.toString();
    navigate({ pathname, search: query ? `?${query}` : "", hash }, { replace: true });
  }, [pathname, search, hash, navigate]);
  return null;
}
