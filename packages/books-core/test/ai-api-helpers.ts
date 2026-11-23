import { fixture } from "./ai-cli-helpers.ts";

/** One request the SDK made, as the fake `fetch` saw it. */
export interface SeenRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

export type Replay = { status?: number; fixture: string };

/**
 * A `fetch` that never reaches the network: it answers each request with a hand-written fixture (by URL) and
 * records what was sent. Error replies say `x-should-retry: false`, so the SDK doesn't wait to retry them.
 */
export function replayFetch(route: (url: string) => Replay) {
  const requests: SeenRequest[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = typeof init?.body === "string" ? init.body : "";
    requests.push({ url, method: init?.method ?? "GET", headers, body });
    const reply = route(url);
    const status = reply.status ?? 200;
    return new Response(await fixture(reply.fixture), {
      status,
      headers: { "content-type": "application/json", "request-id": "req_test", "x-should-retry": "false" },
    });
  };
  return { fetch, requests };
}

/** Everything a request carries except the one header that may hold the key. */
export function allButHeader(r: SeenRequest, header: string): string {
  const others = Object.entries(r.headers).filter(([name]) => name !== header);
  return JSON.stringify([r.url, others, r.body]);
}
