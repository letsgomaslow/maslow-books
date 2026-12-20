// The OpenAI Responses API with the owner's key. The key is read from the secret store on every call, used only to
// build that call's client, and never kept, logged or put in a message.
import OpenAI, { APIConnectionTimeoutError, APIError, AuthenticationError, OpenAIError, RateLimitError } from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import { aiKeyAccount, type SecretStore } from "../../secret-store/store.ts";
import {
  type AiProvider,
  type AiRequest,
  type AiRunResult,
  type AiUsage,
  aiFailure,
  type ProviderDescriptor,
  type ProviderStatus,
  type StatusOptions,
} from "../types.ts";
import { apiFetch, encodedFile, type SdkErrorClasses, sdkFailure } from "./http-errors.ts";

/** `responses.parse` throws its JSON and zod failures unwrapped, so they are listed as the answer's fault. */
const SDK: SdkErrorClasses = {
  root: OpenAIError,
  parseErrors: [SyntaxError, z.ZodError],
  APIError,
  AuthenticationError,
  RateLimitError,
  APIConnectionTimeoutError,
};
const LABEL = "OpenAI API";
/** The model the OpenAI PDF guide's examples used on 2026-11-22 (see `prices.ts`). */
const DEFAULT_MODEL = "gpt-6.2-astra";
/**
 * Pinned host, no organization or project header, quiet logs (final review B I1): explicit options beat
 * `OPENAI_BASE_URL`, `OPENAI_ORG_ID`, `OPENAI_PROJECT_ID` and `OPENAI_LOG` from the owner's shell.
 */
const PINNED = { baseURL: "https://api.openai.com/v1", organization: null, project: null, logLevel: "off" } as const;
const RUN_TIMEOUT_MS = 120_000;
const STATUS_TIMEOUT_MS = 15_000;

const DESCRIPTOR: ProviderDescriptor = {
  id: "openai",
  kind: "api",
  label: "OpenAI API (your key)",
  vendor: "OpenAI",
  dataNote: "Files are sent to OpenAI",
  signInHint: "Create a key at platform.openai.com → API keys, then paste it here",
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

/** Text models the Responses API can run with a file (not audio, realtime, image, embedding or search models). */
const isResponsesModel = (id: string): boolean =>
  /^(gpt-|o\d)/.test(id) && !/(audio|realtime|tts|transcribe|image|embedding|search|moderation)/.test(id);

type FileItem =
  | { type: "input_file"; filename: string; file_data: string }
  | { type: "input_image"; image_url: string; detail: "auto" };

async function fileItem(file: { path: string; mediaType: string }): Promise<FileItem> {
  const f = await encodedFile(file);
  const url = `data:${f.mediaType};base64,${f.data}`;
  return f.isPdf
    ? { type: "input_file", filename: f.name, file_data: url }
    : { type: "input_image", image_url: url, detail: "auto" };
}

/** Read leniently: a renamed or missing usage field gives null, never a crash. */
const usageSchema = z.object({
  usage: z.object({ input_tokens: z.number().int().optional(), output_tokens: z.number().int().optional() }),
});

function usageOf(response: unknown): AiUsage {
  const parsed = usageSchema.safeParse(response);
  const u = parsed.success ? parsed.data.usage : {};
  return {
    inputTokens: u.input_tokens ?? null,
    outputTokens: u.output_tokens ?? null,
    costMicroUsd: null,
    costSource: null,
  };
}

type Answer = {
  model: string;
  status?: string | null;
  output: { type: string; content?: { type: string }[] }[];
  output_parsed: unknown;
};

const refused = (r: Answer): boolean =>
  r.output.some((item) => item.type === "message" && (item.content ?? []).some((part) => part.type === "refusal"));

function fromAnswer<T>(response: Answer, req: AiRequest<T>): AiRunResult<T> {
  const usage = usageOf(response);
  const fail = { phrase: LABEL, usage, model: response.model };
  if (response.status === "incomplete") return aiFailure("NO_STRUCTURED_OUTPUT", fail);
  if (refused(response)) return aiFailure("REFUSED", fail);
  if (response.output_parsed === null || response.output_parsed === undefined) {
    return aiFailure("NO_STRUCTURED_OUTPUT", fail);
  }
  const value = req.schema.safeParse(response.output_parsed);
  return value.success
    ? { ok: true, value: value.data, usage, model: response.model }
    : aiFailure("INVALID_OUTPUT", fail);
}

async function runOnce<T>(client: OpenAI, req: AiRequest<T>, model: string): Promise<AiRunResult<T>> {
  const item = req.file ? await fileItem(req.file) : null;
  const response = await client.responses.parse({
    model,
    input: [{ role: "user", content: [...(item ? [item] : []), { type: "input_text", text: req.prompt }] }],
    text: { format: zodTextFormat(req.schema, req.schemaName) },
  });
  return fromAnswer(response, req);
}

/** Lists the models (the key check); remembers the Responses-capable ids for the model picker. */
async function checkKey(client: OpenAI, found: (ids: string[]) => void): Promise<ProviderStatus> {
  try {
    const ids: string[] = [];
    for await (const m of client.models.list()) ids.push(m.id);
    found(ids.filter(isResponsesModel).sort());
    return { state: "connected", version: null, detail: "OpenAI accepted the key", problems: [] };
  } catch (e) {
    if (e instanceof AuthenticationError) {
      return { state: "keyInvalid", version: null, detail: "OpenAI rejected the key", problems: [] };
    }
    const problems = ["Couldn't check the key with OpenAI right now. Try again later."];
    return { state: "connected", version: null, detail: "Key saved", problems };
  }
}

/** The OpenAI API. Under tests it refuses to exist unless a fake `fetch` is injected. */
export function createOpenAiProvider(opts: { secrets: SecretStore; fetch?: typeof fetch }): AiProvider {
  const fetch = apiFetch(opts.fetch, "openai");
  const key = () => opts.secrets.get(aiKeyAccount("openai"));
  let models: string[] | null = null;
  return {
    get descriptor(): ProviderDescriptor {
      return { ...DESCRIPTOR, models };
    },
    async status(o: StatusOptions = {}): Promise<ProviderStatus> {
      const apiKey = await key();
      if (apiKey === null) return { state: "keyMissing", version: null, detail: DESCRIPTOR.signInHint, problems: [] };
      if (!o.probe) return { state: "connected", version: null, detail: "Key saved; not checked yet", problems: [] };
      const client = new OpenAI({ ...PINNED, apiKey, fetch, maxRetries: 0, timeout: STATUS_TIMEOUT_MS });
      return checkKey(client, (ids) => {
        models = ids;
      });
    },
    async run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> {
      const model = req.model ?? DEFAULT_MODEL;
      const apiKey = await key();
      if (apiKey === null) return aiFailure("KEY_MISSING", { phrase: LABEL, model });
      const client = new OpenAI({ ...PINNED, apiKey, fetch, maxRetries: 2, timeout: req.timeoutMs ?? RUN_TIMEOUT_MS });
      try {
        return await runOnce(client, req, model);
      } catch (e) {
        return sdkFailure(e, SDK, LABEL, model);
      }
    },
  };
}
