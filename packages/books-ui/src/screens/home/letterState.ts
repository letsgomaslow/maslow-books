import type { IsoDate, NeedsYouItem, ReconcilePeriodStatus, SourceAccount } from "../../api/types";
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

/** `Nov 3` in today's year, else `Nov 3, 2025`. */
const dayText = (date: IsoDate, today: IsoDate): string =>
  formatDate(date, date.slice(0, 4) === today.slice(0, 4) ? "short" : "long");

/** Which letter Home shows (spec §6.1). `aiNote` and `cpaReady` never change it. */
export function letterState({ items, newestDataAt, today, checks }: LetterInput): LetterState {
  const problem = items.find((i) => i.kind === "syncProblem");
  if (problem?.kind === "syncProblem") {
    return { kind: "cantTell", missing: plainStoredError(problem.code, problem.message).message };
  }
  if (newestDataAt === null) return { kind: "cantTell", missing: NO_DATA_TEXT };
  if (!isFresh(newestDataAt, today)) {
    return { kind: "cantTell", missing: `Your bank data was last updated ${dayText(newestDataAt, today)}.` };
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

/** Where the letter's data comes from: the last Mercury sync, and the accounts with imported data. */
export interface DataSources {
  lastOkAt: string | null;
  /** The Mercury accounts the last sync kept (Mercury's names), for when no mapped account is in the books yet. */
  mercuryNames: string[];
  /** The books' accounts the Mercury sync fills (each mapped Mercury account's source account). */
  mercurySourceIds: ReadonlySet<string>;
  accounts: SourceAccount[];
  now: Date;
}

/** The newest import among `accounts`, or null. */
function newestImport(accounts: SourceAccount[]): IsoDate | null {
  return newestDataAt(null, accounts);
}

/**
 * Live accounts split into those the Mercury sync fills and those with uploaded statements. Before a good sync,
 * every account with data counts by its statements.
 */
function splitAccounts({ accounts, mercurySourceIds, lastOkAt }: DataSources) {
  const bySync = (a: SourceAccount): boolean => lastOkAt !== null && mercurySourceIds.has(a.id);
  return {
    synced: live(accounts).filter(bySync),
    uploaded: live(accounts).filter((a) => a.lastImport !== null && !bySync(a)),
  };
}

/** `A, B, and C` for clauses that hold their own commas. */
const clausesText = (parts: string[]): string =>
  parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;

/**
 * "Based on Checking, synced today at 7:42 AM, and Amex, statement added Nov 3." Synced accounts carry the sync time,
 * uploaded ones each their own latest statement, so a stale upload never hides behind a fresh sync. Always a
 * sentence, even with no data (spec §6.1).
 */
export function freshnessText(sources: DataSources): string {
  const { lastOkAt, mercuryNames, now } = sources;
  const today = todayIso(now);
  const { synced, uploaded } = splitAccounts(sources);
  const parts: string[] = [];
  if (lastOkAt) {
    const names = synced.length > 0 ? synced.map((a) => a.name) : mercuryNames.length > 0 ? mercuryNames : ["Mercury"];
    parts.push(`${namesText(names)}, synced ${syncedWhen(lastOkAt, now)}`);
  }
  for (const a of uploaded) {
    if (a.lastImport) parts.push(`${a.name}, statement added ${dayText(a.lastImport.date, today)}`);
  }
  if (parts.length === 0) return "No bank data yet: nothing has been synced or imported.";
  return `Based on ${clausesText(parts)}.`;
}

/** What the dashboard says about matching the bank, after the last lock through the end of last month. */
export interface BankMatch {
  bankMismatch: number;
  noStatement: number;
}

/** The months the bank match covers: after `after` (the lock; null for the books' start) through `through`. */
export interface BankWindow {
  after: IsoDate | null;
  through: IsoDate;
}

/** The end of the month before `today`'s. */
const lastMonthEndOf = (today: IsoDate): IsoDate => lastDay(addMonths(monthOf(today), -1));

/**
 * The bank match's window (the dashboard's): after the lock, from the books' start, through the end of last month.
 * Null when it holds no month: last month is locked, or the books start after it.
 */
export function bankWindow(facts: { today: IsoDate; closeDate: IsoDate | null; booksStartDate: IsoDate }) {
  const through = lastMonthEndOf(facts.today);
  if (facts.closeDate !== null && facts.closeDate >= through) return null;
  if (facts.booksStartDate > through) return null;
  return { after: facts.closeDate, through } satisfies BankWindow;
}

/**
 * Whether some period ending in `window` was compared with its statement and matched: books and statement level
 * (`ready`) or marked as matching (`reconciled`). A period with no statement and nothing in it (`nothingToReconcile`)
 * compared nothing, so a window of only those is no match at all (ruling R26).
 */
export function comparedInWindow(
  periods: readonly { endDate: IsoDate; status: ReconcilePeriodStatus }[],
  window: BankWindow,
): boolean {
  return periods.some(
    (p) =>
      (p.status === "ready" || p.status === "reconciled") &&
      p.endDate <= window.through &&
      (window.after === null || p.endDate > window.after),
  );
}

export interface CheckFacts extends DataSources {
  today: IsoDate;
  closeDate: IsoDate | null;
  booksStartDate: IsoDate;
  match: BankMatch | null;
  /** Whether a statement in the window was really compared (`comparedInWindow` over the accounts' periods). */
  compared: boolean;
}

/** The fresh sync and the fresh uploads: whichever brought the newest data is listed. */
function freshnessChecks(facts: CheckFacts): { label: string; ran: boolean }[] {
  const { lastOkAt, mercuryNames, now, today } = facts;
  const checks: { label: string; ran: boolean }[] = [];
  if (lastOkAt) {
    const names = mercuryNames.length > 0 ? namesText(mercuryNames) : "Mercury";
    const fresh = isFresh(todayIso(new Date(lastOkAt)), today);
    checks.push({ label: `${names} synced ${syncedWhen(lastOkAt, now)}`, ran: fresh });
  }
  const recent = splitAccounts(facts).uploaded.filter((a) => a.lastImport && isFresh(a.lastImport.date, today));
  const newest = newestImport(recent);
  const label = `Statements added for ${namesText(recent.map((a) => a.name))}, the newest on ${newest ? dayText(newest, today) : ""}`;
  checks.push({ label, ran: newest !== null });
  return checks;
}

/**
 * The checks the all-clear letter may list, each marked `ran` only when the app really checked it with fresh data:
 * a recent sync or upload, last month locked, and every statement since the lock matching the books. The match is
 * claimed only when its window holds a month, the dashboard finds nothing off and nothing missing, and at least one
 * statement in the window was compared (`compared`): otherwise the dashboard's 0 / 0 compared nothing.
 */
export function homeChecks(facts: CheckFacts): { label: string; ran: boolean }[] {
  const { today, match, compared } = facts;
  const checks = freshnessChecks(facts);
  const lastMonthEnd = lastMonthEndOf(today);
  const locked = facts.closeDate !== null && facts.closeDate >= lastMonthEnd;
  checks.push({ label: `${monthName(lastMonthEnd, today)} is locked`, ran: locked });
  const matched = match !== null && match.bankMismatch === 0 && match.noStatement === 0;
  checks.push({
    label: `Your books match the bank statements through ${dayText(lastMonthEnd, today)}`,
    ran: bankWindow(facts) !== null && matched && compared,
  });
  return checks;
}
