import type { IsoDate, NeedsYouItem, SourceAccount } from "../../api/types";
import { addDays, addMonths, formatDate, lastDay, monthOf, todayIso } from "../../format/date";
import { plainStoredError } from "../../format/plainError";
import { syncedWhen } from "../settings/mercury/syncText";
import { monthName } from "./needsYouText";

/** The letter's four states (spec §6.1). The first matching rule wins. */
export type LetterState =
  | { kind: "cantTell"; missing: string }
  | { kind: "oneThing"; item: NeedsYouItem }
  | { kind: "readyToWrapUp"; month: string }
  | { kind: "allClear"; checks: string[] };

export interface LetterInput {
  /** The Needs you items, in the engine's order. */
  items: NeedsYouItem[];
  /** The day of the newest sync or import (an ISO date); null when there is neither. */
  newestDataAt: IsoDate | null;
  today: IsoDate;
  /** What the app checked; only the ones that `ran` (with fresh data) are listed. */
  checks: { label: string; ran: boolean }[];
}

/** Items that ask the owner to act, in no particular order: the letter names the first one in the list's order. */
const ACTION_KINDS: ReadonlySet<NeedsYouItem["kind"]> = new Set([
  "continueImport",
  "newMercuryAccount",
  "booksNotBank",
  "toFix",
  "matchPayment",
  "checkAndApprove",
  "needsCategory",
]);

/** Data older than this many days can't say the books are fine. */
const FRESH_DAYS = 7;

export const NO_DATA_TEXT =
  "Nothing has been synced or imported yet. Connect your bank or upload a statement so the app has something to check.";

/** Whether `date` is within `FRESH_DAYS` of `today`. */
const isFresh = (date: IsoDate, today: IsoDate): boolean => date >= addDays(today, -FRESH_DAYS);

/** Which letter Home shows (spec §6.1). `aiNote` and `cpaReady` never change it. */
export function letterState({ items, newestDataAt, today, checks }: LetterInput): LetterState {
  const problem = items.find((i) => i.kind === "syncProblem");
  if (problem?.kind === "syncProblem") {
    return { kind: "cantTell", missing: plainStoredError(problem.code, problem.message).message };
  }
  if (newestDataAt === null) return { kind: "cantTell", missing: NO_DATA_TEXT };
  if (!isFresh(newestDataAt, today)) {
    return { kind: "cantTell", missing: `The newest bank data is from ${formatDate(newestDataAt, "short")}.` };
  }
  const action = items.find((i) => ACTION_KINDS.has(i.kind));
  if (action) return { kind: "oneThing", item: action };
  const ready = items.find((i) => i.kind === "readyToLock");
  if (ready?.kind === "readyToLock") return { kind: "readyToWrapUp", month: ready.month };
  return { kind: "allClear", checks: checks.filter((c) => c.ran).map((c) => c.label) };
}

/** Accounts the books still keep (archived ones say nothing about today). */
const live = (accounts: SourceAccount[]): SourceAccount[] => accounts.filter((a) => !a.archived);

/** The newest of the last good Mercury sync (on the owner's local clock) and the newest import; null for neither. */
export function newestDataAt(lastOkAt: string | null, accounts: SourceAccount[]): IsoDate | null {
  const dates = live(accounts).flatMap((a) => (a.lastImport ? [a.lastImport.date] : []));
  if (lastOkAt) dates.push(todayIso(new Date(lastOkAt)));
  return dates.reduce<IsoDate | null>((newest, d) => (newest === null || d > newest ? d : newest), null);
}

/** `A`, `A and B`, `A, B and C`. */
export function namesText(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** `Nov 3` in today's year, else `Nov 3, 2025`. */
const dayText = (date: IsoDate, today: IsoDate): string =>
  formatDate(date, date.slice(0, 4) === today.slice(0, 4) ? "short" : "long");

/** Where the letter's data comes from: the last Mercury sync, and the accounts with imported data. */
export interface DataSources {
  lastOkAt: string | null;
  /** The Mercury accounts the sync keeps. */
  mercuryNames: string[];
  accounts: SourceAccount[];
  now: Date;
}

/** The newest import among `accounts`, or null. */
function newestImport(accounts: SourceAccount[]): IsoDate | null {
  return newestDataAt(null, accounts);
}

/** "Based on Checking and Amex, synced today at 7:42 AM." Always a sentence, even with no data (spec §6.1). */
export function freshnessText({ lastOkAt, mercuryNames, accounts, now }: DataSources): string {
  const withData = live(accounts).filter((a) => a.lastImport !== null);
  const names = withData.map((a) => a.name);
  if (lastOkAt) {
    const from = names.length > 0 ? names : mercuryNames.length > 0 ? mercuryNames : ["Mercury"];
    return `Based on ${namesText(from)}, synced ${syncedWhen(lastOkAt, now)}.`;
  }
  const newest = newestImport(withData);
  if (newest === null) return "No bank data yet: nothing has been synced or imported.";
  return `Based on ${namesText(names)}, last statement imported ${dayText(newest, todayIso(now))}.`;
}

/** What the dashboard says about matching the bank, after the last lock through the end of last month. */
export interface BankMatch {
  bankMismatch: number;
  noStatement: number;
}

/**
 * The checks the all-clear letter may list, each marked `ran` only when the app really checked it with fresh data:
 * a recent sync or import, last month locked, and every statement since the lock matching the books. A match check
 * over an empty window (last month already locked) checked nothing, so it is never claimed.
 */
export function homeChecks(
  sources: DataSources & { today: IsoDate; closeDate: IsoDate | null; match: BankMatch | null },
): { label: string; ran: boolean }[] {
  const { lastOkAt, mercuryNames, accounts, now, today, closeDate, match } = sources;
  const checks: { label: string; ran: boolean }[] = [];
  // The newest data is a fresh sync or a fresh import: whichever it is, it is listed.
  if (lastOkAt && isFresh(todayIso(new Date(lastOkAt)), today)) {
    const names = mercuryNames.length > 0 ? namesText(mercuryNames) : "Mercury";
    checks.push({ label: `${names} synced ${syncedWhen(lastOkAt, now)}`, ran: true });
  } else {
    const recent = live(accounts).filter((a) => a.lastImport && isFresh(a.lastImport.date, today));
    const newest = newestImport(recent);
    const names = namesText(recent.map((a) => a.name));
    const label = newest ? `Statements imported for ${names}, the newest on ${dayText(newest, today)}` : "";
    checks.push({ label, ran: newest !== null });
  }
  const lastMonthEnd = lastDay(addMonths(monthOf(today), -1));
  const locked = closeDate !== null && closeDate >= lastMonthEnd;
  checks.push({ label: `${monthName(lastMonthEnd, today)} is locked`, ran: locked });
  // With no account holding data there is nothing to compare, so a clean count proves nothing.
  const compared = live(accounts).some((a) => a.lastImport !== null);
  const matched = match !== null && match.bankMismatch === 0 && match.noStatement === 0;
  checks.push({
    label: `Your books match the bank statements through ${dayText(lastMonthEnd, today)}`,
    ran: !locked && compared && matched,
  });
  return checks;
}
