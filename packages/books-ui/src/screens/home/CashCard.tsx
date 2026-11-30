import { useId, useRef, useState } from "react";
import { useLocation } from "react-router";
import { useDashboard } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Dashboard, IsoDate } from "../../api/types";
import { AreaChart, TOO_FEW_POINTS } from "../../components/AreaChart";
import { CountUp } from "../../components/CountUp";
import { useNarrow } from "../../components/shell/useNarrow";
import { markerStyle, useSlidingMarker } from "../../components/useSlidingMarker";
import { dollars } from "../../format/money";
import {
  CHART_RANGES,
  type ChangeChip,
  type ChartRange,
  cashCents,
  cashPoints,
  changeChip,
  chipRange,
  clippedStart,
  lastMonthEnd,
  type RunwayLine,
  rangeFor,
  runwayText,
} from "./cashSeries";
import { cashSummary } from "./charts";

const TITLE = "Cash on hand";

/** The chosen range, for the rest of the session (spec §5.1): kept in memory only, never stored. */
let sessionRange: ChartRange = "90D";

/** Back to the default 90D (tests: the session memory outlives a render). */
export function resetChartRange(): void {
  sessionRange = "90D";
}

/** The 30D / 90D / 1Y switch: native radios (arrow keys move the choice), with a knob that glides (spec §6 #8). */
function RangeSwitch(props: { value: ChartRange; onChange: (r: ChartRange) => void; narrow: boolean }) {
  const strip = useRef<HTMLDivElement>(null);
  const name = useId();
  const marker = useSlidingMarker(strip, ".mb-range__option[data-checked]", [props.value, props.narrow]);
  return (
    <div
      ref={strip}
      className="mb-range"
      role="radiogroup"
      aria-label="Chart range"
      data-sliding={marker ? "" : undefined}
    >
      {CHART_RANGES.map((r) => (
        <label key={r} className="mb-range__option" data-checked={r === props.value ? "" : undefined}>
          <input
            className="mb-range__input"
            type="radio"
            name={name}
            value={r}
            checked={r === props.value}
            onChange={() => props.onChange(r)}
          />
          <span className="mb-marker-label">{r}</span>
        </label>
      ))}
      {marker ? <span className="mb-marker mb-range__knob" aria-hidden="true" style={markerStyle(marker)} /> : null}
    </div>
  );
}

/** "7.4 months of cash at …" with the months in bold, as the card shows it; "Cash grew …" as it is. */
function Runway({ line }: { line: RunwayLine }) {
  return (
    <p className="mb-cash__runway">
      {line.months ? (
        <>
          <b>{line.months}</b> {line.rest}
        </>
      ) : (
        line.rest
      )}
    </p>
  );
}

/** The change chip: the arrow line shown, the same in words for screen readers. */
function Chip({ chip }: { chip: ChangeChip }) {
  return (
    <p className="mb-cash__chip" data-direction={chip.direction}>
      {chip.direction === "none" ? (
        chip.text
      ) : (
        <>
          <span aria-hidden="true">{chip.text}</span>
          <span className="mb-sr-only">{chip.spoken}</span>
        </>
      )}
    </p>
  );
}

/** Cash on hand today, counting up on the visit's first view, and its change since last month end. */
function CashFigure({ now, failed, chip }: { now: bigint | null; failed: boolean; chip: ChangeChip | null }) {
  const { pathname } = useLocation();
  return (
    <>
      {now !== null ? (
        <p className="mb-cash__figure mb-num">
          <CountUp id="home-cash" cents={now} format={dollars} runKey={pathname} />
        </p>
      ) : failed ? (
        <p className="mb-home__note">Couldn't load cash on hand.</p>
      ) : null}
      {chip ? <Chip chip={chip} /> : null}
    </>
  );
}

/**
 * The chart for the chosen range. While that range's read is still loading, the last one stays on screen, dimmed,
 * with "Loading…" (never the old line under the new choice as if current). It draws in again only when a new range's
 * data lands: it is keyed on the range of the data showing, so a refetch of the same range redraws nothing.
 */
function CashChart(props: {
  data: Dashboard | undefined;
  stale: boolean;
  failed: boolean;
  /** The books start after today: there is nothing to read yet. */
  unread: boolean;
  today: IsoDate;
}) {
  const { data, stale, failed, unread, today } = props;
  const points = data && cashCents(data) !== null ? cashPoints(data, today) : [];
  return (
    <div className="mb-cash__chart">
      {failed && !data ? (
        <p className="mb-home__note">Couldn't load the chart.</p>
      ) : !data && !unread ? null : points.length < 2 ? (
        <p className="mb-home__note">{TOO_FEW_POINTS}</p>
      ) : (
        <AreaChart
          key={data ? `${data.period.from}:${data.period.to}` : ""}
          points={points}
          summary={cashSummary(TITLE, points)}
          stale={stale}
        />
      )}
      <p className="mb-cash__status" role="status">
        {stale ? "Loading…" : ""}
      </p>
    </div>
  );
}

/**
 * Home's Cash on hand card (spec §5.1, §10a.3-4). The figure and the runway come from a fixed 90-day read clipped to
 * the books' start, the chip from a read ending last month end, and only the chart follows the range switch (default
 * 90D, which shares the fixed read; the choice lasts the session). The switch shows only once the books are 30 days
 * old, when the ranges first differ. Nothing is read until the business has loaded, so no unclipped read goes out.
 * Missing data never shows as $0: no figure, no chip, and no chart without two real points.
 */
export function CashCard({ today }: { today: IsoDate }) {
  const id = useId();
  const narrow = useNarrow();
  const { company } = useCompany();
  const [range, setRange] = useState<ChartRange>(sessionRange);
  const [switched, setSwitched] = useState(false);
  const start = company?.booksStartDate ?? null;
  const base = useDashboard(company ? rangeFor("90D", today, start) : null);
  const chartRange = company ? rangeFor(range, today, start) : null;
  const chart = useDashboard(chartRange);
  const before = useDashboard(company ? chipRange(today, start) : null);
  if (!company) return null;
  const now = cashCents(base.data);
  const chip = changeChip(now, cashCents(before.data), lastMonthEnd(today));
  const runway = runwayText(base.data, clippedStart("90D", today, start));
  // Books younger than 30 days clip every range to the same days: there is nothing to switch between.
  const switchable = clippedStart("30D", today, start) === null && rangeFor("30D", today, start) !== null;
  const choose = (r: ChartRange) => {
    sessionRange = r;
    setRange(r);
    setSwitched(true);
  };
  return (
    <section
      className={narrow ? "mb-home-card mb-cash mb-cash--phone" : "mb-home-card mb-cash"}
      aria-labelledby={id}
      data-switched={switched ? "" : undefined}
    >
      <div className="mb-cash__top">
        <div className="mb-cash__lead">
          <h2 id={id} className="mb-cash__label">
            {TITLE}
          </h2>
          <CashFigure now={now} failed={base.isError} chip={chip} />
        </div>
        <div className="mb-cash__side">
          {switchable ? <RangeSwitch value={range} onChange={choose} narrow={narrow} /> : null}
          {runway ? <Runway line={runway} /> : null}
        </div>
      </div>
      <CashChart
        data={chart.data}
        stale={chart.isPlaceholderData}
        failed={chart.isError}
        unread={chartRange === null}
        today={today}
      />
    </section>
  );
}
