// Business details from Mercury: only the fields its banking API documents (spec §8). Nothing here saves on its own.
import { eq, sql } from "drizzle-orm";
import { mercuryConnections } from "../db/schema.ts";
import { type DbOrTx, writeAudit } from "../ledger/audit.ts";
import { renameCompany } from "../ledger/company.ts";
import { updateBusinessProfile } from "../profile/business-profile.ts";
import { type BusinessProfile, type BusinessProfileInput, type ProfileField, US_STATES } from "../profile/fields.ts";
import { mercuryTokenAccount, type SecretStore } from "../secret-store/store.ts";
import { MercuryApiError, type MercuryClient } from "./client.ts";
import { assertMercuryCompany, loadMercuryCompany, MercuryError } from "./errors.ts";
import type { MercuryConnectionStatus } from "./token.ts";

export interface MercuryOrganization {
  id?: string;
  legalBusinessName?: string | null;
  /** Mercury may leave it empty. */
  ein?: string | null;
  dbas?: { dbaName?: string | null; dbaIsDefault?: boolean | null }[] | null;
}

export interface MercuryAddress {
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
  country?: string | null;
}

/** A depository account as `GET /accounts` lists it (the fields Maslow Books reads). */
export interface MercuryDepositoryAccount {
  id: string;
  name?: string | null;
  nickname?: string | null;
  type?: string | null;
  status?: string | null;
  kind?: string | null;
  accountNumber?: string | null;
}

/** The profile fields Mercury can fill in; the rest are the owner's to fill. */
export type MercuryProfileField =
  | "legalName"
  | "tradeName"
  | "ein"
  | "addressStreet"
  | "addressCity"
  | "addressState"
  | "addressZip";

/** Not in Mercury's API: legal structure, tax classification, formation state, date formed, NAICS, D-U-N-S, states. */
export const MERCURY_UNAVAILABLE_FIELDS: readonly ProfileField[] = [
  "legalStructure",
  "taxClassification",
  "formationState",
  "dateFormed",
  "naicsCode",
  "duns",
  "registeredStates",
];

export interface MercuryProfileSuggestion {
  /** Only fields Mercury has a value for that differ from the profile, in form order. */
  fields: { field: ProfileField; current: string | null; mercury: string; masked: boolean /* ein */ }[];
  /** The legal name, suggested as the business's display name ("" when Mercury has none). */
  companyName: string;
}

/** `GET /organization`; tolerates the organization with or without its `{ organization }` wrapper. */
export async function fetchMercuryOrganization(client: MercuryClient): Promise<MercuryOrganization> {
  const body = await client.get<{ organization?: MercuryOrganization } & MercuryOrganization>("/organization");
  return body.organization ?? body;
}

const STATUS_BY_CODE: Partial<Record<MercuryApiError["code"], MercuryConnectionStatus>> = {
  UNAUTHORIZED: "unauthorized",
  FORBIDDEN: "forbidden",
};

/** Calls Mercury (`GET /organization`) unless no token is saved, and records what it said. */
async function probe(client: MercuryClient) {
  try {
    const org = await fetchMercuryOrganization(client);
    const status: MercuryConnectionStatus = "connected";
    return { status, orgId: org.id ?? null, orgName: org.legalBusinessName?.trim() || null };
  } catch (e) {
    if (!(e instanceof MercuryApiError)) throw e;
    return { status: STATUS_BY_CODE[e.code] ?? ("unreachable" as const), orgId: null, orgName: null };
  }
}

/** Which token the connection holds, to see whether it is still the same one: its last 4 and when it was saved. */
async function savedToken(db: DbOrTx, companyId: string): Promise<string> {
  const [row] = await db
    .select({ last4: mercuryConnections.tokenLast4, at: mercuryConnections.connectedAt })
    .from(mercuryConnections)
    .where(eq(mercuryConnections.companyId, companyId));
  return `${row?.last4 ?? ""} ${row?.at?.toISOString() ?? ""}`;
}

/**
 * Test the saved token with `GET /organization`: on success the org's id and legal name are stored. A 401 or 403
 * is recorded as `unauthorized` / `forbidden` (each with its message). Without a token: `NOT_CONNECTED`, and
 * Mercury is never called. A token removed or replaced while Mercury answers records nothing: the answer is about the
 * old one.
 */
export async function testMercuryConnection(
  db: DbOrTx,
  secrets: SecretStore,
  companyId: string,
  client: MercuryClient,
): Promise<MercuryConnectionStatus> {
  await assertMercuryCompany(db, companyId);
  const tested = await savedToken(db, companyId);
  if ((await secrets.get(mercuryTokenAccount(companyId))) === null) {
    throw new MercuryError("NOT_CONNECTED", "Add a Mercury token first");
  }
  const result = await probe(client);
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    if ((await savedToken(tx, companyId)) !== tested) return;
    const org = result.status === "connected" ? { orgId: result.orgId, orgName: result.orgName } : {};
    await tx
      .update(mercuryConnections)
      .set({ status: result.status, ...org, updatedAt: sql`now()` })
      .where(eq(mercuryConnections.companyId, companyId));
    await writeAudit(tx, companyId, {
      actor: "system",
      action: "mercury.connection_test",
      entityType: "mercury_connection",
      entityId: companyId,
      after: { status: result.status, orgName: result.orgName },
    });
  });
  return result.status;
}

const clean = (v: string | null | undefined): string | null => (v?.trim() ? v.trim().slice(0, 200) : null);

function normalizeEin(ein: string | null | undefined): string | null {
  const m = ein ? /^(\d{2})-?(\d{7})$/.exec(ein.trim()) : null;
  return m ? `${m[1]}-${m[2]}` : null;
}

/** Street, city, state and ZIP from a US address; each only when it fits the profile's format. */
function addressFields(a: MercuryAddress | null | undefined): Partial<Record<MercuryProfileField, string | null>> {
  if (!a || clean(a.country)?.toUpperCase() !== "US") return {};
  const region = clean(a.region)?.toUpperCase() ?? null;
  const zip = clean(a.postalCode);
  const street = [clean(a.address1), clean(a.address2)].filter(Boolean).join(", ");
  return {
    addressStreet: street || null,
    addressCity: clean(a.city),
    addressState: region && (US_STATES as readonly string[]).includes(region) ? region : null,
    addressZip: zip && /^\d{5}(-\d{4})?$/.test(zip) ? zip : null,
  };
}

/** The company's legal address from its latest depository statement (Mercury's only documented source). */
async function statementAddress(client: MercuryClient): Promise<MercuryAddress | null> {
  const { accounts = [] } = await client.get<{ accounts?: MercuryDepositoryAccount[] }>("/accounts");
  const active = accounts.filter((a) => a.type === "mercury" && a.status === "active");
  const account = active.find((a) => a.kind === "checking") ?? active[0];
  if (!account) return null;
  const { statements = [] } = await client.get<{ statements?: { companyLegalAddress?: MercuryAddress | null }[] }>(
    `/account/${encodeURIComponent(account.id)}/statements`,
    { limit: 1 },
  );
  return statements[0]?.companyLegalAddress ?? null;
}

const ORDER: MercuryProfileField[] = [
  "legalName",
  "tradeName",
  "ein",
  "addressStreet",
  "addressCity",
  "addressState",
  "addressZip",
];

/** What Mercury would fill in, beside the profile's current values. Read-only: GET calls only, nothing saved. */
export async function mercuryProfileSuggestion(
  client: MercuryClient,
  current: BusinessProfile,
): Promise<MercuryProfileSuggestion> {
  const org = await fetchMercuryOrganization(client);
  const dba = org.dbas?.find((d) => d.dbaIsDefault)?.dbaName;
  const values: Partial<Record<MercuryProfileField, string | null>> = {
    legalName: clean(org.legalBusinessName),
    tradeName: clean(dba),
    ein: normalizeEin(org.ein),
    ...addressFields(await statementAddress(client)),
  };
  const fields = ORDER.flatMap((field) => {
    const mercury = values[field];
    const now = current[field];
    return mercury && mercury !== now ? [{ field, current: now, mercury, masked: field === "ein" }] : [];
  });
  return { fields, companyName: values.legalName ?? "" };
}

export interface MercuryProfileChoice {
  /** The suggested fields to save; any other field is ignored. */
  fields: ProfileField[];
  /** Also rename the business to the suggestion's `companyName`. */
  renameCompany: boolean;
  /** The EIN to save when `fields` has `ein` (the server keeps it out of the browser). */
  ein?: string | null;
}

/** Saves the chosen suggestions through `updateBusinessProfile` (audited, EIN masked) and maybe renames, atomically. */
export async function applyMercuryProfile(
  db: DbOrTx,
  companyId: string,
  suggestion: MercuryProfileSuggestion,
  choice: MercuryProfileChoice,
  actor: string,
): Promise<{ applied: ProfileField[]; companyName: string | null }> {
  return db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const patch: BusinessProfileInput = {};
    const applied: ProfileField[] = [];
    for (const s of suggestion.fields) {
      if (!choice.fields.includes(s.field) || s.field === "registeredStates") continue;
      const value = s.field === "ein" ? choice.ein : s.mercury;
      if (!value) continue;
      patch[s.field] = value;
      applied.push(s.field);
    }
    if (applied.length > 0) await updateBusinessProfile(tx, companyId, patch, actor);
    const rename = choice.renameCompany && suggestion.companyName !== "";
    if (rename) await renameCompany(tx, companyId, suggestion.companyName, actor);
    return { applied, companyName: rename ? suggestion.companyName : null };
  });
}
