import { eq } from "drizzle-orm";
import { formatLongDate } from "../dates.ts";
import { companies } from "../db/schema.ts";
import { type DbOrTx, writeAudit } from "./audit.ts";
import { type CompanyState, loadCompany, loadWritableCompany, writeCloseDate } from "./company-state.ts";
import { validateDate } from "./entry-validation.ts";
import { EntryValidationError } from "./errors.ts";

export async function getCloseDate(db: DbOrTx, companyId: string): Promise<string | null> {
  return (await loadCompany(db, companyId)).closeDate;
}

/**
 * The floor under the close date: once taxes are filed through a date, the close date may not move before it
 * (`TAXES_FILED`). `date` null means clearing the close date, which would unlock everything.
 */
function assertNotBeforeTaxesFiled({ taxesFiledThrough }: CompanyState, date: string | null): void {
  if (taxesFiledThrough === null || (date !== null && date >= taxesFiledThrough)) return;
  // The Settings row's own words (spec §5.3): "Return filed for 2025" on a Dec 31, else "Return filed through {date}".
  const filed = taxesFiledThrough.endsWith("-12-31")
    ? `for ${taxesFiledThrough.slice(0, 4)}`
    : `through ${formatLongDate(taxesFiledThrough)}`;
  throw new EntryValidationError(
    "TAXES_FILED",
    `Your return is filed ${filed}, so those years stay locked. ` +
      `To unlock them, change "Return filed ${filed.split(" ")[0]}" in Settings → Taxes first.`,
  );
}

/**
 * Set (or clear with null) the period lock; entries dated on/before it become immutable.
 * The Mercury mirror is read-only (`READ_ONLY_COMPANY`); only its import moves its close date. It never moves
 * before the taxes-filed date, nor is it cleared while that is set (`TAXES_FILED`).
 */
export async function setCloseDate(db: DbOrTx, companyId: string, date: string | null, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    assertNotBeforeTaxesFiled(await loadWritableCompany(tx, companyId), date);
    await writeCloseDate(tx, companyId, date, actor);
  });
}

/**
 * Explicitly reopen the books: move the close date backwards to `date`, audited as `close.reopen`.
 * `NO_CLOSED_PERIOD` when nothing is closed, `CLOSE_NOT_BACKWARD` unless `date` is earlier than the close date,
 * `TAXES_FILED` when `date` is before the taxes-filed date (reopening to exactly that date is allowed).
 */
export async function reopenBooks(db: DbOrTx, companyId: string, date: string, actor: string): Promise<void> {
  validateDate(date);
  await db.transaction(async (tx) => {
    const company = await loadWritableCompany(tx, companyId);
    const { closeDate } = company;
    if (closeDate === null) throw new EntryValidationError("NO_CLOSED_PERIOD", "No period is closed");
    if (date >= closeDate) {
      throw new EntryValidationError("CLOSE_NOT_BACKWARD", `${date} is not before the close date ${closeDate}`);
    }
    assertNotBeforeTaxesFiled(company, date);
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

/**
 * Record that tax returns are filed through `date` (null clears it), audited as `company.set_taxes_filed_through`.
 * Years up to it can't be reopened. Only a closed period can be marked filed: `TAXES_FILED_AFTER_CLOSE` when
 * nothing is closed or `date` is after the close date. The mirror is read-only (`READ_ONLY_COMPANY`).
 */
export async function setTaxesFiledThrough(
  db: DbOrTx,
  companyId: string,
  date: string | null,
  actor: string,
): Promise<void> {
  if (date !== null) validateDate(date);
  await db.transaction(async (tx) => {
    const { closeDate, taxesFiledThrough } = await loadWritableCompany(tx, companyId);
    if (date !== null && (closeDate === null || date > closeDate)) {
      const why =
        closeDate === null
          ? "no month is locked yet"
          : `${formatLongDate(date)} is after the lock date ${formatLongDate(closeDate)}`;
      throw new EntryValidationError(
        "TAXES_FILED_AFTER_CLOSE",
        `Your return can only be marked filed through a locked month: ${why}`,
      );
    }
    await tx.update(companies).set({ taxesFiledThrough: date }).where(eq(companies.id, companyId));
    await writeAudit(tx, companyId, {
      actor,
      action: "company.set_taxes_filed_through",
      entityType: "company",
      entityId: companyId,
      before: { taxesFiledThrough },
      after: { taxesFiledThrough: date },
    });
  });
}
