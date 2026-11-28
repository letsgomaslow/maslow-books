import type { AiErrorCode, ApproveSource, IsoDate, NeedsYouItem } from "../../api/types";
import { type CentsInput, formatCents, toBigCents } from "../../format/money";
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

/** `$1,234.50`, or `-$1.00` for a negative amount. */
export function dollars(cents: CentsInput): string {
  const value = toBigCents(cents);
  return value < 0n ? `-$${formatCents(-value)}` : `$${formatCents(value)}`;
}

export const rowsText = (n: number): string => plural(n, "row");

export const continueText = (name: string, rows: number): string =>
  `Continue where you left off: ${name}, ${rowsText(rows)}`;

export const aiNoteText = (code: AiErrorCode): string =>
  `AI couldn't categorize this time (${aiErrorReason(code)}). These are below as 'Needs a category'.`;

type BooksNotBank = Extract<NeedsYouItem, { kind: "booksNotBank" }>;

export const booksNotBankText = (item: BooksNotBank, today: IsoDate): string =>
  `${item.accountName}, ${monthName(item.endDate, today)}: books ${dollars(item.booksCents)}, bank ${dollars(item.bankCents)}`;

export const approveHeading = (n: number): string => `${n} waiting for your OK: check and approve`;

export const needsCategoryHeading = (n: number): string => `${n} need a category`;

export const LOCKED_NOTE = "In a locked month. Unlock to change";

export const cpaText = (stepsLeft: number): string => `Ready for your CPA: ${plural(stepsLeft, "step")} left`;

/** "All caught up. Synced today at 9:02 AM." (no "Synced" before a first good sync). */
export const caughtUpText = (syncedAt: string | null, now: Date): string =>
  syncedAt ? `All caught up. Synced ${syncedWhen(syncedAt, now)}.` : "All caught up.";
