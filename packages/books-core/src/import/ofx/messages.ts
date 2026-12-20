/**
 * Every owner-facing sentence the bank-file (OFX) reader writes, as functions. Plain words first: "your bank's file",
 * "ending balance", "added"; never the accounting words the plain-words guards retire (Task 11 scans this module).
 */
import { formatLongDate } from "../../dates.ts";
import type { Cents } from "../../money.ts";
import { formatCents } from "../../money.ts";

/** Dollars as the owner reads them: `$1,234.50`, `-$25.00`. */
const dollars = (cents: Cents): string => {
  const text = formatCents(cents);
  return text.startsWith("-") ? `-$${text.slice(1)}` : `$${text}`;
};

/** The file's own text in a sentence: at most `max` characters, with an ellipsis when cut. */
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** A currency code from the file, only when it looks like one (three letters); null otherwise. */
const currencyCode = (code: string): string | null => (/^[A-Z]{3}$/.test(code) ? code : null);

/** R14: the sign-on or the chosen statement says it failed (the bank's own words, cut short). */
export const bankSays = (message: string): string => `Your bank's file says: ${clip(message, 200)}`;
export const bankError = (code: string): string =>
  `Your bank's file reports an error (code ${clip(code, 12)}). Download it again.`;

/** The tokenizer's refusals: a file it can't read as a whole. */
export const NO_STATEMENT_IN_FILE = "This file has no statement in it.";
export const NESTED_TOO_DEEPLY = "This file is nested too deeply to read.";
export const TOO_LARGE = "This file is too large to read.";
export const CANT_BE_READ = "This file can't be read.";

/** More statement blocks than any real bank file holds (the reader's cap keeps an upload cheap). */
export const TOO_MANY_ACCOUNTS =
  "This file holds more accounts than can be brought in at once. Download one account at a time.";

/** A statement of the chosen kind that doesn't say which account it is for. */
export const NO_ACCOUNT_NUMBER = "Your bank's file doesn't say which account it is for. Download it again.";

/** R15: an investment account's file. */
export const INVESTMENT_FILE =
  "This file is from an investment account. Only bank and credit card files can be brought in.";

/** The file has an `<OFX>` element but no bank or credit card statement in it. */
export const NO_STATEMENTS = "This file has no bank or credit card statement in it. Download it again from your bank.";

/** R9: a transaction whose date can't be read makes the whole file unreadable. */
export const unreadableDate = (row: number): string =>
  `Transaction ${row} in your bank's file has a date that can't be read. Download the file again from your bank.`;

/** R9: an amount that can't be read, named by its transaction. */
export const unreadableAmount = (row: number, reason: string): string => `Transaction ${row}: ${reason}`;

/** R13: zero and empty amounts are left out, and named. */
export const noAmountSkipped = (day: string): string =>
  `Your bank's file has a transaction on ${formatLongDate(day)} with no amount. It was left out.`;

/** R13: a correction of an earlier transaction is left out until the owner checks it. */
export const correctionHeld = (action: string, day: string, amountCents: Cents | null): string =>
  `The bank's file corrects an earlier transaction (${clip(action, 12)}, ${formatLongDate(day)}, ${
    amountCents === null ? "no amount" : dollars(amountCents)
  }). Check it by hand.`;

/** R13: a transaction in another currency is never converted. */
export const otherCurrencyHeld = (day: string, code: string): string => {
  const shown = currencyCode(code);
  return `Your bank's file has a transaction on ${formatLongDate(day)} in another currency${shown === null ? "" : ` (${shown})`}. Add it by hand in dollars.`;
};

/** R8: a transaction id brought in earlier on the same day, but with another amount (computed live by the review). */
export const sameIdOtherAmount = (day: string): string =>
  `Your bank's file has a transaction on ${formatLongDate(day)} with the same id as one brought in earlier, but a different amount. Check which is right.`;

/** R8: the same transaction id twice in one statement. */
export const REUSED_IDS = "Your bank reuses its transaction ids, so matching uses date, amount and description.";

/** R4: the bank's balance is dated after the statement ends. */
export const balanceAfterStatement = (day: string): string =>
  `Your bank's file gives its balance on ${formatLongDate(day)}, after this statement ends. Type the ending balance from your statement.`;

/** R4: the bank's balance is dated before its last transaction. */
export const balanceBeforeLastRow = (day: string): string =>
  `Your bank's file gives its balance on ${formatLongDate(day)}, before its last transaction. Type the ending balance from your statement.`;

/** R4: the bank's balance date can't be read, so the balance can't be placed. */
export const UNREADABLE_BALANCE_DATE =
  "Your bank's file gives a balance date that can't be read. Type the ending balance from your statement.";

/** R4: the beginning balance is the books' balance at the end of `day`, the day before the statement starts. */
export const beginningFromBooks = (day: string): string =>
  `The bank's file gives only the ending balance. The beginning balance is your books' balance on ${formatLongDate(day)}.`;

/** R4: a statement that starts part-way through a day can't be checked against the books. */
export const startsPartWay = (day: string): string =>
  `Your bank's file starts part-way through ${formatLongDate(day)}, so its balances can't be checked against your books. Type the beginning and ending balances from your statement.`;

/** R10: an unsigned file whose money-out rows read as money in. */
export const SIGNS_LOOK_WRONG =
  "The signs in your bank's file look wrong: money out shows as money in. Discard this file and bring in your bank's CSV instead.";

/** R10: a card file whose charges read as money in. */
export const CARD_SIGNS_REVERSED =
  "The signs in this card file look reversed: charges show as money in. Discard this file and bring in your card's CSV instead.";

/** R10: a card balance written as a positive number may be the amount owed, or the card in credit. */
export const CARD_BALANCE_POSITIVE =
  "Your card's file gives its balance as a positive number. Check the ending balance against your statement.";

/** R11: a transaction with no name, memo or number is described by its type. */
export const TYPE_WORDS: Readonly<Record<string, string>> = {
  CHECK: "Check",
  INT: "Interest",
  FEE: "Bank fee",
  SRVCHG: "Bank fee",
  DEP: "Deposit",
  DIRECTDEP: "Deposit",
  ATM: "Cash machine",
  XFER: "Transfer",
};
export const ANY_TRANSACTION = "Bank transaction";

/** R11: a check (or reference) number goes first. */
export const checkNumbered = (num: string, rest: string): string =>
  rest === "" ? `Check ${num}` : `Check ${num} · ${rest}`;

/** R5: the owner's first-time check that the file's account is the one they chose. */
export const checkAccount = (last4: string, accountName: string): string =>
  `This file is for the account ending ${last4}. Check it is ${accountName} before adding.`;

/** R5: every block of the chosen kind was already added to another account. */
export const fileIsFor = (accountName: string, last4: string): string =>
  `This file is for ${accountName} ••${last4}. Discard this try, then choose that account, or undo its earlier import first.`;

/** R5: several accounts, none matching the chosen one; each entry is like "••5678 (checking)". */
export const holdsAccounts = (accounts: readonly string[]): string =>
  `This file holds ${accounts.length} accounts: ${accounts.join(", ")}. Discard this try, add the last 4 digits to each account, then bring the file in once for each.`;

/** R5: one account split into two statements in one file. */
export const sameAccountTwice = (last4: string): string =>
  `This file holds the account ending ${last4} twice. Download one date range at a time.`;

/** R5: the file holds only the other kind of statement. */
export const CARD_FILE = "This is a credit card file. Choose Credit card statement and the card.";
export const BANK_FILE = "This is a bank account file. Choose Bank account statement and the account.";

/** R15: a statement in another currency is never converted. */
export const notDollars = (code: string): string => {
  const shown = currencyCode(code);
  return `This statement is in ${shown ?? "another currency"}, not US dollars. Only dollar statements can be brought in.`;
};
