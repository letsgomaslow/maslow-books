import { aiRuns } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { type AiSettings, getAiSettings } from "../settings/app-settings.ts";
import type { AiRegistry } from "./registry.ts";
import {
  type AiErrorCode,
  type AiProvider,
  type AiRequest,
  type AiRunResult,
  type AiTask,
  aiFailure,
  type ProviderId,
  type ProviderState,
} from "./types.ts";

export type AiRunContext = { db: DbOrTx; registry: AiRegistry; companyId: string; fileId: string | null };

const TASK_NOUNS: Record<AiTask, string> = {
  statement: "statements",
  receipt: "receipts",
  categorySuggestion: "category suggestions",
};

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** What a provider that isn't connected is refused with. */
const STATE_CODES: Record<Exclude<ProviderState, "connected">, AiErrorCode> = {
  notInstalled: "NOT_INSTALLED",
  installedNotSignedIn: "NOT_SIGNED_IN",
  keyMissing: "KEY_MISSING",
  keyInvalid: "AUTH_FAILED",
  unsupported: "UNSUPPORTED_INPUT",
};

/** Why the provider can't take the request's file, or null when it can (or there is no file). */
function inputRefusal(provider: AiProvider, req: AiRequest<unknown>): string | null {
  if (!req.file) return null;
  const { label, capabilities } = provider.descriptor;
  const type = req.file.mediaType.toLowerCase();
  const kind = type === "application/pdf" ? "pdf" : IMAGE_TYPES.has(type) ? "image" : null;
  if (kind === null) return `${label} can't read this kind of file.`;
  if (capabilities[kind]) return null;
  const what = kind === "pdf" ? "PDFs" : "images";
  return `${label} can't read ${what}. Choose another provider for ${TASK_NOUNS[req.task]} in Settings → AI providers.`;
}

/** The provider's run; a provider that throws (it shouldn't) is a `PROVIDER_ERROR` with nothing of what it threw. */
async function safeRun<T>(provider: AiProvider, req: AiRequest<T>): Promise<AiRunResult<T>> {
  try {
    return await provider.run(req);
  } catch {
    return aiFailure("PROVIDER_ERROR", { phrase: provider.descriptor.label, model: req.model ?? null });
  }
}

/** One `ai_runs` row: the outcome and usage only, never the prompt, output, file name or key. */
async function recordRun(
  ctx: AiRunContext,
  run: { providerId: ProviderId; task: AiTask; durationMs: number },
  result: AiRunResult<unknown>,
): Promise<void> {
  await ctx.db.insert(aiRuns).values({
    companyId: ctx.companyId,
    providerId: run.providerId,
    task: run.task,
    model: result.model,
    ok: result.ok,
    errorCode: result.ok ? null : result.code,
    inputTokens: result.usage?.inputTokens ?? null,
    outputTokens: result.usage?.outputTokens ?? null,
    costMicroUsd: result.usage?.costMicroUsd ?? null,
    costSource: result.usage?.costSource ?? null,
    durationMs: run.durationMs,
    fileId: ctx.fileId,
  });
}

/** The provider the settings choose for `task` (`overrides[task]`, else the default), whether or not it is on. */
export function chosenProvider(
  settings: AiSettings,
  registry: AiRegistry,
  task: AiTask,
): { id: ProviderId; provider: AiProvider; enabled: boolean } | null {
  const id = settings.overrides[task] ?? settings.defaultProvider;
  const provider = id ? registry.get(id) : undefined;
  return id && provider ? { id, provider, enabled: settings.enabled.includes(id) } : null;
}

/**
 * Runs a task on the provider the settings choose (`overrides[task]`, else the default). Refused before anything is
 * sent: no choice (`NO_PROVIDER`), a provider that is off (`DISABLED`), a file it can't read (`UNSUPPORTED_INPUT`),
 * or one that isn't connected. A run that happens is recorded in `ai_runs`, success or not.
 */
export async function runAiTask<T>(ctx: AiRunContext, req: AiRequest<T>): Promise<AiRunResult<T>> {
  const settings = await getAiSettings(ctx.db);
  const chosen = chosenProvider(settings, ctx.registry, req.task);
  if (!chosen) return aiFailure("NO_PROVIDER", { phrase: TASK_NOUNS[req.task] });
  const { id, provider } = chosen;
  const { label } = provider.descriptor;
  if (!chosen.enabled) return aiFailure("DISABLED", { phrase: label });
  const refusal = inputRefusal(provider, req);
  if (refusal) return aiFailure("UNSUPPORTED_INPUT", { message: refusal });
  const status = await provider.status({ probe: true });
  if (status.state !== "connected") return aiFailure(STATE_CODES[status.state], { phrase: label });
  const model = req.model ?? settings.models[id] ?? provider.descriptor.defaultModel ?? undefined;
  const started = performance.now();
  const result = await safeRun(provider, { ...req, model });
  const durationMs = Math.round(performance.now() - started);
  await recordRun(ctx, { providerId: id, task: req.task, durationMs }, result);
  return result;
}
