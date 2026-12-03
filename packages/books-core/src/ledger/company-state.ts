// Internal (not re-exported from the package): company lookups shared by the services and the importer, and the lock
// every write takes first. One writer per business at a time: a transaction that writes a business's rows must start
// with `lockCompany` (or a loader built on it), before any read it depends on and any other row lock. The exceptions,
// each with its reason, are in test/write-lock.test.ts, which fails for any other.
import { eq } from "drizzle-orm";
import { companies } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "./audit.ts";
import { EntryValidationError, NotFoundError } from "./errors.ts";

export interface CompanyState {
  kind: "working" | "mirror";
  closeDate: string | null;
  /** Tax returns are filed through this date: the close date may never move before it. */
  taxesFiledThrough: string | null;
}

const selectCompany = (db: DbOrTx, companyId: string) =>
  db
    .select({ kind: companies.kind, closeDate: companies.closeDate, taxesFiledThrough: companies.taxesFiledThrough })
    .from(companies)
    .where(eq(companies.id, companyId));

function found(row: CompanyState | undefined, companyId: string): CompanyState {
  if (!row) throw new NotFoundError(`Company ${companyId} not found`);
  return row;
}

/** The company, for reading: no lock. NOT_FOUND for an unknown id. */
export async function loadCompany(db: DbOrTx, companyId: string): Promise<CompanyState> {
  const [row] = await selectCompany(db, companyId);
  return found(row, companyId);
}

/**
 * The company, locked until the outermost transaction ends: other writers wait here, readers don't. Any kind (the
 * importer writes the mirror). `NO KEY` leaves inserts of child rows, whose foreign key takes `KEY SHARE`, free to run.
 */
export async function lockCompany(tx: Tx, companyId: string): Promise<CompanyState> {
  const [row] = await selectCompany(tx, companyId).for("no key update");
  return found(row, companyId);
}

/**
 * `lockCompany` for a read that may tidy up on the way (the checklists' detection): null at once, instead of waiting,
 * while someone is writing (or for an unknown id).
 */
export async function tryLockCompany(tx: Tx, companyId: string): Promise<CompanyState | null> {
  const [row] = await selectCompany(tx, companyId).for("no key update", { skipLocked: true });
  return row ?? null;
}

/** READ_ONLY_COMPANY for the mirror: Mercury's books are only ever written by the importer. */
export function assertWorking(state: CompanyState, companyId: string): void {
  if (state.kind === "mirror") {
    throw new EntryValidationError("READ_ONLY_COMPANY", `Company ${companyId} is the read-only Mercury mirror`);
  }
}

/** The company, locked (`lockCompany`), unless it is the mirror. */
export async function loadWritableCompany(tx: Tx, companyId: string): Promise<CompanyState> {
  const company = await lockCompany(tx, companyId);
  assertWorking(company, companyId);
  return company;
}

/**
 * The same check without the lock, for before network or AI work and for previews. It protects nothing: a write after
 * it must lock again and re-check what it depends on.
 */
export async function assertWritableCompany(db: DbOrTx, companyId: string): Promise<CompanyState> {
  const company = await loadCompany(db, companyId);
  assertWorking(company, companyId);
  return company;
}

/** Set (or clear) the close date and audit it, with no kind check: the importer closes the mirror here. */
export async function writeCloseDate(tx: Tx, companyId: string, date: string | null, actor: string): Promise<void> {
  const { closeDate } = await lockCompany(tx, companyId);
  await tx.update(companies).set({ closeDate: date }).where(eq(companies.id, companyId));
  await writeAudit(tx, companyId, {
    actor,
    action: "company.set_close_date",
    entityType: "company",
    entityId: companyId,
    before: { closeDate },
    after: { closeDate: date },
  });
}
