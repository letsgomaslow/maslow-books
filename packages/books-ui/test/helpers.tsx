import { QueryClient } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, MemoryRouter, Outlet, type RouteObject, RouterProvider, useLocation } from "react-router";
import { vi } from "vitest";
import { AppShell, BooksApiProvider, COMPANY_STORAGE_KEY, type LedgerNode, type SourceAccount } from "../src/index";

export const WORKING = {
  id: "co-working",
  name: "Working books",
  kind: "working",
  closeDate: "2025-12-31",
  taxesFiledThrough: null,
  booksStartDate: "2025-01-01",
  isDemo: false,
  onboardedAt: "2026-01-01T00:00:00.000Z",
} as const;
export const MIRROR = {
  id: "co-mirror",
  name: "Mercury mirror",
  kind: "mirror",
  closeDate: null,
  taxesFiledThrough: null,
  booksStartDate: "2025-01-01",
  isDemo: false,
  onboardedAt: "2026-01-01T00:00:00.000Z",
} as const;

/** `GET /mercury/connection` before a token is saved. */
export const NOT_CONNECTED = {
  connected: false,
  tokenLast4: null,
  org: null,
  syncStart: null,
  status: "notConnected",
  statusMessage: null,
  envFileExists: false,
  hasComparison: false,
} as const;

/** The owner's AI choices with no provider on, and "Categorize new transactions with AI" at its default (on). */
export const AI_SETTINGS = {
  enabled: [],
  defaultProvider: null,
  overrides: {},
  models: {},
  autoCategorize: true,
} as const;

/**
 * The app-wide AI routes with no providers (`GET /ai/providers`, `GET /ai/settings`, `GET /ai/usage`), for screens
 * that show Settings.
 */
export const NO_AI_ROUTES: Record<string, unknown> = {
  "GET /api/ai/providers": { providers: [], settings: AI_SETTINGS },
  "GET /api/ai/settings": AI_SETTINGS,
  "GET /api/ai/usage": [],
};

/** The owners' 2026 Form 1040-ES dates, as `GET /tax/estimated` answers. */
export const ESTIMATED_2026 = {
  taxYear: 2026,
  who: "owners",
  source: "https://www.irs.gov/pub/irs-pdf/f1040es.pdf",
  note: "",
  dates: [
    { period: "Jan 1–Mar 31", due: "2026-04-15", status: "published" },
    { period: "Apr 1–May 31", due: "2026-06-15", status: "published" },
    { period: "Jun 1–Aug 31", due: "2026-09-15", status: "published" },
    { period: "Sep 1–Dec 31", due: "2027-01-15", status: "published" },
  ],
} as const;

/** Settings → Tax money's reads with nothing entered, for screens that show Settings. */
export const noTaxMoneyRoutes = (companyId: string): Record<string, unknown> => ({
  [`GET /api/companies/${companyId}/tax/money/settings`]: {
    taxYear: 2026,
    taxAccountId: null,
    rate: null,
    accountantName: null,
    amounts: [],
  },
  [`GET /api/companies/${companyId}/tax/estimated`]: ESTIMATED_2026,
  [`GET /api/companies/${companyId}/source-accounts`]: [],
});

/** A `SourceAccount` as `GET /source-accounts` lists it: a manual checking account, no imports, no starting balance. */
export const sourceAccount = (over: Partial<SourceAccount> = {}): SourceAccount => ({
  id: "sa-chk",
  name: "Checking",
  kind: "checking",
  accountClass: "bank",
  origin: "manual",
  institution: null,
  last4: null,
  ledgerId: "l-chk",
  ledgerCode: "1101",
  balanceCents: "0",
  lastImport: null,
  startingBalance: null,
  archived: false,
  ...over,
});

export interface Call {
  method: string;
  path: string;
  /** Parsed JSON; a raw upload body (a Blob) as sent. */
  body: unknown;
}

function bodyOf(init: RequestInit | undefined): unknown {
  const body = init?.body;
  if (body === undefined || body === null) return undefined;
  return typeof body === "string" ? JSON.parse(body) : body;
}

/** A non-200 answer for `mockFetch` (opt-in: plain route values answer 200). */
export class MockReply {
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, body: unknown) {
    this.status = status;
    this.body = body;
  }
}

/** The API's `{ error }` answer with `status`. */
export const apiError = (status: number, code: string, message: string): MockReply =>
  new MockReply(status, { error: { code, message } });

function toResponse(value: unknown, call: Call): Response {
  const answer = typeof value === "function" ? (value as (c: Call) => unknown)(call) : value;
  // A file download (not JSON): the route gives the whole Response.
  if (answer instanceof Response) return answer;
  const status = answer instanceof MockReply ? answer.status : 200;
  const body = answer instanceof MockReply ? answer.body : answer;
  if (status === 204 || body === undefined) return new Response(null, { status: status === 200 ? 204 : status });
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/**
 * The app never picks the Mercury mirror while another non-demo business exists. A test that stores the mirror's id
 * to see its read-only screens is the mirror being the only business: the company list answers with it alone.
 */
function onlyStoredMirror(key: string, answer: unknown): unknown {
  if (key !== "GET /api/companies" || !Array.isArray(answer)) return answer;
  if (localStorage.getItem(COMPANY_STORAGE_KEY) !== MIRROR.id) return answer;
  return answer.filter((c: { id?: string }) => c.id === MIRROR.id);
}

/**
 * A `fetch` that answers by `METHOD /path?query` when that exact key is given, else by `METHOD /path` (query string
 * ignored), and records every call. A route's value is
 * the JSON of a 200, a `MockReply`, a `Response` (a file download), or a function of the call returning one of those,
 * or a Promise of one (e.g. to answer differently each time, or later).
 */
export function mockFetch(routes: Record<string, unknown>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    const call = { method, path: url.pathname, body: bodyOf(init) };
    calls.push(call);
    const exact = `${method} ${url.pathname}${url.search}`;
    const key = url.search && exact in routes ? exact : `${method} ${url.pathname}`;
    if (!(key in routes)) {
      return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: key } }), { status: 404 });
    }
    // A route function may answer later (a Promise), to hold a request in flight.
    const route = routes[key];
    const answer = typeof route === "function" ? await (route as (c: Call) => unknown)(call) : route;
    return toResponse(onlyStoredMirror(key, answer), call);
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

export const defaultRoutes = (): Record<string, unknown> => ({
  "GET /api/companies": [WORKING, MIRROR],
  [`GET /api/companies/${WORKING.id}/tasks`]: [],
  [`GET /api/companies/${MIRROR.id}/tasks`]: [],
  // The nav's Receipts count (the inbox).
  [`GET /api/companies/${WORKING.id}/receipts`]: [],
  [`GET /api/companies/${MIRROR.id}/receipts`]: [],
  // The nav's Invoices item shows only once the business has an invoice (or a Mercury token).
  [`GET /api/companies/${WORKING.id}/invoices`]: [],
  [`GET /api/companies/${MIRROR.id}/invoices`]: [],
  // No tags yet: the tag list loads (a failed load is shown with Try again).
  [`GET /api/companies/${WORKING.id}/tags`]: { groups: [] },
  [`GET /api/companies/${MIRROR.id}/tags`]: { groups: [] },
});

/**
 * jsdom has no layout: a virtualizer reads its scroll container's client size and clamps scrolling to
 * scrollHeight - clientHeight. Stubs those on every element; returns the undo.
 */
export function stubLayout(size: { clientHeight: number; clientWidth: number; scrollHeight: number }): () => void {
  const undo: (() => void)[] = [];
  for (const [prop, value] of Object.entries(size)) {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop);
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
    undo.push(() => {
      if (original) Object.defineProperty(HTMLElement.prototype, prop, original);
    });
  }
  return () => {
    for (const u of undo) u();
  };
}

/**
 * jsdom can't save a file: records each `<a download>` click (its file name) and the Blob behind it instead.
 * Call `vi.restoreAllMocks()` after the test.
 */
export function captureDownloads(): { names: string[]; blobs: Blob[] } {
  const saved = { names: [] as string[], blobs: [] as Blob[] };
  const urls = new Map<string, Blob>();
  // Spies (not assignments), so `vi.restoreAllMocks()` puts the real ones back.
  vi.spyOn(URL, "createObjectURL").mockImplementation((obj: Blob | MediaSource) => {
    if (!(obj instanceof Blob)) throw new Error("only Blobs are saved");
    const url = `blob:test-${urls.size}`;
    urls.set(url, obj);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    const blob = urls.get(this.href);
    if (!blob) throw new Error(`no Blob behind ${this.href}`);
    saved.names.push(this.download);
    saved.blobs.push(blob);
  });
  return saved;
}

export function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

export function TestProviders(props: { children: ReactNode; fetch: typeof fetch; initialPath?: string }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return (
    <MemoryRouter initialEntries={[props.initialPath ?? "/"]}>
      <BooksApiProvider baseUrl="/api" fetch={props.fetch} queryClient={queryClient}>
        {props.children}
        <LocationProbe />
      </BooksApiProvider>
    </MemoryRouter>
  );
}

/** Renders `screens` (child routes of `/`) inside the app shell at `path`, answering API calls from `routes`. */
export function renderInShell(path: string, routes: Record<string, unknown>, screens: RouteObject[]) {
  const { fetch, calls } = mockFetch(routes);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <BooksApiProvider baseUrl="/api" fetch={fetch} queryClient={queryClient}>
            <AppShell>
              <Outlet />
            </AppShell>
            <LocationProbe />
          </BooksApiProvider>
        ),
        children: screens,
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return { calls, router, fetch, queryClient };
}

/** Every URL `fetch` was called with (path and query), in order. */
export const requestedUrls = (fetch: typeof globalThis.fetch): string[] =>
  vi.mocked(fetch).mock.calls.map(([input]) => String(input));

/** A chart-of-accounts node with defaults (no parent, zero balances, normal side from the type). */
export function ledgerNode(
  id: string,
  sortCode: string,
  name: string,
  type: LedgerNode["type"],
  over: Partial<LedgerNode> = {},
): LedgerNode {
  return {
    id,
    companyId: WORKING.id,
    sortCode,
    name,
    type,
    subType: null,
    normalSide: type === "asset" || type === "expense" ? "debit" : "credit",
    parentId: null,
    requiredPurpose: null,
    financialAccountType: null,
    isRequired: false,
    reportCashFlow: false,
    archived: false,
    extBooksId: null,
    openingBalanceCents: "0",
    balanceCents: "0",
    children: [],
    ...over,
  };
}

/**
 * Stubs `matchMedia` so the narrow query `(max-width: 799px)` matches (a phone) or, with `false`, doesn't. Undo with
 * `vi.unstubAllGlobals()`.
 */
export function stubPhone(narrow = true): void {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList =>
      ({
        matches: (narrow && query === "(max-width: 799px)") || query === "(prefers-reduced-motion: reduce)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}
