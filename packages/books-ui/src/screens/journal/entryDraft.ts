import type { EntryDetail, EntryLineInput } from "../../api/types";
import { formatDate, isIsoDate } from "../../format/date";
import { formatCents, parseDecimalCents, toBigCents } from "../../format/money";

/** One editable line: positive decimals as typed, on the debit or the credit side. */
export interface DraftLine {
  key: string;
  ledgerId: string | null;
  /** Shown for an archived ledger the picker no longer offers. */
  ledgerLabel?: string;
  debit: string;
  credit: string;
  memo: string;
}

export interface EntryDraft {
  date: string;
  description: string;
  lines: DraftLine[];
}

let nextKey = 0;
export const blankLine = (): DraftLine => ({
  key: `line-${++nextKey}`,
  ledgerId: null,
  debit: "",
  credit: "",
  memo: "",
});

export const newDraft = (date: string): EntryDraft => ({ date, description: "", lines: [blankLine(), blankLine()] });

/** An existing entry's lines, debit-positive cents split back into the Debit and Credit columns. */
export function draftFromEntry(detail: EntryDetail): EntryDraft {
  return {
    date: detail.entry.date,
    description: detail.entry.description,
    lines: detail.lines.map((l) => {
      const cents = toBigCents(l.amountCents);
      return {
        key: l.id,
        ledgerId: l.ledgerId,
        ledgerLabel: `${l.ledgerCode} ${l.ledgerName}`,
        debit: cents > 0n ? formatCents(cents) : "",
        credit: cents < 0n ? formatCents(-cents) : "",
        memo: l.memo ?? "",
      };
    }),
  };
}

/** A line's debit-positive cents, or null unless exactly one side holds a positive amount. */
function lineCents(l: DraftLine): bigint | null {
  const debit = l.debit.trim();
  const credit = l.credit.trim();
  if ((debit === "") === (credit === "")) return null;
  const cents = parseDecimalCents(debit || credit);
  if (cents === null || cents <= 0n) return null;
  return debit ? cents : -cents;
}

/** Exact bigint totals of the valid amounts, and what still blocks saving (null when nothing does). */
export function checkDraft(draft: EntryDraft, closeDate: string | null) {
  let debit = 0n;
  let credit = 0n;
  let amountsValid = true;
  for (const l of draft.lines) {
    const cents = lineCents(l);
    if (cents === null) amountsValid = false;
    else if (cents > 0n) debit += cents;
    else credit -= cents;
  }
  const difference = debit > credit ? debit - credit : credit - debit;
  return { debit, credit, difference, blocker: blocker(draft, closeDate, amountsValid, difference) };
}

function blocker(draft: EntryDraft, closeDate: string | null, amountsValid: boolean, difference: bigint) {
  if (!isIsoDate(draft.date)) return "Enter the entry's date.";
  if (closeDate !== null && draft.date <= closeDate) {
    return `Books are closed through ${formatDate(closeDate, "long")}: pick a later date.`;
  }
  if (draft.lines.length < 2) return "Add at least two lines.";
  if (draft.lines.some((l) => l.ledgerId === null)) return "Choose a ledger account on every line.";
  if (!amountsValid) return "Enter a positive debit or credit on every line.";
  if (difference !== 0n) return "Debits and credits must be equal.";
  return null;
}

/** The API's lines: debit-positive integer cent strings, memo only when given. */
export function toLines(draft: EntryDraft): EntryLineInput[] {
  return draft.lines.map((l) => {
    const memo = l.memo.trim();
    const line: EntryLineInput = { ledgerId: l.ledgerId ?? "", amountCents: (lineCents(l) ?? 0n).toString() };
    return memo ? { ...line, memo } : line;
  });
}
