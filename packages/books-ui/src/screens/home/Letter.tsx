import { useId } from "react";
import { Link } from "react-router";
import {
  useDashboard,
  useMercuryConnection,
  useMercurySyncStatus,
  useNeedsYou,
  useSourceAccounts,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { IsoDate, NeedsYouItem } from "../../api/types";
import { Checklist } from "../../components/coach/Checklist";
import { Icon } from "../../components/icons";
import { RetryButton, useLoadFailure } from "../../components/LoadFailure";
import { taskFix } from "../tasks/taskFix";
import { freshnessText, homeChecks, type LetterState, letterState, newestDataAt } from "./letterState";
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

/** What waits behind the first thing, on Questions (`aiNote` and `cpaReady` aren't questions). */
const waitingCount = (items: NeedsYouItem[]): number =>
  items.filter((i) => i.kind !== "aiNote" && i.kind !== "cpaReady").length;

/** The catch-up step for stale or missing data: Sync when Mercury is connected, else a statement. */
function catchUp(connected: boolean): { sentence: string; go?: Go } {
  if (connected) return { sentence: "Press Sync at the top to catch up." };
  return {
    sentence: "Upload your latest statement to catch up.",
    go: { to: "/import", label: "Upload a statement" },
  };
}

/** The letter's words and buttons for its state. */
function letterCopy(state: LetterState, ctx: { items: NeedsYouItem[]; today: IsoDate; connected: boolean }): Copy {
  switch (state.kind) {
    case "cantTell": {
      if (ctx.items.some((i) => i.kind === "syncProblem")) {
        const lead = `${state.missing} Until it's fixed, the figures below may be out of date.`;
        return { headline: "Can't tell yet.", lead, primary: { to: "/questions", label: "See how to fix it" } };
      }
      const step = catchUp(ctx.connected);
      return { headline: "Can't tell yet.", lead: `${state.missing} ${step.sentence}`, primary: step.go };
    }
    case "oneThing": {
      const { text, go } = itemCopy(state.item, ctx.today);
      const others = waitingCount(ctx.items) - 1;
      const lead =
        others > 0
          ? `This needs you first. ${others} more ${others === 1 ? "waits" : "wait"} on Questions.`
          : "This is the only thing waiting for you.";
      const secondary = others > 0 && go.to !== "/questions" ? { to: "/questions", label: "See all" } : undefined;
      return { headline: text, lead, primary: go, secondary };
    }
    case "readyToWrapUp": {
      const month = monthName(state.month, ctx.today);
      return {
        headline: `${month} is ready to wrap up.`,
        lead: "Nothing else needs you. Locking the month stops accidental changes to it.",
        primary: { to: "/month-end/lock", label: `Wrap up ${month}` },
      };
    }
    case "allClear":
      return {
        headline: "All clear.",
        lead:
          state.checks.length > 0
            ? "Nothing is waiting for you. Here is what the app checked, so you know what all clear covers."
            : "Nothing is waiting for you.",
        checks: state.checks,
      };
  }
}

/** Everything the letter reads, and its state once all of it has loaded (null while any of it loads). */
function useLetter(today: IsoDate, readOnly: boolean, now: Date) {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working);
  const connected = working && connection.data?.connected === true;
  const sync = useMercurySyncStatus(connected);
  const accounts = useSourceAccounts();
  const needs = useNeedsYou(!readOnly);
  const dashboard = useDashboard(monthToDate(today));
  // A failed connection read counts as not connected (as the header's Sync does); the rest must load.
  const failure = useLoadFailure([accounts, ...(readOnly ? [] : [needs]), ...(connected ? [sync] : [])]);
  const waiting =
    (working && connection.isPending) ||
    (connected && sync.isPending) ||
    accounts.isPending ||
    (!readOnly && needs.isPending) ||
    dashboard.isPending;
  if (failure || waiting || !accounts.data) return { failure, ready: null };
  const lastOkAt = sync.data?.lastOkAt ?? null;
  const sources = {
    lastOkAt,
    mercuryNames: (sync.data?.accounts ?? []).filter((a) => a.status === "synced").map((a) => a.name),
    accounts: accounts.data,
    now,
  };
  const items = needs.data?.items ?? [];
  const checks = homeChecks({
    ...sources,
    today,
    closeDate: company?.closeDate ?? null,
    match: dashboard.data?.attention ?? null,
  });
  const state = letterState({ items, newestDataAt: newestDataAt(lastOkAt, accounts.data), today, checks });
  return { failure, ready: { state, items, connected, freshness: freshnessText(sources) } };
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
  const { failure, ready } = useLetter(today, readOnly, now);
  let copy: Copy | null = null;
  if (ready) copy = readOnly ? READ_ONLY : letterCopy(ready.state, { ...ready, today });
  else if (failure) {
    copy = { headline: "Can't tell yet.", lead: "The app couldn't read what it needs to check your books." };
  }
  return (
    <section className="mb-letter" aria-labelledby={id}>
      <p className="mb-letter__date">{dateLine(today)}</p>
      <h1 id={id} className="mb-letter__headline" tabIndex={-1}>
        {copy ? copy.headline : "Home"}
      </h1>
      {copy ? <p className="mb-letter__lead">{copy.lead}</p> : <p className="mb-letter__lead">Loading…</p>}
      {failure && !ready ? (
        <div className="mb-letter__actions">
          <RetryButton failure={failure} />
        </div>
      ) : null}
      {copy && !readOnly ? <Buttons copy={copy} /> : null}
      {copy?.checks && copy.checks.length > 0 ? (
        <Checklist items={copy.checks.map((title) => ({ state: "done" as const, title }))} />
      ) : null}
      {ready ? <Freshness text={ready.freshness} /> : null}
      {failure && !ready ? <Freshness text="The app couldn't read when your data last arrived." /> : null}
    </section>
  );
}
