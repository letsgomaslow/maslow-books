import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { ApiError, type BooksClient, createBooksClient } from "./client";
import { queryKeys } from "./keys";
import type { Company } from "./types";

/** `localStorage` key holding the selected company id. */
export const COMPANY_STORAGE_KEY = "maslow-books.companyId";
/** The company the app opens on when nothing (valid) is stored. */
export const DEFAULT_COMPANY_NAME = "Working books";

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
  /**
   * Switches company, after the registered leave guard (if any) lets it proceed; `onSwitched` runs with the switch
   * (never when the guard cancels it).
   */
  setCompanyId: (id: string, onSwitched?: () => void) => void;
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

// Storage can be unavailable (private mode, blocked site data); the choice then lasts for the session only.
function readStoredId(): string | null {
  try {
    return localStorage.getItem(COMPANY_STORAGE_KEY);
  } catch {
    return null;
  }
}
function storeId(id: string): void {
  try {
    localStorage.setItem(COMPANY_STORAGE_KEY, id);
  } catch {
    // Ignored: see readStoredId.
  }
}

function pickCompany(companies: Company[], id: string | null): Company | null {
  return (
    companies.find((c) => c.id === id) ??
    companies.find((c) => c.name === DEFAULT_COMPANY_NAME && c.kind === "working") ??
    companies.find((c) => c.kind === "working") ??
    companies[0] ??
    null
  );
}

function CompanyProvider({ children }: { children: ReactNode }) {
  const client = useBooksApi();
  const query = useQuery({ queryKey: queryKeys.companies(), queryFn: ({ signal }) => client.companies(signal) });
  const [selectedId, setSelectedId] = useState<string | null>(readStoredId);
  const guard = useRef<LeaveGuard | null>(null);
  const setLeaveGuard = useCallback((next: LeaveGuard | null) => {
    guard.current = next;
  }, []);
  const setCompanyId = useCallback((id: string, onSwitched?: () => void) => {
    const apply = () => {
      setSelectedId(id);
      storeId(id);
      onSwitched?.();
    };
    if (guard.current) guard.current(apply);
    else apply();
  }, []);
  const value = useMemo<CompanyContextValue>(() => {
    const companies = query.data ?? [];
    const company = pickCompany(companies, selectedId);
    return {
      company,
      companies,
      isLoading: query.isPending,
      error: query.error,
      readOnly: company === null || company.kind === "mirror",
      setCompanyId,
      setLeaveGuard,
    };
  }, [query.data, query.isPending, query.error, selectedId, setCompanyId, setLeaveGuard]);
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
