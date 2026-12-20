import { useCallback, useId } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useApplyMercuryChange, useSetTaskStatus, useTasks } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Task, TaskStatus } from "../../api/types";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useFocusHeadingOnClose } from "../../components/focus";
import { loadState } from "../../components/loadState";
import { useSidePanelParam } from "../../components/SidePanel";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { PageHeader } from "../../components/shell/PageHeader";
import { Tabs } from "../../components/Tabs";
import { useToast } from "../../components/Toast";
import { useHashTarget, useTitleFocusWhenNoTarget } from "../../components/useHashTarget";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatDate, todayIso } from "../../format/date";
import { formatCents } from "../../format/money";
import { useOpenEntry } from "../reports/useOpenEntry";
import { CorrectionDialog } from "./CorrectionDialog";
import { kindsOf, taskFacts, taskKindCopy, taskLabel, taskNotes } from "./taskCopy";
import { fixChangesEntry, fixIsOnCleanupTasks, hasTaskFix, taskAnchor, taskFix } from "./taskFix";

const STATUSES: { id: TaskStatus; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "resolved", label: "Resolved" },
  { id: "dismissed", label: "Dismissed" },
];
const NO_TASKS: Task[] = [];

/** The tab in the URL (`?status=`), Open by default. */
function useStatusParam() {
  const [params, setParams] = useSearchParams();
  const status = STATUSES.find((s) => s.id === params.get("status"))?.id ?? "open";
  const setStatus = useCallback(
    (next: string) =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          if (next === "open") out.delete("status");
          else out.set("status", next);
          return out;
        },
        { replace: true },
      ),
    [setParams],
  );
  return { status, setStatus };
}

/**
 * To fix (`/cleanup-tasks`): the detectors' findings by status tab, grouped by kind with a plain-language explanation.
 * Sync, and every write to the books, checks for them again. `?correct=<entryId>` opens the Fix in a later month dialog
 * (the Transactions panel links here for locked entries). `#task-<id>` lands on that task's row (a link that names no
 * task lands on the title). The read-only mirror lists tasks without any write actions.
 */
export function TasksScreen() {
  const { readOnly } = useCompany();
  const tasks = useTasks();
  const tab = useStatusParam();
  const correction = useSidePanelParam("correct");
  useFocusHeadingOnClose(correction.value);
  useTitleFocusWhenNoTarget("task-", tasks.data !== undefined, correction.value !== null);
  const all = tasks.data ?? NO_TASKS;
  const content = (status: TaskStatus, label: string) => {
    const load = loadState(tasks);
    if (load.kind === "failed") return <ErrorAlert message={`Could not load tasks: ${load.error.message}`} />;
    if (load.kind === "loading") return <p className="mb-report__loading">Loading tasks…</p>;
    const rows = all.filter((t) => t.status === status);
    if (rows.length === 0) return <EmptyState message={emptyTasks(status, label)} />;
    const cardPaymentsOpen = all.filter((t) => t.kind === CARD_PAYMENT_KIND && t.status === "open").length;
    return <TaskGroups tasks={rows} onCorrect={correction.open} cardPaymentsOpen={cardPaymentsOpen} />;
  };
  return (
    <div className="mb-tasks">
      <PageHeader
        title="To fix"
        classicTitle="Cleanup tasks"
        subtitle="Things the app found that need a decision from you."
      />
      <Tabs
        label="Task status"
        value={tab.status}
        onChange={tab.setStatus}
        tabs={STATUSES.map((s) => ({
          id: s.id,
          label: s.label,
          count: tasks.data ? all.filter((t) => t.status === s.id).length : undefined,
          content: content(s.id, s.label),
        }))}
      />
      {correction.value && !readOnly ? (
        // Keyed: a different `?correct=` (back/forward, an edited URL) starts a fresh draft for that entry.
        <CorrectionDialog key={correction.value} entryId={correction.value} onClose={correction.close} />
      ) : null}
    </div>
  );
}

/** Open: nothing to fix. The other tabs are lists of what was already dealt with. */
const emptyTasks = (status: TaskStatus, label: string): string =>
  status === "open" ? "Nothing to fix. The app checks again after every sync." : `No ${label.toLowerCase()} tasks`;

/** Card-payment tasks are worked through on their own worksheet (`/cleanup-tasks/card-payments`). */
const CARD_PAYMENT_KIND = "cardPaymentToCardPayable";

interface TaskGroupsProps {
  tasks: Task[];
  onCorrect: (entryId: string) => void;
  /** Open card-payment tasks, whatever the tab: the worksheet link's count. */
  cardPaymentsOpen: number;
}

function TaskGroups({ tasks, onCorrect, cardPaymentsOpen }: TaskGroupsProps) {
  return (
    <div className="mb-tasks__groups">
      {kindsOf(tasks).map((kind) => (
        <TaskGroup
          key={kind}
          kind={kind}
          tasks={tasks.filter((t) => t.kind === kind)}
          onCorrect={onCorrect}
          worksheetOpen={kind === CARD_PAYMENT_KIND ? cardPaymentsOpen : null}
        />
      ))}
    </div>
  );
}

interface TaskGroupProps {
  kind: string;
  tasks: Task[];
  onCorrect: (entryId: string) => void;
  /** The card-payment group's worksheet link count; null for other kinds. */
  worksheetOpen: number | null;
}

function TaskGroup(props: TaskGroupProps) {
  const copy = taskKindCopy(props.kind);
  const id = useId();
  return (
    <section className="mb-tasks-group" aria-labelledby={id}>
      <h2 id={id} className="mb-tasks-group__title">
        {copy.title}
      </h2>
      {copy.explanation ? <p className="mb-tasks-group__explanation">{copy.explanation}</p> : null}
      {props.worksheetOpen === null ? null : (
        <Link className="mb-tasks-group__link" to="/cleanup-tasks/card-payments">
          {`Card payment worksheet (${props.worksheetOpen} open)`}
        </Link>
      )}
      <StackTable className="mb-tasks-table mb-stack">
        <StackHead>
          <StackRow>
            <StackTh scope="col" className="mb-tasks-table__date">
              Date
            </StackTh>
            <StackTh scope="col">Description</StackTh>
            <StackTh scope="col" className="mb-tasks-table__amount mb-num">
              Amount
            </StackTh>
            <StackTh scope="col" className="mb-tasks-table__period">
              Period
            </StackTh>
            <StackTh scope="col" className="mb-tasks-table__actions">
              <span className="mb-sr-only">Actions</span>
            </StackTh>
          </StackRow>
        </StackHead>
        <StackBody>
          {props.tasks.map((t) => (
            <TaskRow key={t.id} task={t} onCorrect={props.onCorrect} />
          ))}
        </StackBody>
      </StackTable>
    </section>
  );
}

function TaskRow({ task, onCorrect }: { task: Task; onCorrect: (entryId: string) => void }) {
  const facts = taskFacts(task.detail);
  // Home's "See Mercury's change" links here (`/cleanup-tasks#task-<id>`); the row takes focus on arrival (N6).
  useHashTarget(taskAnchor(task.id), true);
  return (
    <StackRow id={taskAnchor(task.id)} tabIndex={-1}>
      <StackCell className="mb-tasks-table__date">
        {task.periodDate ? formatDate(task.periodDate, "grid") : ""}
      </StackCell>
      <StackCell className="mb-tasks-table__label mb-stack__lead">
        {taskLabel(task)}
        {taskNotes(task).map((note) => (
          <span key={note} className="mb-tasks-table__note mb-muted">
            {note}
          </span>
        ))}
      </StackCell>
      <StackCell className="mb-num mb-stack__end">
        {facts.amountCents === null ? "" : formatCents(facts.amountCents)}
      </StackCell>
      <StackCell>{task.priorPeriod ? <Badge tone="warning">Prior period</Badge> : null}</StackCell>
      <StackCell className="mb-tasks-table__actions">
        <TaskActions task={task} locked={task.priorPeriod} onCorrect={onCorrect} />
      </StackCell>
    </StackRow>
  );
}

type ActionId = "goto" | "open" | "apply" | "fix" | "correct" | "dismiss" | "resolve" | "reopen";
const ACTION_LABEL: Record<Exclude<ActionId, "goto">, string> = {
  open: "Open",
  apply: `Apply ${BANK_CONNECTION_NAME}'s change`,
  fix: "Fix",
  correct: "Fix in a later month",
  dismiss: "Dismiss",
  resolve: "Mark resolved",
  reopen: "Reopen",
};

/**
 * Which actions a row offers. A kind with a real fix (`taskFix`) links to it (`goto`); other kinds' entries in the open
 * period are fixed in their panel. A locked (prior-period) entry only by Fix in a later month, so a fix that changes the
 * entry is not offered there; a fix that is this screen's own action (Apply Mercury's change) is not linked either.
 * A balance task has no entry: Open shows its category's lines. The mirror only views.
 */
export function taskActions(task: Task, locked: boolean, readOnly: boolean): ActionId[] {
  const entry = task.journalEntryId !== null;
  const active = task.status === "open" && !readOnly;
  const known = hasTaskFix(task.kind);
  const out: ActionId[] = [];
  if (active && known && !(locked && fixChangesEntry(task.kind)) && !fixIsOnCleanupTasks(task.kind)) out.push("goto");
  if (!entry || locked || !active) out.push("open");
  // Mercury changed a booked transaction: in an open period its change can be applied (never silently).
  if (active && entry && !locked && taskFacts(task.detail).mercuryId) out.push("apply");
  if (active && entry && locked) out.push("correct");
  if (active && entry && !locked && !known) out.push("fix");
  if (active) out.push("dismiss", "resolve");
  if (!readOnly && task.status !== "open") out.push("reopen");
  return out;
}

function TaskActions(props: { task: Task; locked: boolean; onCorrect: (entryId: string) => void }) {
  const { task } = props;
  const { readOnly } = useCompany();
  const run = useTaskAction(task, props.onCorrect);
  const label = taskLabel(task);
  return (
    <div className="mb-tasks-table__buttons">
      {taskActions(task, props.locked, readOnly).map((action) =>
        action === "goto" ? (
          <FixLink key={action} task={task} label={label} />
        ) : (
          <Button
            key={action}
            size="sm"
            variant={action === "fix" || action === "correct" || action === "apply" ? "secondary" : "ghost"}
            aria-label={`${ACTION_LABEL[action]} ${label}`}
            disabled={run.pending && action !== "open" && action !== "fix" && action !== "correct"}
            onClick={() => run.act(action)}
          >
            {ACTION_LABEL[action]}
          </Button>
        ),
      )}
    </div>
  );
}

/** The task kind's real fix (`taskFix`), as a link styled like the row's buttons. */
function FixLink({ task, label }: { task: Task; label: string }) {
  const fix = taskFix(task);
  return (
    <Link className="mb-button mb-button--secondary mb-button--sm" to={fix.to} aria-label={`${fix.label} ${label}`}>
      {fix.label}
    </Link>
  );
}

const STATUS_OF: Partial<Record<ActionId, TaskStatus>> = { dismiss: "dismissed", resolve: "resolved", reopen: "open" };
const DONE_LABEL: Record<TaskStatus, string> = { dismissed: "Dismissed", resolved: "Resolved", open: "Reopened" };

function useTaskAction(task: Task, onCorrect: (entryId: string) => void) {
  const openEntry = useOpenEntry();
  const navigate = useNavigate();
  const setStatus = useSetTaskStatus();
  const apply = useApplyMercuryChange();
  const toast = useToast();
  const booksStart = useCompany().company?.booksStartDate;
  const act = (action: ActionId) => {
    const status = STATUS_OF[action];
    const mercuryId = taskFacts(task.detail).mercuryId;
    if (action === "apply" && mercuryId) {
      apply.mutate(
        { mercuryId },
        {
          onSuccess: () =>
            toast.show(`Applied ${BANK_CONNECTION_NAME}'s change: ${taskLabel(task)}`, { tone: "success" }),
          onError: (e) =>
            toast.show(`Could not apply ${BANK_CONNECTION_NAME}'s change: ${e.message}`, { tone: "error" }),
        },
      );
      return;
    }
    if (status) {
      setStatus.mutate(
        { taskId: task.id, status },
        {
          onSuccess: () => toast.show(`${DONE_LABEL[status]}: ${taskLabel(task)}`, { tone: "success" }),
          onError: (e) => toast.show(`Could not update the task: ${e.message}`, { tone: "error" }),
        },
      );
    } else if (action === "correct" && task.journalEntryId) onCorrect(task.journalEntryId);
    else if (task.journalEntryId) void openEntry(task.journalEntryId);
    else if (task.ledgerId) {
      // A balance builds up from the start of the books: show the category's lines through the task's date.
      const params = new URLSearchParams({ ledger: task.ledgerId });
      params.set("from", booksStart ?? task.periodDate ?? todayIso());
      params.set("to", task.periodDate ?? todayIso());
      navigate(`/reports/general-ledger?${params.toString()}`);
    }
  };
  return { act, pending: setStatus.isPending || apply.isPending };
}
