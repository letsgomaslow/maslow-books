import { eq, sql } from "drizzle-orm";
import { businessProfiles } from "../db/schema.ts";
import { type DbOrTx, writeAudit } from "../ledger/audit.ts";
import { loadCompany, loadWritableCompany } from "../ledger/company-state.ts";
import {
  type BusinessProfile,
  type BusinessProfileInput,
  EMPTY_BUSINESS_PROFILE,
  maskEin,
  normalizeProfileInput,
  type ProfileField,
} from "./fields.ts";

const COLUMNS = {
  legalName: businessProfiles.legalName,
  tradeName: businessProfiles.tradeName,
  legalStructure: businessProfiles.legalStructure,
  taxClassification: businessProfiles.taxClassification,
  ein: businessProfiles.ein,
  formationState: businessProfiles.formationState,
  dateFormed: businessProfiles.dateFormed,
  registeredStates: businessProfiles.registeredStates,
  naicsCode: businessProfiles.naicsCode,
  addressStreet: businessProfiles.addressStreet,
  addressCity: businessProfiles.addressCity,
  addressState: businessProfiles.addressState,
  addressZip: businessProfiles.addressZip,
};

/** The company's business details; every field empty until the owner fills it in. */
export async function getBusinessProfile(db: DbOrTx, companyId: string): Promise<BusinessProfile> {
  await loadCompany(db, companyId);
  const [row] = await db.select(COLUMNS).from(businessProfiles).where(eq(businessProfiles.companyId, companyId));
  return row ?? { ...EMPTY_BUSINESS_PROFILE, registeredStates: [] };
}

const sameValue = (a: BusinessProfile[ProfileField], b: BusinessProfile[ProfileField]): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.join() === b.join() : a === b;

/** The audit view of some fields: only those keys, the EIN masked. */
function auditView(profile: BusinessProfile, fields: ProfileField[]): Record<string, unknown> {
  return Object.fromEntries(fields.map((f) => [f, f === "ein" ? maskEin(profile.ein) : profile[f]]));
}

/** A failed query's error lists its parameters (the full EIN), so it is rethrown with only Postgres's error code. */
async function saveRow(tx: DbOrTx, companyId: string, next: BusinessProfile): Promise<void> {
  try {
    await tx
      .insert(businessProfiles)
      .values({ companyId, ...next })
      .onConflictDoUpdate({ target: businessProfiles.companyId, set: { ...next, updatedAt: sql`now()` } });
  } catch (e) {
    const cause = e instanceof Error ? e.cause : undefined;
    const code = typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "unknown";
    throw new Error(`Could not save the business profile (database error ${code})`);
  }
}

/**
 * Update the fields `input` names (partial; blank or null clears one), validated and normalized first
 * (`ProfileFieldError` names the field). The mirror is read-only (`READ_ONLY_COMPANY`). One transaction: the row is
 * upserted and audited as `company.update_business_profile` with only the changed fields, EIN masked. A patch that
 * changes nothing writes nothing. Returns the saved profile.
 */
export async function updateBusinessProfile(
  db: DbOrTx,
  companyId: string,
  input: BusinessProfileInput,
  actor: string,
): Promise<BusinessProfile> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const patch = normalizeProfileInput(input);
    const current = await getBusinessProfile(tx, companyId);
    const next: BusinessProfile = { ...current, ...patch };
    const changed = (Object.keys(patch) as ProfileField[]).filter((f) => !sameValue(current[f], next[f]));
    if (changed.length === 0) return current;
    await saveRow(tx, companyId, next);
    await writeAudit(tx, companyId, {
      actor,
      action: "company.update_business_profile",
      entityType: "company",
      entityId: companyId,
      before: auditView(current, changed),
      after: auditView(next, changed),
    });
    return next;
  });
}
