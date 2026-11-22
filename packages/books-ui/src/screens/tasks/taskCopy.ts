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
  /** Dated on or before the close date when last checked (a balance task: non-zero at the close date). */
  priorPeriod: boolean;
}

/** Reads the detector's `detail` JSON defensively: it is typed `unknown` by the API. */
export function taskFacts(detail: unknown): TaskFacts {
  if (typeof detail !== "object" || detail === null) return { amountCents: null, priorPeriod: false };
  const amount = "amountCents" in detail ? detail.amountCents : undefined;
  const prior = "priorPeriod" in detail ? detail.priorPeriod : undefined;
  return {
    amountCents: typeof amount === "string" && /^-?\d+$/.test(amount) ? amount : null,
    priorPeriod: prior === true,
  };
}

/** What a row is about: the entry's description, else the ledger's name, else the task title. */
export const taskLabel = (task: Task): string => task.entryDescription || task.ledgerName || task.title;
