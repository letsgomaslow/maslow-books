import { and, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { journalEntries } from "../db/schema.ts";
import { loadWritableCompany } from "./company-state.ts";
import { EntryValidationError, type PostEntryInput, postEntry } from "./post.ts";

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Fix a closed-period entry by posting a new correcting entry in the open period.
 * The original entry is never modified.
 */
export async function postPriorPeriodCorrection(
  db: BooksDb,
  companyId: string,
  input: { correctsEntryId: string; date?: string; lines: PostEntryInput["lines"]; note: string },
  actor: string,
): Promise<{ id: string }> {
  const { closeDate } = await loadWritableCompany(db, companyId);
  const [original] = await db
    .select({ id: journalEntries.id, description: journalEntries.description, entryDate: journalEntries.entryDate })
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, input.correctsEntryId)));
  if (!original) throw new Error(`Unknown entry ${input.correctsEntryId}`);

  if (closeDate === null || original.entryDate > closeDate) {
    throw new EntryValidationError(
      "NO_CLOSED_PERIOD",
      "Corrections apply only to entries in a closed period; edit open-period entries directly",
    );
  }
  const date = input.date ?? nextDay(closeDate);
  return postEntry(
    db,
    companyId,
    {
      date,
      description: `Correction of ${original.entryDate} "${original.description ?? ""}": ${input.note}`,
      creationSource: "correction",
      lines: input.lines,
      priorPeriodCorrection: true,
      correctsEntryId: original.id,
    },
    actor,
  );
}
