import type { IsoDate } from "../../api/types";
import { formatDate } from "../../format/date";
import { dollars, formatCents } from "../../format/money";

export interface SeriesPoint {
  /** The week's Monday. */
  weekStart: IsoDate;
  cents: bigint;
}

const W = 480;
const H = 120;
const PAD = 6;

/** "Weekly revenue, 5 weeks, from 0.00 to 1,234.50; latest 0.00": the chart's text alternative. */
export function seriesSummary(title: string, points: SeriesPoint[]): string {
  const last = points.at(-1);
  if (!last) return `${title}: no data`;
  const { min, max } = extent(points);
  const weeks = `${points.length} ${points.length === 1 ? "week" : "weeks"}`;
  return `${title}, ${weeks}, from ${formatCents(min)} to ${formatCents(max)}; latest ${formatCents(last.cents)}`;
}

/** "Cash on hand, 13 weeks, from $A to $B; today $C": the cash chart's text alternative (spec §5.1), in dollars. */
export function cashSummary(title: string, points: { cents: bigint }[]): string {
  const last = points.at(-1);
  if (!last) return `${title}: no data`;
  const { min, max } = extent(points);
  const weeks = `${points.length} ${points.length === 1 ? "week" : "weeks"}`;
  return `${title}, ${weeks}, from ${dollars(min)} to ${dollars(max)}; today ${dollars(last.cents)}`;
}

function extent(points: { cents: bigint }[]): { min: bigint; max: bigint } {
  let min = points[0]?.cents ?? 0n;
  let max = min;
  for (const p of points) {
    if (p.cents < min) min = p.cents;
    if (p.cents > max) max = p.cents;
  }
  return { min, max };
}

/** Plot coordinates. Cents stay bigint until this last step, where only offsets within the range become numbers. */
function geometry(points: SeriesPoint[]) {
  const { min, max } = extent(points);
  const span = max - min;
  const y = (cents: bigint): number => {
    const ratio = span === 0n ? 0.5 : Number(cents - min) / Number(span);
    return H - PAD - ratio * (H - 2 * PAD);
  };
  const x = (i: number): number => (points.length === 1 ? W / 2 : PAD + (i / (points.length - 1)) * (W - 2 * PAD));
  const coords = points.map((p, i) => ({ x: x(i), y: y(p.cents) }));
  // The zero line when the series crosses zero, otherwise the bottom edge.
  const baseline = min < 0n && max > 0n ? y(0n) : H - PAD;
  return { coords, baseline };
}

/** A small weekly line chart: hairline baseline, one ink series, the latest week marked. */
export function LineChart({ title, points }: { title: string; points: SeriesPoint[] }) {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return <p className="mb-home__note">{seriesSummary(title, points)}</p>;
  const { coords, baseline } = geometry(points);
  const end = coords.at(-1);
  return (
    <figure className="mb-chart">
      <svg className="mb-chart__svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={seriesSummary(title, points)}>
        <line className="mb-chart__axis" x1={0} x2={W} y1={baseline} y2={baseline} />
        <polyline className="mb-chart__line" points={coords.map((c) => `${c.x},${c.y}`).join(" ")} />
        {end ? <circle className="mb-chart__point" cx={end.x} cy={end.y} r={3} /> : null}
      </svg>
      <figcaption className="mb-chart__caption" aria-hidden="true">
        <span>{`Week of ${formatDate(first.weekStart, "long")}`}</span>
        {points.length > 1 ? <span>{`Week of ${formatDate(last.weekStart, "long")}`}</span> : null}
      </figcaption>
    </figure>
  );
}
