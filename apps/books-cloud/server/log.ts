import type { LogError } from "@maslow/books-local/server/errors.ts";
import type { Request } from "express";

/** How far down `cause` to look, as causes can form a loop. */
const MAX_DEPTH = 5;
/** A SQLSTATE (`23505`) or a name in capitals (`ECONNRESET`). Any other `code` may be a value. */
const CODE = /^(?:[0-9A-Z]{5}|[A-Z][A-Z0-9_]{0,63})$/;

function codeOf(e: unknown): string | null {
  let current = e;
  for (let depth = 0; depth <= MAX_DEPTH && typeof current === "object" && current !== null; depth++) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string" && CODE.test(code)) return code;
    current = cause;
  }
  return null;
}

/** The stack's frames. A stack starts with the message, so what comes before the message's end is cut, not filtered. */
function framesOf(e: unknown): string[] {
  if (!(e instanceof Error) || typeof e.stack !== "string") return [];
  const at = e.stack.indexOf(e.message);
  if (at < 0) return []; // the message was changed after the stack was made, so there is no telling where it ends
  const lines = e.stack.slice(at + e.message.length).split("\n");
  return lines.filter((l) => /^\s+at /.test(l)).map((l) => l.trim());
}

/** The route as it was declared. `url`, `path` and `baseUrl` hold the ids that were asked for. */
const routeOf = (req: Request | undefined): string | null => {
  const route = req?.route as { path?: unknown } | undefined;
  return typeof route?.path === "string" ? route.path : null;
};

/**
 * Logs an error as one line, and returns the id that the answer and the line share. Never a message, a detail, a query,
 * its parameters, a body or an address: a database's messages quote values, and a service's may hold a token.
 */
export const logFailure: LogError = (e, req) => {
  const requestId = crypto.randomUUID();
  const line = {
    requestId,
    method: req?.method ?? null,
    route: routeOf(req),
    error: e instanceof Error ? e.constructor.name : typeof e,
    code: codeOf(e),
    frames: framesOf(e),
  };
  console.error(`books: ${JSON.stringify(line)}`);
  return requestId;
};
