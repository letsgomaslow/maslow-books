// The local model's settings (Ollama or LM Studio on this computer): its address, the preset it came from, and the
// models for text and for receipt photos. Their own `app_settings` row, `ai.local`, audited like the AI settings in
// every business that isn't the mirror (ruling R5).
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { isLocalModelProvider } from "../ai/api/local-openai.ts";
import { LOCAL_PRESETS, type LocalPreset, parseLocalAddress } from "../ai/local-address.ts";
import type { AiRegistry } from "../ai/registry.ts";
import { appSettings } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { auditCompanies, auditEach } from "./app-settings.ts";

const LOCAL_KEY = "ai.local";

const presetSchema = z.enum(["ollama", "lmStudio", "custom"]);
const modelSchema = z.string().trim().min(1).max(200).nullable();

export type LocalModelSettings = {
  preset: LocalPreset | "custom";
  /** Always passes `parseLocalAddress` when saved; the adapter checks it again before each request. */
  address: string;
  /** Text and PDF-text requests run on this. */
  textModel: string | null;
  /** Receipt photos run on this; with none, the local model doesn't take images. */
  photoModel: string | null;
};

export const DEFAULT_LOCAL_MODEL_SETTINGS: LocalModelSettings = {
  preset: "ollama",
  address: LOCAL_PRESETS.ollama,
  textModel: null,
  photoModel: null,
};

/** The stored row; a missing field reads as the default. */
export const localModelSettingsSchema = z.strictObject({
  preset: presetSchema.default(DEFAULT_LOCAL_MODEL_SETTINGS.preset),
  address: z.string().default(DEFAULT_LOCAL_MODEL_SETTINGS.address),
  textModel: modelSchema.default(null),
  photoModel: modelSchema.default(null),
});

/** `PUT /api/ai/local`: any of the fields. The address is checked by `parseLocalAddress`. */
export const localModelPatchSchema = z
  .strictObject({
    preset: presetSchema,
    address: z.string().max(2000),
    textModel: modelSchema,
    photoModel: modelSchema,
  })
  .partial();
export type LocalModelPatch = z.infer<typeof localModelPatchSchema>;

export type LocalModelSettingsErrorCode = "NOT_LOCAL";

/** A local model setting that can't be saved: the address isn't on this computer. */
export class LocalModelSettingsError extends Error {
  readonly code: LocalModelSettingsErrorCode;
  constructor(code: LocalModelSettingsErrorCode, message: string) {
    super(message);
    this.name = "LocalModelSettingsError";
    this.code = code;
  }
}

/** The local model's settings; the Ollama preset and no models until the owner changes them. */
export async function getLocalModelSettings(db: DbOrTx): Promise<LocalModelSettings> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, LOCAL_KEY));
  const parsed = localModelSettingsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : { ...DEFAULT_LOCAL_MODEL_SETTINGS };
}

function presetFor(address: string): LocalModelSettings["preset"] {
  const presets = Object.entries(LOCAL_PRESETS) as [LocalPreset, string][];
  return presets.find(([, preset]) => preset === address)?.[0] ?? "custom";
}

/** The address and preset the patch asks for: a typed address wins; a preset sets its own address. */
function placeOf(patch: LocalModelPatch, before: LocalModelSettings): Pick<LocalModelSettings, "preset" | "address"> {
  if (patch.address !== undefined) {
    const parsed = parseLocalAddress(patch.address);
    if (!parsed.ok) throw new LocalModelSettingsError("NOT_LOCAL", parsed.message);
    return { address: parsed.address, preset: presetFor(parsed.address) };
  }
  if (patch.preset === undefined) return { preset: before.preset, address: before.address };
  if (patch.preset === "custom") return { preset: "custom", address: before.address };
  return { preset: patch.preset, address: LOCAL_PRESETS[patch.preset] };
}

/** Field by field, so the key order of the stored row and the patched one doesn't matter. */
function sameSettings(a: LocalModelSettings, b: LocalModelSettings): boolean {
  return (
    a.preset === b.preset && a.address === b.address && a.textModel === b.textModel && a.photoModel === b.photoModel
  );
}

/**
 * Applies the patch and audits it as `settings.ai_local`, before and after, in every non-mirror business. An address
 * not on this computer is refused (`NOT_LOCAL`). A new address clears the models the patch doesn't set, because they
 * came from the other server's list. A patch that changes nothing writes nothing. Returns the saved settings.
 */
export async function updateLocalModelSettings(
  db: DbOrTx,
  patch: LocalModelPatch,
  actor: string,
): Promise<LocalModelSettings> {
  const parsed = localModelPatchSchema.parse(patch);
  return db.transaction(async (tx) => {
    const ids = await auditCompanies(tx);
    const before = await getLocalModelSettings(tx);
    const place = placeOf(parsed, before);
    const kept = place.address === before.address ? before : { textModel: null, photoModel: null };
    const after: LocalModelSettings = {
      ...place,
      textModel: parsed.textModel === undefined ? kept.textModel : parsed.textModel,
      photoModel: parsed.photoModel === undefined ? kept.photoModel : parsed.photoModel,
    };
    if (sameSettings(before, after)) return before;
    await tx
      .insert(appSettings)
      .values({ key: LOCAL_KEY, value: after })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: after, updatedAt: sql`now()` } });
    await auditEach(tx, ids, "settings.ai_local", LOCAL_KEY, { actor, before, after });
    return after;
  });
}

/**
 * Gives the registry's local provider the saved settings (ruling R5): at start, after `openDatabase`, and after every
 * save. A registry with no local provider (fake mode) is left alone.
 */
export async function loadLocalModelSettings(db: DbOrTx, registry: AiRegistry): Promise<void> {
  const provider = registry.get("local");
  if (provider === undefined || !isLocalModelProvider(provider)) return;
  provider.configure(await getLocalModelSettings(db));
}
