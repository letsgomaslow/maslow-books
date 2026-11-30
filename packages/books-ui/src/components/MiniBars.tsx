import type { CSSProperties, ReactElement } from "react";
import type { MonthBar } from "../screens/home/monthBars";
import { useFirstOnVisit } from "./CountUp";
import { usePrefersReducedMotion } from "./motion";

/** A share of `span` as a percentage, to two places. */
const percent = (cents: bigint, span: bigint): number => Number((cents * 10000n) / span) / 100;

/** Where one bar sits in its slot: positive bars stand on the baseline, negative ones hang under it. */
function barStyle(cents: bigint, base: number, span: bigint): CSSProperties {
  if (cents === 0n) return { top: `calc(${base}% - 1px)` };
  const height = percent(cents < 0n ? -cents : cents, span);
  return cents > 0n ? { top: `${base - height}%`, height: `${height}%` } : { top: `${base}%`, height: `${height}%` };
}

export interface MiniBarsProps {
  /** The text alternative: each month in words (`barsSummary`). */
  summary: string;
  /** Oldest first; the last is this month so far, drawn solid. */
  bars: MonthBar[];
  tone: "teal" | "slate" | "kept";
  /** Names the bars on the page, so they grow in once per visit. */
  id: string;
  /** The route's pathname, as `CountUp` takes it. */
  runKey: string;
}

/**
 * Six small monthly bars under a figure (spec §5.2, §10a.5). Each month has a slot: a gap draws nothing, a real $0 is
 * a hairline on the baseline, and a negative month hangs below the baseline (drawn when there is one). Heights are
 * scaled between the largest month and the deepest loss. The bars grow up (or down) from the baseline the first time
 * they show on a visit, unless the person asked for less motion; a refetch or a remount on the visit redraws nothing.
 */
export function MiniBars({ summary, bars, tone, id, runKey }: MiniBarsProps): ReactElement {
  const reduced = usePrefersReducedMotion();
  const first = useFirstOnVisit(runKey, id);
  let top = 0n;
  let bottom = 0n;
  for (const b of bars) {
    if (b.cents !== null && b.cents > top) top = b.cents;
    if (b.cents !== null && -b.cents > bottom) bottom = -b.cents;
  }
  const span = top + bottom;
  const base = span === 0n ? 100 : percent(top, span);
  return (
    <div
      className={`mb-bars mb-bars--${tone}`}
      role="img"
      aria-label={summary}
      data-grow={first && !reduced ? "" : undefined}
    >
      {bars.map((b, i) => (
        <span key={b.month} className="mb-bars__slot" data-gap={b.cents === null ? "" : undefined}>
          {b.cents === null ? null : (
            <span
              className="mb-bars__bar"
              data-current={i === bars.length - 1 ? "" : undefined}
              data-negative={b.cents < 0n ? "" : undefined}
              data-zero={b.cents === 0n ? "" : undefined}
              style={barStyle(b.cents, base, span)}
            />
          )}
        </span>
      ))}
      {bottom > 0n ? <span className="mb-bars__base" style={{ top: `${base}%` }} /> : null}
    </div>
  );
}
