import type { AiErrorCode, ApproveSource, CategorizeOutcome, IsoDate, NeedsYouItem } from "../../api/types";
import { type CentsInput, dollars } from "../../format/money";
import { plural } from "../reconciliation/reconcileText";
import { aiErrorReason } from "../settings/ai/lastRun";
import { syncedWhen } from "../settings/mercury/syncText";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Who chose a waiting row's category, as the list labels it (spec §5.3.5). */
export const SOURCE_LABEL: Record<ApproveSource, string> = {
  aiUnsure: "AI · not sure",
  ai: "AI",
  sameAsLast: "Same as last time",
  rule: "Your rule",
  matched: "Matched",
  imported: "Imported",
};

/** `November` for a month (`YYYY-MM` or a date in it) in `today`'s year, else `November 2025`. */
export function monthName(month: string, today: IsoDate): string {
  const year = month.slice(0, 4);
  const name = MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;
  return year === today.slice(0, 4) ? name : `${name} ${year}`;
}

export { dollars };

export const rowsText = (n: number): string => plural(n, "row");

export const continueText = (name: string, rows: number): string =>
  `Continue where you left off: ${name}, ${rowsText(rows)}`;

export const aiNoteText = (code: AiErrorCode): string =>
  `AI couldn't categorize this time (${aiErrorReason(code)}). These are below as 'Needs a category'.`;

export const newMercuryText = (name: string): string => `New in Mercury: ${name}`;

export const matchPaymentText = (amountCents: CentsInput, invoiceNumber: string | null): string =>
  `Match a payment to an invoice (${dollars(amountCents)} for ${invoiceNumber ?? "an invoice"})`;

type BooksNotBank = Extract<NeedsYouItem, { kind: "booksNotBank" }>;

export const booksNotBankText = (item: BooksNotBank, today: IsoDate): string =>
  `${item.accountName}, ${monthName(item.endDate, today)}: books ${dollars(item.booksCents)}, bank ${dollars(item.bankCents)}`;

export const approveHeading = (n: number): string => `${n} waiting for your OK: check and approve`;

export const needsCategoryHeading = (n: number): string => `${n} need a category`;

/**
 * What "Categorize for you" did, in one or two sentences; null when it had nothing to do. Every row it filled still
 * waits for the owner's OK, so the words say "suggested", never "done".
 */
export function categorizeOutcomeText(o: CategorizeOutcome): string | null {
  const filled = o.sameAsLast + (o.status === "done" ? o.ai : 0);
  const left = o.left > 0 ? `${o.left} still need a category.` : "";
  if (o.status === "aiFailed") {
    const head = filled > 0 ? `Filled ${o.sameAsLast} the same as last time. ` : "";
    return `${head}AI couldn't suggest categories: ${aiErrorReason(o.code)}. ${left}`.trim();
  }
  if (filled === 0 && o.left === 0) return null;
  if (o.status === "aiOff") {
    const head = o.sameAsLast > 0 ? `Filled ${o.sameAsLast} the same as last time. ` : "";
    return `${head}${left} AI suggestions are off (Settings › AI).`.replace(/\s+/g, " ").trim();
  }
  const parts = [o.sameAsLast > 0 ? `${o.sameAsLast} the same as last time` : "", o.ai > 0 ? `${o.ai} by AI` : ""];
  const how = parts.filter(Boolean).join(", ");
  const head = filled > 0 ? `Suggested categories for ${filled} (${how}). They wait for your OK in Questions. ` : "";
  return `${head}${left}`.trim();
}

export const LOCKED_NOTE = "In a locked month. Unlock to change";

export const cpaText = (stepsLeft: number, who: string): string =>
  `Ready for ${who}: ${plural(stepsLeft, "step")} left`;

/** "All caught up. Synced today at 9:02 AM." (no "Synced" before a first good sync). */
export const caughtUpText = (syncedAt: string | null, now: Date): string =>
  syncedAt ? `All caught up. Synced ${syncedWhen(syncedAt, now)}.` : "All caught up.";
