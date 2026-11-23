import type { CentsString, Task } from "../../api/types";

export interface TaskKindCopy {
  /** The group heading. */
  title: string;
  /** What the problem is, in plain language. */
  explanation: string;
}

/** Copy per detector kind, in the order the groups are shown. */
export const TASK_KINDS: Record<string, TaskKindCopy> = {
  cardPaymentToCardPayable: {
    title: "Card payments posted to the card liability",
    explanation:
      "A payment from a bank account was recorded straight to the card's liability instead of as a transfer.",
  },
  clearingBalanceNonZero: {
    title: "Clearing balances not zero",
    explanation: "Transfers between your accounts should net to zero; this account has an unmatched balance.",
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
    title: "Equity categorized automatically",
    explanation: "Mercury's automation categorized this as owner equity; equity entries need a human decision.",
  },
  mercuryChangedAfterPost: {
    title: "Mercury changed a transaction after it was booked",
    explanation:
      "Mercury now shows a different amount, date or status for a transaction already in your books. Nothing was changed: apply Mercury's change, or post a correcting entry if the period is closed.",
  },
  mercuryStatementMismatch: {
    title: "Mercury statement doesn't match the books",
    explanation:
      "At the end of a closed Mercury statement, this account's balance in the books differs from the statement's ending balance.",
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
  /** A `mercuryChangedAfterPost` task's Mercury transaction id (for "Apply Mercury's change"). */
  mercuryId: string | null;
}

/**
 * Reads the detector's `detail` JSON defensively: it is typed `unknown` by the API. (Whether a task is prior-period
 * is `Task.priorPeriod`, judged live by the server, not the detail's snapshot.)
 */
export function taskFacts(detail: unknown): TaskFacts {
  if (typeof detail !== "object" || detail === null) return { amountCents: null, mercuryId: null };
  const amount = "amountCents" in detail ? detail.amountCents : undefined;
  const mercuryId = "mercuryId" in detail && typeof detail.mercuryId === "string" ? detail.mercuryId : null;
  return { amountCents: typeof amount === "string" && /^-?\d+$/.test(amount) ? amount : null, mercuryId };
}

/** What a row is about: the entry's description, else the ledger's name, else the task title. */
export const taskLabel = (task: Task): string => task.entryDescription || task.ledgerName || task.title;
