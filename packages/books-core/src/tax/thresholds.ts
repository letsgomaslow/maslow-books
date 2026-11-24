// Form 1099-NEC facts, each with the IRS source it was read in. Fetched 2026-11-23; PDF text extracted locally.
//
// - Instructions for Forms 1099-MISC and 1099-NEC (Rev. December 2026), https://www.irs.gov/pub/irs-pdf/i1099mec.pdf
//   (PDF created 2026-06-30; the HTML at https://www.irs.gov/instructions/i1099mec reads "Revised: 12/2026"):
//   - Box 1a: "Enter nonemployee compensation (NEC) of $2,000 or more."
//   - "For tax years beginning after 2025, the minimum threshold amount for reporting certain payments … increased to
//     $2,000 and may be adjusted for inflation beginning in calendar year 2027."
//   - "Section 6071(c) requires you to file Form 1099-NEC on or before January 31".
//   - "Payments made with a credit card or payment card and certain other types of payments, including third-party
//     network transactions, must be reported on Form 1099-K … and are not subject to reporting on Form 1099-MISC or
//     Form 1099-NEC."
//   - "The exemption from reporting payments made to corporations does not apply to payments for legal services."
// - Instructions for Forms 1099-MISC and 1099-NEC (Rev. April 2025), https://www.irs.gov/pub/irs-prior/i1099mec--2025.pdf:
//   Box 1: "Enter nonemployee compensation (NEC) of $600 or more."
// - IRS FAQ "Form 1099-NEC and independent contractors" (Page Last Reviewed or Updated: 24-Sep-2026), read through a
//   fetch tool (raw HTML could not be downloaded here),
//   https://www.irs.gov/faqs/small-business-self-employed-other-business/form-1099-misc-independent-contractors:
//   "Report payments totaling $600 ($2,000 for payments made after December 31, 2025) or more during the calendar year
//   … (Form 1099-NEC)." This is the source for "by payment date": the instructions say "tax years beginning after 2025".
// - General Instructions for Certain Information Returns (2025), https://www.irs.gov/instructions/i1099gi (Page Last
//   Reviewed or Updated: 30-Apr-2026): "File and furnish a copy of Form 1099-NEC on paper or electronically by
//   February 2, 2026" (Jan 31, 2026 was a Saturday), and "If the regular due date falls on a Saturday, Sunday, or legal
//   holiday …", the next business day. The 2026 edition was not published when this was written.
import { addBusinessDays, formatLongDate, isWeekend } from "../dates.ts";
import type { Cents } from "../money.ts";

const I1099MEC_2026 = "https://www.irs.gov/pub/irs-pdf/i1099mec.pdf";
const I1099MEC_2025 = "https://www.irs.gov/pub/irs-prior/i1099mec--2025.pdf";
const NEC_FAQ =
  "https://www.irs.gov/faqs/small-business-self-employed-other-business/form-1099-misc-independent-contractors";
const I1099GI = "https://www.irs.gov/instructions/i1099gi";

export interface NecThreshold {
  /** Payments in the year at or above this need a Form 1099-NEC. */
  cents: Cents;
  /** Where it was read. */
  source: string;
  /** A caution the owner should read with it, or null. */
  note: string | null;
}

/**
 * The 1099-NEC reporting threshold for payments made in `taxYear`: $600 through 2025, $2,000 for 2026, and $2,000
 * with a caution from 2027 (the IRS may adjust it for inflation; no adjusted figure is published yet).
 */
export function necThresholdCents(taxYear: number): NecThreshold {
  if (taxYear <= 2025) {
    return { cents: 60_000n, source: I1099MEC_2025, note: null };
  }
  if (taxYear === 2026) return { cents: 200_000n, source: NEC_FAQ, note: null };
  return {
    cents: 200_000n,
    source: I1099MEC_2026,
    note: `May be adjusted for inflation from 2027; check the IRS instructions for ${taxYear}`,
  };
}

export interface NecDueDate {
  /** Jan 31 of the next year: file with the IRS and furnish the contractor's copy. */
  date: string;
  source: string;
  /** When Jan 31 falls on a weekend, the next business day the IRS accepts it; else null. */
  note: string | null;
}

/** When Forms 1099-NEC for `taxYear` are due: Jan 31 of the next year (filed and furnished). */
export function necDueDate(taxYear: number): NecDueDate {
  const date = `${taxYear + 1}-01-31`;
  const note = isWeekend(date)
    ? `${formatLongDate(date)} is a ${weekdayName(date)}: the IRS accepts it on the next business day, ${formatLongDate(addBusinessDays(date, 1))}.`
    : null;
  return { date, source: note === null ? I1099MEC_2026 : I1099GI, note };
}

const weekdayName = (date: string): string =>
  new Date(Date.parse(`${date}T00:00:00Z`)).getUTCDay() === 0 ? "Sunday" : "Saturday";
