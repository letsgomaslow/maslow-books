// Estimated-tax due dates, each with the IRS source it was read in. Fetched 2026-11-24; PDF text extracted locally.
//
// - 2026 Form 1040-ES, https://www.irs.gov/pub/irs-pdf/f1040es.pdf, "Payment Due Dates": "1st payment … April 15,
//   2026 / 2nd payment … June 15, 2026 / 3rd payment … Sept. 15, 2026 / 4th payment … Jan. 15, 2027*". And: "If any
//   payment date falls on a Saturday, Sunday, or legal holiday, use the next business day."
// - Publication 505 (2026), https://www.irs.gov/publications/p505, "When To Pay Estimated Tax": the payment periods
//   Jan. 1 – March 31 (April 15), April 1 – May 31 (June 15), June 1 – Aug. 31 (Sept. 15), Sept. 1 – Dec. 31
//   (Jan. 15, next year).
// - Instructions for Form 1120 (2025), https://www.irs.gov/instructions/i1120, "Estimated Tax Payments": "The
//   installments are due by the 15th day of the 4th, 6th, 9th, and 12th months of the tax year. If any date falls on a
//   Saturday, Sunday, or legal holiday, the installment is due on the next regular business day." No IRS table lists
//   the 2026 corporate dates, so every corporate year is computed from this rule.
// - https://www.irs.gov/businesses/small-businesses-self-employed/estimated-taxes: a payment due on a weekend or legal
//   holiday "will be on time if you make it on the next day that isn't a Saturday, Sunday or holiday."
// The legal holidays that can land on these dates: Martin Luther King Jr. Day (third Monday of January) and DC
// Emancipation Day (April 16; observed Friday the 15th when it is a Saturday, Monday the 17th when a Sunday).
import { isWeekend, nextDate } from "../dates.ts";
import type { TaxClassification } from "../profile/fields.ts";

export const F1040ES_SOURCE = "https://www.irs.gov/pub/irs-pdf/f1040es.pdf";
export const ESTIMATED_TAXES_SOURCE = "https://www.irs.gov/businesses/small-businesses-self-employed/estimated-taxes";
export const I1120_SOURCE = "https://www.irs.gov/instructions/i1120";

/** The years whose Form 1040-ES dates are published (and read above); later years are computed. */
const PUBLISHED_1040ES_YEARS = new Set([2026]);

export interface EstimatedTaxDate {
  /** The income period the payment covers (Form 1040-ES), or the installment (corporations). */
  period: string;
  due: string;
  status: "published" | "computed";
}

export interface EstimatedTaxDates {
  /** Who pays: the owners on their own returns (Form 1040-ES), or the corporation itself. */
  who: "owners" | "corporation";
  dates: EstimatedTaxDate[];
  source: string;
  note: string;
}

const OWNER_PERIODS = ["Jan 1–Mar 31", "Apr 1–May 31", "Jun 1–Aug 31", "Sep 1–Dec 31"] as const;
const CORPORATE_PERIODS = ["1st installment", "2nd installment", "3rd installment", "4th installment"] as const;

const OWNERS_NOTE =
  "The business itself usually doesn't pay estimated income tax; its owners do, on their own returns.";
const UNKNOWN_NOTE = "Set your tax classification in Settings for dates that fit your business.";

const weekday = (date: string): number => new Date(Date.parse(`${date}T00:00:00Z`)).getUTCDay();

/** Martin Luther King Jr. Day (the third Monday of January) or DC Emancipation Day as observed. */
function isLegalHoliday(date: string): boolean {
  const [, month, day] = date.split("-").map(Number);
  const dow = weekday(date);
  if (month === 1) return dow === 1 && (day ?? 0) >= 15 && (day ?? 0) <= 21;
  if (month !== 4) return false;
  return (day === 16 && dow >= 1 && dow <= 5) || (day === 15 && dow === 5) || (day === 17 && dow === 1);
}

/** `date`, or the next day that isn't a Saturday, Sunday or legal holiday. */
export function nextBusinessDay(date: string): string {
  let d = date;
  while (isWeekend(d) || isLegalHoliday(d)) d = nextDate(d);
  return d;
}

/** The rule's four dates for the year, before any weekend or holiday move. */
function ruleDates(who: EstimatedTaxDates["who"], y: number): string[] {
  if (who === "corporation") return [`${y}-04-15`, `${y}-06-15`, `${y}-09-15`, `${y}-12-15`];
  return [`${y}-04-15`, `${y}-06-15`, `${y}-09-15`, `${y + 1}-01-15`];
}

function noteFor(classification: TaxClassification, computed: boolean, taxYear: number): string {
  const notes: string[] = [];
  if (classification === "partnership_1065" || classification === "s_corp_1120s") notes.push(OWNERS_NOTE);
  if (classification === "unknown") notes.push(UNKNOWN_NOTE);
  if (computed) notes.push(`Computed from the IRS rule; check irs.gov for ${taxYear}.`);
  return notes.join(" ");
}

/**
 * The year's four estimated-tax due dates for the classification: the owners' Form 1040-ES dates (sole proprietors,
 * partners, S corporation shareholders, and while the classification is unknown) or the corporation's own. Published
 * dates are used as printed; every other year is computed from the IRS rule and moved past weekends and holidays.
 */
export function estimatedTaxDates(classification: TaxClassification, taxYear: number): EstimatedTaxDates {
  const who = classification === "c_corp_1120" ? "corporation" : "owners";
  const computed = who === "corporation" || !PUBLISHED_1040ES_YEARS.has(taxYear);
  const periods = who === "corporation" ? CORPORATE_PERIODS : OWNER_PERIODS;
  const dates = ruleDates(who, taxYear).map((d, i) => ({
    period: periods[i] ?? "",
    due: nextBusinessDay(d),
    status: computed ? ("computed" as const) : ("published" as const),
  }));
  let source = F1040ES_SOURCE;
  if (who === "corporation") source = I1120_SOURCE;
  else if (computed) source = ESTIMATED_TAXES_SOURCE;
  return { who, dates, source, note: noteFor(classification, computed, taxYear) };
}
