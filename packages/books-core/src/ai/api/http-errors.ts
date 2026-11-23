// What an API provider's SDK threw, as an AI error code. The SDK's own message is never passed on: it may echo the
// request or the provider's error body.
import { readFile } from "node:fs/promises";
import { workFileName } from "../cli/run-cli.ts";
import { type AiErrorCode, aiFailure, type ProviderId } from "../types.ts";

/** An error class, only used with `instanceof`. */
type ErrorClass = abstract new (...args: never[]) => Error;

/** The error classes both SDKs export (each from its own package). */
export interface SdkErrorClasses {
  /** The SDK's root error (`AnthropicError`, `OpenAIError`). Anthropic's parse helper wraps its failures in it. */
  root: ErrorClass;
  /**
   * What the SDK's structured-output parse throws unwrapped (OpenAI's `responses.parse`: `SyntaxError` for JSON that
   * doesn't parse, `ZodError` for JSON of the wrong shape). These are the answer's fault: `INVALID_OUTPUT`.
   */
  parseErrors: ErrorClass[];
  APIError: ErrorClass;
  AuthenticationError: ErrorClass;
  RateLimitError: ErrorClass;
  APIConnectionTimeoutError: ErrorClass;
}

export function sdkErrorCode(e: unknown, sdk: SdkErrorClasses): AiErrorCode {
  if (e instanceof sdk.AuthenticationError) return "AUTH_FAILED";
  if (e instanceof sdk.RateLimitError) return "RATE_LIMITED";
  if (e instanceof sdk.APIConnectionTimeoutError) return "TIMEOUT";
  if (e instanceof sdk.APIError) return "PROVIDER_ERROR";
  if (sdk.parseErrors.some((c) => e instanceof c)) return "INVALID_OUTPUT";
  // Not an HTTP error: the SDK couldn't parse the answer it got into the schema (Anthropic wraps it).
  if (e instanceof sdk.root) return "INVALID_OUTPUT";
  return "PROVIDER_ERROR";
}

/** A thrown SDK error as a failed run, with a fixed message. */
export function sdkFailure(e: unknown, sdk: SdkErrorClasses, phrase: string, model: string | null) {
  return aiFailure(sdkErrorCode(e, sdk), { phrase, model });
}

/** The file as base64, with the media type and the fixed name the request uses (never the owner's file name). */
export async function encodedFile(file: { path: string; mediaType: string }) {
  const data = (await readFile(file.path)).toString("base64");
  const mediaType = file.mediaType.toLowerCase();
  return { data, mediaType, name: workFileName(mediaType), isPdf: mediaType === "application/pdf" };
}

/** The real `fetch` unless one is injected; tests must inject theirs (no real API is ever called). */
export function apiFetch(fetch: typeof globalThis.fetch | undefined, providerId: ProviderId): typeof globalThis.fetch {
  if (!fetch && process.env.VITEST) throw new Error(`The ${providerId} API never runs under tests: inject a fetch`);
  return fetch ?? globalThis.fetch;
}
