import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { ApiError, type BooksClient, createBooksClient } from "./client";
import { queryKeys } from "./keys";
import type { Company } from "./types";

/** `localStorage` key holding the selected company id. */
export const COMPANY_STORAGE_KEY = "maslow-books.companyId";
/** `localStorage` key holding `"on"` while demo mode is on (only demo businesses are shown). */
export const DEMO_MODE_STORAGE_KEY = "maslow-books.demoMode";

const ClientContext = createContext<BooksClient | null>(null);

export function useBooksApi(): BooksClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error("useBooksApi must be used inside <BooksApiProvider>");
  return client;
}

export interface CompanyContextValue {
  /** The selected company; null until the company list has loaded. */
  company: Company | null;
  companies: Company[];
  isLoading: boolean;
  error: Error | null;
  /** True for the Mercury mirror (and while no company is known): hide or disable every write control. */
  readOnly: boolean;
  /** Demo mode is on and a demo business is open: only demo businesses are listed. */
  demoMode: boolean;
  /**
   * Switches company, after the registered leave guard (if any) lets it proceed; `onSwitched` runs with the switch
   * (never when the guard cancels it). `demoMode`, when given, turns demo mode on or off with the same switch.
   */
  setCompanyId: (id: string, onSwitched?: () => void, demoMode?: boolean) => void;
  /**
   * Registers the guard consulted before a company switch (e.g. a screen holding unsaved edits), or
   * clears it with null. The guard calls `proceed` once the switch may happen, or never to cancel it.
   */
  setLeaveGuard: (guard: LeaveGuard | null) => void;
}

/** Asks before leaving the current company's data; calls `proceed` to allow the switch. */
export type LeaveGuard = (proceed: () => void) => void;

const CompanyContext = createContext<CompanyContextValue | null>(null);

export function useCompany(): CompanyContextValue {
  const value = useContext(CompanyContext);
  if (!value) throw new Error("useCompany must be used inside <BooksApiProvider>");
  return value;
}

/** The selected company's context, or null outside `<BooksApiProvider>` (e.g. a screen rendered on its own). */
export function useOptionalCompany(): CompanyContextValue | null {
  return useContext(CompanyContext);
}

// Storage can be unavailable (private mode, blocked site data); the choice then lasts for the session only.
function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Ignored: see readStored.
  }
}

/**
 * The company the app shows. In demo mode: the stored company if it is a demo, else the first demo. Otherwise
 * (or with no demo at all): the stored company if it exists and is not a demo, else the first non-demo working
 * company, else the first non-demo company. A stored Mercury mirror is ignored while any other non-demo business
 * exists; it is picked only when it is the only one. A demo is never the default; null (no real business) means
 * `/welcome`.
 */
export function pickCompany(companies: Company[], storedId: string | null, demoMode: boolean): Company | null {
  const stored = companies.find((c) => c.id === storedId);
  if (demoMode) {
    const demo = stored?.isDemo ? stored : companies.find((c) => c.isDemo);
    if (demo) return demo;
  }
  const real = companies.filter((c) => !c.isDemo);
  const working = real.filter((c) => c.kind !== "mirror");
  if (stored && !stored.isDemo && (stored.kind !== "mirror" || working.length === 0)) return stored;
  return working.find((c) => c.kind === "working") ?? working[0] ?? real[0] ?? null;
}

function CompanyProvider({ children }: { children: ReactNode }) {
  const client = useBooksApi();
  const query = useQuery({ queryKey: queryKeys.companies(), queryFn: ({ signal }) => client.companies(signal) });
  const [selectedId, setSelectedId] = useState<string | null>(() => readStored(COMPANY_STORAGE_KEY));
  const [demoOn, setDemoOn] = useState(() => readStored(DEMO_MODE_STORAGE_KEY) === "on");
  const guard = useRef<LeaveGuard | null>(null);
  const setLeaveGuard = useCallback((next: LeaveGuard | null) => {
    guard.current = next;
  }, []);
  const setCompanyId = useCallback((id: string, onSwitched?: () => void, demoMode?: boolean) => {
    const apply = () => {
      setSelectedId(id);
      store(COMPANY_STORAGE_KEY, id);
      if (demoMode !== undefined) {
        setDemoOn(demoMode);
        store(DEMO_MODE_STORAGE_KEY, demoMode ? "on" : null);
      }
      onSwitched?.();
    };
    if (guard.current) guard.current(apply);
    else apply();
  }, []);
  const value = useMemo<CompanyContextValue>(() => {
    const companies = query.data ?? [];
    const company = pickCompany(companies, selectedId, demoOn);
    return {
      company,
      companies,
      isLoading: query.isPending,
      error: query.error,
      readOnly: company === null || company.kind === "mirror",
      demoMode: demoOn && company?.isDemo === true,
      setCompanyId,
      setLeaveGuard,
    };
  }, [query.data, query.isPending, query.error, selectedId, demoOn, setCompanyId, setLeaveGuard]);
  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

/** Client errors (4xx) are answers, not outages: do not retry them. */
const shouldRetry = (failureCount: number, error: Error): boolean =>
  failureCount < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500);

export function createBooksQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: shouldRetry },
      mutations: { retry: false },
    },
  });
}

export interface BooksApiProviderProps {
  /** Where the API is mounted, e.g. `/api`. */
  baseUrl: string;
  children: ReactNode;
  /** Test seam: a stand-in for `window.fetch`. */
  fetch?: typeof fetch;
  /** Test seam: a preconfigured client (e.g. retries off). */
  queryClient?: QueryClient;
}

/** TanStack Query, the typed API client and the selected company, for everything below it. */
export function BooksApiProvider({ baseUrl, children, fetch, queryClient }: BooksApiProviderProps) {
  const client = useMemo(() => createBooksClient({ baseUrl, fetch }), [baseUrl, fetch]);
  const [ownQueryClient] = useState(createBooksQueryClient);
  return (
    <QueryClientProvider client={queryClient ?? ownQueryClient}>
      <ClientContext.Provider value={client}>
        <CompanyProvider>{children}</CompanyProvider>
      </ClientContext.Provider>
    </QueryClientProvider>
  );
}
