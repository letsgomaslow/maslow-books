import type { MercurySyncAccount, MercurySyncAccountStatus } from "../../../api/types";

const STATUS_TEXT: Record<Exclude<MercurySyncAccountStatus, "awaitingStatement">, string> = {
  synced: "Synced",
  needsMapping: "Needs mapping",
  paused: "Paused: can't tell this card's charges from its payments yet",
  error: "Error",
};

/** An account's sync status, as text (never a color alone). */
export const syncStatusText = (a: Pick<MercurySyncAccount, "status" | "needsReview">): string =>
  a.status === "awaitingStatement"
    ? `Waiting for the first statement: ${a.needsReview} waiting for your OK`
    : STATUS_TEXT[a.status];

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export const newTransactions = (accounts: MercurySyncAccount[]): string =>
  plural(
    accounts.reduce((n, a) => n + a.posted, 0),
    "new transaction",
    "new transactions",
  );

const sameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** `today at 9:02 AM`, `yesterday at 9:02 AM` or `Mar 3 at 9:02 AM`, on the owner's local clock. */
export function syncedWhen(iso: string, now: Date): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(at, now)) return `today at ${time}`;
  if (sameDay(at, yesterday)) return `yesterday at ${time}`;
  return `${MONTHS[at.getMonth()]} ${at.getDate()} at ${time}`;
}
