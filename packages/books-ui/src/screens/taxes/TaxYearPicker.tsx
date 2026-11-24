import { useId } from "react";
import { useSearchParams } from "react-router";
import { useCompany } from "../../api/provider";
import type { IsoDate } from "../../api/types";
import { todayIso } from "../../format/date";

/**
 * The year a tax screen opens on: last year until April 15 (the season for last year's return), then this year.
 * Never before the books start.
 */
export function defaultTaxYear(today: IsoDate, firstYear: number): number {
  const year = Number(today.slice(0, 4));
  return Math.max(today.slice(5) <= "04-15" ? year - 1 : year, firstYear);
}

/** From the books start year to this year, newest first. */
export function taxYears(booksStartDate: IsoDate, today: IsoDate): number[] {
  const first = Number(booksStartDate.slice(0, 4));
  const last = Math.max(Number(today.slice(0, 4)), first);
  return Array.from({ length: last - first + 1 }, (_, i) => last - i);
}

/** The tax year in the URL (`?year=2026`) when it is one of the years offered, else the default. */
export function useTaxYear(today?: IsoDate) {
  const start = useCompany().company?.booksStartDate;
  const now = today ?? todayIso();
  const [params, setParams] = useSearchParams();
  // Until the business loads its books start is unknown: offer only the default (no request goes out meanwhile).
  const fallback = defaultTaxYear(now, start ? Number(start.slice(0, 4)) : 0);
  const years = start ? taxYears(start, now) : [fallback];
  const fromUrl = Number(params.get("year"));
  const year = years.includes(fromUrl) ? fromUrl : fallback;
  const setYear = (next: number) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        out.set("year", String(next));
        return out;
      },
      { replace: true },
    );
  return { year, setYear, years };
}

export interface TaxYearPickerProps {
  years: number[];
  value: number;
  onChange: (year: number) => void;
}

/** The tax year, as a labelled select. */
export function TaxYearPicker({ years, value, onChange }: TaxYearPickerProps) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        Tax year
      </label>
      <select id={id} className="mb-select" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </div>
  );
}
