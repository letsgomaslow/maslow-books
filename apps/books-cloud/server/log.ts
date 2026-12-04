import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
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

/**
 * How the stack begins if it still belongs to this name and message. The name in it may be the class's own or the one it
 * inherits (a subclass that sets `name` in its constructor), and Node adds its own errors' code.
 */
function headersOf(e: Error): string[] {
  const names = [e.name, (Object.getPrototypeOf(e) as Error).name];
  const { code } = e as { code?: unknown };
  const starts = names.flatMap((name) => [name, `${name} [${String(code)}]`]);
  const full = starts.map((start) => `${start}: ${e.message}`);
  return e.message === "" ? [...starts, ...full] : full;
}

/** `file:///…`, `/…` or `node:…`, then the line and the column, at the end of a frame. After `async`, a function with no name has no brackets. */
const LOCATION = /^\s+at (?:async |.* \()?((?:file:\/\/|\/|node:).*?)(:\d{1,7}:\d{1,7})\)?$/;

/** Where a frame points, if that is a module of Node's or a file that exists; null for anything else. */
function placeOf(frame: string): string | null {
  const [, file = "", position = ""] = LOCATION.exec(frame) ?? [];
  if (/^node:[a-z_/]+$/.test(file)) return file + position;
  if (file === "") return null;
  try {
    const path = file.startsWith("file:") ? fileURLToPath(file) : file;
    return existsSync(path) ? path + position : null;
  } catch {
    return null; // not a file address after all
  }
}

/**
 * Where the stack's frames point, and no other text of them. A stack holds the message as it was when the stack was made,
 * and a line of that message can look like a frame. So a stack that doesn't begin with the name and the message as they
 * are now gives none, and a frame counts only if its place is real: if the message was cut short since, what is left of
 * the old one may follow.
 */
function framesOf(e: unknown): string[] {
  if (!(e instanceof Error) || typeof e.stack !== "string") return [];
  const { stack } = e;
  const header = headersOf(e).find((h) => stack.startsWith(`${h}\n`));
  if (header === undefined) return [];
  const lines = stack.slice(header.length + 1).split("\n");
  if (!lines.every((l) => /^\s+at /.test(l))) return [];
  return lines.map(placeOf).filter((place) => place !== null);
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
