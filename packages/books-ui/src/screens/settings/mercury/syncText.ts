import type { MercurySyncAccount, MercurySyncAccountStatus, MercurySyncStatus } from "../../../api/types";

const STATUS_TEXT: Record<Exclude<MercurySyncAccountStatus, "awaitingStatement">, string> = {
  synced: "Synced",
  needsMapping: "Needs mapping",
  paused: "Paused: card sign",
  error: "Error",
};

/** An account's sync status, as text (never a color alone). */
export const syncStatusText = (a: Pick<MercurySyncAccount, "status" | "needsReview">): string =>
  a.status === "awaitingStatement"
    ? `Waiting for first statement check: review ${a.needsReview} staged`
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

/** `just now`, `12 min ago`, `2 h ago`, `3 d ago`. */
export function syncedAgo(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

/** The header's one line: a paused account or a stopped run first, else how long ago it synced. */
export function indicatorText(s: MercurySyncStatus, now: Date): string {
  if (s.accounts.some((a) => a.status === "paused")) return "Sync paused — see Settings";
  if (s.accounts.some((a) => a.status === "awaitingStatement")) return "Sync needs review — see Settings";
  if (s.lastRun?.ok === false) return "Sync stopped — see Settings";
  if (s.lastOkAt) return `Synced ${syncedAgo(s.lastOkAt, now)}`;
  return "Not synced yet";
}

/** Home's "Mercury sync" value: what needs the owner, else when it last synced. */
export function attentionText(s: MercurySyncStatus, now: Date): string {
  const paused = s.accounts.filter((a) => a.status === "paused").length;
  if (paused > 0) return `Paused: ${plural(paused, "account", "accounts")}`;
  const waiting = s.accounts.filter((a) => a.status === "awaitingStatement").length;
  if (waiting > 0) return `Waiting for a statement check: ${plural(waiting, "account", "accounts")}`;
  if (s.lastRun?.ok === false) return "Stopped";
  return s.lastOkAt ? `Synced ${syncedAgo(s.lastOkAt, now)}` : "Not synced yet";
}
