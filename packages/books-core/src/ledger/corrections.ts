import { and, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { journalEntries } from "../db/schema.ts";
import { getCloseDate } from "./close.ts";
import { type PostEntryInput, postEntry } from "./post.ts";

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
  const [original] = await db
    .select({ id: journalEntries.id, description: journalEntries.description, entryDate: journalEntries.entryDate })
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.id, input.correctsEntryId)));
  if (!original) throw new Error(`Unknown entry ${input.correctsEntryId}`);

  const closeDate = await getCloseDate(db, companyId);
  const date = input.date ?? (closeDate ? nextDay(closeDate) : original.entryDate);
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
