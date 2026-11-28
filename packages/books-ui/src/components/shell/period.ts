import { useCallback, useEffect, useMemo } from "react";
import { useLocation, useSearchParams } from "react-router";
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

/**
 * The shared period for a screen with its own default: a URL without a valid `from` / `to` gets `preset`
 * written into it (replacing the history entry), so the picker shows it and the link is shareable.
 */
export function useUrlPeriod(preset: PeriodPreset, today: string = todayIso()): Period {
  const [params, setParams] = useSearchParams();
  const rawFrom = params.get("from") ?? "";
  const rawTo = params.get("to") ?? "";
  const valid = isIsoDate(rawFrom) && isIsoDate(rawTo) && rawFrom <= rawTo;
  const fallback = presetPeriod(preset, today);
  useEffect(() => {
    if (valid) return;
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        out.set("from", fallback.from);
        out.set("to", fallback.to);
        return out;
      },
      { replace: true },
    );
  }, [valid, fallback.from, fallback.to, setParams]);
  return valid ? { from: rawFrom, to: rawTo } : fallback;
}

/** `?from=…&to=…` of the current URL, so moving between screens by the tabs and pills keeps the selected period. */
export function usePeriodSearch(): string {
  const { search } = useLocation();
  const current = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const key of ["from", "to"]) {
    const value = current.get(key);
    if (value) kept.set(key, value);
  }
  const qs = kept.toString();
  return qs ? `?${qs}` : "";
}
