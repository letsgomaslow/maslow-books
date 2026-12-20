// App-wide settings (not per company). Every change is audited in each business that isn't the Mercury mirror,
// because an audit row belongs to a company; with no business yet, a change is refused so none goes unaudited.
import { eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { AI_TASKS, type AiTask, PROVIDER_IDS, type ProviderId } from "../ai/types.ts";
import { aiProviderKeys, appSettings, companies } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { aiKeyAccount, assertSecretValue, type SecretStore } from "../secret-store/store.ts";

export type AiSettings = {
  /** Turning a provider on is the owner's consent to send it files. */
  enabled: ProviderId[];
  defaultProvider: ProviderId | null;
  overrides: Partial<Record<AiTask, ProviderId>>;
  models: Partial<Record<ProviderId, string>>;
  /** "Categorize new transactions with AI": the sync's categorize step may ask the category-suggestion provider. */
  autoCategorize: boolean;
};

const providerId = z.enum(PROVIDER_IDS);

const aiSettingsFields = {
  enabled: z.array(providerId),
  defaultProvider: providerId.nullable(),
  overrides: z.partialRecord(z.enum(AI_TASKS), providerId),
  models: z.partialRecord(providerId, z.string().trim().min(1).max(200)),
  autoCategorize: z.boolean(),
};

/** The stored settings; settings saved before `autoCategorize` existed read it as on. */
export const aiSettingsSchema = z.strictObject({ ...aiSettingsFields, autoCategorize: z.boolean().default(true) });

/**
 * `PUT /api/ai/settings`: any of the fields; provider ids must be known. Built without the read default, so a patch
 * that leaves out `autoCategorize` never turns it back on. `models.local` is refused: the local model's models live
 * in `ai.local` (settings/local-model.ts), and a stray one would override them (ruling R5).
 */
export const aiSettingsPatchSchema = z
  .strictObject({
    ...aiSettingsFields,
    models: z.partialRecord(providerId.exclude(["local"]), z.string().trim().min(1).max(200)),
  })
  .partial();
export type AiSettingsPatch = z.infer<typeof aiSettingsPatchSchema>;

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: [],
  defaultProvider: null,
  overrides: {},
  models: {},
  autoCategorize: true,
};

const AI_KEY = "ai";

export type AiSettingsErrorCode = "NO_BUSINESS";

/** An AI settings write that can't be recorded. */
export class AiSettingsError extends Error {
  readonly code: AiSettingsErrorCode;
  constructor(code: AiSettingsErrorCode, message: string) {
    super(message);
    this.name = "AiSettingsError";
    this.code = code;
  }
}

/** The businesses an app-wide change is audited in (every one but the mirror); `NO_BUSINESS` when there are none. */
export async function auditCompanies(tx: DbOrTx): Promise<string[]> {
  const rows = await tx.select({ id: companies.id }).from(companies).where(ne(companies.kind, "mirror"));
  if (rows.length === 0) {
    throw new AiSettingsError("NO_BUSINESS", "Set up a business first: AI settings are recorded in its history.");
  }
  return rows.map((r) => r.id);
}

export type SettingsChange = { actor: string; before?: unknown; after?: unknown };

/** One audit row per business for an app setting; `entityId` is its `app_settings` key. */
export async function auditEach(
  tx: Tx,
  ids: string[],
  action: string,
  entityId: string,
  change: SettingsChange,
): Promise<void> {
  for (const id of ids) {
    await writeAudit(tx, id, { action, entityType: "app_settings", entityId, ...change });
  }
}

/** The AI settings; the defaults (nothing on) until the owner changes them. */
export async function getAiSettings(db: DbOrTx): Promise<AiSettings> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, AI_KEY));
  const parsed = aiSettingsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : { ...DEFAULT_AI_SETTINGS, overrides: {}, models: {} };
}

/**
 * Applies the patch (validated: known provider ids only) and audits it as `settings.ai`, before and after, in every
 * non-mirror business. A patch that changes nothing writes nothing. Returns the saved settings.
 */
export async function updateAiSettings(db: DbOrTx, patch: AiSettingsPatch, actor: string): Promise<AiSettings> {
  const parsed = aiSettingsPatchSchema.parse(patch);
  return db.transaction(async (tx) => {
    const ids = await auditCompanies(tx);
    const before = await getAiSettings(tx);
    const after: AiSettings = { ...before, ...parsed };
    after.enabled = [...new Set(after.enabled)];
    if (JSON.stringify(after) === JSON.stringify(before)) return before;
    await tx
      .insert(appSettings)
      .values({ key: AI_KEY, value: after })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: after, updatedAt: sql`now()` } });
    await auditEach(tx, ids, "settings.ai", AI_KEY, { actor, before, after });
    return after;
  });
}

/**
 * Saves an API key in the secret store; the table and the audit (`settings.ai_key_set`) keep only its last 4. The
 * secret store write comes last, so its failure rolls the row and the audit back.
 */
export async function setProviderKey(
  db: DbOrTx,
  secrets: SecretStore,
  providerId: ProviderId,
  key: string,
  actor: string,
): Promise<{ last4: string }> {
  const value = key.trim();
  assertSecretValue(value);
  const last4 = value.slice(-4);
  await db.transaction(async (tx) => {
    const ids = await auditCompanies(tx);
    const values = { last4, updatedAt: sql`now()` };
    await tx
      .insert(aiProviderKeys)
      .values({ providerId, ...values })
      .onConflictDoUpdate({ target: aiProviderKeys.providerId, set: values });
    await auditEach(tx, ids, "settings.ai_key_set", AI_KEY, { actor, after: { providerId, last4 } });
    await secrets.set(aiKeyAccount(providerId), value);
  });
  return { last4 };
}

/** Deletes the key from the secret store and forgets its last 4 (audited as `settings.ai_key_removed`). */
export async function removeProviderKey(
  db: DbOrTx,
  secrets: SecretStore,
  providerId: ProviderId,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const ids = await auditCompanies(tx);
    const [existing] = await tx.select().from(aiProviderKeys).where(eq(aiProviderKeys.providerId, providerId));
    await tx.delete(aiProviderKeys).where(eq(aiProviderKeys.providerId, providerId));
    await auditEach(tx, ids, "settings.ai_key_removed", AI_KEY, {
      actor,
      before: { providerId, last4: existing?.last4 ?? null },
    });
    await secrets.delete(aiKeyAccount(providerId));
  });
}

/** The last 4 of each saved key, by provider. */
export async function providerKeyLast4(db: DbOrTx): Promise<Map<string, string>> {
  const rows = await db.select().from(aiProviderKeys);
  return new Map(rows.map((r) => [r.providerId, r.last4]));
}

const OWNER_PICKS_KEY = "backfill.ownerPicksReviewed";

/** The companies whose earlier owner picks were approved once (see `approveEarlierOwnerPicks`). */
export async function getOwnerPicksBackfilled(db: DbOrTx): Promise<string[]> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, OWNER_PICKS_KEY));
  const parsed = z.array(z.string()).safeParse(row?.value);
  return parsed.success ? parsed.data : [];
}

/** Records that `companyId`'s earlier owner picks were approved, audited in that company as `settings.backfill`. */
export async function markOwnerPicksBackfilled(
  db: DbOrTx,
  companyId: string,
  actor: string,
  updated: number,
): Promise<void> {
  await db.transaction(async (tx) => {
    const before = await getOwnerPicksBackfilled(tx);
    if (before.includes(companyId)) return;
    const after = [...before, companyId];
    await tx
      .insert(appSettings)
      .values({ key: OWNER_PICKS_KEY, value: after })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: after, updatedAt: sql`now()` } });
    await writeAudit(tx, companyId, {
      actor,
      action: "settings.backfill",
      entityType: "app_settings",
      entityId: OWNER_PICKS_KEY,
      after: { updated },
    });
  });
}
