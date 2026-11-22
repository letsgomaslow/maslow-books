import type { DbOrTx } from "./audit.ts";
import { loadCompany, loadWritableCompany, writeCloseDate } from "./company-state.ts";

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
