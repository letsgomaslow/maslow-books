import { type MouseEvent, useEffect, useId, useRef, useState } from "react";
import {
  firstDay,
  formatDate,
  formatMonth,
  isIsoDate,
  lastDay,
  monthOf,
  monthsBetween,
  type YearMonth,
} from "../../format/date";
import { Button } from "../Button";
import { markerStyle, useSlidingMarker } from "../useSlidingMarker";
import { type Period, type PeriodPreset, PRESET_LABELS, presetPeriod, usePeriod } from "./period";
import { useNarrow } from "./useNarrow";

export interface PeriodPickerProps {
  /** The timeline starts at this date's month. */
  booksStartDate: string;
  /** Test seam: "today" (defaults to the machine's local date). */
  today?: string;
}

/**
 * Mercury-style period picker: presets plus a horizontally scrolling month timeline from books start to
 * the current month. Shift+click a month to extend the range. The value lives in the URL (`from`, `to`).
 */
export function PeriodPicker({ booksStartDate, today }: PeriodPickerProps) {
  const period = usePeriod({ today });
  const [customOpen, setCustomOpen] = useState(false);
  const presets = useRef<HTMLFieldSetElement>(null);
  // The presets wrap onto rows on a phone, where one sideways slide would land on the wrong row: no marker there.
  const narrow = useNarrow();
  const measured = useSlidingMarker(presets, '.mb-chip[aria-pressed="true"]', [period.kind, narrow]);
  const marker = narrow ? null : measured;
  const start = monthOf(booksStartDate);
  const end = monthOf(period.today);
  const months = monthsBetween(start, end);

  const onMonth = (e: MouseEvent<HTMLButtonElement>, m: YearMonth) => {
    if (e.shiftKey) {
      // ISO dates sort as strings: widen the range to include month m.
      const [from = period.from] = [firstDay(m), period.from].sort();
      const [, to = period.to] = [lastDay(m), period.to].sort();
      period.setPeriod({ from, to });
    } else {
      period.setPeriod({ from: firstDay(m), to: lastDay(m) });
    }
  };

  return (
    <div className="mb-period">
      <fieldset ref={presets} className="mb-period__presets" data-sliding={marker ? "" : undefined}>
        <legend className="mb-sr-only">Period</legend>
        {(Object.keys(PRESET_LABELS) as PeriodPreset[]).map((p) => (
          <button
            key={p}
            type="button"
            className="mb-chip"
            aria-pressed={period.kind === p}
            onClick={() => period.setPeriod(presetPeriod(p, period.today))}
          >
            <span className="mb-marker-label">{PRESET_LABELS[p]}</span>
          </button>
        ))}
        <button
          type="button"
          className="mb-chip"
          aria-pressed={period.kind === "custom"}
          aria-expanded={customOpen}
          onClick={() => setCustomOpen((o) => !o)}
        >
          <span className="mb-marker-label">Custom</span>
        </button>
        {marker ? <span className="mb-marker mb-marker--chip" aria-hidden="true" style={markerStyle(marker)} /> : null}
        {customOpen ? (
          <CustomRange
            initial={period}
            onApply={(p) => {
              period.setPeriod(p);
              setCustomOpen(false);
            }}
            onCancel={() => setCustomOpen(false)}
          />
        ) : null}
      </fieldset>
      <MonthTimeline months={months} period={period} onMonth={onMonth} />
      <p className="mb-period__range" aria-live="polite">
        {formatDate(period.from, "long")} – {formatDate(period.to, "long")}
      </p>
    </div>
  );
}

interface TimelineProps {
  months: YearMonth[];
  period: Period;
  onMonth: (e: MouseEvent<HTMLButtonElement>, m: YearMonth) => void;
}

function MonthTimeline({ months, period, onMonth }: TimelineProps) {
  const endRef = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLFieldSetElement>(null);
  const marker = useSlidingMarker(strip, '.mb-timeline__month[aria-pressed="true"]', [
    period.from,
    period.to,
    months.length,
  ]);
  // Keep the end of the selected range in view, e.g. after a preset is chosen.
  useEffect(() => {
    if (period.from && period.to) endRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [period.from, period.to]);
  const lastInRange = months.filter((m) => firstDay(m) <= period.to && lastDay(m) >= period.from).at(-1);
  return (
    <fieldset ref={strip} className="mb-timeline" data-sliding={marker ? "" : undefined}>
      <legend className="mb-sr-only">Months</legend>
      {months.map((m) => {
        const inRange = firstDay(m) <= period.to && lastDay(m) >= period.from;
        const exact = firstDay(m) === period.from && lastDay(m) === period.to;
        return (
          <div key={`${m.year}-${m.month}`} className="mb-timeline__cell">
            {m.month === 1 || m === months[0] ? (
              <span className="mb-timeline__year" aria-hidden="true">
                {m.year}
              </span>
            ) : null}
            <button
              ref={m === lastInRange ? endRef : undefined}
              type="button"
              className="mb-timeline__month"
              aria-label={formatMonth(m)}
              aria-pressed={exact}
              data-in-range={inRange || undefined}
              onClick={(e) => onMonth(e, m)}
            >
              <span className="mb-marker-label">{formatMonth(m).slice(0, 3)}</span>
            </button>
          </div>
        );
      })}
      {marker ? <span className="mb-marker mb-marker--month" aria-hidden="true" style={markerStyle(marker)} /> : null}
    </fieldset>
  );
}

function CustomRange(props: { initial: Period; onApply: (p: Period) => void; onCancel: () => void }) {
  const id = useId();
  const [from, setFrom] = useState(props.initial.from);
  const [to, setTo] = useState(props.initial.to);
  const valid = isIsoDate(from) && isIsoDate(to) && from <= to;
  return (
    <fieldset
      className="mb-popover"
      onKeyDown={(e) => {
        if (e.key === "Escape") props.onCancel();
      }}
    >
      <legend className="mb-sr-only">Custom range</legend>
      <div className="mb-field">
        <label htmlFor={`${id}-from`} className="mb-field__label">
          From
        </label>
        <input
          id={`${id}-from`}
          className="mb-input"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
      </div>
      <div className="mb-field">
        <label htmlFor={`${id}-to`} className="mb-field__label">
          To
        </label>
        <input id={`${id}-to`} className="mb-input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <div className="mb-popover__actions">
        <Button variant="ghost" size="sm" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" disabled={!valid} onClick={() => props.onApply({ from, to })}>
          Apply
        </Button>
      </div>
    </fieldset>
  );
}
