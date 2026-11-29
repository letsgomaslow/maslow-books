import { useId } from "react";
import { Link } from "react-router";
import {
  useDashboard,
  useMercuryAccounts,
  useMercuryConnection,
  useMercurySyncStatus,
  useNeedsYou,
  useReconciliationAccounts,
  useReconciliationPeriodsOf,
  useSourceAccounts,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { IsoDate, NeedsYouItem } from "../../api/types";
import { Checklist } from "../../components/coach/Checklist";
import { Icon } from "../../components/icons";
import { RetryButton, useLoadFailure } from "../../components/LoadFailure";
import { useQuestionsSummary } from "../../components/shell/useQuestionsCount";
import { plural } from "../reconciliation/reconcileText";
import { taskFix } from "../tasks/taskFix";
import {
  type BankWindow,
  bankWindow,
  comparedInWindow,
  type DataSources,
  freshnessText,
  homeChecks,
  type LetterState,
  letterState,
  NO_DATA_TEXT,
  newestDataAt,
} from "./letterState";
import { booksNotBankTo, mappingRow, matchPaymentTo } from "./NeedsYouList";
import {
  approveHeading,
  booksNotBankText,
  continueText,
  matchPaymentText,
  monthName,
  needsCategoryHeading,
  newMercuryText,
} from "./needsYouText";

/** The range Home's figures and the dashboard's bank-match counts are read for: this month so far. */
export const monthToDate = (today: IsoDate) => ({ from: `${today.slice(0, 7)}-01`, to: today });

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** "Saturday, November 28". */
export function dateLine(today: IsoDate): string {
  const [y, m, d] = today.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)).getUTCDay()];
  return `${weekday}, ${monthName(today, today)} ${d}`;
}

interface Go {
  to: string;
  label: string;
}

/** An action item's words (the Needs you list's own) and where its button goes (the list's own target). */
function itemCopy(item: NeedsYouItem, today: IsoDate): { text: string; go: Go } {
  const questions = { to: "/questions", label: "Open Questions" };
  switch (item.kind) {
    case "continueImport":
      return {
        text: continueText(item.name, item.rows),
        go: { to: `/import/${encodeURIComponent(item.batchId)}`, label: "Continue" },
      };
    case "newMercuryAccount":
      return {
        text: newMercuryText(item.name),
        go: { to: mappingRow(item.mercuryAccountId), label: `Set up ${item.name}` },
      };
    case "booksNotBank":
      return { text: booksNotBankText(item, today), go: { to: booksNotBankTo(item), label: "Fix" } };
    case "toFix": {
      const fix = taskFix({ ...item, id: item.taskId, kind: item.taskKind });
      return { text: item.title, go: { to: fix.to, label: fix.label } };
    }
    case "matchPayment":
      return {
        text: matchPaymentText(item.amountCents, item.invoiceNumber),
        go: { to: matchPaymentTo(item), label: "Match" },
      };
    case "checkAndApprove":
      return { text: approveHeading(item.total), go: questions };
    case "needsCategory":
      return { text: needsCategoryHeading(item.total), go: questions };
    default:
      return { text: "Something needs you.", go: questions };
  }
}

interface Copy {
  headline: string;
  lead: string;
  primary?: Go;
  secondary?: Go;
  checks?: string[];
}

interface CopyContext {
  items: NeedsYouItem[];
  /** What waits on Questions, counted as the badge counts it (the letter's own item among it). */
  count: number;
  /** Receipts waiting for a match; null when that list couldn't be read. */
  receipts: number | null;
  today: IsoDate;
  connected: boolean;
}

const ONLY_THING = "This is the only thing waiting for you.";

/**
 * What else waits on Questions besides the letter's item, counted as the badge counts it and named in its unit: the
 * headline may count transactions ("10 waiting for your OK"), this counts questions (ruling R24).
 */
function oneThingLead(ctx: CopyContext): string {
  if (ctx.receipts === null) return "This needs you first. More may wait on Questions.";
  const others = ctx.count - 1;
  if (others <= 0) return ONLY_THING;
  return `This needs you first. ${others} other ${others === 1 ? "question is" : "questions are"} waiting.`;
}

/** Whether anything besides Needs you waits: receipts to match (unknown counts as maybe). */
function receiptsLine(receipts: number | null): string | null {
  if (receipts === 0) return null;
  if (receipts === null) return "Receipts to match may also wait on Questions.";
  return `${plural(receipts, "receipt")} ${receipts === 1 ? "waits" : "wait"} to be matched on Questions.`;
}

/** The catch-up step for stale or missing data: Sync when Mercury is connected, else a statement. */
function catchUp(connected: boolean): { sentence: string; go?: Go } {
  if (connected) return { sentence: "Press Sync at the top to catch up." };
  return {
    sentence: "Upload your latest statement to catch up.",
    go: { to: "/import", label: "Upload a statement" },
  };
}

/** The letter's words and buttons for its state. */
function letterCopy(state: LetterState, ctx: CopyContext): Copy {
  switch (state.kind) {
    case "cantTell": {
      if (ctx.items.some((i) => i.kind === "syncProblem")) {
        const lead = `${state.missing} Until it's fixed, the figures below may be out of date.`;
        return { headline: "Can't tell yet.", lead, primary: { to: "/questions", label: "See how to fix it" } };
      }
      const step = catchUp(ctx.connected);
      // With no data at all, the no-data text already asks for a statement: the button follows it, unrepeated.
      const repeats = state.missing === NO_DATA_TEXT && !ctx.connected;
      const lead = repeats ? state.missing : `${state.missing} ${step.sentence}`;
      return { headline: "Can't tell yet.", lead, primary: step.go };
    }
    case "oneThing": {
      const { text, go } = itemCopy(state.item, ctx.today);
      const lead = oneThingLead(ctx);
      const more = lead !== ONLY_THING;
      const secondary = more && go.to !== "/questions" ? { to: "/questions", label: "See all" } : undefined;
      return { headline: text, lead, primary: go, secondary };
    }
    case "readyToWrapUp": {
      const month = monthName(state.month, ctx.today);
      return {
        headline: `${month} is ready to wrap up.`,
        lead: `${receiptsLine(ctx.receipts) ?? "Nothing else needs you."} Locking the month stops accidental changes to it.`,
        primary: { to: "/month-end/lock", label: `Wrap up ${month}` },
      };
    }
    case "allClear": {
      const waiting = receiptsLine(ctx.receipts) ?? "Nothing is waiting for you.";
      const covers = state.checks.length > 0 ? " Here is what the app checked, so you know what all clear covers." : "";
      return { headline: "All clear.", lead: `${waiting}${covers}`, checks: state.checks };
    }
  }
}

/**
 * Where the books' data comes from: the accounts, and (for a connected working business) the last good sync and
 * which accounts it fills. Null while any of it loads; a failed connection or Mercury account read counts as none.
 */
function useSources(now: Date) {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working);
  const connected = working && connection.data?.connected === true;
  const sync = useMercurySyncStatus(connected);
  const mapped = useMercuryAccounts(connected);
  const accounts = useSourceAccounts();
  const loading =
    (working && connection.isPending) || (connected && (sync.isPending || mapped.isPending)) || !accounts.data;
  const queries = [accounts, ...(connected ? [sync] : [])];
  if (loading || !accounts.data) return { connected, queries, sources: null };
  const fills = (mapped.data ?? []).filter((m) => m.mapping !== null && !m.ignored && m.sourceAccountId);
  const sources: DataSources = {
    lastOkAt: sync.data?.lastOkAt ?? null,
    mercuryNames: (sync.data?.accounts ?? []).filter((a) => a.status === "synced").map((a) => a.name),
    mercurySourceIds: new Set(fills.map((m) => m.sourceAccountId ?? "")),
    accounts: accounts.data,
    now,
  };
  return { connected, queries, sources };
}

/**
 * Whether a statement in the bank match's window was really compared (ruling R26): each live account's periods for
 * the year the window ends in, read only for a window the dashboard finds nothing off in (`bank`). Null while they
 * load; a failed read counts as not compared. A window over a year end can only miss a claim, never make a false one.
 */
function useBankCompared(bank: BankWindow | null): boolean | null {
  const accounts = useReconciliationAccounts(bank !== null);
  const ids = (accounts.data ?? []).filter((a) => !a.archived).map((a) => a.sourceAccountId);
  const periods = useReconciliationPeriodsOf(bank ? ids : [], bank ? Number(bank.through.slice(0, 4)) : null);
  if (!bank) return false;
  if (accounts.isPending || periods.some((q) => q.isPending)) return null;
  return periods.some((q) => q.data !== undefined && comparedInWindow(q.data, bank));
}

/** Everything the letter reads, and its state once all of it has loaded (`ready` is null until then). */
function useLetter(today: IsoDate, readOnly: boolean, now: Date) {
  const { company } = useCompany();
  const { connected, queries, sources } = useSources(now);
  const needs = useNeedsYou(!readOnly);
  const summary = useQuestionsSummary();
  const dashboard = useDashboard(monthToDate(today));
  const match = dashboard.data?.attention ?? null;
  const dates = { today, closeDate: company?.closeDate ?? null, booksStartDate: company?.booksStartDate ?? today };
  // Only a window with nothing off and nothing missing can be claimed: only then is it worth reading the periods.
  const clean = match !== null && match.bankMismatch === 0 && match.noStatement === 0;
  const compared = useBankCompared(!readOnly && clean ? bankWindow(dates) : null);
  const failure = useLoadFailure([...queries, ...(readOnly ? [] : [needs])]);
  const freshness = sources ? freshnessText(sources) : null;
  const waiting = (!readOnly && summary.count === null) || dashboard.isPending || compared === null;
  if (failure || waiting || !sources) return { failure, freshness, ready: null };
  const items = needs.data?.items ?? [];
  const checks = homeChecks({ ...sources, ...dates, match, compared });
  const state = letterState({ items, newestDataAt: newestDataAt(sources.lastOkAt, sources.accounts), today, checks });
  // A failed receipts read is "unknown", never "none".
  const ctx = { items, count: summary.count ?? 0, receipts: summary.receipts, today, connected };
  return { failure, freshness, ready: { state, ctx } };
}

function Buttons({ copy }: { copy: Copy }) {
  if (!copy.primary && !copy.secondary) return null;
  return (
    <div className="mb-letter__actions">
      {copy.primary ? (
        <Link className="mb-button mb-button--primary mb-button--lg" to={copy.primary.to}>
          {copy.primary.label}
        </Link>
      ) : null}
      {copy.secondary ? (
        <Link className="mb-button mb-button--secondary mb-button--lg" to={copy.secondary.to}>
          {copy.secondary.label}
        </Link>
      ) : null}
    </div>
  );
}

function Freshness({ text }: { text: string }) {
  return (
    <p className="mb-letter__freshness">
      <Icon name="clock" size={14} />
      <span>{text}</span>
    </p>
  );
}

const READ_ONLY: Copy = {
  headline: "A read-only copy of the books.",
  lead: "Nothing here needs you, and nothing here can change.",
};

/**
 * The letter (spec §6.1, §8.2): the date, a headline in one of four states, one or two sentences, up to two buttons
 * that go somewhere (never a write), the checks behind "All clear", and the freshness line. Its headline is the page's
 * h1. The read-only mirror gets a note instead: nothing in it needs the owner, and nothing can be fixed there.
 */
export function Letter({ today, readOnly, now = new Date() }: { today: IsoDate; readOnly: boolean; now?: Date }) {
  const id = useId();
  const { failure, freshness, ready } = useLetter(today, readOnly, now);
  let copy: Copy | null = null;
  if (ready) copy = readOnly ? READ_ONLY : letterCopy(ready.state, ready.ctx);
  else if (failure) {
    copy = { headline: "Can't tell yet.", lead: "The app couldn't read what it needs to check your books." };
  }
  return (
    <section className="mb-letter" aria-labelledby={id}>
      <p className="mb-letter__date">{dateLine(today)}</p>
      <h1 id={id} className="mb-letter__headline" tabIndex={-1}>
        {copy ? copy.headline : "Home"}
      </h1>
      <p className="mb-letter__lead">{copy ? copy.lead : "Loading…"}</p>
      {failure && !ready ? (
        <div className="mb-letter__actions">
          <RetryButton failure={failure} />
        </div>
      ) : null}
      {copy && !readOnly ? <Buttons copy={copy} /> : null}
      {copy?.checks && copy.checks.length > 0 ? (
        <Checklist items={copy.checks.map((title) => ({ state: "done" as const, title }))} />
      ) : null}
      {freshness ? <Freshness text={freshness} /> : null}
      {failure && !freshness ? <Freshness text="The app couldn't read when your data last arrived." /> : null}
    </section>
  );
}
