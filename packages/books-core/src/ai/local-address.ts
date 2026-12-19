// The address of a model server on this computer (Ollama, LM Studio). Only loopback names pass, so a file sent to a
// local model never leaves this computer (ruling R2). Checked when saved and again before every request.

export const LOCAL_PRESETS = {
  ollama: "http://localhost:11434/v1",
  lmStudio: "http://localhost:1234/v1",
} as const;

export type LocalPreset = keyof typeof LOCAL_PRESETS;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const NOT_LOCAL = "Use an address on this computer: localhost, 127.0.0.1 or [::1].";

export type LocalAddressResult = { ok: true; address: string } | { ok: false; message: string };

/**
 * Accepts `http:` or `https:` on `localhost`, `127.0.0.1` or `[::1]` (as `URL.hostname` gives them), any port, no
 * userinfo, query or fragment. A trailing `/` is dropped and an empty path becomes `/v1`. The address is rebuilt from
 * its parts, never from `url.href`, so an empty `?` or `#` is dropped too.
 */
export function parseLocalAddress(text: string): LocalAddressResult {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return { ok: false, message: NOT_LOCAL };
  }
  const plain = url.username === "" && url.password === "" && url.search === "" && url.hash === "";
  const web = url.protocol === "http:" || url.protocol === "https:";
  if (!web || !plain || !LOOPBACK.has(url.hostname)) return { ok: false, message: NOT_LOCAL };
  const trimmed = url.pathname.replace(/\/+$/, "");
  const path = trimmed === "" ? "/v1" : trimmed;
  return { ok: true, address: `${url.protocol}//${url.host}${path}` };
}
