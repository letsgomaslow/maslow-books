// The Anthropic API with the owner's key. The key is read from the secret store on every call, used only to build
// that call's client, and never kept, logged or put in a message.
import Anthropic, {
  AnthropicError,
  APIConnectionTimeoutError,
  APIError,
  AuthenticationError,
  RateLimitError,
} from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { aiKeyAccount, type SecretStore } from "../../secret-store/store.ts";
import { estimateCostMicroUsd } from "../prices.ts";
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

const SDK: SdkErrorClasses = {
  root: AnthropicError,
  parseErrors: [],
  APIError,
  AuthenticationError,
  RateLimitError,
  APIConnectionTimeoutError,
};
const LABEL = "Anthropic API";
const DEFAULT_MODEL = "claude-opus-5-5";
/** Server-side refusal fallback: a declined request is retried on Anthropic's default fallback model. */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/**
 * Pinned host and quiet logs (final review B I1): an explicit option beats `ANTHROPIC_BASE_URL` (a gateway in the
 * owner's shell would get the key and the file) and `ANTHROPIC_LOG` (debug logs request bodies).
 */
const PINNED = { baseURL: "https://api.anthropic.com", logLevel: "off" } as const;
const RUN_TIMEOUT_MS = 120_000;
const STATUS_TIMEOUT_MS = 15_000;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];
const isImageType = (t: string): t is ImageType => (IMAGE_TYPES as readonly string[]).includes(t);

const DESCRIPTOR: ProviderDescriptor = {
  id: "anthropic",
  kind: "api",
  label: "Anthropic API (your key)",
  vendor: "Anthropic",
  dataNote: "Files are sent to Anthropic",
  signInHint: "Create a key at console.anthropic.com → API keys, then paste it here",
  capabilities: { pdf: true, pdfText: false, image: true, structuredJson: true, reportsUsage: true, reportsCost: true },
  models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  defaultModel: DEFAULT_MODEL,
  personalUseOnly: false,
};

type FileBlock =
  | { type: "document"; source: { type: "base64"; media_type: "application/pdf"; data: string } }
  | { type: "image"; source: { type: "base64"; media_type: ImageType; data: string } };

/** The file as a `document` (PDF) or `image` block; null for any other type. */
async function fileBlock(file: { path: string; mediaType: string }): Promise<FileBlock | null> {
  const f = await encodedFile(file);
  if (f.isPdf) return { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data } };
  return isImageType(f.mediaType)
    ? { type: "image", source: { type: "base64", media_type: f.mediaType, data: f.data } }
    : null;
}

type Answer = {
  model: string;
  stop_reason: string | null;
  usage: { input_tokens: number; output_tokens: number };
  parsed_output: unknown;
};

/** Usage from the response, and the cost estimated from the dated price table. */
function usageOf(message: Answer): AiUsage {
  const tokens = { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens };
  const cost = estimateCostMicroUsd("anthropic", message.model, { ...tokens, costMicroUsd: null, costSource: null });
  return { ...tokens, costMicroUsd: cost, costSource: cost === null ? null : "estimate" };
}

function fromAnswer<T>(message: Answer, req: AiRequest<T>): AiRunResult<T> {
  const usage = usageOf(message);
  const fail = { phrase: LABEL, usage, model: message.model };
  if (message.stop_reason === "refusal") return aiFailure("REFUSED", fail);
  if (message.parsed_output === null || message.parsed_output === undefined) {
    return aiFailure("NO_STRUCTURED_OUTPUT", fail);
  }
  const value = req.schema.safeParse(message.parsed_output);
  return value.success
    ? { ok: true, value: value.data, usage, model: message.model }
    : aiFailure("INVALID_OUTPUT", fail);
}

async function runOnce<T>(client: Anthropic, req: AiRequest<T>, model: string): Promise<AiRunResult<T>> {
  const block = req.file ? await fileBlock(req.file) : null;
  if (req.file && !block) return aiFailure("UNSUPPORTED_INPUT", { phrase: LABEL, model });
  const message = await client.beta.messages.parse({
    model,
    max_tokens: 16000,
    messages: [{ role: "user", content: [...(block ? [block] : []), { type: "text", text: req.prompt }] }],
    output_config: { format: betaZodOutputFormat(req.schema) },
    betas: [FALLBACK_BETA],
    fallbacks: "default",
  });
  return fromAnswer(message, req);
}

async function checkKey(client: Anthropic): Promise<ProviderStatus> {
  try {
    await client.models.retrieve(DEFAULT_MODEL);
    return { state: "connected", version: null, detail: "Anthropic accepted the key", problems: [] };
  } catch (e) {
    if (e instanceof AuthenticationError) {
      return { state: "keyInvalid", version: null, detail: "Anthropic rejected the key", problems: [] };
    }
    const problems = ["Couldn't check the key with Anthropic right now. Try again later."];
    return { state: "connected", version: null, detail: "Key saved", problems };
  }
}

/** The Anthropic API. Under tests it refuses to exist unless a fake `fetch` is injected. */
export function createAnthropicProvider(opts: { secrets: SecretStore; fetch?: typeof fetch }): AiProvider {
  const fetch = apiFetch(opts.fetch, "anthropic");
  const key = () => opts.secrets.get(aiKeyAccount("anthropic"));
  return {
    descriptor: DESCRIPTOR,
    async status(o: StatusOptions = {}): Promise<ProviderStatus> {
      const apiKey = await key();
      if (apiKey === null) return { state: "keyMissing", version: null, detail: DESCRIPTOR.signInHint, problems: [] };
      if (!o.probe) return { state: "connected", version: null, detail: "Key saved; not checked yet", problems: [] };
      return checkKey(new Anthropic({ ...PINNED, apiKey, fetch, maxRetries: 0, timeout: STATUS_TIMEOUT_MS }));
    },
    async run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> {
      const model = req.model ?? DEFAULT_MODEL;
      const apiKey = await key();
      if (apiKey === null) return aiFailure("KEY_MISSING", { phrase: LABEL, model });
      const client = new Anthropic({
        ...PINNED,
        apiKey,
        fetch,
        maxRetries: 2,
        timeout: req.timeoutMs ?? RUN_TIMEOUT_MS,
      });
      try {
        return await runOnce(client, req, model);
      } catch (e) {
        return sdkFailure(e, SDK, LABEL, model);
      }
    },
  };
}
