import { useState } from "react";

/** `localStorage` key holding `"1"` while the Categories page shows its accounting details (Code, Normal side). */
export const DETAILS_KEY = "mb-chart-details";

function read(): boolean {
  try {
    return localStorage.getItem(DETAILS_KEY) === "1";
  } catch {
    return false;
  }
}

/** "Show accounting details", remembered in `localStorage` (a private window just forgets it). */
export function useAccountingDetails(): [boolean, (shown: boolean) => void] {
  const [shown, setShown] = useState(read);
  const set = (next: boolean) => {
    setShown(next);
    try {
      if (next) localStorage.setItem(DETAILS_KEY, "1");
      else localStorage.removeItem(DETAILS_KEY);
    } catch {
      // Not remembered: the page still works.
    }
  };
  return [shown, set];
}
