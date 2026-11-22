import type { RequestHandler } from "express";
import { sendJson } from "./json.ts";

/**
 * DNS-rebinding defence. The API is unauthenticated and listens on loopback only, but a web page on another
 * origin can make a browser reach it by rebinding its own hostname to 127.0.0.1. Such a request still carries
 * the attacker's hostname in `Host` (and, for cross-origin calls, in `Origin`), so any hostname that is not
 * loopback is refused, for the API and the static client alike. Ports are checked too, so another local app's
 * pages cannot call in: only the server's own port and the Vite dev server's (which proxies `/api` with
 * `Host: localhost:5173`) are allowed. A missing port means the scheme's default (80).
 */
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** The Vite dev client (`vite.config.ts`, strictPort). */
const VITE_DEV_PORT = "5173";

interface Authority {
  hostname: string;
  port: string;
}

function parse(url: string): Authority | undefined {
  try {
    const u = new URL(url);
    return { hostname: u.hostname, port: u.port || (u.protocol === "https:" ? "443" : "80") };
  } catch {
    return undefined;
  }
}

const allowed = (a: Authority | undefined, ownPort: string): boolean =>
  a !== undefined && LOOPBACK_HOSTNAMES.has(a.hostname) && (a.port === ownPort || a.port === VITE_DEV_PORT);

export const loopbackOnly: RequestHandler = (req, res, next) => {
  const ownPort = String(req.socket.localPort ?? "");
  if (!allowed(parse(`http://${req.headers.host ?? ""}`), ownPort)) {
    return sendJson(res, { error: { code: "FORBIDDEN_HOST", message: "Host not allowed" } }, 403);
  }
  const origin = req.headers.origin;
  if (origin !== undefined && !allowed(parse(origin), ownPort)) {
    return sendJson(res, { error: { code: "FORBIDDEN_ORIGIN", message: "Origin not allowed" } }, 403);
  }
  next();
};
