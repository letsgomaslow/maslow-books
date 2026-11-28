import type { IsoDate } from "../api/types";
import { formatDate } from "./date";

/**
 * The words for the date the owner's return is filed through (spec §5.3): "Return filed for 2025" when it is a
 * Dec 31, else "Return filed through {date}". No date reads "Return filed for: Not set". The stored value stays a
 * date; only the words change.
 */
export function returnFiled(date: IsoDate | null): { label: string; value: string } {
  if (!date) return { label: "Return filed for", value: "Not set" };
  if (date.endsWith("-12-31")) return { label: "Return filed for", value: date.slice(0, 4) };
  return { label: "Return filed through", value: formatDate(date, "long") };
}
