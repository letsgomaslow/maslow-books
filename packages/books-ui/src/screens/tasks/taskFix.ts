import type { IsoDate } from "../../api/types";

/** What a task needs to know where its fix is: a cleanup task, or a Needs-you "To fix" item. */
export interface TaskFixInput {
  kind: string;
  journalEntryId: string | null;
  ledgerId: string | null;
  periodDate: IsoDate | null;
}

export interface TaskFix {
  label: string;
  to: string;
}

const entryPanel = (entryId: string | null): string =>
  entryId ? `/transactions?entry=${encodeURIComponent(entryId)}` : "/transactions";

/** Reconciliation on the task's account (named by its ledger) and month. */
function reconciliationOf(t: TaskFixInput): string {
  const params = new URLSearchParams();
  if (t.ledgerId) params.set("ledger", t.ledgerId);
  if (t.periodDate) {
    params.set("year", t.periodDate.slice(0, 4));
    params.set("end", t.periodDate);
  }
  const query = params.toString();
  return query ? `/reconciliation?${query}` : "/reconciliation";
}

/** Each kind's real fix (spec §5.5): the button's words and the screen it opens. */
const FIXES: Record<string, (t: TaskFixInput) => TaskFix> = {
  cardPaymentToCardPayable: () => ({ label: "Open card payments", to: "/cleanup-tasks/card-payments" }),
  // No screen pairs transfers on its own: Transactions filtered to the clearing ledger is where they are matched.
  clearingBalanceNonZero: (t) => ({
    label: "Match transfers",
    to: t.ledgerId ? `/transactions?category=${encodeURIComponent(t.ledgerId)}` : "/transactions",
  }),
  debtWithoutOrigination: () => ({ label: "Add the loan", to: "/accounts?add=loan" }),
  automatedEquityCategorization: (t) => ({ label: "Choose a category", to: entryPanel(t.journalEntryId) }),
  mercuryChangedAfterPost: (t) => ({ label: "See Mercury's change", to: entryPanel(t.journalEntryId) }),
  mercuryStatementMismatch: (t) => ({ label: "Check against the bank", to: reconciliationOf(t) }),
};

/** Kinds whose fix is the entry's own panel: in a locked month the correcting entry is the fix instead. */
const PANEL_KINDS = new Set(["automatedEquityCategorization", "mercuryChangedAfterPost"]);

/** Whether `kind` has a real fix of its own (other kinds keep the Cleanup tasks screen's Open / Fix). */
export const hasTaskFix = (kind: string): boolean => kind in FIXES;

/** Whether the fix is the entry panel, which a locked month can't change. */
export const fixIsEntryPanel = (kind: string): boolean => PANEL_KINDS.has(kind);

/**
 * The fix for a cleanup task: its own screen for a known kind, else the entry's panel, else Cleanup tasks (a kind with
 * no entry and no known fix).
 */
export function taskFix(task: TaskFixInput): TaskFix {
  const known = FIXES[task.kind];
  if (known) return known(task);
  if (task.journalEntryId) return { label: "Fix", to: entryPanel(task.journalEntryId) };
  return { label: "Open", to: "/cleanup-tasks" };
}
