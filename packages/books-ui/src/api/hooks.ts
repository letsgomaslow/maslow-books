import {
  type QueryClient,
  skipToken,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiError, type BooksClient } from "./client";
import { queryKeys, type Scope } from "./keys";
import { useBooksApi, useCompany } from "./provider";
import type {
  CorrectionInput,
  DateRange,
  InvoiceFilter,
  IsoDate,
  JournalFilter,
  LedgerCreateInput,
  LedgerUpdateInput,
  LineFilter,
  ManualEntryInput,
  ReportKind,
  Reports,
  ReviewStatus,
  SplitInput,
  TaskStatus,
  TransactionFilter,
} from "./types";

export { queryKeys, type Scope } from "./keys";

/** Selected company id, or null while companies load. Queries stay idle until it is known. */
function useCompanyId(): string | null {
  return useCompany().company?.id ?? null;
}

/**
 * `placeholderData` that keeps the previous page on screen while a new filter or page loads, but only
 * within one company: after a company switch nothing is shown until the new company's data arrives, so
 * one company's rows (and their ids) never appear under the other's write controls.
 */
const keepWithinCompany =
  (companyId: string | null) =>
  <T>(previous: T | undefined, previousQuery: { queryKey: readonly unknown[] } | undefined): T | undefined =>
    companyId !== null && previousQuery?.queryKey[2] === companyId ? previous : undefined;

// ---------- Queries ----------

export function useCompanies() {
  const client = useBooksApi();
  return useQuery({ queryKey: queryKeys.companies(), queryFn: () => client.companies() });
}

/** One page of the Transactions grid; keeps the previous page on screen while a new filter loads. */
export function useTransactions(filter: TransactionFilter) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.transactions(c ?? "", filter),
    queryFn: c ? () => client.transactions(c, filter) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** Rows per page of the Transactions grid. */
export const TRANSACTION_PAGE_SIZE = 200;

/**
 * The Transactions grid as an infinite list: pages of `TRANSACTION_PAGE_SIZE` rows by offset, until
 * `total` rows are loaded. Keyed under the transactions scope, so every write that invalidates
 * transactions refetches the loaded pages.
 */
export function useTransactionPages(filter: Omit<TransactionFilter, "limit" | "offset">) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useInfiniteQuery({
    queryKey: [...queryKeys.transactions(c ?? ""), "pages", filter],
    queryFn: c
      ? ({ pageParam }) => client.transactions(c, { ...filter, limit: TRANSACTION_PAGE_SIZE, offset: pageParam })
      : skipToken,
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.rows.length, 0);
      return last.rows.length > 0 && loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepWithinCompany(c),
  });
}

/** Entry detail for the side panel; idle when `entryId` is null. */
export function useEntry(entryId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.entry(c ?? "", entryId ?? ""),
    queryFn: c && entryId ? () => client.entry(c, entryId) : skipToken,
  });
}

export function useJournalEntries(filter: JournalFilter = {}) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.journal(c ?? "", filter),
    queryFn: c ? () => client.journalEntries(c, filter) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** Chart of accounts as a tree, with today's balance on each ledger's normal side. */
export function useLedgers() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({ queryKey: queryKeys.ledgers(c ?? ""), queryFn: c ? () => client.ledgers(c) : skipToken });
}

/** A financial report; idle when `params` is null. */
export function useReport<K extends ReportKind>(kind: K, params: Reports[K]["params"] | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.reports(c ?? "", kind, params ?? {}),
    queryFn: c && params ? () => client.report(c, kind, params) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** General-ledger lines; idle when `filter` is null. */
export function useLineEntries(filter: LineFilter | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.lineEntries(c ?? "", filter ?? undefined),
    queryFn: c && filter ? () => client.lineEntries(c, filter) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

export function useDashboard(range: DateRange | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.dashboard(c ?? "", range ?? undefined),
    queryFn: c && range ? () => client.dashboard(c, range) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

export function useTasks(filter: { status?: TaskStatus } = {}) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tasks(c ?? "", filter),
    queryFn: c ? () => client.tasks(c, filter) : skipToken,
  });
}

/** Month-close checklist for closing through `date`; idle when `date` is null. */
export function useChecklist(date: IsoDate | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.checklist(c ?? "", date ?? undefined),
    queryFn: c && date ? () => client.checklist(c, date) : skipToken,
  });
}

/** Imported invoices (read-only until Plan 3). */
export function useInvoices(filter: InvoiceFilter = {}) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.invoices(c ?? "", filter),
    queryFn: c ? () => client.invoices(c, filter) : skipToken,
  });
}

/** Tag groups and their tags (read-only). */
export function useTags() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({ queryKey: queryKeys.tags(c ?? ""), queryFn: c ? () => client.tags(c) : skipToken });
}

// ---------- Mutations ----------

/** A write to the books can change any figure: the scopes every ledger-affecting mutation invalidates. */
const LEDGER_WRITE: Scope[] = [
  "transactions",
  "entry",
  "journal",
  "lineEntries",
  "ledgers",
  "reports",
  "dashboard",
  "tasks",
  "checklist",
];
const REVIEW_WRITE: Scope[] = ["transactions", "entry", "dashboard", "checklist"];
const TASK_WRITE: Scope[] = ["tasks", "dashboard", "checklist"];

function invalidate(qc: QueryClient, companyId: string, scopes: Scope[] | "company"): Promise<unknown> {
  if (scopes === "company") {
    return Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
      qc.invalidateQueries({ queryKey: queryKeys.companies() }),
    ]);
  }
  return Promise.all(scopes.map((s) => qc.invalidateQueries({ queryKey: [...queryKeys.company(companyId), s] })));
}

/**
 * A mutation on the selected company. Refuses locally (no request) while no company is selected or the
 * company is read-only (the Mercury mirror); the server refuses too. Resolves after the affected
 * queries are invalidated, so callers see fresh data.
 */
function useCompanyWrite<V, R>(
  run: (client: BooksClient, companyId: string, vars: V) => Promise<R>,
  affected: Scope[] | "company",
) {
  const client = useBooksApi();
  const qc = useQueryClient();
  const { company, readOnly } = useCompany();
  return useMutation<R, Error, V>({
    mutationFn: async (vars) => {
      if (!company) throw new ApiError(0, "NO_COMPANY", "No company is selected");
      if (readOnly) throw new ApiError(409, "READ_ONLY_COMPANY", `${company.name} is read-only`);
      const result = await run(client, company.id, vars);
      await invalidate(qc, company.id, affected);
      return result;
    },
  });
}

export const useRecategorize = () =>
  useCompanyWrite(
    (api, c, v: { entryId: string; splits: SplitInput[] }) => api.recategorize(c, v.entryId, v.splits),
    LEDGER_WRITE,
  );

export const useSetReview = () =>
  useCompanyWrite((api, c, v: { entryIds: string[]; status: ReviewStatus }) => api.setReview(c, v), REVIEW_WRITE);

/** Creates a manual journal entry, or replaces one when `id` is given. */
export const useManualEntry = () =>
  useCompanyWrite(
    (api, c, v: { id?: string; input: ManualEntryInput }) =>
      v.id === undefined ? api.createManualEntry(c, v.input) : api.updateManualEntry(c, v.id, v.input),
    LEDGER_WRITE,
  );

export const useDeleteManualEntry = () =>
  useCompanyWrite((api, c, v: { id: string }) => api.deleteManualEntry(c, v.id), LEDGER_WRITE);

/** The only write offered on a locked entry. */
export const usePostCorrection = () =>
  useCompanyWrite((api, c, v: CorrectionInput) => api.postCorrection(c, v), LEDGER_WRITE);

export const useSetTaskStatus = () =>
  useCompanyWrite(
    (api, c, v: { taskId: string; status: TaskStatus }) => api.setTaskStatus(c, v.taskId, v.status),
    TASK_WRITE,
  );

export const useRefreshTasks = () =>
  useCompanyWrite((api, c, v: { asOf?: IsoDate } | undefined) => api.refreshTasks(c, v ?? {}), TASK_WRITE);

/** Moves the close date: every entry's `locked` flag and the company's `closeDate` may change. */
export const useCloseBooks = () =>
  useCompanyWrite((api, c, v: { date: IsoDate }) => api.closeBooks(c, v.date), "company");

export const useReopenBooks = () =>
  useCompanyWrite((api, c, v: { date: IsoDate }) => api.reopenBooks(c, v.date), "company");

export const useCreateLedger = () =>
  useCompanyWrite((api, c, v: LedgerCreateInput) => api.createLedger(c, v), LEDGER_WRITE);

export const useUpdateLedger = () =>
  useCompanyWrite(
    (api, c, v: { id: string; input: LedgerUpdateInput }) => api.updateLedger(c, v.id, v.input),
    LEDGER_WRITE,
  );

export const useArchiveLedger = () =>
  useCompanyWrite((api, c, v: { id: string }) => api.archiveLedger(c, v.id), LEDGER_WRITE);
