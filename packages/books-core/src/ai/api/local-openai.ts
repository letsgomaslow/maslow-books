// A model served on this computer by Ollama or LM Studio, through their OpenAI-style chat completions endpoint
// (ruling R3: plain `fetch`, not the OpenAI SDK). The address is checked to be on this computer before every request
// (R2), redirects are never followed, every answer is read with a 2 MB cap (R12), and nothing the server says reaches a
// message. The settings are held in memory, set by `configure` (R5); no method takes the database.
import { z } from "zod";
import { aiKeyAccount, type SecretStore } from "../../secret-store/store.ts";
import type { LocalModelSettings } from "../../settings/local-model.ts";
import { LOCAL_PRESETS, parseLocalAddress } from "../local-address.ts";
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
import { apiFetch } from "./http-errors.ts";

/** The local provider: an `AiProvider` whose settings are set from the `ai.local` row (`loadLocalModelSettings`). */
export type LocalModelProvider = AiProvider & { configure(s: LocalModelSettings): void };

const LABEL = "Local model";
/** Under receipts' 5-minute stale-read limit, with no retries (ruling R8). */
const RUN_TIMEOUT_MS = 240_000;
const STATUS_TIMEOUT_MS = 5_000;
const ANSWER_CAP_BYTES = 2 * 1024 * 1024;
const MODEL_ID_MAX = 200;
const MODELS_MAX = 500;

const NO_TEXT_MODEL = "Choose a model for the local model in Settings → AI providers.";
const CHOOSE_MODEL = "Choose a model below.";
const NO_LIST = "Couldn't list the models right now. Check again.";
const NOT_RUNNING_DETAIL = "Not running. Start Ollama or LM Studio, then Check again";
const MISSING_MODEL = "Local model: that model isn't on this computer";

const BASE: Omit<ProviderDescriptor, "capabilities" | "models" | "defaultModel"> = {
  id: "local",
  kind: "local",
  label: "Local model (Ollama or LM Studio)",
  vendor: "Local",
  dataNote: "Files stay on this computer",
  signInHint: "Start Ollama or LM Studio, choose its address below, then Check again",
  personalUseOnly: false,
};

/** The held settings before `configure`: the Ollama preset and no models (as `DEFAULT_LOCAL_MODEL_SETTINGS`). */
const UNCONFIGURED: LocalModelSettings = {
  preset: "ollama",
  address: LOCAL_PRESETS.ollama,
  textModel: null,
  photoModel: null,
};

export const isLocalModelProvider = (p: AiProvider): p is LocalModelProvider =>
  p.descriptor.kind === "local" && typeof (p as Partial<LocalModelProvider>).configure === "function";

/** A request's outcome: the body text of a 2xx answer, an HTTP status, or a failure code. */
type Reply =
  | { kind: "answer"; text: string }
  | { kind: "http"; status: number }
  | { kind: "failed"; code: AiErrorCode };

/** The body as text, or null when it is over the cap (the stream is cancelled as soon as it passes it). */
async function readCapped(res: Response): Promise<string | null> {
  const length = Number(res.headers.get("content-length") ?? "0");
  if (length > ANSWER_CAP_BYTES) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > ANSWER_CAP_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/** Whether `e` or anything in its `cause` chain (an `AggregateError`'s entries included) matches `test`. */
function inChain(e: unknown, test: (x: { code?: unknown; name?: unknown }) => boolean, depth = 0): boolean {
  if (depth > 8 || typeof e !== "object" || e === null) return false;
  const x = e as { code?: unknown; name?: unknown; cause?: unknown; errors?: unknown };
  if (test(x)) return true;
  if (Array.isArray(x.errors) && x.errors.some((inner) => inChain(inner, test, depth + 1))) return true;
  return inChain(x.cause, test, depth + 1);
}

/** What `fetch` (or reading its body) threw: a timeout, a refused connection, or anything else. */
function fromThrown(e: unknown): AiErrorCode {
  if (inChain(e, (x) => x.name === "TimeoutError")) return "TIMEOUT";
  if (inChain(e, (x) => x.code === "ECONNREFUSED")) return "SERVER_NOT_RUNNING";
  return "PROVIDER_ERROR";
}

/** A non-2xx answer as a failed run (R12). */
function fromHttpStatus(status: number, model: string): AiRunResult<never> {
  if (status === 401 || status === 403) return aiFailure("AUTH_FAILED", { phrase: LABEL, model });
  if (status === 404) return aiFailure("PROVIDER_ERROR", { phrase: MISSING_MODEL, model });
  if (status === 429 || status === 503) return aiFailure("RATE_LIMITED", { phrase: LABEL, model });
  return aiFailure("PROVIDER_ERROR", { phrase: LABEL, model });
}

type RequestOpts = { method: "GET" | "POST"; body?: unknown; key: string | null; timeoutMs: number };

/** One request to `{address}{path}`: no redirects, a time limit, the answer read with the cap. Never throws. */
async function request(fetch: typeof globalThis.fetch, url: string, o: RequestOpts): Promise<Reply> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.key !== null) headers.authorization = `Bearer ${o.key}`;
  try {
    const res = await fetch(url, {
      method: o.method,
      headers,
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      redirect: "error",
      signal: AbortSignal.timeout(o.timeoutMs),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { kind: "http", status: res.status };
    }
    const text = await readCapped(res);
    return text === null ? { kind: "failed", code: "PROVIDER_ERROR" } : { kind: "answer", text };
  } catch (e) {
    return { kind: "failed", code: fromThrown(e) };
  }
}

/** The answer's envelope, read leniently (as `usageSchema` in openai.ts). */
const chatSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullish(), refusal: z.string().nullish() }),
        finish_reason: z.string().nullish(),
      }),
    )
    .min(1),
});
const usageSchema = z.object({
  usage: z.object({ prompt_tokens: z.number().int().optional(), completion_tokens: z.number().int().optional() }),
});

/** Tokens as the server reports them; the cost of a local run is zero, and reported (R10). */
function usageOf(body: unknown): AiUsage {
  const parsed = usageSchema.safeParse(body);
  const u = parsed.success ? parsed.data.usage : {};
  return {
    inputTokens: u.prompt_tokens ?? null,
    outputTokens: u.completion_tokens ?? null,
    costMicroUsd: 0n,
    costSource: "provider",
  };
}

/** The content without one surrounding ```json … ``` fence. */
function unfenced(content: string): string {
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/i.exec(content);
  return fenced?.[1] ?? content;
}

const parseJson = (text: string): { ok: true; value: unknown } | { ok: false } => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
};

/** A 2xx chat completions body as the run's result (R12): envelope, refusal, cut short or empty, then the JSON. */
function readAnswer<T>(text: string, req: AiRequest<T>, model: string): AiRunResult<T> {
  const body = parseJson(text);
  const chat = body.ok ? chatSchema.safeParse(body.value) : null;
  if (!body.ok || !chat?.success) return aiFailure("PROVIDER_ERROR", { phrase: LABEL, model });
  const usage = usageOf(body.value);
  const fail = { phrase: LABEL, usage, model };
  const [choice] = chat.data.choices;
  const content = (choice?.message.content ?? "").trim();
  if (choice?.message.refusal) return aiFailure("REFUSED", fail);
  if (choice?.finish_reason === "length" || content === "") return aiFailure("NO_STRUCTURED_OUTPUT", fail);
  const json = parseJson(unfenced(content).trim());
  const value = json.ok ? req.schema.safeParse(json.value) : null;
  return value?.success ? { ok: true, value: value.data, usage, model } : aiFailure("INVALID_OUTPUT", fail);
}

/** The ids `/models` listed that look like model ids: strings of 1–200 characters, unique, sorted, at most 500. */
function saneIds(body: unknown): string[] | null {
  const parsed = z.object({ data: z.array(z.unknown()) }).safeParse(body);
  if (!parsed.success) return null;
  const ids = new Set<string>();
  for (const m of parsed.data.data) {
    const id = typeof m === "object" && m !== null ? (m as { id?: unknown }).id : undefined;
    if (typeof id === "string" && id.length >= 1 && id.length <= MODEL_ID_MAX) ids.add(id);
    if (ids.size >= MODELS_MAX) break;
  }
  return [...ids].sort();
}

const state = (s: ProviderStatus["state"], detail: string, problems: string[] = []): ProviderStatus => ({
  state: s,
  version: null,
  detail,
  problems,
});

/** "Check again" (R15): `GET {address}/models`; remembers the listed models on success. */
async function probe(
  fetch: typeof globalThis.fetch,
  address: string,
  key: string | null,
  found: (ids: string[]) => void,
): Promise<ProviderStatus> {
  const reply = await request(fetch, `${address}/models`, { method: "GET", key, timeoutMs: STATUS_TIMEOUT_MS });
  if (reply.kind === "failed" && reply.code === "SERVER_NOT_RUNNING")
    return state("serverNotRunning", NOT_RUNNING_DETAIL);
  if (reply.kind === "http" && (reply.status === 401 || reply.status === 403)) {
    return state("keyInvalid", "Ollama or LM Studio didn't accept the key");
  }
  const body = reply.kind === "answer" ? parseJson(reply.text) : null;
  const ids = body?.ok ? saneIds(body.value) : null;
  if (ids === null) return state("connected", "Running", [NO_LIST]);
  found(ids);
  return state("connected", "Running");
}

/** A text request's body (R3): the prompt as the last text part, a strict JSON schema, no streaming. */
function chatBody<T>(req: AiRequest<T>, model: string) {
  const schema = withoutDialect(toStrictJsonSchema(req.schema));
  return {
    model,
    messages: [{ role: "user", content: [{ type: "text", text: req.prompt }] }],
    response_format: { type: "json_schema", json_schema: { name: req.schemaName, strict: true, schema } },
    temperature: 0,
    stream: false,
  };
}

/** Ollama or LM Studio on this computer. Under tests it refuses to exist unless a fake `fetch` is injected. */
export function createLocalModelProvider(opts: { secrets: SecretStore; fetch?: typeof fetch }): LocalModelProvider {
  const fetch = apiFetch(opts.fetch, "local");
  const key = () => opts.secrets.get(aiKeyAccount("local"));
  let held: LocalModelSettings = { ...UNCONFIGURED };
  let models: string[] | null = null;
  const withModelProblem = (s: ProviderStatus): ProviderStatus =>
    s.state === "connected" && held.textModel === null ? { ...s, problems: [...s.problems, CHOOSE_MODEL] } : s;
  return {
    get descriptor(): ProviderDescriptor {
      const capabilities = {
        pdf: false,
        pdfText: true,
        image: held.photoModel !== null,
        structuredJson: true,
        reportsUsage: true,
        reportsCost: true,
      };
      return { ...BASE, capabilities, models, defaultModel: held.textModel };
    },
    configure(s) {
      if (s.address !== held.address) models = null;
      held = { ...s };
    },
    async status(o: StatusOptions = {}): Promise<ProviderStatus> {
      if (!o.probe) return withModelProblem(state("connected", "Not checked yet"));
      const address = parseLocalAddress(held.address);
      if (!address.ok) return state("serverNotRunning", address.message);
      const found = (ids: string[]) => {
        models = ids;
      };
      return withModelProblem(await probe(fetch, address.address, await key(), found));
    },
    async run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> {
      const model = held.textModel;
      if (req.file !== null) return aiFailure("UNSUPPORTED_INPUT", { phrase: LABEL, model });
      const address = parseLocalAddress(held.address);
      if (!address.ok) return aiFailure("UNSUPPORTED_INPUT", { message: address.message, model });
      if (model === null) return aiFailure("UNSUPPORTED_INPUT", { message: NO_TEXT_MODEL });
      const reply = await request(fetch, `${address.address}/chat/completions`, {
        method: "POST",
        body: chatBody(req, model),
        key: await key(),
        timeoutMs: req.timeoutMs ?? RUN_TIMEOUT_MS,
      });
      if (reply.kind === "failed") return aiFailure(reply.code, { phrase: LABEL, model });
      if (reply.kind === "http") return fromHttpStatus(reply.status, model);
      return readAnswer(reply.text, req, model);
    },
  };
}
