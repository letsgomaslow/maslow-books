import { and, eq, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { companies } from "../db/schema.ts";
import { NotFoundError } from "../ledger/errors.ts";

export type DemoErrorCode = "DEMO_EXISTS" | "NOT_A_DEMO";

/** `DEMO_EXISTS` (a demo is there already: `companyId` names it) or `NOT_A_DEMO` (a reset of a real business). */
export class DemoError extends Error {
  readonly code: DemoErrorCode;
  readonly companyId: string;
  constructor(code: DemoErrorCode, message: string, companyId: string) {
    super(message);
    this.name = "DemoError";
    this.code = code;
    this.companyId = companyId;
  }
}

/**
 * Every company-scoped table, children before parents (ruling G-1): a reset deletes the demo's rows from each, in this
 * order, and nothing else. App-level tables (such as `app_settings`) have no `company_id` and are never
 * listed. A test checks this list against every table with a `company_id` column, so a new table can't be missed.
 */
export const DEMO_COMPANY_TABLES = [
  "entry_attachments",
  "receipts",
  "ai_runs",
  "transfer_matches",
  "import_rows",
  "import_batches",
  "import_profiles",
  "payment_applications",
  "invoice_lines",
  "invoices",
  "customers",
  "line_tags",
  "tags",
  "tag_groups",
  "autocat_results",
  "tasks",
  "rules",
  "shadow_decisions",
  "mercury_books_categorizations",
  "mercury_statements",
  "mercury_transactions",
  "mercury_sync_runs",
  "mercury_sync_state",
  "mercury_accounts",
  "mercury_connections",
  "journal_lines",
  "journal_entries",
  "bank_transactions",
  "estimated_tax_paid",
  "estimated_tax_amounts",
  "tax_money_settings",
  "reconciliations",
  "source_accounts",
  "ledger_tax_lines",
  "ledgers",
  "payee_aliases",
  "payees",
  "business_profiles",
  "files",
  "company_members",
  "audit_log",
] as const;

/** The demo business, if there is one (the first by name). */
export async function findDemoCompany(db: BooksDb): Promise<string | null> {
  const [hit] = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.isDemo, true))
    .orderBy(companies.name, companies.id)
    .limit(1);
  return hit?.id ?? null;
}

/**
 * Deletes a demo business and every row it owns, in one transaction (NOT_A_DEMO for any other business, NOT_FOUND).
 * A period the visitor closed inside the demo doesn't stop it. Its own audit rows go with it, so nothing is audited;
 * stored file bytes stay on disk under the old id, and no secret (Keychain) entry is touched.
 */
export async function resetDemo(db: BooksDb, companyId: string): Promise<void> {
  await db.transaction(async (tx) => {
    // Not `lockCompany`: the delete needs the stronger lock, and it keeps new child rows out from the start.
    const [company] = await tx
      .select({ isDemo: companies.isDemo })
      .from(companies)
      .where(eq(companies.id, companyId))
      .for("update");
    if (!company) throw new NotFoundError(`Company ${companyId} not found`);
    if (!company.isDemo) throw new DemoError("NOT_A_DEMO", "Only a demo business can be reset", companyId);
    await tx.execute(sql`set local books.bypass_lock = 'on'`);
    for (const table of DEMO_COMPANY_TABLES) {
      await tx.execute(sql`delete from ${sql.identifier(table)} where company_id = ${companyId}`);
    }
    await tx.delete(companies).where(and(eq(companies.id, companyId), eq(companies.isDemo, true)));
  });
}
