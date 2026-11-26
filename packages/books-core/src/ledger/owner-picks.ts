// One-time approval of the owner's earlier import picks (Wave 1, decision 3 applied to rows already posted): before
// owner picks posted as reviewed, an owner- or AI-categorized bank row waited in the review queue even though the
// owner had already chosen its category.
import { and, eq, exists, inArray, isNotNull, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { companies, journalEntries, journalLines } from "../db/schema.ts";
import { getOwnerPicksBackfilled, markOwnerPicksBackfilled } from "../settings/app-settings.ts";
import { setReviewStatus } from "./edit.ts";

export const OWNER_PICKS_ACTOR = "wave-1-backfill";

/**
 * Marks `reviewed` every waiting entry with a bank line whose category the owner (or the AI, on their say-so) chose.
 * Runs once per company (marker: the `backfill.ownerPicksReviewed` app setting); a mirror or demo business is left
 * alone and not marked. Entries in a closed period are skipped. Each change is audited by `setReviewStatus`.
 */
export async function approveEarlierOwnerPicks(
  db: BooksDb,
  companyId: string,
): Promise<{ updated: number; alreadyDone: boolean }> {
  const [company] = await db
    .select({ kind: companies.kind, isDemo: companies.isDemo, closeDate: companies.closeDate })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (company?.kind !== "working" || company.isDemo) return { updated: 0, alreadyDone: false };
  if ((await getOwnerPicksBackfilled(db)).includes(companyId)) return { updated: 0, alreadyDone: true };

  const picks = await db
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.companyId, companyId),
        eq(journalEntries.reviewStatus, "unreviewed"),
        inArray(journalEntries.categorizationMethod, ["user", "ai"]),
        company.closeDate === null ? undefined : sql`${journalEntries.entryDate} > ${company.closeDate}`,
        exists(
          db
            .select({ one: sql`1` })
            .from(journalLines)
            .where(and(eq(journalLines.journalEntryId, journalEntries.id), isNotNull(journalLines.bankTransactionId))),
        ),
      ),
    );
  const { updated } =
    picks.length === 0
      ? { updated: 0 }
      : await setReviewStatus(
          db,
          companyId,
          picks.map((p) => p.id),
          "reviewed",
          OWNER_PICKS_ACTOR,
        );
  await markOwnerPicksBackfilled(db, companyId, OWNER_PICKS_ACTOR, updated);
  return { updated, alreadyDone: false };
}
