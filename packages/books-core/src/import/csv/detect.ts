import type { Cents } from "../../money.ts";
import type { StatementKind } from "../types.ts";
import { hasExplicitSign, MAX_CELL_LENGTH, parseAmount } from "./amounts.ts";
import { DATE_FORMATS, type DateFormat, inferDateFormat, parseDateAs } from "./dates.ts";
import { parsedShare } from "./parse.ts";

export type AmountMapping =
  | { mode: "signed"; column: number }
  | { mode: "debitCredit"; debit: number; credit: number }
  | { mode: "amountWithType"; column: number; typeColumn: number; debitWords: string[] };

export type SignConvention = "moneyInPositive" | "moneyOutPositive";

/** Which columns hold what. Column numbers are 0-based; `headerRow` is −1 for a file with no header. */
export interface CsvMapping {
  headerRow: number;
  date: number;
  /** Joined with a space. */
  description: number[];
  amount: AmountMapping;
  balance: number | null;
  reference: number | null;
  dateFormat: DateFormat;
  /** For a signed amount column: whether money in prints positive or money out does. */
  signConvention: SignConvention;
  decimal: "." | ",";
}

export interface MappingGuess {
  mapping: CsvMapping;
  confidence: "high" | "low";
  reasons: string[];
}

const HEADER_WORDS =
  /\b(date|posted|posting|description|payee|memo|amount|debits?|credits?|withdrawals?|deposits?|balance|reference|type)\b/i;

type Role = "date" | "balance" | "debit" | "credit" | "amount" | "description" | "reference" | "type";

/** First match wins: "Debit Amount" is a debit column, "Posting Date" a date. */
const ROLES: [Role, RegExp][] = [
  ["date", /\b(date|posted|posting)\b/i],
  ["balance", /\bbalance\b/i],
  ["debit", /\b(debits?|withdrawals?|money out|paid out)\b/i],
  ["credit", /\b(credits?|deposits?|money in|paid in)\b/i],
  ["amount", /\bamount\b/i],
  ["description", /\b(description|payee|memo|merchant|narrative)\b/i],
  ["reference", /\b(reference|ref|check|cheque|slip)\b/i],
  ["type", /\b(type|details)\b/i],
];

const roleOf = (header: string): Role | null => ROLES.find(([, re]) => re.test(header))?.[0] ?? null;
const isDateLike = (cell: string): boolean => DATE_FORMATS.some((f) => parseDateAs(cell, f) !== null);
const isMoneyLike = (cell: string): boolean => /\d[.,]\d{2}\b/.test(cell) && parseAmount(cell, ".") !== null;
const isMoneyCell = (cell: string): boolean =>
  /\d[.,]\d{2}\b/.test(cell) && (parseAmount(cell, ".") !== null || parseAmount(cell, ",") !== null);

/** The first row with 2 or more header words whose next row looks like data; −1 when there is none. */
export function findHeaderRow(records: readonly string[][]): number {
  for (const [i, cells] of records.entries()) {
    if (cells.filter((c) => HEADER_WORDS.test(c)).length < 2) continue;
    const next = records[i + 1];
    if (next?.some((c) => isDateLike(c) || isMoneyLike(c))) return i;
  }
  return -1;
}

const column = (rows: readonly string[][], i: number): string[] => rows.map((r) => (r[i] ?? "").trim());
const share = (values: string[], test: (v: string) => boolean): number => {
  const present = values.filter((v) => v !== "");
  return present.length === 0 ? 0 : present.filter(test).length / present.length;
};

interface Columns {
  date: number | null;
  description: number[];
  amount: AmountMapping | null;
  balance: number | null;
  reference: number | null;
}

/** Columns by header words (a date column must also hold dates). */
function byHeader(headers: readonly string[], rows: readonly string[][], kind: StatementKind): Columns {
  const all = (role: Role): number[] => headers.flatMap((h, i) => (roleOf(h) === role ? [i] : []));
  const [debit] = all("debit");
  const [credit] = all("credit");
  const [amountColumn] = all("amount");
  const date = all("date").find((i) => share(column(rows, i), isDateLike) >= 0.9) ?? null;
  let amount: AmountMapping | null = null;
  if (debit !== undefined && credit !== undefined) amount = { mode: "debitCredit", debit, credit };
  else if (amountColumn !== undefined) amount = amountByContent(rows, amountColumn, all("type")[0], kind);
  return {
    date,
    description: all("description"),
    amount,
    balance: all("balance")[0] ?? null,
    reference: all("reference")[0] ?? null,
  };
}

const DEBIT_TYPE = /debit|\bdr\b|withdraw|sale|purchase|fee|charge|check|atm|pos/i;
const CREDIT_TYPE = /credit|\bcr\b|deposit|payment|refund|return|interest|reversal/i;

/** Type words that say neither money in nor money out leave the guess to the user. */
function typeReasons(rows: readonly string[][], typeColumn: number): string[] {
  const unknown = [...new Set(column(rows, typeColumn))].filter(
    (t) => t !== "" && !DEBIT_TYPE.test(t) && !CREDIT_TYPE.test(t),
  );
  return unknown.length === 0 ? [] : [`These types don't say which way the money went: ${unknown.join(", ")}`];
}

/** A single amount column: signed, unless every value is unsigned and a type column says which way each goes. */
function amountByContent(rows: readonly string[][], col: number, typeCol: number | undefined, kind: StatementKind) {
  const signed = column(rows, col).some(hasExplicitSign);
  if (signed || typeCol === undefined) return { mode: "signed" as const, column: col };
  const types = [...new Set(column(rows, typeCol).map((t) => t.toLowerCase()))].filter((t) => t !== "");
  const debitWords = types.filter((t) => DEBIT_TYPE.test(t) && !(kind === "card" && /payment/.test(t)));
  return { mode: "amountWithType" as const, column: col, typeColumn: typeCol, debitWords };
}

/** Columns by content for a file with no usable header: dates, then money columns, then the longest text. */
function byContent(rows: readonly string[][], width: number): Columns {
  const indexes = Array.from({ length: width }, (_, i) => i);
  const date = indexes.find((i) => share(column(rows, i), isDateLike) >= 0.9) ?? null;
  const money = indexes.filter((i) => i !== date && share(column(rows, i), isMoneyCell) >= 0.9);
  const text = indexes.filter((i) => i !== date && !money.includes(i));
  const avg = (i: number): number => column(rows, i).reduce((n, v) => n + v.length, 0) / Math.max(1, rows.length);
  const description = text.sort((a, b) => avg(b) - avg(a)).slice(0, 1);
  const [first, second, third] = money;
  if (first === undefined) return { date, description, amount: null, balance: null, reference: null };
  const oneOf = rows.every((r) => ((r[first] ?? "").trim() === "") !== ((r[second ?? -1] ?? "").trim() === ""));
  if (second !== undefined && oneOf) {
    return {
      date,
      description,
      amount: { mode: "debitCredit", debit: first, credit: second },
      balance: third ?? null,
      reference: null,
    };
  }
  return { date, description, amount: { mode: "signed", column: first }, balance: second ?? null, reference: null };
}

type Evidence = "in" | "out" | "mixed" | null;

/** Which convention makes `balance[i] = balance[i−1] ± amount` hold (≥ 90% of steps, in file order or reversed). */
function balanceEvidence(pairs: { f: Cents; b: Cents }[], kind: StatementKind): Evidence {
  if (pairs.length < 2) return null;
  const owedNegative = kind === "card" && pairs.filter((p) => p.b < 0n).length > pairs.length / 2;
  const seq = pairs.map((p) => ({ f: p.f, b: owedNegative ? -p.b : p.b }));
  const fitShare = (c: bigint): number =>
    Math.max(
      ...[seq, [...seq].reverse()]
        .map((s) =>
          s.slice(1).filter((p, i) => {
            const prev = s[i]?.b ?? 0n;
            return p.b === (kind === "bank" ? prev + c * p.f : prev - c * p.f);
          }),
        )
        .map((hits) => hits.length / (seq.length - 1)),
    );
  const [asIn, asOut] = [fitShare(1n), fitShare(-1n)];
  if (asIn >= 0.9 && asIn > asOut) return "in";
  if (asOut >= 0.9 && asOut > asIn) return "out";
  return "mixed";
}

const PAYMENT_ROW = /\bpayment\b|thank you|autopay/i;

/** A card's payments are money in: their printed sign, opposite most other rows, says which way the file prints. */
function paymentEvidence(rows: { f: Cents; text: string }[]): Evidence {
  const payments = rows.filter((r) => PAYMENT_ROW.test(r.text) && r.f !== 0n);
  if (payments.length === 0) return null;
  const positive = payments.every((r) => r.f > 0n);
  if (!positive && !payments.every((r) => r.f < 0n)) return "mixed";
  const others = rows.filter((r) => !PAYMENT_ROW.test(r.text) && r.f !== 0n);
  const opposite = others.filter((r) => r.f > 0n !== positive).length;
  if (others.length > 0 && opposite / others.length < 0.8) return "mixed";
  return positive ? "in" : "out";
}

const CONVENTION = { in: "moneyInPositive", out: "moneyOutPositive" } as const;

/**
 * The sign convention of a signed amount column (C1-3 in spirit): a running balance decides; a card's payment rows
 * decide when there is no balance; a bank with no evidence uses the usual sign (money in positive). A card with no
 * evidence, any mix, or two kinds of evidence that disagree leave the guess low-confidence, so the user confirms it.
 */
function inferSign(rows: readonly string[][], m: CsvMapping, kind: StatementKind) {
  const reasons: string[] = [];
  if (m.amount.mode === "amountWithType") reasons.push(...typeReasons(rows, m.amount.typeColumn));
  if (m.amount.mode !== "signed") return { convention: m.signConvention, reasons };
  const col = m.amount.column;
  const read = (r: readonly string[], i: number | null) => (i === null ? null : parseAmount(r[i] ?? "", m.decimal));
  const parsed = rows.map((r) => ({ f: read(r, col), b: read(r, m.balance), text: r.join(" ") }));
  const amounts = parsed.flatMap((p) => (p.f === null ? [] : [{ f: p.f, text: p.text }]));
  const fromBalance = balanceEvidence(
    parsed.flatMap((p) => (p.f !== null && p.b !== null ? [{ f: p.f, b: p.b }] : [])),
    kind,
  );
  const fromPayments = kind === "card" ? paymentEvidence(amounts) : null;
  const found = [fromBalance, fromPayments].filter((e): e is Exclude<Evidence, null> => e !== null);
  if (found.includes("mixed")) reasons.push("The amounts' signs don't follow one pattern");
  else if (new Set(found).size > 1) reasons.push("The running balance and the payment rows disagree on the sign");
  const decided = found.length > 0 && reasons.length === 0 ? found[0] : null;
  if (decided === "in" || decided === "out") return { convention: CONVENTION[decided], reasons };
  if (kind === "card" && found.length === 0)
    reasons.push("Nothing in a card file shows whether charges print positive or negative");
  return { convention: kind === "card" ? CONVENTION.out : CONVENTION.in, reasons };
}

/** `,` when most money cells end in `,dd` rather than `.dd`. */
function decimalOf(rows: readonly string[][], cols: number[]): "." | "," {
  const cells = cols.flatMap((c) => column(rows, c)).filter((v) => v.length <= MAX_CELL_LENGTH);
  const comma = cells.filter((v) => /,\d{2}\)?-?$/.test(v)).length;
  const dot = cells.filter((v) => /\.\d{2}\)?-?$/.test(v)).length;
  return comma > dot ? "," : ".";
}

const moneyColumns = (a: AmountMapping | null, balance: number | null): number[] => {
  const cols = a === null ? [] : a.mode === "debitCredit" ? [a.debit, a.credit] : [a.column];
  return balance === null ? cols : [...cols, balance];
};

/** The format to read dates with, and why the guess is weak when it is. */
function dateFormatOf(rows: readonly string[][], date: number | null, reasons: string[]): DateFormat {
  if (date === null) {
    reasons.push("No column of dates was found");
    return "MM/DD/YYYY";
  }
  const { candidates, ambiguous } = inferDateFormat(column(rows, date));
  if (ambiguous) reasons.push("The dates read both as month/day and as day/month");
  if (candidates.length === 0) reasons.push("The dates are in a format we don't recognize");
  return candidates[0] ?? "MM/DD/YYYY";
}

/**
 * A mapping from the header words (then the cells), the date format, the decimal mark and the sign convention, with
 * `confidence 'low'` when the dates are ambiguous, no amount column is found, fewer than 90% of rows parse, or the
 * sign of a card's amounts has no evidence (or conflicting evidence).
 */
export function guessMapping(records: readonly string[][], kind: StatementKind): MappingGuess {
  const headerRow = findHeaderRow(records);
  const rows = records.slice(headerRow + 1);
  const width = Math.max(0, ...records.map((r) => r.length));
  const found = headerRow >= 0 ? byHeader(records[headerRow] ?? [], rows, kind) : byContent(rows, width);
  const reasons: string[] = [];
  const dateFormat = dateFormatOf(rows, found.date, reasons);
  if (!found.amount) reasons.push("No amount column was found");
  if (found.description.length === 0) reasons.push("No description column was found");
  const decimal = decimalOf(rows, moneyColumns(found.amount, found.balance));
  const draft: CsvMapping = {
    headerRow,
    date: found.date ?? 0,
    description: found.description,
    amount: found.amount ?? { mode: "signed", column: 0 },
    balance: found.balance,
    reference: found.reference,
    dateFormat,
    signConvention: "moneyInPositive",
    decimal,
  };
  const sign = inferSign(rows, draft, kind);
  reasons.push(...sign.reasons);
  const mapping = { ...draft, signConvention: sign.convention };
  if (found.amount && found.date !== null && parsedShare(rows, mapping) < 0.9)
    reasons.push("Fewer than 90% of rows can be read");
  return { mapping, confidence: reasons.length === 0 ? "high" : "low", reasons };
}
