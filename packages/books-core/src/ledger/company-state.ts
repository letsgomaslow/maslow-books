// Internal (not re-exported from the package): company lookups shared by the services and the importer.
import { eq } from "drizzle-orm";
import { companies } from "../db/schema.ts";
import { type DbOrTx, writeAudit } from "./audit.ts";
import { EntryValidationError } from "./errors.ts";

export interface CompanyState {
  kind: "working" | "mirror";
  closeDate: string | null;
  /** Tax returns are filed through this date: the close date may never move before it. */
  taxesFiledThrough: string | null;
}

export async function loadCompany(db: DbOrTx, companyId: string): Promise<CompanyState> {
  const [row] = await db
    .select({ kind: companies.kind, closeDate: companies.closeDate, taxesFiledThrough: companies.taxesFiledThrough })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (!row) throw new Error(`Unknown company ${companyId}`);
  return row;
}

/** The company, unless it is the mirror: Mercury's books are only ever written by the importer. */
export async function loadWritableCompany(db: DbOrTx, companyId: string): Promise<CompanyState> {
  const company = await loadCompany(db, companyId);
  if (company.kind === "mirror") {
    throw new EntryValidationError("READ_ONLY_COMPANY", `Company ${companyId} is the read-only Mercury mirror`);
  }
  return company;
}

/** Set (or clear) the close date and audit it, with no kind check: the importer closes the mirror here. */
export async function writeCloseDate(db: DbOrTx, companyId: string, date: string | null, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { closeDate } = await loadCompany(tx, companyId);
    await tx.update(companies).set({ closeDate: date }).where(eq(companies.id, companyId));
    await writeAudit(tx, companyId, {
      actor,
      action: "company.set_close_date",
      entityType: "company",
      entityId: companyId,
      before: { closeDate },
      after: { closeDate: date },
    });
  });
}
