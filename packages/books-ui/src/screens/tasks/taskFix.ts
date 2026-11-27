import type { IsoDate } from "../../api/types";
import { BANK_CONNECTION_NAME } from "../../format/bankName";

/** What a task needs to know where its fix is: a task on To fix, or a Needs-you item. */
export interface TaskFixInput {
  /** The task's own id (a link to it on To fix). */
  id: string;
  kind: string;
  journalEntryId: string | null;
  ledgerId: string | null;
  periodDate: IsoDate | null;
  /** In a locked month: a fix that changes the entry is a correcting entry instead (review I3). */
  priorPeriod: boolean;
}

export interface TaskFix {
  label: string;
  to: string;
}

const entryPanel = (entryId: string | null): string =>
  entryId ? `/transactions?entry=${encodeURIComponent(entryId)}` : "/transactions";

/** The task on To fix (`TaskRow`'s anchor), where its own actions are. */
export const taskAnchor = (taskId: string): string => `task-${taskId}`;

/** Check against the bank on the task's account (named by its ledger) and month. */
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
  // The entry panel can't show or apply the bank's version: the task's own row on To fix does (review I3).
  mercuryChangedAfterPost: (t) => ({
    label: `See ${BANK_CONNECTION_NAME}'s change`,
    to: `/cleanup-tasks#${encodeURIComponent(taskAnchor(t.id))}`,
  }),
  mercuryStatementMismatch: (t) => ({ label: "Check against the bank", to: reconciliationOf(t) }),
};

/** Kinds whose fix changes the entry itself: in a locked month, Fix in a later month is the fix instead. */
const ENTRY_KINDS = new Set(["automatedEquityCategorization", "mercuryChangedAfterPost"]);

/** Kinds whose fix is on the To fix screen itself (its Apply action): that screen offers no link to it. */
const CLEANUP_KINDS = new Set(["mercuryChangedAfterPost"]);

/** Whether `kind` has a real fix of its own (other kinds keep the To fix screen's Open / Fix). */
export const hasTaskFix = (kind: string): boolean => kind in FIXES;

/** Whether the fix changes the entry, which a locked month can't. */
export const fixChangesEntry = (kind: string): boolean => ENTRY_KINDS.has(kind);

/** Whether the fix is an action on the To fix screen itself. */
export const fixIsOnCleanupTasks = (kind: string): boolean => CLEANUP_KINDS.has(kind);

/**
 * The fix for a task: in a locked month, Fix in a later month for one that changes the entry; else its own screen for
 * a known kind, else the entry's panel, else To fix (a kind with no entry and no known fix).
 */
export function taskFix(task: TaskFixInput): TaskFix {
  if (task.priorPeriod && task.journalEntryId && fixChangesEntry(task.kind)) {
    return { label: "Fix in a later month", to: `/cleanup-tasks?correct=${encodeURIComponent(task.journalEntryId)}` };
  }
  const known = FIXES[task.kind];
  if (known) return known(task);
  if (task.journalEntryId) return { label: "Fix", to: entryPanel(task.journalEntryId) };
  return { label: "Open", to: "/cleanup-tasks" };
}
