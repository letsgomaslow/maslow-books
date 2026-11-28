import { type ReactNode, useId } from "react";
import { Link } from "react-router";
import { useNeedsYou, useReceipts, useTasks } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { IsoDate } from "../../api/types";
import { CtaCard } from "../../components/coach/CtaCard";
import { Panel } from "../../components/coach/Panel";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatDate, todayIso } from "../../format/date";
import { NeedsYouList } from "../home/NeedsYouList";
import { monthName } from "../home/needsYouText";

const PURPOSE = "Things only you can answer. Each answer teaches the app, so you see fewer next time.";

/** A titled block of the page: an h2 naming a region. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="mb-questions__section" aria-labelledby={id}>
      <h2 id={id} className="mb-questions__heading">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Whether `date` is the last day of its month (a lock is by date; a month is "locked" once its last day is). */
function isMonthEnd(date: IsoDate): boolean {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y ?? 0, m ?? 1, d ?? 1) + 86_400_000).getUTCDate() === 1;
}

/** What the Wrap up panel says when no month is ready: the last locked month, or that none is. */
function lockedLine(closeDate: IsoDate | null, today: IsoDate): string {
  if (!closeDate) return "No month is locked yet.";
  return isMonthEnd(closeDate)
    ? `${monthName(closeDate, today)} is locked.`
    : `Locked through ${formatDate(closeDate, "long")}.`;
}

/** "To fix" and "Receipts to match": the count, and one link to the page that holds them. */
function CountLink(props: { heading: string; to: string; count: number | undefined; word: string; text: string }) {
  const { heading, to, count, word, text } = props;
  const title = count === undefined ? "Open the list" : count === 0 ? `None ${word}` : `${count} ${word}`;
  return (
    <Section title={heading}>
      <CtaCard to={to} title={title} text={text} go="Open" />
    </Section>
  );
}

/** The month to wrap up (a `readyToLock` item), else the last locked month with a way into Wrap up. */
function WrapUp({ today, readyMonth }: { today: IsoDate; readyMonth: string | null }) {
  const { company } = useCompany();
  return (
    <Section title="Wrap up a month">
      {readyMonth ? (
        <CtaCard
          to="/month-end/lock"
          title={`Wrap up ${monthName(readyMonth, today)}`}
          text="Check against the bank, answer what's left, then lock the month."
          go="Open"
        />
      ) : (
        <Panel tone="mint">
          <p className="mb-questions__note">{lockedLine(company?.closeDate ?? null, today)}</p>
          <Link to="/month-end/lock">Open Wrap up</Link>
        </Panel>
      )}
    </Section>
  );
}

function LiveQuestions({ today }: { today: IsoDate }) {
  const needs = useNeedsYou().data;
  const tasks = useTasks({ status: "open" }).data;
  const receipts = useReceipts("needsReview").data;
  const ready = needs?.items.find((i) => i.kind === "readyToLock");
  const nothing = needs?.items.length === 0 && tasks?.length === 0 && receipts?.length === 0;
  return (
    <>
      <NeedsYouList today={today} />
      {nothing ? (
        <Panel tone="mint">
          <p className="mb-questions__note">
            Nothing is waiting for you. New questions appear here after the next sync.
          </p>
        </Panel>
      ) : (
        <>
          <CountLink
            heading="To fix"
            to="/cleanup-tasks"
            count={tasks?.length}
            word="open"
            text="Things the app found in your books that need a look."
          />
          <CountLink
            heading="Receipts to match"
            to="/receipts"
            count={receipts?.length}
            word="to match"
            text="Receipts waiting to be matched to a transaction."
          />
        </>
      )}
      <WrapUp today={today} readyMonth={ready?.kind === "readyToLock" ? ready.month : null} />
    </>
  );
}

/**
 * Questions (`/questions`): the Needs you list in its own order, then To fix, Receipts to match and Wrap up a month.
 * The read-only mirror is never synced, approved or locked: it gets a note, and nothing is read or offered.
 */
export function QuestionsScreen({ today }: { today?: IsoDate }) {
  const { readOnly } = useCompany();
  return (
    <div className="mb-questions">
      <PageHeader title="Questions" subtitle={PURPOSE} />
      {readOnly ? (
        <Panel tone="mint">
          <p className="mb-questions__note">This is a read-only copy of the books. Nothing here needs you.</p>
        </Panel>
      ) : (
        <LiveQuestions today={today ?? todayIso()} />
      )}
    </div>
  );
}
