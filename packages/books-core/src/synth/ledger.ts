// Synthetic bank and card activity: the truth every rendered statement, CSV and receipt is checked against.
// Every name here is fictional.
import type { StatementKind } from "../import/types.ts";
import type { Cents } from "../money.ts";
import { addDays } from "../reports/periods.ts";
import { createRng, type Rng } from "./rng.ts";

export interface SynthRow {
  date: string;
  description: string;
  /** In account terms (`NormalizedRow`): + money in (a deposit, a card payment or refund), − money out (a charge). */
  amountCents: Cents;
}

/** One statement; balances in statement terms (a card's are the amount owed). */
export interface SynthStatement {
  kind: StatementKind;
  periodStart: string;
  periodEnd: string;
  beginningCents: Cents;
  endingCents: Cents;
  rows: SynthRow[];
}

export interface SynthAccountSpec {
  key: string;
  kind: "checking" | "creditCard";
  openingCents: Cents;
}

export interface SynthLedger {
  accounts: { key: string; kind: SynthAccountSpec["kind"]; statements: SynthStatement[] }[];
}

export const SPEND_MERCHANTS = [
  "Bluebird Office Supply",
  "Northwind Cloud",
  "Copperline Telecom",
  "Maplewood Print Shop",
  "Riverbend Coworking",
  "Tidewater Shipping",
  "Granite Peak Software",
  "Saffron Lane Catering, Inc",
  "Old Mill Hardware",
  "Lumen Desk Lighting",
  "Orchard Street Parking",
  "Kestrel Analytics",
  "Fernhill Florist",
  "Blue Heron Travel",
] as const;

const DEPOSITS = [
  "Deposit Larkspur Studio",
  "Client Payment Fairweather Labs",
  "Mobile Deposit",
  "Wire In Tamarack Design Co",
];
const SUFFIXES = [
  "#4411",
  "San Mateo CA",
  "Online",
  "Store 0192",
  "Portland OR",
  "Austin TX",
  "Recurring",
  "Web Order",
];
export const CARD_PAYMENT_OUT = "Payment to Summit Rewards Card";
export const CARD_PAYMENT_IN = "PAYMENT - THANK YOU";
const COFFEE = "Corner Bistro";

/** `date` plus `n` calendar months; the day of the month must be 28 or less. */
export function addMonths(date: string, n: number): string {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const pad = (v: number): string => String(v).padStart(2, "0");
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}-${pad(d)}`;
}

/** `rng.int` in dollars, as cents with random cents. */
const dollars = (rng: Rng, lo: number, hi: number): Cents => BigInt(rng.int(lo, hi)) * 100n + BigInt(rng.int(0, 99));

/** A merchant with 0–`maxSuffixes` suffix words (single spaces). */
export function merchantText(rng: Rng, base: string, maxSuffixes: number): string {
  const words = [base];
  for (let i = rng.int(0, maxSuffixes); i > 0; i--) words.push(rng.pick(SUFFIXES));
  return words.join(" ");
}

export interface StatementOptions {
  kind: StatementKind;
  periodStart: string;
  periodEnd: string;
  beginningCents: Cents;
  rowCount: number;
  /** How many suffix words a description may carry (longer descriptions wrap in narrow layouts). */
  maxSuffixes?: number;
}

/** One random row in the period: deposits and spend for a bank, mostly charges for a card. */
function randomRow(rng: Rng, opts: StatementOptions, days: number): SynthRow {
  const date = addDays(opts.periodStart, rng.int(0, days));
  const maxSuffixes = opts.maxSuffixes ?? 2;
  const inflow = rng.next() < (opts.kind === "bank" ? 0.3 : 0.08);
  if (inflow && opts.kind === "bank") {
    return { date, description: rng.pick(DEPOSITS), amountCents: dollars(rng, 50, 12_000) };
  }
  const merchant = merchantText(rng, rng.pick(SPEND_MERCHANTS), maxSuffixes);
  if (inflow) return { date, description: `Refund ${merchant}`, amountCents: dollars(rng, 5, 300) };
  return { date, description: merchant, amountCents: -dollars(rng, 3, opts.kind === "bank" ? 2_500 : 900) };
}

const daysIn = (start: string, end: string): number =>
  Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);

/** Rows in date order (stable: rows on one day keep the order they were made in). */
export const byDate = (rows: SynthRow[]): SynthRow[] =>
  rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.date === b.r.date ? a.i - b.i : a.r.date < b.r.date ? -1 : 1))
    .map(({ r }) => r);

/** The ending balance in statement terms: a bank adds the rows, a card's amount owed subtracts them. */
export const endingOf = (kind: StatementKind, beginningCents: Cents, rows: readonly SynthRow[]): Cents => {
  const sum = rows.reduce((acc, r) => acc + r.amountCents, 0n);
  return kind === "bank" ? beginningCents + sum : beginningCents - sum;
};

/** A statement of `rowCount` random rows; `extra` rows (already dated in the period) are merged in by date. */
export function generateStatement(rng: Rng, opts: StatementOptions, extra: SynthRow[] = []): SynthStatement {
  const days = daysIn(opts.periodStart, opts.periodEnd);
  const random = Array.from({ length: Math.max(0, opts.rowCount - extra.length) }, () => randomRow(rng, opts, days));
  const rows = byDate([...random, ...extra]);
  const { kind, periodStart, periodEnd, beginningCents } = opts;
  return { kind, periodStart, periodEnd, beginningCents, endingCents: endingOf(kind, beginningCents, rows), rows };
}

interface Period {
  start: string;
  end: string;
}

/** The fixed events of a month: two identical same-day coffees, a "Café Rouge" lunch, and (first month) a refund. */
function monthEvents(rng: Rng, period: Period, month: number): SynthRow[] {
  const days = daysIn(period.start, period.end);
  const coffeeDay = addDays(period.start, rng.int(0, days));
  const events: SynthRow[] = [
    { date: coffeeDay, description: COFFEE, amountCents: -450n },
    { date: coffeeDay, description: COFFEE, amountCents: -450n },
    { date: addDays(period.start, rng.int(0, days)), description: "Café Rouge", amountCents: -dollars(rng, 12, 60) },
  ];
  if (month === 0) {
    const date = addDays(period.start, rng.int(0, days));
    events.push({ date, description: "Refund Bluebird Office Supply", amountCents: dollars(rng, 10, 90) });
  }
  return events;
}

/** The month's card payment: checking −X on day d, the card +X 1–3 days later, both inside the period. */
function cardPayment(rng: Rng, period: Period): { checking: SynthRow; card: SynthRow } {
  const days = daysIn(period.start, period.end);
  const d = rng.int(2, days - 4);
  const amount = dollars(rng, 200, 1_500);
  const lag = rng.int(1, 3);
  return {
    checking: { date: addDays(period.start, d), description: CARD_PAYMENT_OUT, amountCents: -amount },
    card: { date: addDays(period.start, d + lag), description: CARD_PAYMENT_IN, amountCents: amount },
  };
}

export interface ActivityOptions {
  seed: number;
  /** The first statement's first day; its day of the month (28 or less) sets every statement cycle. */
  start: string;
  months: number;
  accounts: SynthAccountSpec[];
}

/**
 * Months of fictional small-business activity: deposits and spend (no payroll), a monthly card payment from checking
 * to each card (same amount on both sides, 1–3 days apart), two identical same-day coffees and a refund.
 */
export function generateActivity(opts: ActivityOptions): SynthLedger {
  const rng = createRng(opts.seed);
  const periods: Period[] = Array.from({ length: opts.months }, (_, n) => ({
    start: addMonths(opts.start, n),
    end: addDays(addMonths(opts.start, n + 1), -1),
  }));
  const extras = new Map(opts.accounts.map((a) => [a.key, periods.map((p, n) => monthEvents(rng, p, n))]));
  const checking = opts.accounts.find((a) => a.kind === "checking");
  for (const card of opts.accounts.filter((a) => a.kind === "creditCard")) {
    if (!checking) break;
    for (const [n, p] of periods.entries()) {
      const pay = cardPayment(rng, p);
      extras.get(checking.key)?.[n]?.push(pay.checking);
      extras.get(card.key)?.[n]?.push(pay.card);
    }
  }
  return {
    accounts: opts.accounts.map((a) => {
      const kind: StatementKind = a.kind === "checking" ? "bank" : "card";
      let beginningCents = a.openingCents;
      const statements = periods.map((p, n) => {
        const rowCount = rng.int(10, 18);
        const options = { kind, periodStart: p.start, periodEnd: p.end, beginningCents, rowCount };
        const s = generateStatement(rng, options, extras.get(a.key)?.[n] ?? []);
        beginningCents = s.endingCents;
        return s;
      });
      return { key: a.key, kind: a.kind, statements };
    }),
  };
}
