import type { AiErrorCode, AiProviderListing, AiTestRun } from "../../../api/types";
import { formatDate, todayIso } from "../../../format/date";

/**
 * The plain words for each code: books-core's `aiErrorMessage` text, copied (books-ui never imports books-core). The
 * `Record` and the contract's `AiErrorCode` check make a new code a type error here.
 */
const AI_ERROR_TEXT: Record<AiErrorCode, string> = {
  DISABLED: "This AI provider is turned off. Turn it on in Settings → AI providers.",
  NO_PROVIDER: "No AI provider is chosen for this. Choose one in Settings → AI providers.",
  UNSUPPORTED_INPUT: "This AI provider can't read this kind of file.",
  NOT_INSTALLED: "This AI provider isn't installed on this computer.",
  NOT_SIGNED_IN: "This AI provider isn't signed in.",
  KEY_MISSING: "This AI provider needs an API key. Add one in Settings → AI providers.",
  AUTH_FAILED: "The AI provider didn't accept the sign-in or key.",
  RATE_LIMITED: "The AI provider is busy or over its limit. Try again in a few minutes.",
  TIMEOUT: "The AI provider took too long to answer.",
  REFUSED: "The AI provider declined to read this file.",
  NO_STRUCTURED_OUTPUT: "The AI provider didn't return an answer in the expected format.",
  INVALID_OUTPUT: "The AI provider's answer didn't match the expected format.",
  PROVIDER_ERROR: "The AI provider failed to answer.",
};

/** The code's plain reason as a phrase in brackets: its first sentence, lower-cased first letter, no full stop. */
export function aiErrorReason(code: AiErrorCode): string {
  const sentence = (AI_ERROR_TEXT[code].split(". ")[0] ?? "").replace(/\.$/, "");
  return sentence.charAt(0).toLowerCase() + sentence.slice(1);
}

/**
 * " · last run failed (<plain reason>) on <local day>" when the provider's latest run failed, else "" (P5-16: a
 * "Connected" sign-in check doesn't prove a run works). The day is this computer's, not UTC's.
 */
export function lastRunNote(p: AiProviderListing): string {
  const run = p.lastRun;
  if (!run || run.ok) return "";
  const reason = AI_ERROR_TEXT[run.errorCode ?? "PROVIDER_ERROR"].replace(/\.$/, "");
  return ` · last run failed (${reason}) on ${formatDate(todayIso(new Date(run.at)), "long")}`;
}

/** "Test a run"'s outcome in words. */
export const testRunText = (r: AiTestRun): string => (r.ok ? "Test run worked." : `Test run failed: ${r.message}`);
