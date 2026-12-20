// The AI provider layer's shared types. A provider reads one file (or none) and answers with JSON matching a zod
// schema; nothing is sent to a provider the owner hasn't turned on.
import type { z } from "zod";

export const AI_TASKS = ["statement", "receipt", "categorySuggestion"] as const;
export type AiTask = (typeof AI_TASKS)[number];

export const PROVIDER_IDS = [
  "claude-code",
  "codex",
  "gemini-cli",
  "anthropic",
  "openai",
  "gemini",
  "local",
  "fake",
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const isProviderId = (s: string): s is ProviderId => (PROVIDER_IDS as readonly string[]).includes(s);

export type ProviderCapabilities = {
  pdf: boolean;
  /** Takes a PDF by reading its text on this computer and sending the text (the local model; ruling R6). */
  pdfText: boolean;
  image: boolean;
  structuredJson: boolean;
  reportsUsage: boolean;
  reportsCost: boolean;
};

export type ProviderDescriptor = {
  id: ProviderId;
  kind: "cli" | "api" | "local";
  label: string;
  vendor: "Anthropic" | "OpenAI" | "Google" | "Local" | "Test";
  /** e.g. "Files are sent to Anthropic". */
  dataNote: string;
  signInHint: string;
  capabilities: ProviderCapabilities;
  models: string[] | null;
  defaultModel: string | null;
  /** True for the subscription CLIs. */
  personalUseOnly: boolean;
};

export type ProviderState =
  | "connected"
  | "installedNotSignedIn"
  | "notInstalled"
  | "keyMissing"
  | "keyInvalid"
  | "serverNotRunning"
  | "unsupported";

export type ProviderStatus = { state: ProviderState; version: string | null; detail: string; problems: string[] };

/**
 * `probe: true` lets `status()` contact the vendor or the CLI's sign-in. It is asked for only for a provider that is
 * on, or when the owner clicks "Check again" (ruling P17); without it, a status comes from what is on this computer.
 */
export type StatusOptions = { probe?: boolean };

/** "Test a run" in Settings: one tiny text-only request, recorded in `ai_runs` like a task (never a per-task choice). */
export const CONNECTION_TEST = "connectionTest";

export type AiRequest<T> = {
  task: AiTask | typeof CONNECTION_TEST;
  file: { path: string; mediaType: string } | null;
  prompt: string;
  schema: z.ZodType<T>;
  schemaName: string;
  model?: string;
  timeoutMs?: number;
};

export type AiUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  costMicroUsd: bigint | null;
  costSource: "provider" | "estimate" | null;
};

export const AI_ERROR_CODES = [
  "DISABLED",
  "NO_PROVIDER",
  "UNSUPPORTED_INPUT",
  "NOT_INSTALLED",
  "NOT_SIGNED_IN",
  "KEY_MISSING",
  "SERVER_NOT_RUNNING",
  "AUTH_FAILED",
  "RATE_LIMITED",
  "TIMEOUT",
  "REFUSED",
  "NO_STRUCTURED_OUTPUT",
  "INVALID_OUTPUT",
  "PROVIDER_ERROR",
] as const;
export type AiErrorCode = (typeof AI_ERROR_CODES)[number];

export const isAiErrorCode = (s: string): s is AiErrorCode => (AI_ERROR_CODES as readonly string[]).includes(s);

export type AiRunResult<T> =
  | { ok: true; value: T; usage: AiUsage | null; model: string | null }
  | { ok: false; code: AiErrorCode; message: string; usage: AiUsage | null; model: string | null };

export interface AiProvider {
  readonly descriptor: ProviderDescriptor;
  status(opts?: StatusOptions): Promise<ProviderStatus>;
  run<T>(req: AiRequest<T>): Promise<AiRunResult<T>>;
}

/** The fixed text per code. A message never holds file content, prompts, keys or a provider's own error text. */
const MESSAGES: Record<AiErrorCode, string> = {
  DISABLED: "This AI provider is turned off. Turn it on in Settings → AI providers.",
  NO_PROVIDER: "No AI provider is chosen for this. Choose one in Settings → AI providers.",
  UNSUPPORTED_INPUT: "This AI provider can't read this kind of file.",
  NOT_INSTALLED: "This AI provider isn't installed on this computer.",
  NOT_SIGNED_IN: "This AI provider isn't signed in.",
  KEY_MISSING: "This AI provider needs an API key. Add one in Settings → AI providers.",
  SERVER_NOT_RUNNING: "The local model isn't running. Start Ollama or LM Studio, then try again.",
  AUTH_FAILED: "The AI provider didn't accept the sign-in or key.",
  RATE_LIMITED: "The AI provider is busy or over its limit. Try again in a few minutes.",
  TIMEOUT: "The AI provider took too long to answer.",
  REFUSED: "The AI provider declined to read this file.",
  NO_STRUCTURED_OUTPUT: "The AI provider didn't return an answer in the expected format.",
  INVALID_OUTPUT: "The AI provider's answer didn't match the expected format.",
  PROVIDER_ERROR: "The AI provider failed to answer.",
};

/** `message` for a code, plus a short fixed phrase naming the provider or the step (never provider text). */
export function aiErrorMessage(code: AiErrorCode, phrase?: string): string {
  return phrase ? `${MESSAGES[code]} (${phrase})` : MESSAGES[code];
}

/** A failed run's result. */
export function aiFailure(
  code: AiErrorCode,
  opts: { phrase?: string; message?: string; usage?: AiUsage | null; model?: string | null } = {},
): { ok: false; code: AiErrorCode; message: string; usage: AiUsage | null; model: string | null } {
  return {
    ok: false,
    code,
    message: opts.message ?? aiErrorMessage(code, opts.phrase),
    usage: opts.usage ?? null,
    model: opts.model ?? null,
  };
}

/** Refused before anything was sent: no provider, one that is off or can't take the file, or one not set up. */
const REFUSED_BEFORE_SENDING = new Set<AiErrorCode>([
  "NO_PROVIDER",
  "DISABLED",
  "UNSUPPORTED_INPUT",
  "NOT_INSTALLED",
  "NOT_SIGNED_IN",
  "KEY_MISSING",
  "SERVER_NOT_RUNNING",
]);

/** Whether a failure with `code` happened before anything was sent to the provider (nothing ran, nothing to record). */
export const refusedBeforeSending = (code: AiErrorCode): boolean => REFUSED_BEFORE_SENDING.has(code);

/** A failed AI task, for callers that throw rather than return the result (statement reading, suggestions). */
export class AiTaskError extends Error {
  readonly code: AiErrorCode;
  constructor(code: AiErrorCode, message: string) {
    super(message);
    this.name = "AiTaskError";
    this.code = code;
  }
}
