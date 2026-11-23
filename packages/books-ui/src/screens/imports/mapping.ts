import type { CsvDateFormat, CsvMapping } from "../../api/types";
import { daysInMonth } from "../../format/date";

/** What the user says a CSV column holds. */
export type ColumnRole =
  | "date"
  | "description"
  | "amount"
  | "moneyOut"
  | "moneyIn"
  | "balance"
  | "reference"
  | "ignore";

export const ROLE_LABELS: Record<ColumnRole, string> = {
  date: "Date",
  description: "Description",
  amount: "Amount",
  moneyOut: "Money out",
  moneyIn: "Money in",
  balance: "Balance",
  reference: "Reference",
  ignore: "Ignore",
};

export const DATE_FORMATS: readonly CsvDateFormat[] = [
  "MM/DD/YYYY",
  "DD/MM/YYYY",
  "M/D/YY",
  "D/M/YY",
  "YYYY-MM-DD",
  "DD-Mon-YYYY",
  "Mon DD, YYYY",
];

/** The roles a mapping gives each of `width` columns. */
export function rolesOf(m: CsvMapping, width: number): ColumnRole[] {
  const roles: ColumnRole[] = Array.from({ length: width }, () => "ignore");
  const set = (i: number | null, role: ColumnRole) => {
    if (i !== null && i >= 0 && i < width) roles[i] = role;
  };
  set(m.date, "date");
  for (const d of m.description) set(d, "description");
  if (m.amount.mode === "debitCredit") {
    set(m.amount.debit, "moneyOut");
    set(m.amount.credit, "moneyIn");
  } else set(m.amount.column, "amount");
  set(m.balance, "balance");
  set(m.reference, "reference");
  return roles;
}

const columnsWith = (roles: readonly ColumnRole[], role: ColumnRole): number[] =>
  roles.flatMap((r, i) => (r === role ? [i] : []));

function amountOf(roles: readonly ColumnRole[], base: CsvMapping): CsvMapping["amount"] | string {
  const [amount, extra] = columnsWith(roles, "amount");
  const outs = columnsWith(roles, "moneyOut");
  const ins = columnsWith(roles, "moneyIn");
  if (amount !== undefined && extra === undefined && outs.length === 0 && ins.length === 0) {
    // A guessed "amount with a type column" stays as it was while its amount column does.
    return base.amount.mode === "amountWithType" && base.amount.column === amount
      ? base.amount
      : { mode: "signed", column: amount };
  }
  const [debit] = outs;
  const [credit] = ins;
  if (amount === undefined && outs.length === 1 && ins.length === 1 && debit !== undefined && credit !== undefined) {
    return { mode: "debitCredit", debit, credit };
  }
  return "Choose one Amount column, or one Money out and one Money in column";
}

/** The mapping the roles describe, or what is missing. */
export function mappingOf(
  roles: readonly ColumnRole[],
  base: CsvMapping,
  choices: { dateFormat: CsvDateFormat; signConvention: CsvMapping["signConvention"] },
): CsvMapping | string {
  const dates = columnsWith(roles, "date");
  const descriptions = columnsWith(roles, "description");
  const [date] = dates;
  if (date === undefined || dates.length > 1) return "Choose one Date column";
  if (descriptions.length === 0) return "Choose at least one Description column";
  const amount = amountOf(roles, base);
  if (typeof amount === "string") return amount;
  const single = (role: ColumnRole) => columnsWith(roles, role)[0] ?? null;
  return {
    ...base,
    date,
    description: descriptions,
    amount,
    balance: single("balance"),
    reference: single("reference"),
    ...choices,
  };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

function iso(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

const fullYear = (yy: number): number => (yy < 70 ? 2000 + yy : 1900 + yy);
const monthOfName = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

type Parts = [string, string, string];

/** A cell read in `format` (string handling only), or null when it doesn't fit. */
export function readDate(cell: string, format: CsvDateFormat): string | null {
  const text = cell.trim();
  const numeric = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/.exec(text);
  const [a, b, c] = (numeric?.slice(1) ?? ["", "", ""]).map(Number) as [number, number, number];
  const long = numeric?.[3]?.length === 4;
  switch (format) {
    case "YYYY-MM-DD":
      return numeric && numeric[1]?.length === 4 ? iso(a, b, c) : null;
    case "MM/DD/YYYY":
      return numeric && long ? iso(c, a, b) : null;
    case "DD/MM/YYYY":
      return numeric && long ? iso(c, b, a) : null;
    case "M/D/YY":
      return numeric && numeric[3]?.length === 2 ? iso(fullYear(c), a, b) : null;
    case "D/M/YY":
      return numeric && numeric[3]?.length === 2 ? iso(fullYear(c), b, a) : null;
    case "DD-Mon-YYYY": {
      const m = /^(\d{1,2})[- ]([A-Za-z]{3,9})[- ](\d{4})$/.exec(text)?.slice(1) as Parts | undefined;
      return m ? iso(Number(m[2]), monthOfName(m[1]), Number(m[0])) : null;
    }
    case "Mon DD, YYYY": {
      const m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(text)?.slice(1) as Parts | undefined;
      return m ? iso(Number(m[2]), monthOfName(m[0]), Number(m[1])) : null;
    }
  }
}

/** `March 4, 2026`. */
export function spellDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  return `${MONTH_NAMES[m - 1]} ${d}, ${y}`;
}

/** The two readings of a day-month-ambiguous cell: month first, then day first (with their formats). */
export function readingsOf(cell: string): { format: CsvDateFormat; label: string }[] | null {
  const short = /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2}$/.test(cell.trim());
  const formats: [CsvDateFormat, CsvDateFormat] = short ? ["M/D/YY", "D/M/YY"] : ["MM/DD/YYYY", "DD/MM/YYYY"];
  const readings = formats.map((format) => ({ format, date: readDate(cell, format) }));
  if (readings.some((r) => r.date === null)) return null;
  return readings.map(({ format, date }) => {
    const [, m, d] = (date ?? "").split("-").map(Number) as [number, number, number];
    return { format, label: `${MONTH_NAMES[m - 1]} ${d}` };
  });
}
