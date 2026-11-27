import type { CentsString, Task } from "../../api/types";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatDate, isIsoDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";

export interface TaskKindCopy {
  /** The group heading. */
  title: string;
  /** What the problem is, in plain language. */
  explanation: string;
}

/** Copy per detector kind, in the order the groups are shown. */
export const TASK_KINDS: Record<string, TaskKindCopy> = {
  cardPaymentToCardPayable: {
    title: "Card payments booked to what you owe",
    explanation:
      "A payment from a bank account was booked straight against what you owe on the card instead of as a transfer.",
  },
  clearingBalanceNonZero: {
    title: "Transfers that don't match up",
    explanation: "Money that left one of your accounts hasn't arrived in another, or the other way round.",
  },
  uncategorizedBalance: {
    title: "Uncategorized transactions",
    explanation: "This transaction has no category yet.",
  },
  debtWithoutOrigination: {
    title: "Debt with no recorded borrowing",
    explanation: "Repayments were recorded against a loan whose original borrowing was never recorded.",
  },
  automatedEquityCategorization: {
    title: "Owner money categorized automatically",
    explanation: `${BANK_CONNECTION_NAME}'s automation categorized this as owner money (equity); those need a decision from you.`,
  },
  mercuryChangedAfterPost: {
    title: `${BANK_CONNECTION_NAME} changed a transaction after it was booked`,
    explanation: `${BANK_CONNECTION_NAME} now shows a different amount, date or status for a transaction already in your books. Nothing was changed: apply ${BANK_CONNECTION_NAME}'s change, or use Fix in a later month if the month is locked.`,
  },
  mercuryStatementMismatch: {
    title: `${BANK_CONNECTION_NAME} statement doesn't match your books`,
    explanation: `At the end of a ${BANK_CONNECTION_NAME} statement, this account's balance in your books differs from the statement's ending balance.`,
  },
};

/** A kind this screen has no copy for still gets a heading (its id) rather than disappearing. */
export const taskKindCopy = (kind: string): TaskKindCopy => TASK_KINDS[kind] ?? { title: kind, explanation: "" };

/** The kinds present in `tasks`: known kinds in `TASK_KINDS` order, then any others. */
export function kindsOf(tasks: Task[]): string[] {
  const present = new Set(tasks.map((t) => t.kind));
  const known = Object.keys(TASK_KINDS).filter((k) => present.has(k));
  return [...known, ...[...present].filter((k) => !(k in TASK_KINDS)).sort()];
}

export interface TaskFacts {
  /** The flagged amount (entry tasks) or ledger balance (balance tasks); null when the detail has none. */
  amountCents: CentsString | null;
  /** A `mercuryChangedAfterPost` task's bank transaction id (for "Apply Mercury's change"). */
  mercuryId: string | null;
  /** What the bank changed on a booked transaction (`mercuryChangedAfterPost`), as the sync worded it. */
  changes: { field: string; from: string; to: string }[];
  /** A statement mismatch's two balances (`mercuryStatementMismatch`), in the account's own terms. */
  statement: { statementCents: CentsString; booksCents: CentsString } | null;
}

/**
 * Reads the detector's `detail` JSON defensively: it is typed `unknown` by the API. (Whether a task is prior-period
 * is `Task.priorPeriod`, judged live by the server, not the detail's snapshot.)
 */
export function taskFacts(detail: unknown): TaskFacts {
  const none: TaskFacts = { amountCents: null, mercuryId: null, changes: [], statement: null };
  if (typeof detail !== "object" || detail === null) return none;
  const amount = "amountCents" in detail ? detail.amountCents : undefined;
  const mercuryId = "mercuryId" in detail && typeof detail.mercuryId === "string" ? detail.mercuryId : null;
  return {
    amountCents: cents(amount),
    mercuryId,
    changes: "changes" in detail ? changesOf(detail.changes) : [],
    statement: statementOf(detail),
  };
}

const cents = (v: unknown): CentsString | null => (typeof v === "string" && /^-?\d+$/.test(v) ? v : null);

function changesOf(raw: unknown): TaskFacts["changes"] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c: unknown) => {
    if (typeof c !== "object" || c === null) return [];
    const { field, from, to } = c as Record<string, unknown>;
    return typeof field === "string" && typeof from === "string" && typeof to === "string" ? [{ field, from, to }] : [];
  });
}

function statementOf(detail: object): TaskFacts["statement"] {
  const statementCents = "mercuryCents" in detail ? cents(detail.mercuryCents) : null;
  const booksCents = "booksCents" in detail ? cents(detail.booksCents) : null;
  return statementCents !== null && booksCents !== null ? { statementCents, booksCents } : null;
}

const FIELD_NAME: Record<string, string> = { amount: "Amount", date: "Date", status: "Status" };
const changeValue = (v: string): string => (isIsoDate(v) ? formatDate(v, "long") : v);

const dollars = (cents: bigint): string => `${cents < 0n ? "-" : ""}$${formatCents(cents < 0n ? -cents : cents)}`;

/** The sync words an amount as "$45.00" or "-$45.00"; null for anything else. */
function parseDollars(text: string): bigint | null {
  const m = /^(-?)\$([\d,]+)\.(\d{2})$/.exec(text);
  if (!m) return null;
  const cents = BigInt(`${m[2]}${m[3]}`.replace(/,/g, ""));
  return m[1] ? -cents : cents;
}

const absolute = (n: bigint): bigint => (n < 0n ? -n : n);

const saysLine = (bankCents: bigint, booksCents: bigint): string =>
  `${BANK_CONNECTION_NAME} says ${formatCents(bankCents)} · your books say ${formatCents(booksCents)} · ${formatCents(absolute(bankCents - booksCents))} apart`;

/**
 * What a row says beyond its description (A11). A transaction the bank changed after booking: for an amount change,
 * "{bank} says X · your books say Y · Z apart", and each date or status change as `Date Feb 3, 2026 → Feb 5, 2026`.
 * A statement that doesn't match: `Amount $45.00 → $54.00` (books to bank).
 */
export function taskNotes(task: Task): string[] {
  const facts = taskFacts(task.detail);
  const lines: string[] = [];
  for (const c of facts.changes) {
    const from = parseDollars(c.from);
    const to = parseDollars(c.to);
    if (c.field === "amount" && from !== null && to !== null) lines.push(saysLine(to, from));
    else lines.push(`${FIELD_NAME[c.field] ?? c.field} ${changeValue(c.from)} → ${changeValue(c.to)}`);
  }
  if (facts.statement) {
    const { booksCents, statementCents } = facts.statement;
    lines.push(`Amount ${dollars(toBigCents(booksCents))} → ${dollars(toBigCents(statementCents))}`);
  }
  return lines;
}

/** What a row is about: the entry's description, else the ledger's name, else the task title. */
export const taskLabel = (task: Task): string => task.entryDescription || task.ledgerName || task.title;
