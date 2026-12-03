import { eq } from "drizzle-orm";
import { companies } from "../db/schema.ts";
import type { DbOrTx, Tx } from "../ledger/audit.ts";
import { assertWritableCompany, loadWritableCompany } from "../ledger/company-state.ts";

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

async function assertNotDemo(db: DbOrTx, companyId: string): Promise<void> {
  const [row] = await db.select({ isDemo: companies.isDemo }).from(companies).where(eq(companies.id, companyId));
  if (row?.isDemo) {
    throw new MercuryError("NOT_A_WORKING_COMPANY", "A demo business can't connect to Mercury");
  }
}

/**
 * The company, locked for writing (`loadWritableCompany`), when it may talk to Mercury: the mirror is read-only
 * (`READ_ONLY_COMPANY`) and a demo business is sample data (`NOT_A_WORKING_COMPANY`).
 */
export async function loadMercuryCompany(tx: Tx, companyId: string): Promise<{ closeDate: string | null }> {
  const company = await loadWritableCompany(tx, companyId);
  await assertNotDemo(tx, companyId);
  return company;
}

/**
 * The same checks without the lock, for before any call to Mercury. They protect nothing: a write after them must lock
 * again and re-check what it depends on. Before hosted Mercury sync opens (H4): `detectCardSign` and the sign gate don't
 * lock yet, and `proposeMapping`, `storeReads`, `applyTransitions` and `finish` lock but don't re-check the mapping or
 * the token.
 */
export async function assertMercuryCompany(db: DbOrTx, companyId: string): Promise<{ closeDate: string | null }> {
  const company = await assertWritableCompany(db, companyId);
  await assertNotDemo(db, companyId);
  return company;
}

/** Runs of 20 or more token characters: an unprefixed Mercury token (`cleanToken` accepts them) or any other key. */
const TOKEN_SHAPED = /[A-Za-z0-9_\-+/=.]{20,}/g;

/**
 * An unexpected error's class and message for a diagnostic column (final review B M1): `scrub` first (the client
 * redacts its own token), then `secret-token:` text and token-shaped runs; a query's `params:` (row data) is cut off;
 * at most 500 chars.
 */
export function diagnosticOf(e: unknown, scrub: (text: string) => string = (t) => t): string {
  const text = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  const [beforeParams = ""] = text.split(/\s*\bparams:/);
  return scrub(beforeParams)
    .replace(/secret-token:\S*/g, "secret-token:[redacted]")
    .replace(TOKEN_SHAPED, "[redacted]")
    .slice(0, 500);
}
