import type { RequestHandler } from "express";
import { sendJson } from "./json.ts";

/**
 * DNS-rebinding defence. The API is unauthenticated and listens on loopback only, but a web page on another
 * origin can make a browser reach it by rebinding its own hostname to 127.0.0.1. Such a request still carries
 * the attacker's hostname in `Host` (and, for cross-origin calls, in `Origin`), so any hostname that is not
 * loopback is refused, for the API and the static client alike. Ports are not checked: the Vite dev proxy
 * forwards `Host: localhost:5173`.
 */
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostnameOf(authority: string): string | undefined {
  try {
    return new URL(`http://${authority}`).hostname;
  } catch {
    return undefined;
  }
}

function originHostname(origin: string): string | undefined {
  try {
    return new URL(origin).hostname;
  } catch {
    return undefined;
  }
}

const isLoopback = (hostname: string | undefined): boolean =>
  hostname !== undefined && LOOPBACK_HOSTNAMES.has(hostname);

export const loopbackOnly: RequestHandler = (req, res, next) => {
  if (!isLoopback(hostnameOf(req.headers.host ?? ""))) {
    return sendJson(res, { error: { code: "FORBIDDEN_HOST", message: "Host not allowed" } }, 403);
  }
  const origin = req.headers.origin;
  if (origin !== undefined && !isLoopback(originHostname(origin))) {
    return sendJson(res, { error: { code: "FORBIDDEN_ORIGIN", message: "Origin not allowed" } }, 403);
  }
  next();
};
