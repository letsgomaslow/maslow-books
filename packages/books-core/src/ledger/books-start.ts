import { and, eq, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { companies, importBatches, journalEntries } from "../db/schema.ts";
import { type DbOrTx, writeAudit } from "./audit.ts";
import { lockCompany } from "./company-state.ts";
import { validateDate } from "./entry-validation.ts";
import { EntryValidationError, NotFoundError } from "./errors.ts";

export type CompanyEditCode = "HAS_ENTRIES" | "DEMO_COMPANY";

/** A change to the company itself that its books don't allow (HTTP 409). */
export class CompanyEditError extends Error {
  readonly code: CompanyEditCode;
  constructor(code: CompanyEditCode, message: string) {
    super(message);
    this.name = "CompanyEditError";
    this.code = code;
  }
}

export const HAS_ENTRIES_MESSAGE = "The start date can't change once transactions are in the books.";
const MIRROR_MESSAGE = "The Mercury mirror is read-only: its start date comes from Mercury.";
const DEMO_MESSAGE = "The demo business's start date is fixed.";

/** `GET /books-start-date`: the date, and whether it may change now (with why not, in words). */
export interface BooksStartDateStatus {
  booksStartDate: string;
  changeable: boolean;
  reason: string | null;
}

/** Any journal entry, or any posted import, means the books have begun: the start date is then fixed. */
async function hasEntries(db: DbOrTx, companyId: string): Promise<boolean> {
  const [entry] = await db
    .select({ one: sql<number>`1` })
    .from(journalEntries)
    .where(eq(journalEntries.companyId, companyId))
    .limit(1);
  if (entry) return true;
  const [batch] = await db
    .select({ one: sql<number>`1` })
    .from(importBatches)
    .where(and(eq(importBatches.companyId, companyId), eq(importBatches.status, "posted")))
    .limit(1);
  return batch !== undefined;
}

/** Why the start date can't change now (the error to throw), or null when it can. */
async function lockOf(db: DbOrTx, companyId: string): Promise<{ date: string; refusal: Error | null }> {
  const [c] = await db
    .select({ date: companies.booksStartDate, kind: companies.kind, isDemo: companies.isDemo })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (!c) throw new NotFoundError(`Company ${companyId} not found`);
  let refusal: Error | null = null;
  if (c.kind === "mirror") refusal = new EntryValidationError("READ_ONLY_COMPANY", MIRROR_MESSAGE);
  else if (c.isDemo) refusal = new CompanyEditError("DEMO_COMPANY", DEMO_MESSAGE);
  else if (await hasEntries(db, companyId)) refusal = new CompanyEditError("HAS_ENTRIES", HAS_ENTRIES_MESSAGE);
  return { date: c.date, refusal };
}

export async function booksStartDateStatus(db: DbOrTx, companyId: string): Promise<BooksStartDateStatus> {
  const { date, refusal } = await lockOf(db, companyId);
  return { booksStartDate: date, changeable: refusal === null, reason: refusal?.message ?? null };
}

/**
 * Moves the first day the books cover (ruling G-2): only while the business has no journal entries and no posted
 * import (HAS_ENTRIES), never on the mirror (READ_ONLY_COMPANY) or a demo (DEMO_COMPANY). Audited
 * `company.set_books_start_date`; the same date again writes nothing.
 */
export async function setBooksStartDate(
  db: BooksDb,
  companyId: string,
  date: string,
  actor: string,
): Promise<BooksStartDateStatus> {
  validateDate(date);
  return db.transaction(async (tx) => {
    await lockCompany(tx, companyId); // a first post can't slip in after `lockOf` finds no entries
    const lock = await lockOf(tx, companyId);
    if (lock.refusal) throw lock.refusal;
    if (lock.date !== date) {
      await tx.update(companies).set({ booksStartDate: date }).where(eq(companies.id, companyId));
      await writeAudit(tx, companyId, {
        actor,
        action: "company.set_books_start_date",
        entityType: "company",
        entityId: companyId,
        before: { booksStartDate: lock.date },
        after: { booksStartDate: date },
      });
    }
    return { booksStartDate: date, changeable: true, reason: null };
  });
}
