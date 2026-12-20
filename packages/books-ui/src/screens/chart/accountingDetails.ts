import { useState } from "react";

/**
 * `localStorage` key holding `"1"` while the Categories page shows its accounting details (Code, Normal side) and
 * `"0"` once they were turned off. Unset, the style's default applies.
 */
export const DETAILS_KEY = "mb-chart-details";

function read(shownByDefault: boolean): boolean {
  try {
    const stored = localStorage.getItem(DETAILS_KEY);
    return stored === null ? shownByDefault : stored === "1";
  } catch {
    return shownByDefault;
  }
}

/**
 * "Show accounting details", remembered in `localStorage` (a private window just forgets it). Until it is changed it
 * follows `shownByDefault`: off in Coach, on in Classic, whose chart of accounts shows Code and Normal side as on
 * 2026-11-27 (D3).
 */
export function useAccountingDetails(shownByDefault = false): [boolean, (shown: boolean) => void] {
  const [shown, setShown] = useState(() => read(shownByDefault));
  const set = (next: boolean) => {
    setShown(next);
    try {
      localStorage.setItem(DETAILS_KEY, next ? "1" : "0");
    } catch {
      // Not remembered: the page still works.
    }
  };
  return [shown, set];
}
