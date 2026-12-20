// A model served on this computer by Ollama or LM Studio, through their OpenAI-style chat completions endpoint
// (ruling R3: plain `fetch`, not the OpenAI SDK). The address is checked to be on this computer before every request
// (R2), redirects are never followed, every answer is read with a 2 MB cap (R12), and nothing the server says reaches a
// message. The settings are held in memory, set by `configure` (R5); no method takes the database. A PDF is read
// here, on this computer, and sent as its text (R6); a photo goes to the photo model the owner chose (R7).
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { type PdfPage, readPdfText, toLines } from "../../import/pdf/extract.ts";
import { isImageOnly } from "../../import/pdf/image-only.ts";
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
import { apiFetch, encodedFile } from "./http-errors.ts";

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
const NO_MODELS =
  "No models on this computer yet. Download one in Ollama or LM Studio (for example llama3.1), then Check again.";
const NOT_RUNNING_DETAIL = "Not running. Start Ollama or LM Studio, then Check again";
const NOT_ANSWERING_DETAIL = "Not answering. Check that Ollama or LM Studio is running, then Check again";
const NOT_A_MODEL_SERVER_DETAIL =
  "No model server answers at this address. Check the address (it usually ends in /v1), then Check again";
const MISSING_MODEL = "Local model: that model isn't on this computer";

/** A PDF with no text: a local model reads only the text of a PDF (R6). */
export const SCAN_REFUSAL =
  "This PDF is a scan with no text, and a local model can only read PDFs that have text. Choose another provider for this in Settings → AI providers, or type it in.";
/** A PDF over the reader's limits, or one it can't open (R6). */
export const UNREADABLE_PDF = "This PDF can't be read on this computer.";
/** More text than a local model is sent (R6). */
export const TOO_MUCH_TEXT = "This PDF has too much text for a local model.";
/** A photo with no photo model chosen (R7); `inputRefusal` normally says so first. */
export const NO_PHOTO_MODEL = "Choose a model for receipt photos in Settings → AI providers.";
/** The most characters of a PDF's text sent to a local model (R6). */
export const MAX_PDF_TEXT_CHARS = 200_000;
/** What follows the task's own prompt when the file is sent as its text (R6). */
const TEXT_NOTE =
  "The file is not attached. Its text, read from the PDF on this computer, follows page by page; cells on one line are separated by ' | '. Where the instructions say 'attached', they mean this text.";

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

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

/** A request's outcome: the body text of a 2xx answer, a 2xx answer over the cap, an HTTP status, or a failure code. */
type Reply =
  | { kind: "answer"; text: string }
  | { kind: "tooBig" }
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
    return text === null ? { kind: "tooBig" } : { kind: "answer", text };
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

/** What "Check again" makes of an answer that isn't a model list (R15, review fix): never "Running". */
function notAModelServer(reply: Exclude<Reply, { kind: "answer" | "tooBig" }> | null): ProviderStatus {
  if (reply?.kind === "failed" && reply.code === "SERVER_NOT_RUNNING")
    return state("serverNotRunning", NOT_RUNNING_DETAIL);
  if (reply?.kind === "failed" && reply.code === "TIMEOUT") return state("serverNotRunning", NOT_ANSWERING_DETAIL);
  return state("serverNotRunning", NOT_A_MODEL_SERVER_DETAIL);
}

/**
 * "Check again" (R15): `GET {address}/models`; remembers the listed models on success. Only a model list (or one too
 * big to read, or a server error from a server that is there) counts as running: a refused connection, a timeout, a
 * 404, a redirect or an answer that isn't a model list is not running, so a run is refused at once instead of waiting
 * out its own time limit. 5xx stays "Running" with a problem: the server answered, and a run fails fast there too.
 */
async function probe(
  fetch: typeof globalThis.fetch,
  address: string,
  key: string | null,
  timeoutMs: number,
): Promise<{ status: ProviderStatus; ids?: string[] }> {
  const reply = await request(fetch, `${address}/models`, { method: "GET", key, timeoutMs });
  if (reply.kind === "tooBig") return { status: state("connected", "Running", [NO_LIST]) };
  if (reply.kind === "http" && (reply.status === 401 || reply.status === 403)) {
    return { status: state("keyInvalid", "Ollama or LM Studio didn't accept the key") };
  }
  if (reply.kind === "http" && reply.status >= 500) return { status: state("connected", "Running", [NO_LIST]) };
  if (reply.kind !== "answer") return { status: notAModelServer(reply) };
  const body = parseJson(reply.text);
  const ids = body.ok ? saneIds(body.value) : null;
  if (ids === null) return { status: notAModelServer(null) };
  return { status: state("connected", "Running", ids.length === 0 ? [NO_MODELS] : []), ids };
}

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

/**
 * The pages as the text a local model is sent (R6): each page as `Page {n}` and its lines, a line's cells joined by
 * ` | `. A scan (no text) and more than `MAX_PDF_TEXT_CHARS` characters are refused.
 */
export function pagesAsText(pages: readonly PdfPage[]): { ok: true; text: string } | { ok: false; message: string } {
  if (isImageOnly(pages)) return { ok: false, message: SCAN_REFUSAL };
  const text = pages
    .map((p) => [`Page ${p.number}`, ...toLines(p).map((l) => l.cells.map((c) => c.text).join(" | "))].join("\n"))
    .join("\n\n");
  return text.length > MAX_PDF_TEXT_CHARS ? { ok: false, message: TOO_MUCH_TEXT } : { ok: true, text };
}

/** The PDF at `path` read on this computer, as text (R6); a file over the limits or that won't open is refused. */
export async function pdfAsText(path: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  let pages: PdfPage[];
  try {
    pages = (await readPdfText(new Uint8Array(await readFile(path)))).pages;
  } catch {
    // `PdfLimitError` or a file pdf.js can't open: either way, nothing of what it said reaches the message.
    return { ok: false, message: UNREADABLE_PDF };
  }
  return pagesAsText(pages);
}

type Prepared = { ok: true; model: string; content: Part[] } | { ok: false; message?: string; model: string | null };

/**
 * The message parts and the model for a request: text runs and PDFs (as their text) on the text model, photos on the
 * photo model as a data URL (R7). Anything else, or a missing model, is refused here, before anything is sent.
 */
async function prepare<T>(req: AiRequest<T>, held: LocalModelSettings): Promise<Prepared> {
  const prompt: Part = { type: "text", text: req.prompt };
  const { file } = req;
  if (file && IMAGE_TYPES.has(file.mediaType.toLowerCase())) {
    if (held.photoModel === null) return { ok: false, message: NO_PHOTO_MODEL, model: null };
    const { data, mediaType } = await encodedFile(file);
    const image: Part = { type: "image_url", image_url: { url: `data:${mediaType};base64,${data}` } };
    return { ok: true, model: held.photoModel, content: [image, prompt] };
  }
  if (held.textModel === null) return { ok: false, message: NO_TEXT_MODEL, model: null };
  if (file === null) return { ok: true, model: held.textModel, content: [prompt] };
  if (file.mediaType.toLowerCase() !== "application/pdf") return { ok: false, model: held.textModel };
  const pdf = await pdfAsText(file.path);
  if (!pdf.ok) return { ok: false, message: pdf.message, model: held.textModel };
  const text = `${req.prompt}\n\n${TEXT_NOTE}\n\n${pdf.text}`;
  return { ok: true, model: held.textModel, content: [{ type: "text", text }] };
}

/** A request's body (R3): the prompt as the last text part, a strict JSON schema, no streaming. */
function chatBody<T>(req: AiRequest<T>, model: string, content: Part[]) {
  const schema = withoutDialect(toStrictJsonSchema(req.schema));
  return {
    model,
    messages: [{ role: "user", content }],
    response_format: { type: "json_schema", json_schema: { name: req.schemaName, strict: true, schema } },
    temperature: 0,
    stream: false,
  };
}

/** Ollama or LM Studio on this computer. Under tests it refuses to exist unless a fake `fetch` is injected. */
export function createLocalModelProvider(opts: {
  secrets: SecretStore;
  fetch?: typeof fetch;
  /** "Check again"'s time limit; tests shorten it. */
  statusTimeoutMs?: number;
}): LocalModelProvider {
  const fetch = apiFetch(opts.fetch, "local");
  const key = () => opts.secrets.get(aiKeyAccount("local"));
  const statusTimeoutMs = opts.statusTimeoutMs ?? STATUS_TIMEOUT_MS;
  let held: LocalModelSettings = { ...UNCONFIGURED };
  let models: string[] | null = null;
  // "Choose a model below" only when there is one to choose: an empty list already says to download one.
  const withModelProblem = (s: ProviderStatus): ProviderStatus =>
    s.state === "connected" && held.textModel === null && !s.problems.includes(NO_MODELS)
      ? { ...s, problems: [...s.problems, CHOOSE_MODEL] }
      : s;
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
      const checked = await probe(fetch, address.address, await key(), statusTimeoutMs);
      if (checked.ids) models = checked.ids;
      return withModelProblem(checked.status);
    },
    async run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> {
      const address = parseLocalAddress(held.address);
      if (!address.ok) return aiFailure("UNSUPPORTED_INPUT", { message: address.message, model: held.textModel });
      const prepared = await prepare(req, held);
      if (!prepared.ok) {
        return aiFailure("UNSUPPORTED_INPUT", { message: prepared.message, phrase: LABEL, model: prepared.model });
      }
      const { model } = prepared;
      const reply = await request(fetch, `${address.address}/chat/completions`, {
        method: "POST",
        body: chatBody(req, model, prepared.content),
        key: await key(),
        timeoutMs: req.timeoutMs ?? RUN_TIMEOUT_MS,
      });
      if (reply.kind === "tooBig") return aiFailure("PROVIDER_ERROR", { phrase: LABEL, model });
      if (reply.kind === "failed") return aiFailure(reply.code, { phrase: LABEL, model });
      if (reply.kind === "http") return fromHttpStatus(reply.status, model);
      return readAnswer(reply.text, req, model);
    },
  };
}
