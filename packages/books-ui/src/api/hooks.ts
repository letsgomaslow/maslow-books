import {
  type QueryClient,
  skipToken,
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { type AccountantWords, accountantWords } from "../format/accountant";
import type { DownloadedFile, UploadFile } from "./client";
import { ApiError, type BooksClient } from "./client";
import { queryKeys, type Scope } from "./keys";
import { useBooksApi, useCompany } from "./provider";
import type {
  AiProviderId,
  AiSettingsPatch,
  BusinessProfilePatch,
  CardPaidInput,
  CategorizationSnapshot,
  CategorizeEntriesInput,
  CategorizeEntriesResult,
  CompanyCreateInput,
  CorrectionInput,
  CorrectionsQuery,
  CpaPackageQuery,
  CsvMapping,
  DashboardRange,
  DataLocationKey,
  DemoOpenInput,
  EntryTagsInput,
  GroupCategorizeInput,
  HeldCorrectionInput,
  ImportBalancesPatch,
  ImportRowInput,
  ImportRowPatch,
  ImportStatementKind,
  InvoiceFilter,
  InvoiceMatchInput,
  IsoDate,
  JournalFilter,
  LedgerCreateInput,
  LedgerUpdateInput,
  LineFilter,
  LocalModelPatch,
  ManualEntryInput,
  MercuryMappingChoice,
  MercuryProfileApplyInput,
  MercurySyncStatus,
  PayeeInput,
  QuickBooksFilesQuery,
  ReceiptFieldsInput,
  ReceiptStatus,
  ReconcileStatementInput,
  ReportKind,
  Reports,
  ReviewStatus,
  RuleInput,
  RuleMatch,
  ShadowDecision,
  ShadowFilter,
  SourceAccountCreateInput,
  SourceAccountUpdateInput,
  SplitInput,
  TagCreateInput,
  TagPatch,
  TaskStatus,
  TaxLineChoice,
  TaxMoneyPaidBody,
  TaxMoneySettingsBody,
  TaxQuery,
  TaxSummaryQuery,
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
  return useQuery({ queryKey: queryKeys.companies(), queryFn: ({ signal }) => client.companies(signal) });
}

/** One page of the Transactions grid; keeps the previous page on screen while a new filter loads. */
export function useTransactions(filter: TransactionFilter) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.transactions(c ?? "", filter),
    queryFn: c ? ({ signal }) => client.transactions(c, filter, signal) : skipToken,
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
      ? ({ pageParam, signal }) =>
          client.transactions(c, { ...filter, limit: TRANSACTION_PAGE_SIZE, offset: pageParam }, signal)
      : skipToken,
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.rows.length, 0);
      return last.rows.length > 0 && loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepWithinCompany(c),
  });
}

/** How many transactions match `filter` (one row fetched): for telling an empty period from an empty business. */
export function useTransactionCount(filter: Omit<TransactionFilter, "limit" | "offset">, enabled: boolean) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: [...queryKeys.transactions(c ?? ""), "count", filter],
    queryFn:
      c && enabled ? ({ signal }) => client.transactions(c, { ...filter, limit: 1, offset: 0 }, signal) : skipToken,
    select: (page) => page.total,
  });
}

/** Entry detail for the side panel; idle when `entryId` is null. */
export function useEntry(entryId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.entry(c ?? "", entryId ?? ""),
    queryFn: c && entryId ? ({ signal }) => client.entry(c, entryId, signal) : skipToken,
  });
}

export function useJournalEntries(filter: JournalFilter = {}, enabled = true) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.journal(c ?? "", filter),
    queryFn: c && enabled ? ({ signal }) => client.journalEntries(c, filter, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** Chart of accounts as a tree, with today's balance on each ledger's normal side. */
export function useLedgers() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.ledgers(c ?? ""),
    queryFn: c ? ({ signal }) => client.ledgers(c, signal) : skipToken,
  });
}

/** A financial report; idle when `params` is null. */
export function useReport<K extends ReportKind>(kind: K, params: Reports[K]["params"] | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.reports(c ?? "", kind, params ?? {}),
    queryFn: c && params ? ({ signal }) => client.report(c, kind, params, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** General-ledger lines; idle when `filter` is null. */
export function useLineEntries(filter: LineFilter | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.lineEntries(c ?? "", filter ?? undefined),
    queryFn: c && filter ? ({ signal }) => client.lineEntries(c, filter, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

export function useDashboard(range: DashboardRange | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.dashboard(c ?? "", range ?? undefined),
    queryFn: c && range ? ({ signal }) => client.dashboard(c, range, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** Several dashboard reads at once, each cached as `useDashboard` caches it, so a range read elsewhere is shared. */
export function useDashboardsOf(ranges: DashboardRange[]) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQueries({
    queries: ranges.map((range) => ({
      queryKey: queryKeys.dashboard(c ?? "", range),
      queryFn: c ? ({ signal }: { signal: AbortSignal }) => client.dashboard(c, range, signal) : skipToken,
    })),
  });
}

/** Everything that needs the owner, in order (Home's list; the header count is its length). */
export function useNeedsYou(enabled = true) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.needsYou(c ?? ""),
    queryFn: c && enabled ? ({ signal }) => client.needsYou(c, signal) : skipToken,
  });
}

export function useTasks(filter: { status?: TaskStatus } = {}) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tasks(c ?? "", filter),
    queryFn: c ? ({ signal }) => client.tasks(c, filter, signal) : skipToken,
  });
}

/** The card-payment worksheet: open rows (or every status) and the cards the picker offers. */
export function useCardPayments(status: "open" | "all") {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.cardPayments(c ?? "", { status }),
    queryFn: c ? ({ signal }) => client.cardPayments(c, status, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/**
 * What recording `input` would post, from the server's own plan; idle while `input` is null. Each selection is its
 * own query (never a previous one's answer), not kept once unused, and asked again whenever it is shown. Its key is
 * in no write scope (`queryKeys.cardPaidPreview`): the record's own refresh must not ask it again.
 */
export function useCardPaidPreview(input: CardPaidInput | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.cardPaidPreview(c ?? "", input),
    queryFn: c && input ? ({ signal }) => client.previewCardPaid(c, input, signal) : skipToken,
    gcTime: 0,
    staleTime: 0,
  });
}

export function useCardPaymentsCsvUrl(): (status: "open" | "all") => string | null {
  const client = useBooksApi();
  const c = useCompanyId();
  return (status) => (c ? client.cardPaymentsCsvUrl(c, status) : null);
}

/** Month-close checklist for closing through `date`; idle when `date` is null. */
export function useChecklist(date: IsoDate | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.checklist(c ?? "", date ?? undefined),
    queryFn: c && date ? ({ signal }) => client.checklist(c, date, signal) : skipToken,
  });
}

/** Imported and synced invoices; `{ open: true }` lists only those open for a payment (the invoice picker). */
export function useInvoices(filter: InvoiceFilter = {}) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.invoices(c ?? "", filter),
    queryFn: c ? ({ signal }) => client.invoices(c, filter, signal) : skipToken,
  });
}

/** Tag groups and their tags, each with how many entries use it. */
export function useTags() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tags(c ?? ""),
    queryFn: c ? ({ signal }) => client.tags(c, signal) : skipToken,
  });
}

/** Where the books file and the receipts folder really are (Settings → Your data). */
export function useDataLocation() {
  const client = useBooksApi();
  return useQuery({ queryKey: queryKeys.dataLocation(), queryFn: ({ signal }) => client.dataLocation(signal) });
}

/** "Show in Finder": the server opens Finder at its own path for `which`. */
export function useRevealDataLocation() {
  const client = useBooksApi();
  return useMutation<undefined, Error, DataLocationKey>({ mutationFn: (which) => client.revealDataLocation(which) });
}

/** The company's business details (legal name, structure, tax classification, EIN, states, address). */
export function useBusinessProfile() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.businessProfile(c ?? ""),
    queryFn: c ? ({ signal }) => client.businessProfile(c, signal) : skipToken,
  });
}

/** The books start date and whether it may still change (it can't once the books have entries). */
export function useBooksStartDate() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.booksStart(c ?? ""),
    queryFn: c ? ({ signal }) => client.booksStartDate(c, signal) : skipToken,
  });
}

/** The Mercury connection as stored (no call to Mercury); idle while `enabled` is false. */
export function useMercuryConnection(enabled = true) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.mercury(c ?? "", "connection"),
    queryFn: c && enabled ? ({ signal }) => client.mercuryConnection(c, signal) : skipToken,
  });
}

/** How often the sync status is read again while a sync runs, so the header follows its steps. */
const SYNC_POLL_MS = 2000;
/** Otherwise, how often: a run the app didn't start (the schedule's) is seen within a minute (review I1). */
const SYNC_IDLE_POLL_MS = 60_000;

/** The status poll: every 2 s while a run is going (`running`, or `poll` for a Sync this app started), else 60 s. */
export const syncStatusPollMs = (running: MercurySyncStatus["running"], poll: boolean): number =>
  poll || running ? SYNC_POLL_MS : SYNC_IDLE_POLL_MS;

/**
 * What the daily sync did last, per account (no call to Mercury); idle while `enabled` is false. Read again on
 * `syncStatusPollMs`, only while the window is visible (TanStack's default: no polling in the background).
 */
export function useMercurySyncStatus(enabled = true, poll = false) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.mercury(c ?? "", "sync-status"),
    queryFn: c && enabled ? ({ signal }) => client.mercurySyncStatus(c, signal) : skipToken,
    refetchInterval: (q) => syncStatusPollMs(q.state.data?.running ?? null, poll),
  });
}

/** Marks every query of the selected company stale (and the company list): what a finished sync may have changed. */
export function useRefreshCompany(): () => Promise<unknown> {
  const qc = useQueryClient();
  const c = useCompanyId();
  return useCallback(() => (c ? invalidate(qc, c, "company") : Promise.resolve()), [qc, c]);
}

/** Our categories against Mercury Books' (no call to Mercury). */
export function useMercuryComparison(params: { filter?: ShadowFilter }) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.mercury(c ?? "", `comparison:${params.filter ?? "all"}`),
    queryFn: c ? ({ signal }) => client.mercuryComparison(c, params, signal) : skipToken,
  });
}

/**
 * The files Mercury holds for an entry; idle until `enabled` (the owner opened "Receipts in Mercury"). The links are
 * time-limited, so an answer is reused for 10 minutes at most; nothing in the app persists queries.
 */
export function useMercuryAttachments(entryId: string, enabled: boolean) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.mercuryAttachments(c ?? "", entryId),
    queryFn: c && enabled ? ({ signal }) => client.mercuryAttachments(c, entryId, signal) : skipToken,
    staleTime: 10 * 60_000,
  });
}

/** The rule a categorized entry suggests (name, words to match, ledger); idle while `entryId` is null. */
export function useRuleSuggestion(entryId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.entry(c ?? "", `rule-suggestion:${entryId ?? ""}`),
    queryFn: c && entryId ? ({ signal }) => client.ruleSuggestion(c, entryId, signal) : skipToken,
    gcTime: 0,
  });
}

/** Mercury accounts and their mappings, as stored (no call to Mercury). */
export function useMercuryAccounts(enabled = true) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.mercury(c ?? "", "accounts"),
    queryFn: c && enabled ? ({ signal }) => client.mercuryAccounts(c, signal) : skipToken,
  });
}

/** What Mercury would fill in (a fresh call each time it opens; its EIN token is short-lived, so never cached). */
export function useMercuryProfileSuggestion() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.mercury(c ?? "", "profile-suggestion"),
    queryFn: c ? ({ signal }) => client.mercuryProfileSuggestion(c, signal) : skipToken,
    gcTime: 0,
    staleTime: 0,
  });
}

/** The accounts the books are kept for, each with its ledger, class and balance. */
export function useSourceAccounts() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.sourceAccounts(c ?? ""),
    queryFn: c ? ({ signal }) => client.sourceAccounts(c, signal) : skipToken,
  });
}

// ---------- Mutations ----------

/** A write to the books can change any figure: the scopes every ledger-affecting mutation invalidates. */
const LEDGER_WRITE: Scope[] = [
  "booksStart",
  "transactions",
  "entry",
  "journal",
  "lineEntries",
  "ledgers",
  "reports",
  "dashboard",
  "needsYou",
  "tasks",
  "checklist",
  "tax",
  // A posting, undo or correction dated inside a reconciled period makes it "Changed since reconciled".
  "reconciliation",
];
// Review status is a year-end check (`tax` scope).
const REVIEW_WRITE: Scope[] = ["transactions", "entry", "dashboard", "needsYou", "checklist", "tax"];
const TASK_WRITE: Scope[] = ["tasks", "dashboard", "needsYou", "checklist", "tax"];
/** A Mercury write that changes no books: the connection, the account list or the sync problems on "Needs you". */
const MERCURY_WRITE: Scope[] = ["mercury", "needsYou"];
/** A change to year-end readiness ("Ready for your CPA" on "Needs you"). */
const YEAR_END_WRITE: Scope[] = ["tax", "needsYou"];

/** Marks the company's queries in `scopes` (or all of it, plus the company list) stale, in one pass. */
function invalidate(qc: QueryClient, companyId: string, scopes: Scope[] | "company"): Promise<unknown> {
  if (scopes === "company") {
    return Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
      qc.invalidateQueries({ queryKey: queryKeys.companies() }),
    ]);
  }
  const wanted = new Set<unknown>(scopes);
  return qc.invalidateQueries({ queryKey: queryKeys.company(companyId), predicate: (q) => wanted.has(q.queryKey[3]) });
}

/**
 * A mutation on the selected company. Refuses locally (no request) while no company is selected or the
 * company is read-only (the Mercury mirror); the server refuses too. Resolves after the affected
 * queries are invalidated, so callers see fresh data.
 */
function useCompanyWrite<V, R>(
  run: (client: BooksClient, companyId: string, vars: V) => Promise<R>,
  affected: Scope[] | "company",
  options: {
    gcTime?: number;
    runsAi?: boolean;
    mutationKey?: readonly unknown[];
    onError?: (error: Error) => void;
  } = {},
) {
  const client = useBooksApi();
  const qc = useQueryClient();
  const { company, readOnly } = useCompany();
  const { runsAi, ...mutationOptions } = options;
  return useMutation<R, Error, V>({
    ...mutationOptions,
    mutationFn: async (vars) => {
      if (!company) throw new ApiError(0, "NO_COMPANY", "No company is selected");
      if (readOnly) throw new ApiError(409, "READ_ONLY_COMPANY", `${company.name} is read-only`);
      const result = await run(client, company.id, vars).finally(() => {
        // A provider run is counted (a failed one too): Settings → AI providers' usage is out of date.
        if (runsAi) void qc.invalidateQueries({ queryKey: queryKeys.ai("usage") });
      });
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

export const useRestoreCategorization = () =>
  useCompanyWrite((api, c, snapshot: CategorizationSnapshot) => api.restoreCategorization(c, snapshot), LEDGER_WRITE);

/**
 * Recategorizes several entries as one batch: the PUTs run in parallel and the data is refreshed once after all
 * of them, not once per entry. Resolves with each PUT's outcome, in order (a failed one does not fail the rest).
 */
export const useRecategorizeMany = () =>
  useCompanyWrite(
    (api, c, batch: { entryId: string; splits: SplitInput[] }[]) =>
      Promise.allSettled(batch.map((v) => api.recategorize(c, v.entryId, v.splits))),
    LEDGER_WRITE,
  );

/** A pick may also save a rule ("Always do this"), which re-categorizes staged statements. */
const OWNER_PICK_WRITE: Scope[] = [...LEDGER_WRITE, "rules", "imports"];

/** One category for a group of rows, approving them (Home's "Needs you"); answers what its undo takes back. */
export const useCategorizeEntries = () =>
  useCompanyWrite((api, c, v: CategorizeEntriesInput) => api.categorizeEntries(c, v), OWNER_PICK_WRITE);

export const useUndoCategorizeEntries = () =>
  useCompanyWrite((api, c, v: CategorizeEntriesResult) => api.undoCategorizeEntries(c, v), OWNER_PICK_WRITE);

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

/** Records the card each payment paid: corrections and recategorizes move ledger balances, and tasks resolve. */
export const useRecordCardPaid = () =>
  useCompanyWrite((api, c, v: CardPaidInput) => api.recordCardPaid(c, v), LEDGER_WRITE);

/**
 * Tag writes: the tag list (names, groups, usage counts) and every row or entry that shows a tag's name. No preview
 * query sits in these scopes, so a dialog open over a write never re-asks one.
 */
const TAG_WRITE: Scope[] = ["tags", "transactions", "entry"];

/** Adds and removes tags on entries (closed-period ones too: tags are labels). Resolves with the entries changed. */
export const useSetEntryTags = () => useCompanyWrite((api, c, v: EntryTagsInput) => api.setEntryTags(c, v), TAG_WRITE);

export const useCreateTagGroup = () =>
  useCompanyWrite((api, c, v: { name: string }) => api.createTagGroup(c, v.name), TAG_WRITE);

export const useRenameTagGroup = () =>
  useCompanyWrite(
    (api, c, v: { groupId: string; name: string }) => api.renameTagGroup(c, v.groupId, v.name),
    TAG_WRITE,
  );

export const useDeleteTagGroup = () =>
  useCompanyWrite((api, c, v: { groupId: string }) => api.deleteTagGroup(c, v.groupId), TAG_WRITE);

export const useCreateTag = () => useCompanyWrite((api, c, v: TagCreateInput) => api.createTag(c, v), TAG_WRITE);

export const useUpdateTag = () =>
  useCompanyWrite((api, c, v: { tagId: string; patch: TagPatch }) => api.updateTag(c, v.tagId, v.patch), TAG_WRITE);

export const useDeleteTag = () =>
  useCompanyWrite((api, c, v: { tagId: string }) => api.deleteTag(c, v.tagId), TAG_WRITE);

export const useRefreshTasks = () =>
  useCompanyWrite((api, c, v: { asOf?: IsoDate } | undefined) => api.refreshTasks(c, v ?? {}), TASK_WRITE);

/** Moves the close date: every entry's `locked` flag and the company's `closeDate` may change. */
export const useCloseBooks = () =>
  useCompanyWrite((api, c, v: { date: IsoDate }) => api.closeBooks(c, v.date), "company");

export const useReopenBooks = () =>
  useCompanyWrite((api, c, v: { date: IsoDate }) => api.reopenBooks(c, v.date), "company");

/** Sets (or, with null, clears) the date the books can't be reopened before: the company's own field. */
export const useSetTaxesFiledThrough = () =>
  useCompanyWrite((api, c, v: { date: IsoDate | null }) => api.setTaxesFiledThrough(c, v.date), "company");

/** Sends only the changed fields; the profile touches no figures, but its tax classification picks the tax form. */
export const useUpdateBusinessProfile = () =>
  useCompanyWrite(
    (api, c, v: BusinessProfilePatch) => api.updateBusinessProfile(c, v),
    ["businessProfile", ...YEAR_END_WRITE],
  );

export const useCreateLedger = () =>
  useCompanyWrite((api, c, v: LedgerCreateInput) => api.createLedger(c, v), LEDGER_WRITE);

export const useUpdateLedger = () =>
  useCompanyWrite(
    (api, c, v: { id: string; input: LedgerUpdateInput }) => api.updateLedger(c, v.id, v.input),
    LEDGER_WRITE,
  );

export const useArchiveLedger = () =>
  useCompanyWrite((api, c, v: { id: string }) => api.archiveLedger(c, v.id), LEDGER_WRITE);

/**
 * Creates a business (with the starter chart). Not a company write: it works whichever company is selected, the
 * mirror included. Resolves with the new company once the company list is refreshed.
 */
export function useCreateCompany() {
  const client = useBooksApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CompanyCreateInput) => {
      const company = await client.createCompany(input);
      await qc.invalidateQueries({ queryKey: queryKeys.companies() });
      return company;
    },
  });
}

/** Opens the Demo business (building it, or with `reset` building it again); resolves once the list includes it. */
export function useOpenDemo() {
  const client = useBooksApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: DemoOpenInput) => {
      const company = await client.openDemo(input);
      await qc.invalidateQueries({ queryKey: queryKeys.companies() });
      return company;
    },
  });
}

/** Renames the selected business (the mirror is refused); the switcher and titles read the refreshed list. */
export const useRenameCompany = () =>
  useCompanyWrite((api, c, v: { name: string }) => api.renameCompany(c, v.name), "company");

/** Marks the selected business's onboarding finished (once). */
export const useCompleteOnboarding = () =>
  useCompanyWrite((api, c, _v: undefined) => api.completeOnboarding(c), "company");

/** An account adds a ledger and maybe an opening entry: every figure may change. */
const ACCOUNT_WRITE: Scope[] = [...LEDGER_WRITE, "sourceAccounts"];

export const useCreateSourceAccount = () =>
  useCompanyWrite((api, c, v: SourceAccountCreateInput) => api.createSourceAccount(c, v), ACCOUNT_WRITE);

/** Also `imports`: a changed starting balance changes an open import review's continuity line and offer. */
export const useUpdateSourceAccount = () =>
  useCompanyWrite(
    (api, c, v: { id: string; input: SourceAccountUpdateInput }) => api.updateSourceAccount(c, v.id, v.input),
    [...ACCOUNT_WRITE, "imports"],
  );

/** The starting-balance fix the engine offers for the account (null when none); idle without an account. */
export function useStartingBalanceFix(sourceAccountId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.startingBalanceFix(c ?? "", sourceAccountId),
    queryFn: c && sourceAccountId ? ({ signal }) => client.startingBalanceFix(c, sourceAccountId, signal) : skipToken,
  });
}

/**
 * Its variables are the pasted token: `gcTime: 0` drops the finished mutation from the cache at once, and the caller
 * calls `reset()` when it settles, so the token outlives neither the request nor the dialog.
 */
export const useSaveMercuryToken = () =>
  useCompanyWrite((api, c, v: { token: string }) => api.saveMercuryToken(c, v.token), MERCURY_WRITE, { gcTime: 0 });

export const useImportMercuryToken = () =>
  useCompanyWrite((api, c, _v: undefined) => api.importMercuryToken(c), MERCURY_WRITE);

export const useRemoveMercuryToken = () =>
  useCompanyWrite((api, c, _v: undefined) => api.removeMercuryToken(c), MERCURY_WRITE);

export const useTestMercuryConnection = () =>
  useCompanyWrite((api, c, _v: undefined) => api.testMercuryConnection(c), MERCURY_WRITE);

/** Saves the chosen Mercury details (and maybe the name): the profile and the company list change. */
export const useApplyMercuryProfile = () =>
  useCompanyWrite((api, c, v: MercuryProfileApplyInput) => api.applyMercuryProfile(c, v), "company");

/** Mapping can create a source account (and its ledger), so accounts and figures refresh too. */
const MERCURY_ACCOUNT_WRITE: Scope[] = [...ACCOUNT_WRITE, "mercury"];

export const useSetMercuryMapping = () =>
  useCompanyWrite(
    (api, c, v: { mercuryAccountId: string; choice: MercuryMappingChoice }) =>
      api.setMercuryMapping(c, v.mercuryAccountId, v.choice),
    MERCURY_ACCOUNT_WRITE,
  );

/** Every Sync this app starts for a company, wherever it is pressed: the header follows them all. */
const syncKey = (companyId: string | null) => ["mercury-sync", companyId] as const;

/** The answer to a Sync while one is already running (the schedule's, or one started elsewhere): not a failure. */
export const isSyncAlreadyRunning = (e: unknown): boolean => e instanceof ApiError && e.code === "SYNC_RUNNING";

/**
 * The one Sync: it may post entries, raise tasks and change any screen, so the whole company refreshes. Answered
 * `SYNC_RUNNING` (#70), it follows that run instead: the status reads "Syncing…" at once, so the 2 s poll starts,
 * and is read again; callers show no error for it (`isSyncAlreadyRunning`).
 */
export function useSyncMercury() {
  const c = useCompanyId();
  const qc = useQueryClient();
  const onError = (e: Error) => {
    if (!c || !isSyncAlreadyRunning(e)) return;
    const key = queryKeys.mercury(c, "sync-status");
    qc.setQueryData<MercurySyncStatus>(key, (old) => (old && !old.running ? { ...old, running: "sync" } : old));
    void qc.invalidateQueries({ queryKey: key });
  };
  return useCompanyWrite((api, company, _v: undefined) => api.syncMercury(company), "company", {
    mutationKey: syncKey(c),
    onError,
  });
}

/** Whether a Sync this app started for the selected company (header, Needs you, a saved token) is still going. */
export function useSyncPending(): boolean {
  return useIsMutating({ mutationKey: syncKey(useCompanyId()) }) > 0;
}

/** "Apply Mercury's change" on a cleanup task: the entry, its task and the sync status change. */
export const useApplyMercuryChange = () =>
  useCompanyWrite(
    (api, c, v: { mercuryId: string }) => api.applyMercuryChange(c, v.mercuryId),
    [...LEDGER_WRITE, "mercury"],
  );

/** "Use Mercury's" (recategorizes the entry) or "Keep ours" in the Mercury comparison. */
export const useShadowDecision = () =>
  useCompanyWrite(
    (api, c, v: { entryId: string; decision: ShadowDecision }) => api.decideShadow(c, v.entryId, v.decision),
    [...LEDGER_WRITE, "mercury"],
  );

/** "Pull again": reads Mercury Books' categorizations now (it also lifts a pause, or a freeze before Dec 31). */
export const usePullMercuryBooks = () =>
  useCompanyWrite((api, c, _v: undefined) => api.pullMercuryBooks(c), MERCURY_WRITE);

/** Saves a new categorization rule (it applies to rows staged from now on). */
export const useCreateRule = () =>
  useCompanyWrite((api, c, v: RuleInput) => api.createRule(c, v), [...MERCURY_WRITE, "rules", "imports"]);

// ---------- AI providers (app-wide, not per company: these work whichever business is selected) ----------

/** The providers with their status, the owner's choices, keys (last 4 only) and usage. Lists only: nothing is checked. */
export function useAiProviders() {
  const client = useBooksApi();
  return useQuery({ queryKey: queryKeys.ai("providers"), queryFn: ({ signal }) => client.aiProviders(signal) });
}

/**
 * The owner's AI choices only (which providers are on, which does what). Unlike `useAiProviders`, it probes no
 * provider, so a screen may read it without contacting anyone (ruling P17).
 */
export function useAiSettings() {
  const client = useBooksApi();
  return useQuery({ queryKey: queryKeys.ai("settings"), queryFn: ({ signal }) => client.aiSettings(signal) });
}

/** Each provider's runs since `since` (`YYYY-MM-DD`). */
export function useAiUsage(params: { since: IsoDate }) {
  const client = useBooksApi();
  return useQuery({ queryKey: queryKeys.ai("usage", params), queryFn: ({ signal }) => client.aiUsage(params, signal) });
}

/** An AI write: resolves after the provider list and usage are refreshed. */
function useAiWrite<V, R>(run: (client: BooksClient, vars: V) => Promise<R>, options: { gcTime?: number } = {}) {
  const client = useBooksApi();
  const qc = useQueryClient();
  return useMutation<R, Error, V>({
    ...options,
    mutationFn: async (vars) => {
      const result = await run(client, vars);
      await qc.invalidateQueries({ queryKey: queryKeys.ai() });
      return result;
    },
  });
}

/** Sends only the fields that change; turning a provider on is the owner's consent to send it files. */
export const useUpdateAiSettings = () => useAiWrite((api, v: AiSettingsPatch) => api.updateAiSettings(v));

/**
 * Its variables are the pasted key: `gcTime: 0` drops the finished mutation from the cache at once, and the caller
 * calls `reset()` when it settles, so the key outlives neither the request nor the dialog.
 */
export const useSetProviderKey = () =>
  useAiWrite((api, v: { providerId: AiProviderId; key: string }) => api.setAiProviderKey(v.providerId, v.key), {
    gcTime: 0,
  });

export const useRemoveProviderKey = () =>
  useAiWrite((api, v: { providerId: AiProviderId }) => api.removeAiProviderKey(v.providerId));

/** "Check again": the server may contact the provider (the owner asked); the list then shows the result. */
export const useCheckProvider = () =>
  useAiWrite((api, v: { providerId: AiProviderId }) => api.checkAiProvider(v.providerId));

/** "Test a run": one tiny request on the owner's demand; the list then shows it as the provider's last run. */
export const useTestProviderRun = () =>
  useAiWrite((api, v: { providerId: AiProviderId; companyId: string }) =>
    api.testAiProvider(v.providerId, v.companyId),
  );

/** The local model's settings (Ollama or LM Studio): reading them contacts no model. */
export function useLocalModelSettings() {
  const client = useBooksApi();
  return useQuery({
    queryKey: queryKeys.ai("local"),
    queryFn: ({ signal }) => client.localModelSettings(signal),
  });
}

/** Saves the local model's preset, address or models; the provider list and these settings then refresh together. */
export const useUpdateLocalModelSettings = () =>
  useAiWrite((api, v: LocalModelPatch) => api.updateLocalModelSettings(v));

// ---------- Statement import ----------

/** An account's imports, newest first; idle when `sourceAccountId` is null. */
export function useImportHistory(sourceAccountId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.imports(c ?? "", { history: sourceAccountId }),
    queryFn: c && sourceAccountId ? ({ signal }) => client.importHistory(c, { sourceAccountId }, signal) : skipToken,
  });
}

/** Every posted statement import of the business (any account), newest first. */
export function usePostedImports() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.imports(c ?? "", { history: "posted" }),
    queryFn: c ? ({ signal }) => client.importHistory(c, { status: "posted" }, signal) : skipToken,
  });
}

/** A batch's review (read only: the server contacts no AI provider for it); idle when `batchId` is null. */
export function useImportReview(batchId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.imports(c ?? "", { review: batchId }),
    queryFn: c && batchId ? ({ signal }) => client.importReview(c, batchId, signal) : skipToken,
  });
}

/** A staged CSV batch's headers and first rows for "Change columns"; idle when `batchId` is null. */
export function useImportCsvPreview(batchId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.imports(c ?? "", { csvPreview: batchId }),
    queryFn: c && batchId ? ({ signal }) => client.importCsvPreview(c, batchId, signal) : skipToken,
  });
}

/** A staged batch changes only the import screens (and the account's last import). */
const IMPORT_WRITE: Scope[] = ["imports", "sourceAccounts", "needsYou"];
/** Posting, undoing or a correction changes the books: every figure may change. */
const IMPORT_BOOKS_WRITE: Scope[] = [...LEDGER_WRITE, ...IMPORT_WRITE];

export const useUploadStatement = () =>
  useCompanyWrite(
    (api, c, v: { sourceAccountId: string; kind: ImportStatementKind; file: UploadFile }) => api.uploadStatement(c, v),
    IMPORT_WRITE,
  );

export const useApplyImportMapping = () =>
  useCompanyWrite(
    (api, c, v: { batchId: string; mapping: CsvMapping; saveProfile: boolean }) =>
      api.applyImportMapping(c, v.batchId, { mapping: v.mapping, saveProfile: v.saveProfile }),
    IMPORT_WRITE,
  );

export const useSetImportBalances = () =>
  useCompanyWrite(
    (api, c, v: { batchId: string; patch: ImportBalancesPatch }) => api.setImportBalances(c, v.batchId, v.patch),
    IMPORT_WRITE,
  );

export const useAcknowledgeImportSkips = () =>
  useCompanyWrite((api, c, v: { batchId: string }) => api.acknowledgeImportSkips(c, v.batchId), IMPORT_WRITE);

export const useEditImportRow = () =>
  useCompanyWrite(
    (api, c, v: { batchId: string; rowId: string; patch: ImportRowPatch }) =>
      api.editImportRow(c, v.batchId, v.rowId, v.patch),
    IMPORT_WRITE,
  );

export const useAddImportRow = () =>
  useCompanyWrite(
    (api, c, v: { batchId: string; input: ImportRowInput }) => api.addImportRow(c, v.batchId, v.input),
    IMPORT_WRITE,
  );

export const useSetImportTransfer = () =>
  useCompanyWrite(
    (api, c, v: { batchId: string; rowId: string; counterpartId: string | null }) =>
      api.setImportTransfer(c, v.batchId, v.rowId, v.counterpartId),
    IMPORT_WRITE,
  );

/** Categorizes a payee group (and may save a rule, which the Rules list shows). */
export const useCategorizeImportGroup = () =>
  useCompanyWrite(
    (api, c, v: { batchId: string; input: GroupCategorizeInput }) => api.categorizeImportGroup(c, v.batchId, v.input),
    [...IMPORT_WRITE, "mercury"],
  );

export const useDismissHeldRow = () =>
  useCompanyWrite(
    (api, c, v: { batchId: string; rowId: string }) => api.dismissHeldRow(c, v.batchId, v.rowId),
    IMPORT_WRITE,
  );

export const usePostHeldCorrection = () =>
  useCompanyWrite(
    (api, c, v: { batchId: string; rowId: string; input: HeldCorrectionInput }) =>
      api.postHeldCorrection(c, v.batchId, v.rowId, v.input),
    IMPORT_BOOKS_WRITE,
  );

/** "Read with <provider>": the owner asked, so the server sends the file to the chosen provider. */
export const useReadImportWithAi = () =>
  useCompanyWrite((api, c, v: { batchId: string }) => api.readImportWithAi(c, v.batchId), IMPORT_WRITE, {
    runsAi: true,
  });

/** "Suggest categories": the owner asked; nothing is categorized until a group is applied. */
export const useSuggestImportCategories = () =>
  useCompanyWrite((api, c, v: { batchId: string }) => api.suggestImportCategories(c, v.batchId), [], { runsAi: true });

/** Settings and Home list the staged Mercury batches (the sync status): posting or discarding one changes that list. */
export const usePostImport = () =>
  useCompanyWrite((api, c, v: { batchId: string }) => api.postImport(c, v.batchId), [...IMPORT_BOOKS_WRITE, "mercury"]);

/** Questions' "Suggest categories": "Categorize for you" on the rows waiting now. */
export const useCategorizeWaiting = () =>
  useCompanyWrite((api, c, _v: Record<string, never>) => api.categorizeWaiting(c), IMPORT_BOOKS_WRITE);

export const useDiscardImport = () =>
  useCompanyWrite((api, c, v: { batchId: string }) => api.discardImport(c, v.batchId), [...IMPORT_WRITE, "mercury"]);

export const useUndoImport = () =>
  useCompanyWrite((api, c, v: { batchId: string }) => api.undoImport(c, v.batchId), IMPORT_BOOKS_WRITE);

// ---------- Receipts ----------

/** The company's receipts with `status` (the inbox is `needsReview`), newest first. */
export function useReceipts(status: ReceiptStatus, enabled = true) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.receipts(c ?? "", { status }),
    queryFn: c && enabled ? ({ signal }) => client.receipts(c, { status }, signal) : skipToken,
  });
}

/** One receipt (its suggested category, its match); idle when `receiptId` is null. */
export function useReceipt(receiptId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.receipts(c ?? "", { id: receiptId }),
    queryFn: c && receiptId ? ({ signal }) => client.receipt(c, receiptId, signal) : skipToken,
  });
}

/** Where the selected company's stored file is served (for links, images and PDFs); null with no company. */
export function useFileUrl(): (fileId: string) => string | null {
  const client = useBooksApi();
  const c = useCompanyId();
  return (fileId) => (c ? client.fileUrl(c, fileId) : null);
}

/** A receipt write may attach or detach it: the inbox and the entry panel change, never a figure. */
const RECEIPT_WRITE: Scope[] = ["receipts", "entry"];

/** Uploads one receipt: the server reads it only when a receipt provider is on, then matches it. */
export const useUploadReceipt = () =>
  useCompanyWrite((api, c, v: { file: UploadFile }) => api.uploadReceipt(c, v.file), RECEIPT_WRITE, { runsAi: true });

export const useUpdateReceipt = () =>
  useCompanyWrite(
    (api, c, v: { receiptId: string; input: ReceiptFieldsInput }) => api.updateReceipt(c, v.receiptId, v.input),
    RECEIPT_WRITE,
  );

/** "Read with AI" (the owner asked): the receipt is sent to the receipt provider, when one is on. */
export const useExtractReceipt = () =>
  useCompanyWrite((api, c, v: { receiptId: string }) => api.extractReceipt(c, v.receiptId), RECEIPT_WRITE, {
    runsAi: true,
  });

export const useAttachReceipt = () =>
  useCompanyWrite(
    (api, c, v: { receiptId: string; entryId: string }) => api.attachReceipt(c, v.receiptId, v.entryId),
    RECEIPT_WRITE,
  );

export const useDetachReceipt = () =>
  useCompanyWrite((api, c, v: { receiptId: string }) => api.detachReceipt(c, v.receiptId), RECEIPT_WRITE);

export const useDismissReceipt = () =>
  useCompanyWrite((api, c, v: { receiptId: string }) => api.dismissReceipt(c, v.receiptId), RECEIPT_WRITE);

/** "Use suggested category": recategorizes the matched entry, so every figure may change. */
export const useApplyReceiptCategory = () =>
  useCompanyWrite(
    (api, c, v: { receiptId: string }) => api.applyReceiptCategory(c, v.receiptId),
    [...LEDGER_WRITE, "receipts"],
  );

// ---------- Categorization rules ----------

/** The company's rules in the order they are tried. */
export function useRules() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.rules(c ?? "", { list: true }),
    queryFn: c ? ({ signal }) => client.rules(c, signal) : skipToken,
  });
}

/** What a draft rule would change now (a read: nothing is saved); idle while `match` is null. */
export function useRulePreview(match: RuleMatch | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.rules(c ?? "", { preview: match }),
    queryFn: c && match ? ({ signal }) => client.previewRule(c, match, signal) : skipToken,
    placeholderData: (previous) => previous,
  });
}

/** A rule changes how statements are staged (the Rules list, staged imports, the Mercury comparison). */
const RULE_WRITE: Scope[] = ["rules", "imports", "mercury", "needsYou"];

/** Adds a rule (no `id`) or changes one (`id`: the whole rule is sent). */
export const useSaveRule = () =>
  useCompanyWrite(
    (api, c, v: { id?: string; input: RuleInput }) =>
      v.id === undefined ? api.createRule(c, v.input) : api.updateRule(c, v.id, v.input),
    RULE_WRITE,
  );

/** Sends every rule's id in the new order. */
export const useReorderRules = () =>
  useCompanyWrite((api, c, v: { ids: string[] }) => api.reorderRules(c, v.ids), RULE_WRITE);

/** "Save and apply": categorizes the matching transactions, so every figure may change. */
export const useApplyRule = () =>
  useCompanyWrite((api, c, v: { id: string }) => api.applyRule(c, v.id), [...LEDGER_WRITE, ...RULE_WRITE]);

// ---------- Tax lines ----------

/** A form's line catalog for a year (or the latest earlier one); idle when `params` is null. */
export function useTaxCatalog(params: TaxQuery | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "catalog", ...params }),
    queryFn: c && params ? ({ signal }) => client.taxCatalog(c, params, signal) : skipToken,
  });
}

/** Every P&L ledger (and active balance-sheet ones) with its line on the form; idle when `params` is null. */
export function useTaxMapping(params: TaxQuery | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "mapping", ...params }),
    queryFn: c && params ? ({ signal }) => client.taxMapping(c, params, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** The books by form line for a year; idle when `params` is null. */
export function useTaxSummary(params: TaxSummaryQuery | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "summary", ...params }),
    queryFn: c && params ? ({ signal }) => client.taxSummary(c, params, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** Where the selected company's tax summary CSV downloads from; null with no company. */
export function useTaxSummaryCsvUrl(): (params: TaxSummaryQuery) => string | null {
  const client = useBooksApi();
  const c = useCompanyId();
  return (params) => (c ? client.taxSummaryCsvUrl(c, params) : null);
}

/** The year-end checklist for a tax year: what's left before the books are tax-ready. */
export function useYearEnd(year: number) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "yearEnd", year }),
    queryFn: c ? ({ signal }) => client.yearEnd(c, year, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/**
 * The owner's line for a ledger, for one year or every year. The server clears each year's own choice an every-year
 * line applies to (in the same transaction), so "Every year" holds in every year whose form has that line.
 */
export const useSetTaxLine = () => useCompanyWrite((api, c, v: TaxLineChoice) => api.setTaxLine(c, v), YEAR_END_WRITE);

// ---------- Estimated tax and tax money ----------

/** The year's estimated-tax due dates; `year` undefined is the one Home shows today. */
export function useEstimatedTax(year: number | undefined) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "estimated", year }),
    queryFn: c ? ({ signal }) => client.estimatedTax(c, year, signal) : skipToken,
  });
}

/** Home's tax money: the due dates with the owner's amounts and the arithmetic against the tax account. */
export function useTaxMoney(year?: number) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "money", year }),
    queryFn: c ? ({ signal }) => client.taxMoney(c, year, signal) : skipToken,
  });
}

/** The words for the owner's accountant: their name once entered, "your accountant" while loading or on error. */
export function useAccountantWords(): AccountantWords {
  const money = useTaxMoney();
  return accountantWords(money.data?.accountantName ?? null);
}

/** What the owner entered for tax money: the account, the rate and the year's amounts. */
export function useTaxMoneySettings(year: number | undefined) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "moneySettings", year }),
    queryFn: c ? ({ signal }) => client.taxMoneySettings(c, year, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** Saves only the fields sent; Home's card follows. */
export const useUpdateTaxMoneySettings = () =>
  useCompanyWrite((api, c, v: TaxMoneySettingsBody) => api.updateTaxMoneySettings(c, v), ["tax"]);

/** Mark an estimated-tax installment paid on a date, or clear the mark (`paidOn: null`). */
export const useSetTaxMoneyPaid = () =>
  useCompanyWrite((api, c, v: TaxMoneyPaidBody) => api.setTaxMoneyPaid(c, v), ["tax"]);

// ---------- Payees and 1099 contractors ----------

/** The company's payees, TINs masked. */
export function usePayees() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "payees" }),
    queryFn: c ? ({ signal }) => client.payees(c, signal) : skipToken,
  });
}

/** Payee keys of the year not yet on a payee, largest total first; idle when `year` is null. */
export function usePayeeCandidates(year: number | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "payeeCandidates", year }),
    queryFn: c && year !== null ? ({ signal }) => client.payeeCandidates(c, year, signal) : skipToken,
  });
}

/** Who needs a Form 1099-NEC for the year. */
export function useContractors(year: number) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "contractors", year }),
    queryFn: c ? ({ signal }) => client.contractors(c, year, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/**
 * Create (no `id`) or update a payee; the contractor list and candidates follow. Its variables may hold a typed TIN:
 * `gcTime: 0` drops the finished mutation from the cache at once, and the caller calls `reset()` when it settles, so
 * the TIN outlives neither the request nor the panel.
 */
export const useSavePayee = () =>
  useCompanyWrite(
    (api, c, v: { id?: string; input: PayeeInput }) =>
      v.id === undefined ? api.createPayee(c, v.input) : api.updatePayee(c, v.id, v.input),
    YEAR_END_WRITE,
    { gcTime: 0 },
  );

/**
 * One payee's full TIN, asked for by the owner (the server audits it). Not a query: nothing caches it, so it lives
 * only in the caller's state.
 */
/** The prior-period corrections dated in the window (both ends optional). */
export function usePriorPeriodCorrections(range: CorrectionsQuery) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.tax(c ?? "", { part: "corrections", ...range }),
    queryFn: c ? ({ signal }) => client.priorPeriodCorrections(c, range, signal) : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** Where the selected company's corrections CSV downloads from; null with no company. */
export function usePriorPeriodCorrectionsCsvUrl(): (range: CorrectionsQuery) => string | null {
  const client = useBooksApi();
  const c = useCompanyId();
  return (range) => (c ? client.priorPeriodCorrectionsCsvUrl(c, range) : null);
}

/** Fetches the selected company's CPA package (a zip); not cached, and it changes nothing the screens show. */
export function useCpaPackage(): (q: CpaPackageQuery) => Promise<DownloadedFile> {
  const client = useBooksApi();
  const c = useCompanyId();
  return (q) => {
    if (!c) return Promise.reject(new ApiError(0, "NO_COMPANY", "No company is selected"));
    return client.cpaPackage(c, q);
  };
}

/** Fetches the selected company's files for QuickBooks (a zip) for a date range; not cached, it changes nothing. */
export function useQuickBooksFiles(): (q: QuickBooksFilesQuery) => Promise<DownloadedFile> {
  const client = useBooksApi();
  const c = useCompanyId();
  return (q) => {
    if (!c) return Promise.reject(new ApiError(0, "NO_COMPANY", "No company is selected"));
    return client.quickBooksFiles(c, q);
  };
}

export function useRevealTin(): (payeeId: string) => Promise<{ tin: string }> {
  const client = useBooksApi();
  const c = useCompanyId();
  return (payeeId) => {
    if (!c) return Promise.reject(new ApiError(0, "NO_COMPANY", "No company is selected"));
    return client.revealTin(c, payeeId);
  };
}

// ---------- Reconciliation ----------

/**
 * The bank and card accounts to reconcile (archived last), each with its open periods (after the close date, through
 * last month) that don't match the bank (`mismatchedOpen`) and that have no statement yet (`noStatementOpen`).
 */
export function useReconciliationAccounts(enabled = true) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.reconciliation(c ?? "", { part: "accounts" }),
    queryFn: c && enabled ? ({ signal }) => client.reconciliationAccounts(c, signal) : skipToken,
  });
}

/** Several accounts' periods for one `year`, each cached as `useReconciliationPeriods` caches it; idle while `year` is null. */
export function useReconciliationPeriodsOf(sourceAccountIds: string[], year: number | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQueries({
    queries: sourceAccountIds.map((sourceAccountId) => ({
      queryKey: queryKeys.reconciliation(c ?? "", { part: "periods", sourceAccountId, year }),
      queryFn:
        c && year !== null
          ? ({ signal }: { signal: AbortSignal }) => client.reconciliationPeriods(c, sourceAccountId, year, signal)
          : skipToken,
    })),
  });
}

/** An account's periods for `year`; idle until both are known. */
export function useReconciliationPeriods(sourceAccountId: string | null, year: number | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.reconciliation(c ?? "", { part: "periods", sourceAccountId, year }),
    queryFn:
      c && sourceAccountId && year !== null
        ? ({ signal }) => client.reconciliationPeriods(c, sourceAccountId, year, signal)
        : skipToken,
    placeholderData: keepWithinCompany(c),
  });
}

/** The register of the account's period ending `end`; idle while either is null. */
export function useReconciliationRegister(sourceAccountId: string | null, end: IsoDate | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.reconciliation(c ?? "", { part: "register", sourceAccountId, end }),
    queryFn:
      c && sourceAccountId && end
        ? ({ signal }) => client.reconciliationRegister(c, sourceAccountId, end, signal)
        : skipToken,
  });
}

/** The diff finder for the period ending `end`; idle while either is null (it runs only when asked for). */
export function useReconciliationDifferences(sourceAccountId: string | null, end: IsoDate | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.reconciliation(c ?? "", { part: "differences", sourceAccountId, end }),
    queryFn:
      c && sourceAccountId && end
        ? ({ signal }) => client.reconciliationDifferences(c, sourceAccountId, end, signal)
        : skipToken,
  });
}

/** A reconciliation write changes the periods, Home's count, the close checklist's line and Year end's bank item. */
const RECONCILE_WRITE: Scope[] = ["reconciliation", "dashboard", "needsYou", "checklist", "tax"];

export const useSetStatementBalance = () =>
  useCompanyWrite(
    (api, c, v: { sourceAccountId: string } & ReconcileStatementInput) =>
      api.setStatementBalance(c, v.sourceAccountId, { endDate: v.endDate, endingCents: v.endingCents }),
    RECONCILE_WRITE,
  );

export const useUnmarkReconciled = () =>
  useCompanyWrite(
    (api, c, v: { sourceAccountId: string; endDate: IsoDate }) => api.unmarkReconciled(c, v.sourceAccountId, v.endDate),
    RECONCILE_WRITE,
  );

// ---------- Invoices ----------

/** One invoice with its lines, payments and Mercury's view; idle while `invoiceId` is null. */
export function useInvoice(invoiceId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.invoices(c ?? "", { part: "detail", invoiceId }),
    queryFn: c && invoiceId ? ({ signal }) => client.invoice(c, invoiceId, signal) : skipToken,
  });
}

/** The deposits that could pay the invoice, best first; idle while `invoiceId` is null. */
export function useInvoiceSuggestions(invoiceId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.invoices(c ?? "", { part: "suggestions", invoiceId }),
    queryFn: c && invoiceId ? ({ signal }) => client.invoiceSuggestions(c, invoiceId, signal) : skipToken,
  });
}

/** Open-period deposits nothing is applied to, each with the open invoice it fits best. */
export function useUnmatchedDeposits() {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.invoices(c ?? "", { part: "unmatched" }),
    queryFn: c ? ({ signal }) => client.unmatchedDeposits(c, {}, signal) : skipToken,
  });
}

/**
 * What matching the deposit to the invoice would book, worked out by the server's match code; idle while either is
 * null. Refused (409) as the match itself would be. In no write scope (`queryKeys.invoiceMatchPreview`): the match's
 * own refresh must not ask it again for the deposit it just matched.
 */
export function useMatchPreview(invoiceId: string | null, bankTransactionId: string | null) {
  const client = useBooksApi();
  const c = useCompanyId();
  return useQuery({
    queryKey: queryKeys.invoiceMatchPreview(c ?? "", invoiceId, bankTransactionId),
    queryFn:
      c && invoiceId && bankTransactionId
        ? ({ signal }) => client.matchPreview(c, invoiceId, bankTransactionId, signal)
        : skipToken,
    gcTime: 0,
    staleTime: 0,
  });
}

/** A match or unmatch recategorizes the deposit (every figure may move) and changes what the invoice owes. */
const INVOICE_PAYMENT_WRITE: Scope[] = [...LEDGER_WRITE, "invoices"];

export const useMatchInvoicePayment = () =>
  useCompanyWrite(
    (api, c, v: { invoiceId: string } & InvoiceMatchInput) =>
      api.matchInvoicePayment(c, v.invoiceId, {
        bankTransactionId: v.bankTransactionId,
        ...(v.ledgerForUnmapped ? { ledgerForUnmapped: v.ledgerForUnmapped } : {}),
      }),
    INVOICE_PAYMENT_WRITE,
  );

export const useUnmatchInvoicePayment = () =>
  useCompanyWrite(
    (api, c, v: { invoiceId: string; applicationId: string }) =>
      api.unmatchInvoicePayment(c, v.invoiceId, v.applicationId),
    INVOICE_PAYMENT_WRITE,
  );

/** "Sync invoices from Mercury": reads Mercury Invoicing once, on the owner's press. */
export const useSyncInvoices = () =>
  useCompanyWrite((api, c, _v: undefined) => api.syncInvoices(c), ["invoices", "needsYou"]);
