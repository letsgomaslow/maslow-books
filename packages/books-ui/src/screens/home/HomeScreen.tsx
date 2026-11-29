import { useId } from "react";
import { Link } from "react-router";
import { useDashboard, useNeedsYou, useReceipts } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { IsoDate } from "../../api/types";
import { CtaCard } from "../../components/coach/CtaCard";
import { FigureTile } from "../../components/coach/FigureTile";
import { Panel } from "../../components/coach/Panel";
import { usePageTitle } from "../../components/shell/PageHeader";
import { useQuestionsCount } from "../../components/shell/useQuestionsCount";
import { todayIso } from "../../format/date";
import { dollars, toBigCents } from "../../format/money";
import { GettingStartedCard } from "../onboarding/GettingStartedCard";
import { ComingUp } from "./ComingUp";
import { Letter, monthToDate } from "./Letter";
import { monthName } from "./needsYouText";
import { rangeText } from "./periodText";

/**
 * "[Month] so far": money in, money out and what was kept, from the profit-and-loss figures for this month to date
 * (the dashboard's revenue and expenses; it has no net figure, so Kept is their difference). Nothing shows while it
 * loads, never `$0`.
 */
function MonthSoFar({ today }: { today: IsoDate }) {
  const id = useId();
  const range = monthToDate(today);
  const dashboard = useDashboard(range);
  const data = dashboard.data;
  return (
    <section className="mb-home__section" aria-labelledby={id}>
      <div className="mb-home__section-head">
        <h2 id={id} className="mb-home__heading">{`${monthName(today, today)} so far`}</h2>
        <span className="mb-home__meta">{rangeText(range)}</span>
      </div>
      {data ? (
        <div className="mb-home__figures">
          <FigureTile label="Money in" value={dollars(data.revenue.totalCents)} term="Revenue" />
          <FigureTile label="Money out" value={dollars(data.expenses.totalCents)} term="Expenses" />
          <FigureTile
            label="Kept"
            value={dollars(toBigCents(data.revenue.totalCents) - toBigCents(data.expenses.totalCents))}
            term="Net income"
            kept
          />
        </div>
      ) : dashboard.isError ? (
        <p className="mb-home__note">Couldn't load this month's figures.</p>
      ) : null}
    </section>
  );
}

/**
 * The Questions card: how many wait and a link to them, or a mint panel when nothing does (never "0"). Nothing shows
 * until the lists have loaded, so the panel never flashes, and a list that failed to load never reads as nothing
 * waiting. The read-only mirror has no questions.
 */
function QuestionsCard({ readOnly }: { readOnly: boolean }) {
  const count = useQuestionsCount();
  const needs = useNeedsYou(!readOnly);
  const receipts = useReceipts("needsReview", !readOnly);
  if (readOnly) {
    return (
      <Panel tone="mint">
        <p className="mb-home__note">This is a read-only copy of the books. Nothing here needs you.</p>
      </Panel>
    );
  }
  if (needs.isPending || receipts.isPending) return null;
  // The count reads a failed list as empty (right for the badge); here it would be a false "nothing waits".
  if (needs.isError || receipts.isError) {
    return (
      <p className="mb-home__note">
        Couldn't load what's waiting for you. <Link to="/questions">Open Questions</Link>
      </p>
    );
  }
  if (count === null) {
    return (
      <Panel tone="mint">
        <p className="mb-home__note">Nothing is waiting for you. New questions appear here after the next sync.</p>
      </Panel>
    );
  }
  return (
    <CtaCard
      to="/questions"
      title={`${count} ${count === 1 ? "question" : "questions"} waiting`}
      text="Things only you can answer. Each answer teaches the app, so you see fewer next time."
      go="Open"
    />
  );
}

/**
 * Home (spec §6.1): a calm letter from a good bookkeeper in one 720px column. The date and the letter, this month's
 * three figures, the Questions card, then Coming up. It reads only data the app already has and offers no write: every
 * button goes somewhere. A `from`/`to` in the URL (old Home links) is ignored.
 */
export function HomeScreen({ today: todayProp }: { today?: IsoDate }) {
  const today = todayProp ?? todayIso();
  const { readOnly } = useCompany();
  usePageTitle("Home");
  return (
    <div className="mb-home">
      <Letter today={today} readOnly={readOnly} />
      <GettingStartedCard />
      <MonthSoFar today={today} />
      <QuestionsCard readOnly={readOnly} />
      <ComingUp today={today} readOnly={readOnly} />
    </div>
  );
}
