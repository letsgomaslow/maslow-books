import { useCallback, useEffect } from "react";
import { useSearchParams } from "react-router";
import type { IsoDate, ReportPeriod } from "../../api/types";
import { presetPeriod } from "../../components/shell/period";
import { isIsoDate, todayIso } from "../../format/date";

/**
 * The report date range: the shell's shared period (`from` / `to` in the URL, set by the header's period
 * picker). Report screens default to this year when the URL has none and write that default into the
 * URL (replacing the history entry), so the picker shows it and the link is shareable. `asOf` caps the
 * last column at today while the range runs past it: the year so far.
 */
export function useReportRange(today: IsoDate = todayIso()) {
  const [params, setParams] = useSearchParams();
  const rawFrom = params.get("from") ?? "";
  const rawTo = params.get("to") ?? "";
  const valid = isIsoDate(rawFrom) && isIsoDate(rawTo) && rawFrom <= rawTo;
  const fallback = presetPeriod("thisYear", today);
  const from = valid ? rawFrom : fallback.from;
  const to = valid ? rawTo : fallback.to;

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

  const asOf = from <= today && today < to ? today : undefined;
  return { from, to, asOf, today };
}

const FREQUENCIES: ReportPeriod[] = ["monthly", "quarterly", "yearly", "total"];

/** Report frequency in the URL (`freq`), monthly by default. */
export function useFrequency() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("freq");
  const frequency = FREQUENCIES.find((f) => f === raw) ?? "monthly";
  const setFrequency = useCallback(
    (next: ReportPeriod) =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          if (next === "monthly") out.delete("freq");
          else out.set("freq", next);
          return out;
        },
        { replace: true },
      ),
    [setParams],
  );
  return { frequency, setFrequency };
}
