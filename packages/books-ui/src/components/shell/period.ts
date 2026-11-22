import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import { addMonths, firstDay, isIsoDate, lastDay, monthOf, todayIso } from "../../format/date";

export interface Period {
  from: string;
  to: string;
}

export type PeriodPreset = "thisMonth" | "lastMonth" | "thisYear";
/** What the current range is: a preset, one whole month, or anything else (custom). */
export type PeriodKind = PeriodPreset | "month" | "custom";

export const PRESET_LABELS: Record<PeriodPreset, string> = {
  thisMonth: "This month",
  lastMonth: "Last month",
  thisYear: "This year",
};

export function presetPeriod(preset: PeriodPreset, today: string): Period {
  const now = monthOf(today);
  if (preset === "thisMonth") return { from: firstDay(now), to: lastDay(now) };
  if (preset === "lastMonth") {
    const prev = addMonths(now, -1);
    return { from: firstDay(prev), to: lastDay(prev) };
  }
  return { from: `${now.year}-01-01`, to: `${now.year}-12-31` };
}

/** The range opened when the URL has none: last month, the most recent complete month (as in Mercury). */
export const DEFAULT_PRESET: PeriodPreset = "lastMonth";

export function periodKind(p: Period, today: string): PeriodKind {
  for (const preset of Object.keys(PRESET_LABELS) as PeriodPreset[]) {
    const r = presetPeriod(preset, today);
    if (r.from === p.from && r.to === p.to) return preset;
  }
  const m = monthOf(p.from);
  return p.from === firstDay(m) && p.to === lastDay(m) ? "month" : "custom";
}

/**
 * The selected period, read from (and written to) the URL search params `from` / `to`, so every screen,
 * link and reload agrees on it. Missing or invalid params fall back to the default preset.
 */
export function usePeriod(opts: { today?: string } = {}) {
  const today = opts.today ?? todayIso();
  const [params, setParams] = useSearchParams();
  const rawFrom = params.get("from");
  const rawTo = params.get("to");
  const period = useMemo<Period>(() => {
    if (rawFrom && rawTo && isIsoDate(rawFrom) && isIsoDate(rawTo) && rawFrom <= rawTo) {
      return { from: rawFrom, to: rawTo };
    }
    return presetPeriod(DEFAULT_PRESET, today);
  }, [rawFrom, rawTo, today]);
  const setPeriod = useCallback(
    (next: Period) =>
      setParams((prev) => {
        const out = new URLSearchParams(prev);
        out.set("from", next.from);
        out.set("to", next.to);
        return out;
      }),
    [setParams],
  );
  return { ...period, kind: periodKind(period, today), today, setPeriod };
}
