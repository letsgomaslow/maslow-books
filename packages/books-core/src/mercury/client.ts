// Read-only client for Mercury's banking API (ported from scripts/mercury-books-export/client.ts, which is unchanged).
// GET is the only method it can send, so nothing here can move money or change anything in Mercury.

/** The real API. The token is only ever sent here or to a localhost mock. */
export const MERCURY_API_BASE = "https://api.mercury.com/api/v1";

export type MercuryQueryValue = string | number | boolean | string[] | undefined;
export type MercuryQuery = Record<string, MercuryQueryValue>;

/**
 * `NOT_FOUND` (404) and `FORBIDDEN` (403) stay distinct: the sync treats only a 404 from Books as "Books ended"
 * and pauses on a 403. `BAD_REQUEST` is any other 4xx; `NETWORK` means no answer at all.
 */
export type MercuryApiErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "BAD_REQUEST"
  | "SERVER"
  | "NETWORK";

/** A failed Mercury call. Its message never holds the token, and holds the response body only when short. */
export class MercuryApiError extends Error {
  /** The HTTP status; null when Mercury could not be reached. */
  readonly status: number | null;
  readonly code: MercuryApiErrorCode;
  readonly path: string;
  constructor(status: number | null, code: MercuryApiErrorCode, path: string, message: string) {
    super(message);
    this.name = "MercuryApiError";
    this.status = status;
    this.code = code;
    this.path = path;
  }
}

export interface MercuryClientOptions {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
  /** Retries of a 429, 5xx or network failure (default 6). */
  maxRetries?: number;
  baseDelayMs?: number;
}

export interface MercuryClient {
  get<T>(path: string, query?: MercuryQuery): Promise<T>;
  /** Banking cursor paging: `limit=1000`, then `start_after=<page.nextPage>` until there is none. */
  getAllCursor<T>(path: string, query: MercuryQuery, itemsKey: string): Promise<T[]>;
  /** Books paging: `pageToken=<nextPageToken>`, other filters resent unchanged. */
  getAllBooks<T>(path: string, query: MercuryQuery, itemsKey: string): Promise<T[]>;
  requestCount(): number;
  /** `text` with this client's token replaced (diagnostics never hold it); a fake client may leave it out. */
  scrub?(text: string): string;
}

const ALLOWED_BASES = [
  /^https:\/\/api\.mercury\.com\/api\/v1\/?$/,
  /^http:\/\/(127\.0\.0\.1|localhost):\d+\/api\/v1\/?$/,
];

export function assertAllowedMercuryBase(baseUrl: string): void {
  if (!ALLOWED_BASES.some((re) => re.test(baseUrl))) {
    throw new Error(`Refusing to send the token to ${baseUrl}: only api.mercury.com or a localhost mock are allowed.`);
  }
}

/** `BOOKS_MERCURY_BASE_URL` (e2e points it at the mock), else the real API. */
export function mercuryBaseUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env.BOOKS_MERCURY_BASE_URL || MERCURY_API_BASE;
}

function buildUrl(baseUrl: string, path: string, query: MercuryQuery): string {
  const url = new URL(baseUrl.replace(/\/$/, "") + path);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    url.searchParams.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  return url.toString();
}

function retryDelayMs(retryAfter: string | null, attempt: number, baseDelayMs: number): number {
  const seconds = retryAfter ? Number(retryAfter) : Number.NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000);
  return Math.min(baseDelayMs * 2 ** attempt, 30_000) + Math.floor(Math.random() * baseDelayMs);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function codeOf(status: number): MercuryApiErrorCode {
  if (status === 401) return "UNAUTHORIZED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 429) return "RATE_LIMITED";
  return status >= 500 ? "SERVER" : "BAD_REQUEST";
}

/** A short body, scrubbed of tokens; a long one (over 200 characters) is left out entirely. */
function bodyNote(body: string, token: string): string {
  const scrubbed = body.replaceAll(token, "[token]").replace(/secret-token:\S*/g, "secret-token:[redacted]");
  if (scrubbed.trim() === "") return "";
  return scrubbed.length > 200 ? " (response body omitted)" : `: ${scrubbed}`;
}

async function httpError(res: Response, path: string, token: string): Promise<MercuryApiError> {
  const body = await res.text().catch(() => "");
  const code = codeOf(res.status);
  return new MercuryApiError(res.status, code, path, `GET ${path} -> ${res.status} ${code}${bodyNote(body, token)}`);
}

async function parseJson<T>(res: Response, path: string): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new MercuryApiError(res.status, "SERVER", path, `GET ${path}: Mercury's reply was not JSON`);
  }
}

type NextPage = (page: Record<string, unknown>) => MercuryQuery | null;

/** Every page's `itemsKey` items, following `next` until it gives no query (a repeated query is a loop). */
function pager(get: MercuryClient["get"]) {
  return async <T>(path: string, itemsKey: string, first: MercuryQuery, next: NextPage): Promise<T[]> => {
    const items: T[] = [];
    const seen = new Set<string>();
    for (let query: MercuryQuery | null = first; query; ) {
      const page = await get<Record<string, unknown>>(path, query);
      items.push(...((page[itemsKey] as T[] | undefined) ?? []));
      query = next(page);
      const key = JSON.stringify(query);
      if (query && seen.has(key)) throw new Error(`Pagination loop on ${path}`);
      seen.add(key);
    }
    return items;
  };
}

export function createMercuryClient(opts: MercuryClientOptions): MercuryClient {
  assertAllowedMercuryBase(opts.baseUrl);
  const maxRetries = opts.maxRetries ?? 6;
  const baseDelayMs = opts.baseDelayMs ?? 500;
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const headers = { Authorization: `Bearer ${opts.token}`, Accept: "application/json" };
  let requests = 0;

  async function get<T>(path: string, query: MercuryQuery = {}): Promise<T> {
    const url = buildUrl(opts.baseUrl, path, query);
    for (let attempt = 0; ; attempt++) {
      requests++;
      const res = await doFetch(url, { method: "GET", headers }).catch(() => null);
      if (res?.ok) return parseJson<T>(res, path);
      const retriable = !res || res.status === 429 || res.status >= 500;
      if (!retriable || attempt >= maxRetries) {
        if (res) throw await httpError(res, path, opts.token);
        throw new MercuryApiError(null, "NETWORK", path, `GET ${path}: Mercury could not be reached`);
      }
      await res?.body?.cancel();
      await sleep(retryDelayMs(res?.headers.get("retry-after") ?? null, attempt, baseDelayMs));
    }
  }

  const paged = pager(get);
  const getAllCursor = <T>(path: string, query: MercuryQuery, itemsKey: string) =>
    paged<T>(path, itemsKey, { ...query, limit: 1000 }, (page) => {
      const cursor = (page.page as { nextPage?: string | null } | undefined)?.nextPage;
      return cursor ? { ...query, limit: 1000, start_after: cursor } : null;
    });
  const getAllBooks = <T>(path: string, query: MercuryQuery, itemsKey: string) =>
    paged<T>(path, itemsKey, query, (page) => {
      const token = page.nextPageToken as string | null | undefined;
      return token ? { ...query, pageToken: token } : null;
    });
  const bare = opts.token.replace(/^secret-token:/, "");
  const scrub = (text: string): string => text.replaceAll(opts.token, "[token]").replaceAll(bare, "[token]");
  return { get, getAllCursor, getAllBooks, requestCount: () => requests, scrub };
}
