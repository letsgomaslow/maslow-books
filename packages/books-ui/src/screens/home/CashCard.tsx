import { useId, useRef, useState } from "react";
import { useLocation } from "react-router";
import { useDashboard } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Dashboard, IsoDate } from "../../api/types";
import { AreaChart } from "../../components/AreaChart";
import { CountUp } from "../../components/CountUp";
import { useNarrow } from "../../components/shell/useNarrow";
import { markerStyle, useSlidingMarker } from "../../components/useSlidingMarker";
import { dollars } from "../../format/money";
import {
  CHART_RANGES,
  type ChartRange,
  cashCents,
  cashPoints,
  changeChip,
  chipRange,
  clippedStart,
  lastMonthEnd,
  rangeFor,
  runwayText,
} from "./cashSeries";
import { cashSummary } from "./charts";

const TITLE = "Cash on hand";
const TOO_FEW = "The chart starts once there are two weeks of data.";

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

/** "7.4 months of cash at …" with the months in bold, as the card shows it; other lines as they are. */
function Runway({ text }: { text: string }) {
  const parts = /^(\S+ months?) (.*)$/.exec(text);
  return (
    <p className="mb-cash__runway">
      {parts ? (
        <>
          <b>{parts[1]}</b> {parts[2]}
        </>
      ) : (
        text
      )}
    </p>
  );
}

const direction = (chip: string): string => (chip.startsWith("▼") ? "down" : chip.startsWith("▲") ? "up" : "flat");

/** Cash on hand today, counting up on the visit's first view, and its change since last month end. */
function CashFigure({ now, failed, chip }: { now: bigint | null; failed: boolean; chip: string | null }) {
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
      {chip ? (
        <p className="mb-cash__chip" data-direction={direction(chip)}>
          {chip}
        </p>
      ) : null}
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
        <p className="mb-home__note">{TOO_FEW}</p>
      ) : (
        <AreaChart
          key={data ? `${data.period.from}:${data.period.to}` : ""}
          title={TITLE}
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
 * 90D, which shares the fixed read). Nothing is read until the business has loaded, so no unclipped read goes out.
 * Missing data never shows as $0: no figure, no chip, and no chart without two real points.
 */
export function CashCard({ today }: { today: IsoDate }) {
  const id = useId();
  const narrow = useNarrow();
  const { company } = useCompany();
  const [range, setRange] = useState<ChartRange>("90D");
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
  const choose = (r: ChartRange) => {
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
          <RangeSwitch value={range} onChange={choose} narrow={narrow} />
          {runway ? <Runway text={runway} /> : null}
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
