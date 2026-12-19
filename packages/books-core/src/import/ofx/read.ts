/**
 * The statement reader: a bank's OFX file (1.x SGML or 2.x XML) as statement blocks, each with its rows, balances and
 * warnings. Pure: no database. The extractor (`extract.ts`) picks the block for the chosen account.
 */
import type { Cents } from "../../money.ts";
import type { NormalizedRow, StatementBalances, StatementKind } from "../types.ts";
import { decodeOfx } from "./decode.ts";
import { asOfFits, OfxAmountError, ofxAmount, ofxDate, periodOf } from "./fields.ts";
import * as words from "./messages.ts";
import { child, children, leaf, type OfxElement, OfxSyntaxError, parseOfxBody } from "./tokenize.ts";

export interface OfxBlock {
  /** STMTRS → "bank", CCSTMTRS → "card" (R15); an error block: by its message set (R5). */
  kind: StatementKind;
  /** R7: trimmed and upper-cased; null on an error block. */
  acctId: string | null;
  last4: string | null;
  acctType: string | null;
  institution: string;
  /** STATUS SEVERITY ERROR on this block (R14). */
  error: string | null;
  rows: NormalizedRow[];
  /** `beginningCents` is always null here. */
  balances: StatementBalances;
  warnings: string[];
  mustAcknowledge: string[];
  /** LEDGERBAL's DTASOF as `YYYY-MM-DD`, for the R4 warning. */
  ledgerBalAsOf: string | null;
  /** R3/R4: the extractor leaves both balances null. */
  startsMidDay: boolean;
  /** CURDEF, trimmed and upper-cased; "USD" when missing (R15: the extractor refuses others). */
  currency: string;
}

export type OfxFile = { kind: "ok"; blocks: OfxBlock[] } | { kind: "unreadable" | "unrecognized"; reason: string };

/** A file that can't be read as a whole, with the owner-facing reason. */
class OfxReadError extends Error {}

/** A leaf's text trimmed, or null when it is missing or blank. */
function text(el: OfxElement | undefined, name: string): string | null {
  const value = el === undefined ? null : leaf(el, name);
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** R14: the owner-facing error a STATUS aggregate carries, or null when it is fine. */
function statusError(status: OfxElement | undefined): string | null {
  if (status === undefined) return null;
  const severity = text(status, "SEVERITY")?.toUpperCase() ?? null;
  const code = text(status, "CODE");
  const failed = severity === null ? code !== null && !/^0+$/.test(code) : severity === "ERROR";
  if (!failed) return null;
  const message = text(status, "MESSAGE");
  return message !== null ? words.bankSays(message) : words.bankError(code ?? "unknown");
}

/** R7: the institution, for display only. */
function institutionOf(sonrs: OfxElement | undefined, bankId: string | null): string {
  const fi = sonrs === undefined ? undefined : child(sonrs, "FI");
  return bankId ?? text(sonrs, "INTU.BID") ?? text(fi, "FID") ?? text(fi, "ORG") ?? "";
}

const collapse = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

/** R11: EXTDNAME, else NAME or PAYEE/NAME; then ` · MEMO`; a check number first; else the type in words. */
function describeRow(t: OfxElement): string {
  const name = text(t, "EXTDNAME") ?? text(t, "NAME") ?? text(child(t, "PAYEE"), "NAME");
  const memo = text(t, "MEMO");
  let rest = name ?? "";
  if (memo !== null && !(name !== null && collapse(name).includes(collapse(memo)))) {
    rest = rest === "" ? memo : `${rest} · ${memo}`;
  }
  const num = text(t, "CHECKNUM") ?? text(t, "REFNUM");
  if (num !== null) return words.checkNumbered(num, rest);
  if (rest !== "") return rest;
  return words.TYPE_WORDS[text(t, "TRNTYPE")?.toUpperCase() ?? ""] ?? words.ANY_TRANSACTION;
}

/** One transaction as read, before the block-wide checks. */
interface ReadRow {
  row: NormalizedRow;
  fitid: string | null;
  type: string;
  posted: string;
}

interface RowsRead {
  rows: ReadRow[];
  warnings: string[];
  mustAcknowledge: string[];
}

/**
 * The amount (null when missing or blank, R13), or an unreadable file naming the transaction. A held row (a correction
 * or another currency) only needs its amount for the owner's note, so a bad one there reads as no amount.
 */
function amountOf(t: OfxElement, n: number, held: boolean): Cents | null {
  const raw = text(t, "TRNAMT");
  if (raw === null) return null;
  try {
    return ofxAmount(raw);
  } catch (e) {
    if (!(e instanceof OfxAmountError)) throw e;
    if (held) return null;
    throw new OfxReadError(words.unreadableAmount(n, e.message));
  }
}

/**
 * R13: the row's currency code when it carries a `CURRENCY` aggregate in a currency other than the statement's own
 * (`curdef`); null when it has none, or names the statement's own currency (its amount is then already in it).
 */
function foreignCurrency(t: OfxElement, curdef: string): string | null {
  const currency = child(t, "CURRENCY");
  if (currency === undefined) return null;
  const code = text(currency, "CURSYM")?.toUpperCase() ?? "?";
  return code === curdef ? null : code;
}

/** Every `STMTTRN` in the list (pending `STMTTRNP` and `BANKTRANLISTP` are never read, R13). */
function readRows(list: OfxElement | undefined, curdef: string): RowsRead {
  const out: RowsRead = { rows: [], warnings: [], mustAcknowledge: [] };
  for (const [i, t] of (list === undefined ? [] : children(list, "STMTTRN")).entries()) {
    const posted = text(t, "DTPOSTED");
    const date = posted === null ? null : ofxDate(posted);
    if (posted === null || date === null) throw new OfxReadError(words.unreadableDate(i + 1));
    const currency = foreignCurrency(t, curdef);
    const correction = text(t, "CORRECTACTION") ?? (text(t, "CORRECTFITID") === null ? null : "CORRECTION");
    const amountCents = amountOf(t, i + 1, correction !== null || currency !== null);
    if (correction !== null) {
      out.mustAcknowledge.push(words.correctionHeld(correction.toUpperCase(), date, amountCents));
    } else if (currency !== null) {
      out.mustAcknowledge.push(words.otherCurrencyHeld(date, currency));
    } else if (amountCents === null || amountCents === 0n) {
      out.warnings.push(words.noAmountSkipped(date));
    } else {
      const row: NormalizedRow = {
        index: out.rows.length,
        date,
        description: describeRow(t),
        amountCents,
        runningBalanceCents: null,
        bankRef: null,
        page: null,
      };
      out.rows.push({ row, fitid: text(t, "FITID"), type: text(t, "TRNTYPE")?.toUpperCase() ?? "", posted });
    }
  }
  return out;
}

/** R8: `ofx:` + FITID, unless an id repeats in this block (then none of them is trusted). */
function applyFitids(rows: ReadRow[], warnings: string[]): void {
  const ids = rows.flatMap((r) => (r.fitid === null ? [] : [r.fitid]));
  if (new Set(ids).size < ids.length) {
    warnings.push(words.REUSED_IDS);
    return;
  }
  for (const r of rows) r.row.bankRef = r.fitid === null ? null : `ofx:${r.fitid}`;
}

/** R10's "most": at least 3 counted, and strictly more than half of them. */
const most = (hits: number, counted: number): boolean => counted >= 3 && hits * 2 > counted;

const MONEY_OUT: Record<StatementKind, ReadonlySet<string>> = {
  bank: new Set(["DEBIT", "PAYMENT", "CHECK", "ATM", "FEE", "SRVCHG"]),
  card: new Set(["DEBIT", "FEE", "SRVCHG"]),
};
const PAYMENT_TEXT = /payment|thank you/i;

/** R10: a card file whose charges read as money in and whose payments read as money out. */
function cardReversed(rows: ReadRow[]): boolean {
  const positive = rows.filter((r) => r.row.amountCents > 0n).length;
  const payments = rows.filter((r) => r.type === "PAYMENT" || PAYMENT_TEXT.test(r.row.description));
  const paymentsOut = payments.length > 0 && payments.every((r) => r.row.amountCents < 0n);
  return most(positive, rows.length) && paymentsOut;
}

/** R10: warn, never flip, when the signs look wrong. A reversed card file gets the card's warning only. */
function signWarnings(kind: StatementKind, rows: ReadRow[]): string[] {
  if (kind === "card" && cardReversed(rows)) return [words.CARD_SIGNS_REVERSED];
  const typedOut = rows.filter((r) => MONEY_OUT[kind].has(r.type));
  return most(typedOut.filter((r) => r.row.amountCents > 0n).length, typedOut.length) ? [words.SIGNS_LOOK_WRONG] : [];
}

/** The bank's balance in statement terms: a card's negative balance is the amount owed (R10). */
function statementTerms(kind: StatementKind, cents: Cents, warnings: string[]): Cents {
  if (kind === "bank") return cents;
  if (cents > 0n) warnings.push(words.CARD_BALANCE_POSITIVE);
  return cents < 0n ? -cents : cents;
}

/** LEDGERBAL's amount, or null when it is missing or can't be read (the owner then types it). */
function ledgerAmount(ledger: OfxElement | undefined): Cents | null {
  const raw = text(ledger, "BALAMT");
  if (raw === null) return null;
  try {
    return ofxAmount(raw);
  } catch (e) {
    if (e instanceof OfxAmountError) return null;
    throw e;
  }
}

interface Dates {
  dtStart: string | null;
  dtEnd: string | null;
  dtAsOf: string | null;
}

/** R3 and R4: the period, and the ending balance when the bank's balance fits the statement. */
function balancesOf(kind: StatementKind, stmt: OfxElement, rows: ReadRow[], warnings: string[]) {
  const list = child(stmt, "BANKTRANLIST");
  const ledger = child(stmt, "LEDGERBAL");
  const d: Dates = { dtStart: text(list, "DTSTART"), dtEnd: text(list, "DTEND"), dtAsOf: text(ledger, "DTASOF") };
  const period = periodOf(
    d.dtStart,
    d.dtEnd,
    rows.map((r) => r.posted),
    d.dtAsOf,
  );
  const asOfDay = d.dtAsOf === null ? null : ofxDate(d.dtAsOf);
  const { periodStart, periodEnd } = period;
  const balances: StatementBalances = { periodStart, periodEnd, beginningCents: null, endingCents: null, source: null };
  if (periodStart === null || periodEnd === null) return { balances, startsMidDay: false, asOfDay };
  if (period.startsMidDay) {
    warnings.push(words.startsPartWay(periodStart));
    return { balances, startsMidDay: true, asOfDay };
  }
  const amount = ledgerAmount(ledger);
  if (amount === null || d.dtAsOf === null) return { balances, startsMidDay: false, asOfDay };
  const lastRow = rows.reduce<string | null>((a, r) => (a === null || r.row.date > a ? r.row.date : a), null);
  const fit = asOfFits(d.dtAsOf, d.dtEnd, { periodStart, periodEnd }, lastRow);
  if (fit === "fits") {
    balances.endingCents = statementTerms(kind, amount, warnings);
    balances.source = "file";
  } else if (asOfDay === null) {
    warnings.push(words.UNREADABLE_BALANCE_DATE);
  } else {
    warnings.push(fit === "after" ? words.balanceAfterStatement(asOfDay) : words.balanceBeforeLastRow(asOfDay));
  }
  return { balances, startsMidDay: false, asOfDay };
}

/** ACCTTYPE is short (CHECKING, MONEYMRKT, CREDITLINE); a longer one is cut so a file can't fill a sentence. */
const MAX_ACCT_TYPE = 12;

/** The account a statement is for: `BANKACCTFROM` (bank) or `CCACCTFROM` (card). */
function accountOf(kind: StatementKind, stmt: OfxElement) {
  const from = child(stmt, kind === "bank" ? "BANKACCTFROM" : "CCACCTFROM");
  const acctId = text(from, "ACCTID")?.toUpperCase() ?? null;
  return {
    acctId,
    last4: acctId === null ? null : acctId.slice(-4),
    acctType: text(from, "ACCTTYPE")?.toUpperCase().slice(0, MAX_ACCT_TYPE) ?? null,
    bankId: kind === "bank" ? text(from, "BANKID") : null,
  };
}

/** One statement block (or an error block with no statement in it). */
function readBlock(kind: StatementKind, response: OfxElement, sonrs: OfxElement | undefined): OfxBlock | null {
  const error = statusError(child(response, "STATUS"));
  const stmt = child(response, kind === "bank" ? "STMTRS" : "CCSTMTRS");
  if (stmt === undefined) {
    if (error === null) return null;
    const balances = { periodStart: null, periodEnd: null, beginningCents: null, endingCents: null, source: null };
    return {
      kind,
      acctId: null,
      last4: null,
      acctType: null,
      institution: institutionOf(sonrs, null),
      error,
      rows: [],
      balances,
      warnings: [],
      mustAcknowledge: [],
      ledgerBalAsOf: null,
      startsMidDay: false,
      currency: "USD",
    };
  }
  const account = accountOf(kind, stmt);
  const currency = text(stmt, "CURDEF")?.toUpperCase() ?? "USD";
  const read = readRows(child(stmt, "BANKTRANLIST"), currency);
  const warnings = [...read.warnings];
  applyFitids(read.rows, warnings);
  warnings.push(...signWarnings(kind, read.rows));
  const { balances, startsMidDay, asOfDay } = balancesOf(kind, stmt, read.rows, warnings);
  return {
    kind,
    acctId: account.acctId,
    last4: account.last4,
    acctType: account.acctType,
    institution: institutionOf(sonrs, account.bankId),
    error,
    rows: read.rows.map((r) => r.row),
    balances,
    warnings,
    mustAcknowledge: read.mustAcknowledge,
    ledgerBalAsOf: asOfDay,
    startsMidDay,
    currency,
  };
}

const MESSAGE_SETS: Record<string, { kind: StatementKind; response: string }> = {
  BANKMSGSRSV1: { kind: "bank", response: "STMTTRNRS" },
  CREDITCARDMSGSRSV1: { kind: "card", response: "CCSTMTTRNRS" },
};

/**
 * Untrusted input stays cheap: a real bank file holds a handful of statements, so a file with more than this many is
 * refused before any block is read (the extractor looks each block's account up, one query each).
 */
export const MAX_BLOCKS = 50;

/** Every bank and card block, in file order. */
function blocksOf(root: OfxElement, sonrs: OfxElement | undefined): OfxBlock[] {
  const responses = root.children.flatMap((set) => {
    const known = MESSAGE_SETS[set.name];
    return known === undefined ? [] : children(set, known.response).map((r) => ({ kind: known.kind, response: r }));
  });
  if (responses.length > MAX_BLOCKS) throw new OfxReadError(words.TOO_MANY_ACCOUNTS);
  return responses.flatMap(({ kind, response }) => readBlock(kind, response, sonrs) ?? []);
}

/** The element tree, or the reason the file can't be read. */
function treeOf(bytes: Uint8Array): OfxElement | string {
  const decoded = decodeOfx(bytes);
  if ("error" in decoded) return decoded.error;
  try {
    return parseOfxBody(decoded.body);
  } catch (e) {
    if (e instanceof OfxSyntaxError) return e.message;
    throw e;
  }
}

/** A bank's OFX file as statement blocks, or why it can't be read (R14, R15). */
export function readOfx(bytes: Uint8Array): OfxFile {
  const root = treeOf(bytes);
  if (typeof root === "string") return { kind: "unreadable", reason: root };
  const sonrs = child(root, "SIGNONMSGSRSV1");
  const signOn = sonrs === undefined ? undefined : child(sonrs, "SONRS");
  const signOnError = statusError(signOn === undefined ? undefined : child(signOn, "STATUS"));
  if (signOnError !== null) return { kind: "unreadable", reason: signOnError };
  let blocks: OfxBlock[];
  try {
    blocks = blocksOf(root, signOn);
  } catch (e) {
    if (e instanceof OfxReadError) return { kind: "unreadable", reason: e.message };
    throw e;
  }
  if (blocks.length > 0) return { kind: "ok", blocks };
  if (child(root, "INVSTMTMSGSRSV1") !== undefined) return { kind: "unrecognized", reason: words.INVESTMENT_FILE };
  return { kind: "unreadable", reason: words.NO_STATEMENTS };
}
