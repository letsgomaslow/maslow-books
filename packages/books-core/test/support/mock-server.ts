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
