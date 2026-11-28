import { ApiError } from "../api/client";
import { BANK_CONNECTION_NAME } from "./bankName";
import { formatDate } from "./date";
import { dollars } from "./money";

export type ErrorFix = { label: string; to: string } | { label: string; onClick: () => void };

export interface PlainErrorContext {
  /** Display name of the locked month ("January"). */
  month?: string;
  /**
   * The entry a refused category change was for (spec §5.8: "where an entry is in hand"): a locked month's fix is then
   * "Fix in a later month" for that entry instead of Unlock.
   */
  correctEntryId?: string;
  onReplaceToken?: () => void;
  onRetry?: () => void;
}

export interface PlainError {
  message: string;
  fix: ErrorFix | null;
}

/**
 * Codes the server sends when the saved bank token no longer works: `INVALID_TOKEN` (a `MercuryError` the server
 * passes through as is) and `MERCURY_UNAUTHORIZED` (a `MercuryApiError`: the bank answered 401 to the saved token,
 * which is a revoked or expired token). `EIN_TOKEN_EXPIRED` is not one: it is the short-lived "Fill from Mercury"
 * EIN handle, and its own message already says what to do.
 */
const TOKEN_CODES = new Set(["INVALID_TOKEN", "MERCURY_UNAUTHORIZED"]);

const UUID = /\s*\(?\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b\)?/gi;
const CENTS = /(-?\d+) cents\b/g;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;

function tidyDate(iso: string): string {
  try {
    return formatDate(iso, "long");
  } catch {
    return iso;
  }
}

/** An unknown error's message with amounts as dollars, dates as "Oct 3, 2026" and ids removed. */
function cleanMessage(message: string): string {
  return message
    .replace(UUID, "")
    .replace(CENTS, (_, cents: string) => dollars(BigInt(cents)))
    .replace(ISO_DATE, tidyDate);
}

/**
 * A sync error the server saved (`errorCode` and `message` on the run) in plain words. The run keeps the bank
 * client's own code, `UNAUTHORIZED`, which the API sends as `MERCURY_UNAUTHORIZED`; both mean the saved token no
 * longer works. With no code (an old run) the saved sentence is shown, tidied.
 */
export function plainStoredError(code: string | null, message: string, ctx: PlainErrorContext = {}): PlainError {
  if (!code) return plainError(new Error(message), ctx);
  return plainError(new ApiError(0, code === "UNAUTHORIZED" ? "MERCURY_UNAUTHORIZED" : code, message), ctx);
}

/** A call that got no answer at all: the server stopped or the network is down (the app-wide banner's case, H3). */
export const isUnreachable = (error: unknown): boolean => error instanceof ApiError && error.code === "UNREACHABLE";

/** The owner's words for a failed call, and the one button that fixes it (null when none applies). */
export function plainError(error: unknown, ctx: PlainErrorContext = {}): PlainError {
  if (!(error instanceof ApiError)) {
    return { message: error instanceof Error ? cleanMessage(error.message) : "Something went wrong.", fix: null };
  }
  if (TOKEN_CODES.has(error.code)) {
    return {
      message: `${BANK_CONNECTION_NAME} stopped accepting the saved token.`,
      fix: ctx.onReplaceToken ? { label: "Replace token", onClick: ctx.onReplaceToken } : null,
    };
  }
  if (error.code === "CLOSED_PERIOD") {
    // The server's CLOSED_PERIOD carries no month, so the caller supplies it; without one the wording stays generic.
    const month = ctx.month;
    const entryId = ctx.correctEntryId;
    return {
      message: `${month ?? "That month"} is locked, so this can't change it.`,
      fix: entryId
        ? { label: "Fix in a later month", to: `/cleanup-tasks?correct=${encodeURIComponent(entryId)}` }
        : { label: month ? `Unlock ${month}` : "Unlock a month", to: "/month-end/lock" },
    };
  }
  if (error.code === "UNDO_LOCKED") {
    // The server's words say "closed": part of the import is on or before the lock date.
    return {
      message: "Part of this import is in a locked month, so it can't be undone.",
      fix: { label: "Unlock a month", to: "/month-end/lock" },
    };
  }
  if (error.code === "UNREACHABLE") {
    return {
      message: "Can't reach Maslow Books. It may have stopped.",
      fix: ctx.onRetry ? { label: "Try again", onClick: ctx.onRetry } : null,
    };
  }
  return { message: cleanMessage(error.message), fix: null };
}
