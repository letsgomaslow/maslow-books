import { eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { companies } from "../db/schema.ts";
import { writeAudit } from "./audit.ts";

export async function getCloseDate(db: BooksDb, companyId: string): Promise<string | null> {
  const [row] = await db.select({ closeDate: companies.closeDate }).from(companies).where(eq(companies.id, companyId));
  if (!row) throw new Error(`Unknown company ${companyId}`);
  return row.closeDate;
}

/** Set (or clear with null) the period lock; entries dated on/before it become immutable. */
export async function setCloseDate(
  db: BooksDb,
  companyId: string,
  date: string | null,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ closeDate: companies.closeDate }).from(companies).where(eq(companies.id, companyId));
    if (!row) throw new Error(`Unknown company ${companyId}`);
    await tx.update(companies).set({ closeDate: date }).where(eq(companies.id, companyId));
    await writeAudit(tx, companyId, {
      actor,
      action: "company.set_close_date",
      entityType: "company",
      entityId: companyId,
      before: { closeDate: row.closeDate },
      after: { closeDate: date },
    });
  });
}
