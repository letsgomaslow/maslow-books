import { ApiError } from "@maslow/books-local/server/errors.ts";
import type { RequestHandler } from "express";
import { signInRequired } from "./identity.ts";

const READS = new Set(["GET", "HEAD"]);

/** `https://…`, or `http://localhost:<port>` for development, with no path: exactly what a browser sends as `Origin`. */
function isOrigin(value: string): boolean {
  if (!URL.canParse(value) || new URL(value).origin !== value) return false;
  return value.startsWith("https://") || /^http:\/\/localhost:\d+$/.test(value);
}

/**
 * What `loopbackOnly` is to the local app: first in line, before any identity code and before any body is read. The
 * token must come in the `Authorization` header, which another site's page can't add; a cookie, which a browser adds by
 * itself, is dropped so that nothing later can accept it. A write must also come from one of our own pages, and so must
 * a read that says where it comes from.
 */
export function hostedGuard(origins: string[]): RequestHandler {
  if (origins.length === 0) throw new Error("The hosted app needs at least one allowed origin");
  const bad = origins.filter((o) => !isOrigin(o));
  if (bad.length > 0) {
    throw new Error(`${bad.length} of the allowed origins are neither https://<host> nor http://localhost:<port>`);
  }
  const allowed = new Set(origins);
  return (req, _res, next) => {
    delete req.headers.cookie;
    if (!/^Bearer \S+$/.test(req.headers.authorization ?? "")) throw signInRequired();
    const { origin } = req.headers;
    const ours = origin === undefined ? READS.has(req.method) : allowed.has(origin);
    if (!ours) throw new ApiError(403, "FORBIDDEN_ORIGIN", "Origin not allowed");
    next();
  };
}
