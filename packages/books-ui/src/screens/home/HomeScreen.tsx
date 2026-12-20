import { useId } from "react";
import { Link, useLocation } from "react-router";
import { useDashboard, useDashboardsOf } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Dashboard, IsoDate } from "../../api/types";
import { Counted } from "../../components/CountUp";
import { CtaCard } from "../../components/coach/CtaCard";
import { FigureTile } from "../../components/coach/FigureTile";
import { Panel } from "../../components/coach/Panel";
import { MiniBars } from "../../components/MiniBars";
import { usePageTitle } from "../../components/shell/PageHeader";
import { useBooksStyle } from "../../components/shell/style";
import { useQuestionsSummary } from "../../components/shell/useQuestionsCount";
import { todayIso } from "../../format/date";
import { GettingStartedCard } from "../onboarding/GettingStartedCard";
import { CashCard } from "./CashCard";
import { ClassicHome } from "./ClassicHome";
import { ComingUp } from "./ComingUp";
import { Letter, monthToDate } from "./Letter";
import {
  barsFrom,
  barsSummary,
  changeLine,
  keptBars,
  keptChange,
  keptOf,
  keptWords,
  lastSixMonths,
  type MonthBar,
  priorRange,
  shortMonth,
} from "./monthBars";
import { monthName } from "./needsYouText";
import { rangeText } from "./periodText";

type Tone = "teal" | "slate" | "kept";

/** Where the six months' bars stand: drawn, still loading, a read failed, or every month before the books start. */
type BarsStatus = "ready" | "loading" | "failed" | "none";

interface SixMonths {
  status: BarsStatus;
  revenue: MonthBar[] | null;
  expenses: MonthBar[] | null;
  kept: MonthBar[] | null;
}

/**
 * A tile's six months of bars. While they load, an empty box keeps their place (so the tiles don't grow when they
 * land); a failed read says so in a line, as the cash chart does; with every month before the books start, nothing.
 */
function Bars(props: { label: string; bars: MonthBar[] | null; status: BarsStatus; tone: Tone; id: string }) {
  const { pathname } = useLocation();
  const { label, bars, status, tone, id } = props;
  if (bars) {
    const summary = barsSummary(label, bars, tone === "kept");
    return <MiniBars summary={summary} bars={bars} tone={tone} id={id} runKey={pathname} />;
  }
  if (status === "failed") return <p className="mb-bars__note">Couldn't load the last six months.</p>;
  return status === "loading" ? <div className={`mb-bars mb-bars--${tone}`} /> : null;
}

/**
 * The six months' reads (spec §5.2): the five months before this one, each from its own read (the month the books
 * start in from their start, so last month shares the cash card's chip read), and this month so far from the tiles'
 * own read. Nothing is read until the business has loaded, so no month before the books start is read.
 */
function useSixMonths(
  today: IsoDate,
  booksStart: IsoDate | null | undefined,
  thisMonth: Dashboard | undefined,
): SixMonths {
  const slots = booksStart === undefined ? null : lastSixMonths(today, booksStart);
  const earlier = slots?.slice(0, -1) ?? [];
  const reads = useDashboardsOf(earlier.flatMap((slot) => (slot.range ? [slot.range] : [])));
  const blank = { revenue: null, expenses: null, kept: null };
  if (!slots) return { status: "loading", ...blank };
  if (slots.every((slot) => slot.range === null)) return { status: "none", ...blank };
  // Gaps come first (the months before the books start), so the reads line up with the months after them.
  const gaps = earlier.length - reads.length;
  const data = [...earlier.map((_, i) => reads[i - gaps]?.data), thisMonth];
  const start = booksStart ?? null;
  const revenue = barsFrom(slots, start, data, (d) => d.revenue.totalCents);
  const expenses = barsFrom(slots, start, data, (d) => d.expenses.totalCents);
  // A month with no data: still loading, or its read failed (a failed refetch keeps the month's earlier data).
  if (!revenue || !expenses) return { status: reads.some((read) => read.isError) ? "failed" : "loading", ...blank };
  return { status: "ready", revenue, expenses, kept: keptBars(revenue, expenses) };
}

/**
 * The three tiles. Each change line is against the same days last month, and only when the books cover all of those
 * days (`compared`, B13). Kept's change is in dollars, from one more read of those days (`priorKept`); a loss reads
 * "Lost $X" to a screen reader (B12).
 */
function Tiles(props: { data: Dashboard; six: SixMonths; compared: boolean; priorKept: bigint | null }) {
  const { data, six, compared, priorKept } = props;
  const lastMonth = shortMonth(data.prior.from.slice(0, 7));
  const line = (pct: number | null) => (compared ? (changeLine(pct, lastMonth) ?? undefined) : undefined);
  const kept = keptOf(data);
  return (
    <div className="mb-home__figures">
      <FigureTile
        label="Money in"
        value={<Counted id="home-money-in" cents={data.revenue.totalCents} />}
        term="Revenue"
        note={line(data.revenue.changePct)}
        chart={<Bars label="Money in" bars={six.revenue} status={six.status} tone="teal" id="home-bars-in" />}
      />
      <FigureTile
        label="Money out"
        value={<Counted id="home-money-out" cents={data.expenses.totalCents} />}
        term="Expenses"
        note={line(data.expenses.changePct)}
        chart={<Bars label="Money out" bars={six.expenses} status={six.status} tone="slate" id="home-bars-out" />}
      />
      <FigureTile
        label="Kept"
        value={<Counted id="home-kept" cents={kept} srFormat={keptWords} />}
        term="Net income"
        note={(compared ? keptChange(kept, priorKept, lastMonth) : null) ?? undefined}
        chart={<Bars label="Kept" bars={six.kept} status={six.status} tone="kept" id="home-bars-kept" />}
        kept
      />
    </div>
  );
}

/**
 * "[Month] so far" (spec §5.2, §10a.2): money in, money out and what was kept this month to date, from the tiles' own
 * read compared with the same days last month (the letter keeps its own read). Kept is the difference (the dashboard
 * has no net figure); its change is from one more read of those same days, made only when the books cover them all,
 * and left out if it fails. Each tile carries six months of bars. Nothing shows while the figures load, never `$0`.
 */
function MonthSoFar({ today }: { today: IsoDate }) {
  const id = useId();
  const { company } = useCompany();
  const range = monthToDate(today);
  const dashboard = useDashboard({ ...range, compare: "sameDays" });
  const data = dashboard.data;
  const start = company ? company.booksStartDate : undefined;
  const compared = data && start !== undefined ? priorRange(data.prior, start) : null;
  const prior = useDashboard(compared);
  const six = useSixMonths(today, start, data);
  return (
    <section className="mb-home__section" aria-labelledby={id}>
      <div className="mb-home__section-head">
        <h2 id={id} className="mb-home__heading">{`${monthName(today, today)} so far`}</h2>
        <span className="mb-home__meta">{rangeText(range)}</span>
      </div>
      {data ? (
        <Tiles data={data} six={six} compared={compared !== null} priorKept={prior.data ? keptOf(prior.data) : null} />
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
function CoachHome({ today }: { today: IsoDate }) {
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

/**
 * Home (`/`): the style picks the page (D3, F4). Coach gets its letter, unchanged; Classic gets the 2026-11-27
 * dashboard (`ClassicHome`).
 */
export function HomeScreen({ today: todayProp }: { today?: IsoDate }) {
  const today = todayProp ?? todayIso();
  return useBooksStyle() === "classic" ? <ClassicHome today={today} /> : <CoachHome today={today} />;
}
