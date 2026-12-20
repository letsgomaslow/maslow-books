// A local stand-in for Mercury's banking API (tests and e2e): never the real api.mercury.com.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface MockRequest {
  method: string;
  /** Path below `/api/v1`, e.g. `/organization`. */
  path: string;
  query: URLSearchParams;
  authorization: string | undefined;
}

export interface MockReply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** A fixed JSON body (200), or a function of the request returning a reply (to vary per call). */
export type MockRoute = ((req: MockRequest) => MockReply) | Record<string, unknown> | unknown[];

/** A route answering `status` with an optional JSON body. */
export const answer =
  (status: number, body?: unknown): ((req: MockRequest) => MockReply) =>
  () => ({ status, body });

export interface MercuryMock {
  /** `http://127.0.0.1:<port>/api/v1`, an allowed client base URL. */
  baseUrl: string;
  requests: MockRequest[];
  /** Answer `METHOD /path` (query ignored): an exact path, or one with `:name` segments matching any value. */
  on(method: string, path: string, route: MockRoute): void;
  /** Forget routes and recorded requests. */
  reset(): void;
  close(): Promise<void>;
}

const PREFIX = "/api/v1";

function send(res: ServerResponse, reply: MockReply): void {
  const body = reply.body === undefined ? "" : JSON.stringify(reply.body);
  res.writeHead(reply.status ?? 200, { "content-type": "application/json", ...reply.headers });
  res.end(body);
}

function toRequest(req: IncomingMessage): MockRequest {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) : url.pathname;
  return { method: req.method ?? "GET", path, query: url.searchParams, authorization: req.headers.authorization };
}

/** A route registered with `:name` segments (e.g. `/account/:id/transaction/:txn`) that matches the request. */
function patternRoute(routes: Map<string, MockRoute>, req: MockRequest): MockRoute | undefined {
  const parts = req.path.split("/");
  for (const [key, route] of routes) {
    const [method, path = ""] = key.split(" ");
    const pattern = path.split("/");
    if (method !== req.method || !path.includes(":") || pattern.length !== parts.length) continue;
    if (pattern.every((p, i) => p.startsWith(":") || p === parts[i])) return route;
  }
  return undefined;
}

/** A fake Mercury API on 127.0.0.1 and a random port. Unknown routes answer 404. */
export async function startMercuryMock(): Promise<MercuryMock> {
  const routes = new Map<string, MockRoute>();
  const requests: MockRequest[] = [];
  const server = createServer((req, res) => {
    const request = toRequest(req);
    requests.push(request);
    const route = routes.get(`${request.method} ${request.path}`) ?? patternRoute(routes, request);
    if (route === undefined) return send(res, { status: 404, body: { errors: { message: "Not found" } } });
    send(res, typeof route === "function" ? (route as (r: MockRequest) => MockReply)(request) : { body: route });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}${PREFIX}`,
    requests,
    on: (method, path, route) => {
      routes.set(`${method} ${path}`, route);
    },
    reset: () => {
      routes.clear();
      requests.length = 0;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// A local stand-in for an OpenAI-style server (Ollama, LM Studio) for tests: never a real model server.

export interface OpenAiStyleRequest {
  method: string;
  /** The full path, `/v1/...` included (query dropped). */
  path: string;
  authorization: string | undefined;
  /** The request body as text ("" when none). */
  body: string;
}

export interface OpenAiStyleReply {
  status?: number;
  /** A string is sent as is; anything else as JSON. */
  body?: unknown;
  /** Wait this long before answering. */
  delayMs?: number;
  /** Answer `302` with this `location`. */
  redirectTo?: string;
  /** Write the body in several pieces with no `content-length` (sent chunked). */
  chunked?: boolean;
  /** Drop the connection without answering (the client sees a reset socket). */
  destroy?: boolean;
}

export type OpenAiStyleRoute = OpenAiStyleReply | ((req: OpenAiStyleRequest) => OpenAiStyleReply);

export interface OpenAiStyleMock {
  /** `http://127.0.0.1:<port>/v1`. */
  baseUrl: string;
  requests: OpenAiStyleRequest[];
  /** Answer `METHOD /v1/path` (an exact path; query ignored). Unknown routes answer 404. */
  on(method: string, path: string, reply: OpenAiStyleRoute): void;
  /** Forget routes and recorded requests. */
  reset(): void;
  close(): Promise<void>;
}

const REQUEST_BODY_CAP = 25 * 1024 * 1024;

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= REQUEST_BODY_CAP) chunks.push(chunk);
    });
    req.on("end", () => resolve(size > REQUEST_BODY_CAP ? null : Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendOpenAiStyle(res: ServerResponse, reply: OpenAiStyleReply): void {
  if (res.destroyed) return;
  if (reply.destroy) {
    res.socket?.destroy();
    return;
  }
  if (reply.redirectTo !== undefined) {
    res.writeHead(reply.status ?? 302, { location: reply.redirectTo });
    res.end();
    return;
  }
  const body = reply.body === undefined ? "" : typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
  const status = reply.status ?? 200;
  if (!reply.chunked) {
    res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
    return;
  }
  res.writeHead(status, { "content-type": "application/json" });
  const piece = Math.max(1, Math.ceil(body.length / 4));
  for (let i = 0; i < body.length; i += piece) res.write(body.slice(i, i + piece));
  res.end();
}

/** A fake Ollama / LM Studio (`/v1` chat completions and models) on 127.0.0.1 and a random port. */
export async function startOpenAiStyleMock(): Promise<OpenAiStyleMock> {
  const routes = new Map<string, OpenAiStyleRoute>();
  const requests: OpenAiStyleRequest[] = [];
  const timers = new Set<NodeJS.Timeout>();
  const server = createServer(async (req, res) => {
    const text = await readBody(req).catch(() => null);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const request: OpenAiStyleRequest = {
      method: req.method ?? "GET",
      path: url.pathname,
      authorization: req.headers.authorization,
      body: text ?? "",
    };
    requests.push(request);
    if (text === null) return sendOpenAiStyle(res, { status: 413, body: { error: { message: "Too large" } } });
    const route = routes.get(`${request.method} ${request.path}`);
    if (route === undefined) return sendOpenAiStyle(res, { status: 404, body: { error: { message: "Not found" } } });
    const reply = typeof route === "function" ? route(request) : route;
    if (!reply.delayMs) return sendOpenAiStyle(res, reply);
    const timer = setTimeout(() => {
      timers.delete(timer);
      sendOpenAiStyle(res, reply);
    }, reply.delayMs);
    timers.add(timer);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    on: (method, path, reply) => {
      routes.set(`${method} ${path}`, reply);
    },
    reset: () => {
      routes.clear();
      requests.length = 0;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export interface ChatAnswerOptions {
  finishReason?: string;
  refusal?: string;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

/** An OpenAI-style `chat.completion` body whose one choice says `content`. */
export function chatAnswer(content: string, opts: ChatAnswerOptions = {}) {
  return {
    id: "chatcmpl-mock",
    object: "chat.completion",
    created: 1_766_102_400,
    model: "mock-model",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content, ...(opts.refusal === undefined ? {} : { refusal: opts.refusal }) },
        finish_reason: opts.finishReason ?? "stop",
      },
    ],
    ...(opts.usage === undefined
      ? {}
      : { usage: { ...opts.usage, total_tokens: opts.usage.prompt_tokens + opts.usage.completion_tokens } }),
  };
}

/** An OpenAI-style `/v1/models` body listing `ids`. */
export function modelList(ids: string[]) {
  return { object: "list", data: ids.map((id) => ({ id, object: "model", owned_by: "library" })) };
}

/** An address on 127.0.0.1 where nothing listens (bound, then closed), for "refused connection". */
export async function closedLocalPort(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}/v1`;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
/** Ollama's and LM Studio's own ports: the presets a test must never reach. */
const PRESET_PORTS = new Set(["11434", "1234"]);

/** A `fetch` for the local model under tests, with the addresses it refused. */
export type GuardedFetch = typeof globalThis.fetch & { strays: string[] };

/**
 * A `fetch` that reaches only this computer's test servers (the mock, a closed port). An address off this computer,
 * or on Ollama's or LM Studio's own port, is refused and recorded in `strays`, so a stray probe of a preset never
 * reaches a real model server. The adapter turns any throw into a failed reply, so a refusal alone could pass unseen:
 * assert `strays` is empty after each test.
 */
export function guardedFetch(): GuardedFetch {
  const strays: string[] = [];
  const guarded = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!LOOPBACK_HOSTS.has(url.hostname) || PRESET_PORTS.has(url.port)) {
      strays.push(url.href);
      throw new TypeError(`tests never reach ${url.origin}`);
    }
    return globalThis.fetch(input, init);
  };
  return Object.assign(guarded, { strays });
}
