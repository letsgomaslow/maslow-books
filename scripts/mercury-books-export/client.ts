// Read-only HTTP client for Mercury's Books REST API.
// GET is the only method it can send, so an export run can never modify the books.

export type QueryValue = string | number | boolean | string[] | undefined;
export type Query = Record<string, QueryValue>;

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ClientOptions {
  baseUrl: string;
  token: string;
  maxRetries?: number;
  baseDelayMs?: number;
  log?: (msg: string) => void;
}

const ALLOWED_BASES = [/^https:\/\/api\.mercury\.com\/api\/v1\/?$/, /^http:\/\/(127\.0\.0\.1|localhost):\d+\/api\/v1\/?$/];

export function assertAllowedBase(baseUrl: string): void {
  if (!ALLOWED_BASES.some((re) => re.test(baseUrl))) {
    throw new Error(`Refusing to send the token to ${baseUrl}: only api.mercury.com or a localhost mock are allowed.`);
  }
}

export function buildUrl(baseUrl: string, path: string, query: Query = {}): string {
  const url = new URL(baseUrl.replace(/\/$/, '') + path);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    url.searchParams.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  return url.toString();
}

function retryDelayMs(retryAfter: string | null, attempt: number, baseDelayMs: number): number {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000);
  return Math.min(baseDelayMs * 2 ** attempt, 30_000) + Math.floor(Math.random() * baseDelayMs);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createClient(opts: ClientOptions) {
  assertAllowedBase(opts.baseUrl);
  const maxRetries = opts.maxRetries ?? 6;
  const baseDelayMs = opts.baseDelayMs ?? 500;
  const log = opts.log ?? (() => {});
  let requests = 0;

  async function get<T>(path: string, query: Query = {}): Promise<T> {
    const url = buildUrl(opts.baseUrl, path, query);
    for (let attempt = 0; ; attempt++) {
      requests++;
      let res: Response | undefined;
      try {
        res = await fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${opts.token}`, Accept: 'application/json' } });
      } catch (err) {
        if (attempt >= maxRetries) throw err;
      }
      if (res?.ok) return (await res.json()) as T;
      const retriable = !res || res.status === 429 || res.status >= 500;
      if (res && (!retriable || attempt >= maxRetries)) {
        const body = (await res.text()).slice(0, 400);
        throw new HttpError(res.status, `GET ${path} -> ${res.status}: ${body}`);
      }
      const wait = retryDelayMs(res?.headers.get('retry-after') ?? null, attempt, baseDelayMs);
      log(`  ${res?.status ?? 'network error'} on ${path}; retry ${attempt + 1}/${maxRetries} in ${wait}ms`);
      await sleep(wait);
    }
  }

  // Books endpoints page with an opaque pageToken; the other filters must be resent unchanged.
  async function getAll<T>(path: string, query: Query, itemsKey: string): Promise<T[]> {
    const items: T[] = [];
    const seen = new Set<string>();
    let pageToken: string | undefined;
    do {
      const page = await get<Record<string, unknown>>(path, { ...query, pageToken });
      items.push(...((page[itemsKey] as T[] | undefined) ?? []));
      pageToken = (page.nextPageToken as string | null | undefined) ?? undefined;
      if (pageToken && seen.has(pageToken)) throw new Error(`Pagination loop on ${path}`);
      if (pageToken) seen.add(pageToken);
    } while (pageToken);
    return items;
  }

  return { get, getAll, requestCount: () => requests };
}

export type BooksClient = ReturnType<typeof createClient>;
