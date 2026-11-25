import { and, eq, sql } from "drizzle-orm";
import { journalEntries } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "./audit.ts";
import { loadWritableCompany } from "./company-state.ts";
import { NotFoundError } from "./errors.ts";
import { EntryValidationError, type PostEntryInput, postEntry } from "./post.ts";

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The corrected entry's open cleanup tasks become resolved, as the user's decision (`userSet`, so detection never
 * reopens them), recording the correction that resolved them; each change is audited.
 */
async function resolveCorrectedTasks(
  tx: Tx,
  companyId: string,
  correctedEntryId: string,
  correctionId: string,
  actor: string,
): Promise<void> {
  const resolved = await tx.execute<{ id: string }>(sql`
    update tasks set status = 'resolved', resolved_at = now(),
      detail = (coalesce(detail, '{}'::jsonb) - 'autoResolved')
        || jsonb_build_object('userSet', true, 'resolvedByCorrection', ${correctionId}::text)
    where company_id = ${companyId} and journal_entry_id = ${correctedEntryId} and status = 'open'
    returning id`);
  for (const { id } of resolved.rows) {
    await writeAudit(tx, companyId, {
      actor,
      action: "task.status",
      entityType: "task",
      entityId: id,
      before: { status: "open" },
      after: { status: "resolved", resolvedByCorrection: correctionId },
    });
  }
}

/**
 * Fix a closed-period entry by posting a new correcting entry in the open period.
 * The original entry is never modified. In the same transaction, the original's open cleanup tasks are resolved:
 * posting a correction is the user's decision about that entry. Runs as a savepoint inside a transaction it is given.
 */
export async function postPriorPeriodCorrection(
  db: DbOrTx,
  companyId: string,
  input: { correctsEntryId: string; date?: string; lines: PostEntryInput["lines"]; note: string },
  actor: string,
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const { closeDate } = await loadWritableCompany(tx, companyId);
    const [original] = await tx
      .select({ id: journalEntries.id, description: journalEntries.description, entryDate: journalEntries.entryDate })
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, input.correctsEntryId)));
    if (!original) throw new NotFoundError(`Entry ${input.correctsEntryId} not found`);

    if (closeDate === null || original.entryDate > closeDate) {
      throw new EntryValidationError(
        "NO_CLOSED_PERIOD",
        "Corrections apply only to entries in a closed period; edit open-period entries directly",
      );
    }
    const posted = await postEntry(
      tx,
      companyId,
      {
        date: input.date ?? nextDay(closeDate),
        description: `Correction of ${original.entryDate} "${original.description ?? ""}": ${input.note}`,
        creationSource: "correction",
        lines: input.lines,
        priorPeriodCorrection: true,
        correctsEntryId: original.id,
      },
      actor,
    );
    await resolveCorrectedTasks(tx, companyId, original.id, posted.id, actor);
    return posted;
  });
}
