// Who may create a business on the hosted app. App-wide: these rows belong to no business and give access to none.
import { inArray, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { approvedCreators } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { normalizeEmail, normalizeEmails } from "./email.ts";

/** Whether any of the person's addresses is approved. They must be verified. */
export async function isApprovedCreator(db: DbOrTx, emails: string[]): Promise<boolean> {
  const own = normalizeEmails(emails);
  if (own.length === 0) return false;
  const rows = await db
    .select({ email: approvedCreators.email })
    .from(approvedCreators)
    .where(inArray(approvedCreators.email, own))
    .limit(1);
  return rows.length > 0;
}

/** Approve an address; again keeps its first date, and its note unless a new one is given. */
export async function approveCreator(db: BooksDb, email: string, note?: string): Promise<void> {
  await db
    .insert(approvedCreators)
    .values({ email: normalizeEmail(email), note: note ?? null })
    .onConflictDoUpdate({
      target: approvedCreators.email,
      set: { note: sql`coalesce(excluded.note, ${approvedCreators.note})` },
    });
}
