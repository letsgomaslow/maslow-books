import { type ReactElement, useId } from "react";
import type { IsoDate } from "../api/types";
import { formatDate, parseIsoDate } from "../format/date";
import { usePrefersReducedMotion } from "./motion";

export interface AreaPoint {
  date: IsoDate;
  cents: bigint;
}

/** What a weekly chart shows instead of a line until it has two points. */
export const TOO_FEW_POINTS = "The chart starts once there are two weeks of data.";

export interface AreaChartProps {
  /** Real points only, oldest first; the chart needs two. */
  points: AreaPoint[];
  /** The text alternative: the chart image's accessible name. */
  summary: string;
  /** Old data kept on screen while new data loads: drawn dimmed. */
  stale?: boolean;
}

const W = 600;
const H = 96;
const PAD = 8;

interface Xy {
  x: number;
  y: number;
}

const dayNumber = (iso: IsoDate): number => {
  const { year, month, day } = parseIsoDate(iso);
  return Date.UTC(year, month - 1, day) / 86_400_000;
};

/** Plot coordinates: x by date, y spread over the points' own range. Cents stay bigint until the last step. */
function plot(points: AreaPoint[]): Xy[] {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return [];
  let min = first.cents;
  let max = first.cents;
  for (const p of points) {
    if (p.cents < min) min = p.cents;
    if (p.cents > max) max = p.cents;
  }
  const span = max - min;
  const days = dayNumber(last.date) - dayNumber(first.date) || 1;
  return points.map((p) => ({
    x: ((dayNumber(p.date) - dayNumber(first.date)) / days) * W,
    y: H - PAD - (span === 0n ? 0.5 : Number(p.cents - min) / Number(span)) * (H - 2 * PAD),
  }));
}

/** Tangents for a monotone cubic through the points (Fritsch–Carlson), so the curve never overshoots a real point. */
function tangents(pts: Xy[]): number[] {
  const slopes = pts.slice(1).map((p, i) => {
    const prev = pts[i] as Xy;
    return (p.y - prev.y) / (p.x - prev.x || 1);
  });
  return pts.map((_, i) => {
    const before = slopes[i - 1];
    const after = slopes[i];
    if (before === undefined) return after ?? 0;
    if (after === undefined) return before;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
}

/** A smoothed path through the points: one cubic per gap. */
function smoothPath(pts: Xy[]): string {
  const t = tangents(pts);
  const first = pts[0];
  if (!first) return "";
  let d = `M${first.x.toFixed(1)},${first.y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as Xy;
    const b = pts[i] as Xy;
    const third = (b.x - a.x) / 3;
    const c1 = `${(a.x + third).toFixed(1)},${(a.y + (t[i - 1] ?? 0) * third).toFixed(1)}`;
    const c2 = `${(b.x - third).toFixed(1)},${(b.y - (t[i] ?? 0) * third).toFixed(1)}`;
    d += ` C${c1} ${c2} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
  }
  return d;
}

/** "Sep 1", or "Dec 1, 2025" when the chart spans two years. */
function dateLabel(date: IsoDate, other: IsoDate): string {
  return formatDate(date, date.slice(0, 4) === other.slice(0, 4) ? "short" : "long");
}

/**
 * An area chart (spec §5.1): a teal line through the real points with a teal-to-transparent fill under it, the first
 * and last dates under the plot. The image's accessible name is `summary`. The line draws in when the chart mounts,
 * unless the person asked for less motion; remount it (a new `key`) to draw a new series in. The draw-in is a clip
 * over the line whose rect grows from nothing to full width (transform only); a stroke dash would not do, since a
 * non-scaling stroke sizes its dash from the viewBox, not the width drawn.
 */
export function AreaChart({ points, summary, stale = false }: AreaChartProps): ReactElement {
  const reduced = usePrefersReducedMotion();
  const gradient = `mb-area-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const reveal = `${gradient}-reveal`;
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || points.length < 2) return <p className="mb-area__note">{TOO_FEW_POINTS}</p>;
  const line = smoothPath(plot(points));
  return (
    <figure className="mb-area" data-stale={stale ? "" : undefined}>
      <svg
        className="mb-area__svg"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={summary}
      >
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop className="mb-area__stop mb-area__stop--top" offset="0" />
            <stop className="mb-area__stop mb-area__stop--bottom" offset="1" />
          </linearGradient>
          {reduced ? null : (
            <clipPath id={reveal}>
              {/* Wider and taller than the plot, so at rest it never trims the line's round ends. */}
              <rect className="mb-area__reveal" x={-PAD} y={-PAD} width={W + 2 * PAD} height={H + 2 * PAD} />
            </clipPath>
          )}
        </defs>
        <path className="mb-area__fill" d={`${line} L${W},${H} L0,${H} Z`} fill={`url(#${gradient})`} />
        <path
          className="mb-area__line"
          d={line}
          clipPath={reduced ? undefined : `url(#${reveal})`}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <figcaption className="mb-area__dates" aria-hidden="true">
        <span>{dateLabel(first.date, last.date)}</span>
        <span>{dateLabel(last.date, first.date)}</span>
      </figcaption>
    </figure>
  );
}
