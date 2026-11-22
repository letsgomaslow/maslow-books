import { eq } from "drizzle-orm";
import { companies } from "../db/schema.ts";
import { type DbOrTx, writeAudit } from "./audit.ts";
import { loadCompany, loadWritableCompany, writeCloseDate } from "./company-state.ts";
import { validateDate } from "./entry-validation.ts";
import { EntryValidationError } from "./errors.ts";

export async function getCloseDate(db: DbOrTx, companyId: string): Promise<string | null> {
  return (await loadCompany(db, companyId)).closeDate;
}

/**
 * Set (or clear with null) the period lock; entries dated on/before it become immutable.
 * The Mercury mirror is read-only (`READ_ONLY_COMPANY`); only its import moves its close date.
 */
export async function setCloseDate(db: DbOrTx, companyId: string, date: string | null, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    await writeCloseDate(tx, companyId, date, actor);
  });
}

/**
 * Explicitly reopen the books: move the close date backwards to `date`, audited as `close.reopen`.
 * `NO_CLOSED_PERIOD` when nothing is closed, `CLOSE_NOT_BACKWARD` unless `date` is earlier than the close date.
 */
export async function reopenBooks(db: DbOrTx, companyId: string, date: string, actor: string): Promise<void> {
  validateDate(date);
  await db.transaction(async (tx) => {
    const { closeDate } = await loadWritableCompany(tx, companyId);
    if (closeDate === null) throw new EntryValidationError("NO_CLOSED_PERIOD", "No period is closed");
    if (date >= closeDate) {
      throw new EntryValidationError("CLOSE_NOT_BACKWARD", `${date} is not before the close date ${closeDate}`);
    }
    await tx.update(companies).set({ closeDate: date }).where(eq(companies.id, companyId));
    await writeAudit(tx, companyId, {
      actor,
      action: "close.reopen",
      entityType: "company",
      entityId: companyId,
      before: { closeDate },
      after: { closeDate: date },
    });
  });
}
