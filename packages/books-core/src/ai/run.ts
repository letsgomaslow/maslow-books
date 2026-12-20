import { z } from "zod";
import { aiRuns } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { type AiSettings, getAiSettings } from "../settings/app-settings.ts";
import type { AiRegistry } from "./registry.ts";
import {
  type AiErrorCode,
  type AiProvider,
  type AiRequest,
  type AiRunResult,
  type AiTask,
  aiFailure,
  CONNECTION_TEST,
  type ProviderId,
  type ProviderState,
  refusedBeforeSending,
} from "./types.ts";

export type AiRunContext = { db: DbOrTx; registry: AiRegistry; companyId: string; fileId: string | null };

const TASK_NOUNS: Record<AiRequest<unknown>["task"], string> = {
  statement: "statements",
  receipt: "receipts",
  categorySuggestion: "category suggestions",
  connectionTest: "a test run",
};

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** What a provider that isn't connected is refused with. */
const STATE_CODES: Record<Exclude<ProviderState, "connected">, AiErrorCode> = {
  notInstalled: "NOT_INSTALLED",
  installedNotSignedIn: "NOT_SIGNED_IN",
  keyMissing: "KEY_MISSING",
  keyInvalid: "AUTH_FAILED",
  serverNotRunning: "SERVER_NOT_RUNNING",
  unsupported: "UNSUPPORTED_INPUT",
};

/** Why the provider can't take the request's file, or null when it can (or there is no file). */
function inputRefusal(provider: AiProvider, req: AiRequest<unknown>): string | null {
  if (!req.file) return null;
  const { label, capabilities } = provider.descriptor;
  const type = req.file.mediaType.toLowerCase();
  const kind = type === "application/pdf" ? "pdf" : IMAGE_TYPES.has(type) ? "image" : null;
  if (kind === null) return `${label} can't read this kind of file.`;
  if (kind === "pdf" ? capabilities.pdf || capabilities.pdfText : capabilities.image) return null;
  // A local model reads photos only once the owner picks a model for them (R7): point there, not to "can't read".
  if (kind === "image" && capabilities.pdfText) {
    return "Choose a model for receipt photos in Settings → AI providers, or another provider for receipts.";
  }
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
  run: { providerId: ProviderId; task: AiRequest<unknown>["task"]; durationMs: number },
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

type Chosen = { id: ProviderId; provider: AiProvider; enabled: boolean };

/**
 * The one run path behind a task and "Test a run": refused before anything is sent when the provider is off
 * (`DISABLED`), can't read the file (`UNSUPPORTED_INPUT`) or isn't connected; otherwise run with the chosen model and
 * recorded in `ai_runs`, success or not.
 */
async function runOnProvider<T>(
  ctx: AiRunContext,
  settings: AiSettings,
  chosen: Chosen,
  req: AiRequest<T>,
): Promise<AiRunResult<T>> {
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
  // A refusal the provider made before sending anything (a scan, no model chosen) ran nothing: nothing to record (R9).
  if (!result.ok && refusedBeforeSending(result.code)) return result;
  await recordRun(ctx, { providerId: id, task: req.task, durationMs }, result);
  return result;
}

/**
 * Runs a task on the provider the settings choose (`overrides[task]`, else the default). Refused before anything is
 * sent: no choice (`NO_PROVIDER`), a provider that is off (`DISABLED`), a file it can't read (`UNSUPPORTED_INPUT`),
 * or one that isn't connected. A run that happens is recorded in `ai_runs`, success or not.
 */
export async function runAiTask<T>(ctx: AiRunContext, req: AiRequest<T> & { task: AiTask }): Promise<AiRunResult<T>> {
  const settings = await getAiSettings(ctx.db);
  const chosen = chosenProvider(settings, ctx.registry, req.task);
  if (!chosen) return aiFailure("NO_PROVIDER", { phrase: TASK_NOUNS[req.task] });
  return runOnProvider(ctx, settings, chosen, req);
}

/** What "Test a run" asks for: a strict one-field object, nothing from the books. */
const connectionTestSchema = z.object({ ok: z.boolean() });
const CONNECTION_TEST_PROMPT = 'This is a connection test. Answer with {"ok": true}.';

/**
 * "Test a run" (P5-16): one tiny text-only request to this provider through the same schema and argv path as a real
 * task, recorded in `ai_runs` as task `connectionTest` against `ctx.companyId` (it counts in usage; the mirror is
 * refused with `READ_ONLY_COMPANY`, as for any write). Refused like a task: an unknown provider
 * is `NO_PROVIDER`, one that is off `DISABLED`, one that isn't connected its state's code. An answer other than
 * `{ ok: true }` is `INVALID_OUTPUT`.
 */
export async function testProviderRun(ctx: AiRunContext, providerId: ProviderId): Promise<AiRunResult<{ ok: true }>> {
  await loadWritableCompany(ctx.db, ctx.companyId);
  const settings = await getAiSettings(ctx.db);
  const provider = ctx.registry.get(providerId);
  if (!provider) return aiFailure("NO_PROVIDER", { phrase: TASK_NOUNS[CONNECTION_TEST] });
  const chosen = { id: providerId, provider, enabled: settings.enabled.includes(providerId) };
  const req = {
    task: CONNECTION_TEST,
    file: null,
    prompt: CONNECTION_TEST_PROMPT,
    schema: connectionTestSchema,
    schemaName: "connection_test",
  } as const;
  const result = await runOnProvider(ctx, settings, chosen, req);
  if (!result.ok) return result;
  const { usage, model } = result;
  if (!result.value.ok) return aiFailure("INVALID_OUTPUT", { phrase: provider.descriptor.label, usage, model });
  return { ...result, value: { ok: true } };
}
