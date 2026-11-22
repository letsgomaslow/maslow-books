import { and, asc, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { journalEntries, ledgers, tasks } from "../db/schema.ts";
import { writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { TaskRow } from "./detectors.ts";

export type TaskStatus = TaskRow["status"];

export type TaskView = TaskRow & { entryDescription: string | null; ledgerName: string | null };

/** The company's tasks (optionally one status), oldest period first, with the entry/ledger they point at. */
export async function listTasks(
  db: BooksDb,
  companyId: string,
  opts: { status?: TaskStatus } = {},
): Promise<TaskView[]> {
  const rows = await db
    .select({ task: tasks, entryDescription: journalEntries.description, ledgerName: ledgers.name })
    .from(tasks)
    .leftJoin(journalEntries, eq(journalEntries.id, tasks.journalEntryId))
    .leftJoin(ledgers, eq(ledgers.id, tasks.ledgerId))
    .where(and(eq(tasks.companyId, companyId), opts.status ? eq(tasks.status, opts.status) : undefined))
    .orderBy(asc(tasks.periodDate), asc(tasks.kind), asc(tasks.id));
  return rows.map((r) => ({ ...r.task, entryDescription: r.entryDescription, ledgerName: r.ledgerName }));
}

/**
 * The user's decision on a task. Marks `detail.userSet`, so detection never reopens or resolves it for them.
 * Checks, in order: NOT_FOUND, READ_ONLY_COMPANY.
 */
export async function setTaskStatus(
  db: BooksDb,
  companyId: string,
  taskId: string,
  status: TaskStatus,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [task] = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
    if (!task) throw new NotFoundError(`Task ${taskId} not found`);
    await loadWritableCompany(tx, companyId);
    const { autoResolved: _dropped, ...rest } = (task.detail ?? {}) as Record<string, unknown>;
    await tx
      .update(tasks)
      .set({ status, resolvedAt: status === "open" ? null : new Date(), detail: { ...rest, userSet: true } })
      .where(eq(tasks.id, taskId));
    await writeAudit(tx, companyId, {
      actor,
      action: "task.status",
      entityType: "task",
      entityId: taskId,
      before: { status: task.status },
      after: { status },
    });
  });
}
