// The Gemini API (Google) with the owner's key, through Google's official JS SDK (`@google/genai`, pinned 3.0.0: the
// newest release at least two weeks old; npm's latest on 2026-11-23 was 3.6.1). The key is read from the secret store
// on every call, used only to build that call's client, and never kept, logged or put in a message.
//
// Verified against Google's official docs on 2026-11-23 (ai.google.dev/gemini-api/docs/* now redirects to
// aistudio.google.com/docs/*), and field by field against 3.0.0's `dist/genai.d.ts`:
// - https://aistudio.google.com/docs/document-processing: `client.interactions.create({ model, input })` with a
//   `document` block (`data` base64, `mime_type: "application/pdf"`); up to 50 MB per file and 1,000 pages per PDF.
// - https://aistudio.google.com/docs/structured-output: `response_format: { type: "text", mime_type:
//   "application/json", schema }`; the JSON text is `interaction.output_text`.
// - https://aistudio.google.com/api-reference/interactions-api/create-interaction: `POST /v1beta/interactions`,
//   `x-goog-api-key`; `input` content `text` / `image` / `document` (`data`, `mime_type`) beside `response_format` in
//   the same request; the Interaction's `status` (`completed`, `incomplete`, `failed`, …), `steps` (`model_output` with
//   `content: [{ type: "text", text }]`) and `usage.total_input_tokens` / `usage.total_output_tokens`.
// - https://aistudio.google.com/docs/api-errors: errors are `{ error: { code, message } }`; `authentication` is HTTP
//   401 (key missing, invalid or expired), `rate_limit_exceeded` / `quota_exceeded` 429.
// - https://aistudio.google.com/api-reference/models: `GET /v1beta/models` lists the models (the key check).
// - https://aistudio.google.com/docs/models: "For any new projects, use our latest models: Gemini 4 Hydrogen …"; the
//   Gemini 4 models take text, image and PDF input.
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { aiKeyAccount, type SecretStore } from "../../secret-store/store.ts";
import { toStrictJsonSchema, withoutDialect } from "../schema.ts";
import {
  type AiErrorCode,
  type AiProvider,
  type AiRequest,
  type AiRunResult,
  type AiUsage,
  aiFailure,
  type ProviderDescriptor,
  type ProviderStatus,
  type StatusOptions,
} from "../types.ts";
import { apiFetch, encodedFile } from "./http-errors.ts";

const LABEL = "Gemini API";
/** The model Google's document-processing and structured-output examples used on 2026-11-23. */
const DEFAULT_MODEL = "gemini-4-hydrogen";
/** The docs' REST path is `/v1beta/interactions`; 3.0.0 would default to `v1`, so the version is set explicitly. */
const API_VERSION = "v1beta";
const RUN_TIMEOUT_MS = 120_000;
const STATUS_TIMEOUT_MS = 15_000;

const DESCRIPTOR: ProviderDescriptor = {
  id: "gemini",
  kind: "api",
  label: "Gemini API (your key)",
  vendor: "Google",
  dataNote: "Files are sent to Google",
  signInHint: "Create a key in Google AI Studio, then paste it here",
  capabilities: {
    pdf: true,
    pdfText: false,
    image: true,
    structuredJson: true,
    reportsUsage: true,
    reportsCost: false,
  },
  models: null,
  defaultModel: DEFAULT_MODEL,
  personalUseOnly: false,
};

type Block = { type: "document" | "image"; data: string; mime_type: string };

async function fileBlock(file: { path: string; mediaType: string }): Promise<Block> {
  const f = await encodedFile(file);
  return { type: f.isPdf ? "document" : "image", data: f.data, mime_type: f.mediaType };
}

/** The schema as Google takes it: strict JSON Schema, without the `$schema` dialect line the docs' examples omit. */
function responseSchema(schema: z.ZodType): object {
  return withoutDialect(toStrictJsonSchema(schema));
}

/** The parts of an Interaction this provider reads; read leniently, so a renamed field gives null, not a crash. */
const answerSchema = z.object({
  status: z.string().nullish(),
  model: z.string().nullish(),
  output_text: z.string().nullish(),
  steps: z
    .array(
      z.object({
        type: z.string(),
        content: z.array(z.object({ type: z.string(), text: z.string().nullish() })).nullish(),
      }),
    )
    .nullish(),
  usage: z
    .object({ total_input_tokens: z.number().int().nullish(), total_output_tokens: z.number().int().nullish() })
    .nullish(),
});
type Answer = z.infer<typeof answerSchema>;

function usageOf(a: Answer): AiUsage {
  return {
    inputTokens: a.usage?.total_input_tokens ?? null,
    outputTokens: a.usage?.total_output_tokens ?? null,
    costMicroUsd: null,
    costSource: null,
  };
}

/** The SDK's `output_text`, else the last model output's text (the REST reference documents `steps`). */
function textOf(a: Answer): string | null {
  if (a.output_text) return a.output_text;
  const outputs = (a.steps ?? []).filter((s) => s.type === "model_output");
  const parts = outputs.at(-1)?.content ?? [];
  const text = parts.flatMap((p) => (p.type === "text" && p.text ? [p.text] : [])).join("");
  return text === "" ? null : text;
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function fromAnswer<T>(raw: unknown, req: AiRequest<T>, model: string): AiRunResult<T> {
  const answer = answerSchema.safeParse(raw);
  if (!answer.success) return aiFailure("INVALID_OUTPUT", { phrase: LABEL, model });
  const a = answer.data;
  const usage = usageOf(a);
  const fail = { phrase: LABEL, usage, model: a.model ?? model };
  const text = textOf(a);
  if (a.status !== "completed" || text === null) return aiFailure("NO_STRUCTURED_OUTPUT", fail);
  const json = parseJson(text);
  const value = json.ok ? req.schema.safeParse(json.value) : null;
  return value?.success ? { ok: true, value: value.data, usage, model: fail.model } : aiFailure("INVALID_OUTPUT", fail);
}

/** The HTTP status on whatever the SDK threw (its two clients throw different classes; both carry the status). */
function httpStatus(e: unknown): number | null {
  if (typeof e !== "object" || e === null) return null;
  const { status, statusCode } = e as { status?: unknown; statusCode?: unknown };
  if (typeof status === "number") return status;
  return typeof statusCode === "number" ? statusCode : null;
}

/** Google's body names a bad key (`reason: "API_KEY_INVALID"`, sent with HTTP 400). Only tested, never passed on. */
function namesBadKey(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const body = (e as { error?: unknown }).error;
  return `${e.message} ${body === undefined ? "" : JSON.stringify(body)}`.includes("API_KEY_INVALID");
}

/** Google refused the key: 401, 403, or a 400 whose body says `API_KEY_INVALID` (the same in a run and a check). */
function keyRejected(e: unknown): boolean {
  const status = httpStatus(e);
  return status === 401 || status === 403 || (status === 400 && namesBadKey(e));
}

/** A thrown error as a code, by HTTP status (docs: 401 authentication, 429 rate or quota). Never its message. */
function errorCode(e: unknown): AiErrorCode {
  const status = httpStatus(e);
  if (keyRejected(e)) return "AUTH_FAILED";
  if (status === 429) return "RATE_LIMITED";
  if (status === null && e instanceof Error && /timeout|abort/i.test(e.name)) return "TIMEOUT";
  return "PROVIDER_ERROR";
}

/**
 * The Gemini API's own host, never Vertex (final review B I1): explicit options beat `GOOGLE_GEMINI_BASE_URL`,
 * `GOOGLE_VERTEX_BASE_URL`, `GOOGLE_GENAI_USE_VERTEXAI` and `GOOGLE_GENAI_USE_ENTERPRISE` (Vertex would use the
 * machine's Google Cloud credentials). The SDK has no log level option.
 */
const BASE_URL = "https://generativelanguage.googleapis.com/";

function client(apiKey: string, fetch: typeof globalThis.fetch, timeout: number, attempts: number): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    vertexai: false,
    httpOptions: { fetch, baseUrl: BASE_URL, apiVersion: API_VERSION, timeout, retryOptions: { attempts } },
  });
}

async function runOnce<T>(ai: GoogleGenAI, req: AiRequest<T>, model: string): Promise<AiRunResult<T>> {
  const block = req.file ? await fileBlock(req.file) : null;
  const interaction = await ai.interactions.create({
    model,
    input: [...(block ? [block] : []), { type: "text", text: req.prompt }],
    response_format: { type: "text", mime_type: "application/json", schema: responseSchema(req.schema) },
  });
  return fromAnswer(interaction, req, model);
}

/** Lists the models (the key check): a rejected key (`keyRejected`) is keyInvalid; anything else leaves it unconfirmed. */
async function checkKey(ai: GoogleGenAI): Promise<ProviderStatus> {
  try {
    await ai.models.list();
    return { state: "connected", version: null, detail: "Google accepted the key", problems: [] };
  } catch (e) {
    if (keyRejected(e)) {
      return { state: "keyInvalid", version: null, detail: "Google rejected the key", problems: [] };
    }
    const problems = ["Couldn't check the key with Google right now. Try again later."];
    return { state: "connected", version: null, detail: "Key saved", problems };
  }
}

/**
 * A failed run's code. A 400 that names no reason is settled by one key check (live check 2026-11-24: a bad key's
 * 400 in a run has a JSON array body, and the SDK's error keeps neither its reason nor its text): a rejected key is
 * `AUTH_FAILED`, anything else `PROVIDER_ERROR`.
 */
async function runErrorCode(e: unknown, keyCheck: () => Promise<ProviderStatus>): Promise<AiErrorCode> {
  if (httpStatus(e) !== 400 || namesBadKey(e)) return errorCode(e);
  return (await keyCheck()).state === "keyInvalid" ? "AUTH_FAILED" : "PROVIDER_ERROR";
}

/** The Gemini API. Under tests it refuses to exist unless a fake `fetch` is injected. */
export function createGeminiProvider(opts: { secrets: SecretStore; fetch?: typeof fetch }): AiProvider {
  const fetch = apiFetch(opts.fetch, "gemini");
  const key = () => opts.secrets.get(aiKeyAccount("gemini"));
  return {
    descriptor: DESCRIPTOR,
    async status(o: StatusOptions = {}): Promise<ProviderStatus> {
      const apiKey = await key();
      if (apiKey === null) return { state: "keyMissing", version: null, detail: DESCRIPTOR.signInHint, problems: [] };
      if (!o.probe) return { state: "connected", version: null, detail: "Key saved; not checked yet", problems: [] };
      return checkKey(client(apiKey, fetch, STATUS_TIMEOUT_MS, 1));
    },
    async run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> {
      const model = req.model ?? DEFAULT_MODEL;
      const apiKey = await key();
      if (apiKey === null) return aiFailure("KEY_MISSING", { phrase: LABEL, model });
      try {
        return await runOnce(client(apiKey, fetch, req.timeoutMs ?? RUN_TIMEOUT_MS, 3), req, model);
      } catch (e) {
        const code = await runErrorCode(e, () => checkKey(client(apiKey, fetch, STATUS_TIMEOUT_MS, 1)));
        return aiFailure(code, { phrase: LABEL, model });
      }
    },
  };
}
