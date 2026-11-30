import { useId } from "react";
import { Link, useLocation } from "react-router";
import { useDashboard, useDashboardsOf } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Dashboard, IsoDate } from "../../api/types";
import { CountUp } from "../../components/CountUp";
import { CtaCard } from "../../components/coach/CtaCard";
import { FigureTile } from "../../components/coach/FigureTile";
import { Panel } from "../../components/coach/Panel";
import { MiniBars, type MonthBar, shortMonth } from "../../components/MiniBars";
import { usePageTitle } from "../../components/shell/PageHeader";
import { useQuestionsSummary } from "../../components/shell/useQuestionsCount";
import { todayIso } from "../../format/date";
import { dollars, toBigCents } from "../../format/money";
import { GettingStartedCard } from "../onboarding/GettingStartedCard";
import { CashCard } from "./CashCard";
import { ComingUp } from "./ComingUp";
import { Letter, monthToDate } from "./Letter";
import { barsFrom, changeLine, keptBars, keptChange, lastSixMonths, priorRange } from "./monthBars";
import { monthName } from "./needsYouText";
import { rangeText } from "./periodText";

/** A tile's figure, counting up on the visit's first view (spec §6 #6). */
function Counted({ id, cents }: { id: string; cents: bigint }) {
  const { pathname } = useLocation();
  return <CountUp id={id} cents={cents} format={dollars} runKey={pathname} />;
}

/** A tile's six months of bars, or nothing until every month has loaded (and nothing if one failed). */
function Bars(props: { label: string; bars: MonthBar[] | null; tone: "teal" | "slate" | "kept"; id: string }) {
  const { pathname } = useLocation();
  if (!props.bars) return null;
  return <MiniBars label={props.label} bars={props.bars} tone={props.tone} id={props.id} runKey={pathname} />;
}

/**
 * The six months' reads (spec §5.2): the five months before this one, each from its own read (the month the books
 * start in from their start, so last month shares the cash card's chip read), and this month so far from the tiles'
 * own read. Nothing is read until the business has loaded, so no month before the books start is read.
 */
function useSixMonths(today: IsoDate, booksStart: IsoDate | null | undefined, thisMonth: Dashboard | undefined) {
  const slots = booksStart === undefined ? null : lastSixMonths(today, booksStart);
  const earlier = slots?.slice(0, -1) ?? [];
  const reads = useDashboardsOf(earlier.flatMap((slot) => (slot.range ? [slot.range] : [])));
  if (!slots) return null;
  // Gaps come first (the months before the books start), so the reads line up with the months after them.
  const gaps = earlier.length - reads.length;
  const data = [...earlier.map((_, i) => reads[i - gaps]?.data), thisMonth];
  const start = booksStart ?? null;
  const revenue = barsFrom(slots, start, data, (d) => d.revenue.totalCents);
  const expenses = barsFrom(slots, start, data, (d) => d.expenses.totalCents);
  return { revenue, expenses, kept: revenue && expenses ? keptBars(revenue, expenses) : null };
}

/**
 * "[Month] so far" (spec §5.2, §10a.2): money in, money out and what was kept this month to date, from the tiles' own
 * read compared with the same days last month (the letter keeps its own read). Kept is the difference (the dashboard
 * has no net figure); its change is in dollars, from one more read of those same days, and left out if that fails.
 * Each tile carries six months of bars. Nothing shows while the figures load, never `$0`.
 */
function MonthSoFar({ today }: { today: IsoDate }) {
  const id = useId();
  const { company } = useCompany();
  const range = monthToDate(today);
  const dashboard = useDashboard({ ...range, compare: "sameDays" });
  const data = dashboard.data;
  const start = company ? company.booksStartDate : undefined;
  const prior = useDashboard(data && start !== undefined ? priorRange(data.prior, start) : null);
  const bars = useSixMonths(today, start, data);
  const lastMonth = data ? shortMonth(data.prior.from.slice(0, 7)) : "";
  const kept = data ? toBigCents(data.revenue.totalCents) - toBigCents(data.expenses.totalCents) : 0n;
  const priorKept = prior.data
    ? toBigCents(prior.data.revenue.totalCents) - toBigCents(prior.data.expenses.totalCents)
    : null;
  return (
    <section className="mb-home__section" aria-labelledby={id}>
      <div className="mb-home__section-head">
        <h2 id={id} className="mb-home__heading">{`${monthName(today, today)} so far`}</h2>
        <span className="mb-home__meta">{rangeText(range)}</span>
      </div>
      {data ? (
        <div className="mb-home__figures">
          <FigureTile
            label="Money in"
            value={<Counted id="home-money-in" cents={toBigCents(data.revenue.totalCents)} />}
            term="Revenue"
            note={changeLine(data.revenue.changePct, lastMonth) ?? undefined}
            chart={<Bars label="Money in" bars={bars?.revenue ?? null} tone="teal" id="home-bars-in" />}
          />
          <FigureTile
            label="Money out"
            value={<Counted id="home-money-out" cents={toBigCents(data.expenses.totalCents)} />}
            term="Expenses"
            note={changeLine(data.expenses.changePct, lastMonth) ?? undefined}
            chart={<Bars label="Money out" bars={bars?.expenses ?? null} tone="slate" id="home-bars-out" />}
          />
          <FigureTile
            label="Kept"
            value={<Counted id="home-kept" cents={kept} />}
            term="Net income"
            note={keptChange(kept, priorKept, lastMonth) ?? undefined}
            chart={<Bars label="Kept" bars={bars?.kept ?? null} tone="kept" id="home-bars-kept" />}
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
 * The Questions card: how many wait and a link to them, or a mint panel when nothing does (never "0"). It counts as the
 * badge counts (ruling R24). Nothing shows until the lists have loaded, so the panel never flashes, and a list that
 * failed to load never reads as nothing waiting. The read-only mirror has no questions.
 */
function QuestionsCard({ readOnly }: { readOnly: boolean }) {
  const { count, isError } = useQuestionsSummary();
  if (readOnly) {
    return (
      <Panel tone="mint">
        <p className="mb-home__note">This is a read-only copy of the books. Nothing here needs you.</p>
      </Panel>
    );
  }
  if (count === null) return null;
  if (isError) {
    return (
      <p className="mb-home__note">
        Couldn't load what's waiting for you. <Link to="/questions">Open Questions</Link>
      </p>
    );
  }
  if (count === 0) {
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
 * Home (spec §6.1, Phase 2b §10a.1): a calm letter from a good bookkeeper in one 720px column. The date and the
 * letter, Getting started, cash on hand with its chart, this month's three figures, the Questions card, then Coming up.
 * It reads only data the app already has and offers no write: every button goes somewhere. A `from`/`to` in the URL
 * (old Home links) is ignored.
 */
export function HomeScreen({ today: todayProp }: { today?: IsoDate }) {
  const today = todayProp ?? todayIso();
  const { readOnly } = useCompany();
  usePageTitle("Home");
  return (
    <div className="mb-home">
      <Letter today={today} readOnly={readOnly} />
      <GettingStartedCard />
      <CashCard today={today} />
      <MonthSoFar today={today} />
      <QuestionsCard readOnly={readOnly} />
      <ComingUp today={today} readOnly={readOnly} />
    </div>
  );
}
