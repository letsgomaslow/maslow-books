import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { vi } from "vitest";
import { BooksApiProvider } from "../src/index";

export const WORKING = {
  id: "co-working",
  name: "Working books",
  kind: "working",
  closeDate: "2025-12-31",
  booksStartDate: "2025-01-01",
} as const;
export const MIRROR = {
  id: "co-mirror",
  name: "Mercury mirror",
  kind: "mirror",
  closeDate: null,
  booksStartDate: "2025-01-01",
} as const;

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** A `fetch` that answers by `METHOD /path` (query string ignored) and records every call. */
export function mockFetch(routes: Record<string, unknown>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = `${method} ${url.pathname}`;
    if (!(key in routes)) {
      return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: key } }), { status: 404 });
    }
    return new Response(JSON.stringify(routes[key]), { status: 200, headers: { "content-type": "application/json" } });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

export const defaultRoutes = (): Record<string, unknown> => ({
  "GET /api/companies": [WORKING, MIRROR],
  [`GET /api/companies/${WORKING.id}/tasks`]: [],
  [`GET /api/companies/${MIRROR.id}/tasks`]: [],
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
