import { eq } from "drizzle-orm";
import { companies } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";

export type MercuryErrorCode =
  | "INVALID_TOKEN"
  | "ENV_TOKEN_NOT_FOUND"
  | "NOT_A_WORKING_COMPANY"
  | "NOT_CONNECTED"
  | "EIN_TOKEN_EXPIRED"
  | "UNKNOWN_MERCURY_ACCOUNT"
  | "ALREADY_MAPPED"
  | "INVALID_MAPPING"
  | "SYNC_RUNNING"
  | "NO_MERCURY_CHANGE"
  | "MERCURY_CHANGE_UNSUPPORTED"
  | "MERCURY_LEDGER_MISSING";

/** A Mercury connection refusal. Messages never contain the token. */
export class MercuryError extends Error {
  readonly code: MercuryErrorCode;
  constructor(code: MercuryErrorCode, message: string) {
    super(message);
    this.name = "MercuryError";
    this.code = code;
  }
}

/**
 * The company, when it may talk to Mercury: the mirror is read-only (`READ_ONLY_COMPANY`) and a demo business is
 * sample data (`NOT_A_WORKING_COMPANY`).
 */
export async function loadMercuryCompany(db: DbOrTx, companyId: string): Promise<{ closeDate: string | null }> {
  const company = await loadWritableCompany(db, companyId);
  const [row] = await db.select({ isDemo: companies.isDemo }).from(companies).where(eq(companies.id, companyId));
  if (row?.isDemo) {
    throw new MercuryError("NOT_A_WORKING_COMPANY", "A demo business can't connect to Mercury");
  }
  return company;
}

/** An unexpected error's class and message for a diagnostic column: token-shaped text redacted, at most 500 chars. */
export function diagnosticOf(e: unknown): string {
  const text = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return text.replace(/secret-token:\S*/g, "secret-token:[redacted]").slice(0, 500);
}
