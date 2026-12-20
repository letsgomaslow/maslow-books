import type {
  AiProviderId,
  AiProviderStatus,
  AiProviders,
  AiSettings,
  AiSettingsPatch,
  AiTestRun,
  AiUsageSummary,
  ApiErrorBody,
  BatchReview,
  BooksPullResult,
  BooksStartDateStatus,
  BusinessProfile,
  BusinessProfilePatch,
  CardPaidInput,
  CardPaidPreview,
  CardPaidResult,
  CardPaymentWorksheet,
  CategorizationSnapshot,
  CategorizeEntriesInput,
  CategorizeEntriesResult,
  CategorizeOutcome,
  CategorySuggestions,
  CloseChecklist,
  Company,
  CompanyCreateInput,
  ContractorSummary,
  CorrectionInput,
  CorrectionsQuery,
  CpaPackageQuery,
  CsvPreview,
  Dashboard,
  DashboardRange,
  DataLocation,
  DataLocationKey,
  DemoOpenInput,
  DepositCandidate,
  EntryDetail,
  EntryTagsInput,
  EstimatedTaxDates,
  GroupCategorizeInput,
  GroupCategorizeResult,
  HeldCorrectionInput,
  HeldCorrectionResult,
  ImportBalancesPatch,
  ImportBatchStatus,
  ImportHistoryRow,
  ImportMappingInput,
  ImportPostResult,
  ImportRowAdded,
  ImportRowInput,
  ImportRowPatch,
  ImportStatementKind,
  ImportTransferChoice,
  ImportUndoResult,
  ImportUploadResult,
  InvoiceDetail,
  InvoiceFilter,
  InvoiceMatchInput,
  InvoiceMatchPreview,
  InvoiceRow,
  InvoiceSyncResult,
  IsoDate,
  JournalFilter,
  JournalRow,
  LedgerCreateInput,
  LedgerNode,
  LedgerUpdateInput,
  LineFilter,
  LineResult,
  ListResult,
  LocalModelPatch,
  LocalModelSettingsBody,
  ManualEntryInput,
  MappingApplied,
  MercuryAccount,
  MercuryAttachmentsResult,
  MercuryChangeApplied,
  MercuryConnection,
  MercuryMappingChoice,
  MercuryProfileApplyInput,
  MercuryProfileApplyResult,
  MercuryProfileSuggestion,
  MercurySyncResult,
  MercurySyncStatus,
  NeedsYou,
  Payee,
  PayeeCandidate,
  PayeeInput,
  PriorPeriodCorrection,
  QuickBooksFilesQuery,
  Receipt,
  ReceiptFieldsInput,
  ReceiptStatus,
  ReceiptUploadResult,
  ReconcileDifferences,
  ReconcileEndQuery,
  ReconcileRegister,
  ReconcileStatementInput,
  ReconcileYearQuery,
  ReconciliationAccount,
  ReconciliationPeriod,
  ReportKind,
  Reports,
  ReviewStatus,
  Rule,
  RuleApplyResult,
  RuleInput,
  RuleMatch,
  RulePreview,
  RuleSuggestion,
  ShadowDecision,
  ShadowDecisionResult,
  ShadowFilter,
  ShadowReport,
  SourceAccount,
  SourceAccountCreateInput,
  SourceAccountUpdateInput,
  SplitInput,
  StartingBalanceFix,
  TagCreateInput,
  TagGroupList,
  TagPatch,
  Task,
  TaskRefreshResult,
  TaskStatus,
  TaxCatalogChoice,
  TaxLineChoice,
  TaxMapping,
  TaxMoney,
  TaxMoneyPaidBody,
  TaxMoneySettings,
  TaxMoneySettingsBody,
  TaxQuery,
  TaxSummary,
  TaxSummaryQuery,
  TransactionFilter,
  TransactionRow,
  UnmatchedDeposit,
  UnmatchedDepositsRange,
  YearEndChecklist,
} from "./types";

/** A failed API call: the server's `{ error: { code, message, details } }`, or `HTTP_<status>` when there is none. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type QueryValue = string | number | boolean | readonly string[] | undefined | null;

/** `?a=1&b=x,y`, skipping undefined, null, empty strings and empty lists. */
export function toQuery(params: object): string {
  const search = new URLSearchParams();
  for (const [key, raw] of Object.entries(params) as [string, QueryValue][]) {
    if (raw === undefined || raw === null || raw === "") continue;
    if (Array.isArray(raw)) {
      if (raw.length > 0) search.set(key, raw.join(","));
    } else {
      search.set(key, String(raw));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

function isErrorBody(body: unknown): body is ApiErrorBody {
  if (typeof body !== "object" || body === null || !("error" in body)) return false;
  const error = (body as { error: unknown }).error;
  return typeof error === "object" && error !== null && "code" in error && "message" in error;
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export interface ClientOptions {
  /** Where the API is mounted, e.g. `/api`. */
  baseUrl: string;
  fetch?: typeof fetch;
}

/** A `fetch` that never got an answer (server stopped, no network) is `UNREACHABLE`; an abort stays an abort. */
function networkFailure(e: unknown): unknown {
  if (typeof e === "object" && e !== null && "name" in e && e.name === "AbortError") return e;
  return new ApiError(0, "UNREACHABLE", "Can't reach Maslow Books. It may have stopped.");
}

/** Sends `init` to `path` under the base URL; the parsed body, or an `ApiError` for a non-2xx answer. */
function sender(opts: ClientOptions) {
  const base = opts.baseUrl.replace(/\/+$/, "");
  return async <T>(path: string, init: RequestInit): Promise<T> => {
    const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, init);
    } catch (e) {
      throw networkFailure(e);
    }
    const parsed = await readBody(res);
    if (!res.ok) {
      if (isErrorBody(parsed)) {
        throw new ApiError(res.status, parsed.error.code, parsed.error.message, parsed.error.details);
      }
      throw new ApiError(res.status, `HTTP_${res.status}`, `Request failed (${res.status} ${res.statusText})`.trim());
    }
    return parsed as T;
  };
}

function requester(opts: ClientOptions) {
  const send = sender(opts);
  return async <T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> => {
    const init: RequestInit = { method, headers: { accept: "application/json" } };
    // A superseded or unmounted query aborts its request instead of leaving it to run on the server.
    if (signal) init.signal = signal;
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { ...init.headers, "content-type": "application/json" };
    }
    return send<T>(path, init);
  };
}

/** A statement file to upload: its bytes and its name. */
export interface UploadFile {
  name: string;
  /** A `File` (or any Blob). */
  data: Blob;
}

const UPLOAD_TYPES: [RegExp, string][] = [
  [/\.pdf$/i, "application/pdf"],
  [/\.png$/i, "image/png"],
  [/\.jpe?g$/i, "image/jpeg"],
  [/\.webp$/i, "image/webp"],
  [/\.gif$/i, "image/gif"],
];

/**
 * The request type by the file's extension (browsers often give a `.csv` no type): PDF, an image, else CSV. The
 * server sniffs the bytes.
 */
export const uploadType = (name: string): string => UPLOAD_TYPES.find(([re]) => re.test(name))?.[1] ?? "text/csv";

/** POSTs the file's raw bytes with its name in `X-File-Name` (URI-encoded). */
function uploader(opts: ClientOptions) {
  const send = sender(opts);
  return <T>(path: string, file: UploadFile): Promise<T> =>
    send<T>(path, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": uploadType(file.name),
        "x-file-name": encodeURIComponent(file.name),
      },
      body: file.data,
    });
}

/** A file the server sends to save: its bytes and the name it gives it (`Content-Disposition`), if any. */
export interface DownloadedFile {
  fileName: string | null;
  blob: Blob;
}

/** `filename="x.zip"` from a `Content-Disposition` header. */
const fileNameOf = (header: string | null): string | null => /filename="([^"]+)"/.exec(header ?? "")?.[1] ?? null;

/** GETs a file (not JSON): its bytes and name, or an `ApiError` from the server's error body. */
function downloader(opts: ClientOptions) {
  const base = opts.baseUrl.replace(/\/+$/, "");
  return async (path: string): Promise<DownloadedFile> => {
    const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { method: "GET" });
    } catch (e) {
      throw networkFailure(e);
    }
    if (!res.ok) {
      const parsed = await readBody(res);
      if (isErrorBody(parsed)) {
        throw new ApiError(res.status, parsed.error.code, parsed.error.message, parsed.error.details);
      }
      throw new ApiError(res.status, `HTTP_${res.status}`, `Request failed (${res.status} ${res.statusText})`.trim());
    }
    return { fileName: fileNameOf(res.headers.get("content-disposition")), blob: await res.blob() };
  };
}

/**
 * Typed calls for every route of the local API. Company-scoped calls take the company id first; reads take an
 * optional `AbortSignal` last (TanStack Query's, so a superseded query cancels its fetch).
 */
export function createBooksClient(opts: ClientOptions) {
  const call = requester(opts);
  const get = <T>(path: string, signal?: AbortSignal) => call<T>("GET", path, undefined, signal);
  const co = (companyId: string, path: string) => `/companies/${encodeURIComponent(companyId)}${path}`;
  const id = encodeURIComponent;
  const base = opts.baseUrl.replace(/\/+$/, "");
  return {
    ...importCalls(call, uploader(opts), co),
    ...receiptCalls(call, uploader(opts), co),
    ...taxCalls(call, co, base),
    ...packageCalls(call, downloader(opts), co, base),
    ...reconcileCalls(call, co),
    /** Where a stored file (a statement or receipt) is served, for links, images and `<object>`. */
    fileUrl: (c: string, fileId: string) => `${base}${co(c, `/files/${id(fileId)}`)}`,
    companies: (signal?: AbortSignal) => get<Company[]>("/companies", signal),
    createCompany: (input: CompanyCreateInput) => call<Company>("POST", "/companies", input),
    /** The Demo business (built on first use; `reset` deletes it and builds it again). */
    openDemo: (input: DemoOpenInput = {}) => call<Company>("POST", "/companies/demo", input),
    renameCompany: (c: string, name: string) => call<Company>("PUT", co(c, "/name"), { name }),
    completeOnboarding: (c: string) => call<undefined>("POST", co(c, "/onboarding/complete")),
    transactions: (c: string, filter: TransactionFilter = {}, signal?: AbortSignal) =>
      get<ListResult<TransactionRow>>(co(c, `/transactions${toQuery(filter)}`), signal),
    entry: (c: string, entryId: string, signal?: AbortSignal) =>
      get<EntryDetail>(co(c, `/entries/${id(entryId)}`), signal),
    recategorize: (c: string, entryId: string, splits: SplitInput[]) =>
      call<{ prior: CategorizationSnapshot }>("PUT", co(c, `/entries/${id(entryId)}/categorization`), { splits }),
    restoreCategorization: (c: string, snapshot: CategorizationSnapshot) =>
      call<undefined>("POST", co(c, `/entries/${id(snapshot.entryId)}/categorization/restore`), snapshot),
    categorizeEntries: (c: string, input: CategorizeEntriesInput) =>
      call<CategorizeEntriesResult>("POST", co(c, "/entries/categorize"), input),
    undoCategorizeEntries: (c: string, picked: CategorizeEntriesResult) =>
      call<undefined>("POST", co(c, "/entries/categorize/undo"), picked),
    setReview: (c: string, body: { entryIds: string[]; status: ReviewStatus }) =>
      call<{ updated: number }>("POST", co(c, "/entries/review"), body),
    journalEntries: (c: string, filter: JournalFilter = {}, signal?: AbortSignal) =>
      get<ListResult<JournalRow>>(co(c, `/journal-entries${toQuery(filter)}`), signal),
    createManualEntry: (c: string, input: ManualEntryInput) =>
      call<{ id: string }>("POST", co(c, "/journal-entries"), input),
    updateManualEntry: (c: string, entryId: string, input: ManualEntryInput) =>
      call<{ id: string }>("PUT", co(c, `/journal-entries/${id(entryId)}`), input),
    deleteManualEntry: (c: string, entryId: string) =>
      call<undefined>("DELETE", co(c, `/journal-entries/${id(entryId)}`)),
    postCorrection: (c: string, input: CorrectionInput) => call<{ id: string }>("POST", co(c, "/corrections"), input),
    ledgers: (c: string, signal?: AbortSignal) => get<LedgerNode[]>(co(c, "/ledgers"), signal),
    createLedger: (c: string, input: LedgerCreateInput) => call<{ id: string }>("POST", co(c, "/ledgers"), input),
    updateLedger: (c: string, ledgerId: string, input: LedgerUpdateInput) =>
      call<{ id: string }>("PUT", co(c, `/ledgers/${id(ledgerId)}`), input),
    archiveLedger: (c: string, ledgerId: string) =>
      call<{ id: string }>("POST", co(c, `/ledgers/${id(ledgerId)}/archive`)),
    report: <K extends ReportKind>(c: string, kind: K, params: Reports[K]["params"], signal?: AbortSignal) =>
      get<Reports[K]["result"]>(co(c, `/reports/${kind}${toQuery(params)}`), signal),
    lineEntries: (c: string, filter: LineFilter, signal?: AbortSignal) =>
      get<LineResult>(co(c, `/line-entries${toQuery(filter)}`), signal),
    dashboard: (c: string, range: DashboardRange, signal?: AbortSignal) =>
      get<Dashboard>(co(c, `/dashboard${toQuery(range)}`), signal),
    needsYou: (c: string, signal?: AbortSignal) => get<NeedsYou>(co(c, "/needs-you"), signal),
    tasks: (c: string, filter: { status?: TaskStatus } = {}, signal?: AbortSignal) =>
      get<Task[]>(co(c, `/tasks${toQuery(filter)}`), signal),
    refreshTasks: (c: string, body: { asOf?: IsoDate } = {}) =>
      call<TaskRefreshResult>("POST", co(c, "/tasks/refresh"), body),
    setTaskStatus: (c: string, taskId: string, status: TaskStatus) =>
      call<{ id: string; status: TaskStatus }>("PATCH", co(c, `/tasks/${id(taskId)}`), { status }),
    checklist: (c: string, date: IsoDate, signal?: AbortSignal) =>
      get<CloseChecklist>(co(c, `/close/checklist${toQuery({ date })}`), signal),
    closeBooks: (c: string, date: IsoDate) => call<{ closeDate: IsoDate }>("POST", co(c, "/close"), { date }),
    reopenBooks: (c: string, date: IsoDate) => call<{ closeDate: IsoDate }>("POST", co(c, "/close/reopen"), { date }),
    setTaxesFiledThrough: (c: string, date: IsoDate | null) =>
      call<{ taxesFiledThrough: IsoDate | null }>("PUT", co(c, "/taxes-filed-through"), { date }),
    ...invoiceCalls(call, co),
    ...cardPaymentCalls(call, co, base),
    ...tagCalls(call, co),
    businessProfile: (c: string, signal?: AbortSignal) => get<BusinessProfile>(co(c, "/business-profile"), signal),
    updateBusinessProfile: (c: string, patch: BusinessProfilePatch) =>
      call<BusinessProfile>("PUT", co(c, "/business-profile"), patch),
    booksStartDate: (c: string, signal?: AbortSignal) => get<BooksStartDateStatus>(co(c, "/books-start-date"), signal),
    setBooksStartDate: (c: string, date: IsoDate) =>
      call<BooksStartDateStatus>("PUT", co(c, "/books-start-date"), { date }),
    sourceAccounts: (c: string, signal?: AbortSignal) => get<SourceAccount[]>(co(c, "/source-accounts"), signal),
    createSourceAccount: (c: string, input: SourceAccountCreateInput) =>
      call<SourceAccount>("POST", co(c, "/source-accounts"), input),
    updateSourceAccount: (c: string, accountId: string, input: SourceAccountUpdateInput) =>
      call<SourceAccount>("PUT", co(c, `/source-accounts/${id(accountId)}`), input),
    startingBalanceFix: (c: string, accountId: string, signal?: AbortSignal) =>
      get<StartingBalanceFix | null>(co(c, `/source-accounts/${id(accountId)}/starting-balance-fix`), signal),
    mercuryConnection: (c: string, signal?: AbortSignal) =>
      get<MercuryConnection>(co(c, "/mercury/connection"), signal),
    saveMercuryToken: (c: string, token: string) => call<MercuryConnection>("PUT", co(c, "/mercury/token"), { token }),
    importMercuryToken: (c: string) => call<MercuryConnection>("POST", co(c, "/mercury/token/import-env")),
    removeMercuryToken: (c: string) => call<MercuryConnection>("DELETE", co(c, "/mercury/token")),
    testMercuryConnection: (c: string) => call<MercuryConnection>("POST", co(c, "/mercury/connection/test")),
    mercuryProfileSuggestion: (c: string, signal?: AbortSignal) =>
      get<MercuryProfileSuggestion>(co(c, "/mercury/profile-suggestion"), signal),
    mercuryAccounts: (c: string, signal?: AbortSignal) => get<MercuryAccount[]>(co(c, "/mercury/accounts"), signal),
    setMercuryMapping: (c: string, mercuryAccountId: string, choice: MercuryMappingChoice) =>
      call<MercuryAccount>("PUT", co(c, `/mercury/accounts/${id(mercuryAccountId)}/mapping`), choice),
    syncMercury: (c: string) => call<MercurySyncResult>("POST", co(c, "/mercury/sync")),
    mercuryComparison: (c: string, params: { filter?: ShadowFilter }, signal?: AbortSignal) =>
      get<ShadowReport>(co(c, `/mercury/comparison${toQuery(params)}`), signal),
    decideShadow: (c: string, entryId: string, decision: ShadowDecision) =>
      call<ShadowDecisionResult>(
        "POST",
        co(c, `/mercury/comparison/${id(entryId)}/${decision === "useMercury" ? "use-mercury" : "keep-ours"}`),
      ),
    pullMercuryBooks: (c: string) => call<BooksPullResult>("POST", co(c, "/mercury/books-pull"), {}),
    ruleSuggestion: (c: string, entryId: string, signal?: AbortSignal) =>
      get<RuleSuggestion>(co(c, `/entries/${id(entryId)}/rule-suggestion`), signal),
    createRule: (c: string, input: RuleInput) => call<Rule>("POST", co(c, "/rules"), input),
    rules: (c: string, signal?: AbortSignal) => get<Rule[]>(co(c, "/rules"), signal),
    updateRule: (c: string, ruleId: string, input: RuleInput) =>
      call<Rule>("PUT", co(c, `/rules/${id(ruleId)}`), input),
    /** The rules in `ids` order first (all of them, in the new order); answers with every rule. */
    reorderRules: (c: string, ids: string[]) => call<Rule[]>("POST", co(c, "/rules/reorder"), { ids }),
    previewRule: (c: string, match: RuleMatch, signal?: AbortSignal) =>
      call<RulePreview>("POST", co(c, "/rules/preview"), { match }, signal),
    applyRule: (c: string, ruleId: string) => call<RuleApplyResult>("POST", co(c, `/rules/${id(ruleId)}/apply`)),
    mercurySyncStatus: (c: string, signal?: AbortSignal) =>
      get<MercurySyncStatus>(co(c, "/mercury/sync/status"), signal),
    applyMercuryChange: (c: string, mercuryId: string) =>
      call<MercuryChangeApplied>("POST", co(c, `/mercury/changes/${id(mercuryId)}/apply`)),
    applyMercuryProfile: (c: string, input: MercuryProfileApplyInput) =>
      call<MercuryProfileApplyResult>("POST", co(c, "/mercury/profile-suggestion/apply"), input),
    /** Reads Mercury (one call per bank line): only sent when "Receipts in Mercury" is opened. */
    mercuryAttachments: (c: string, entryId: string, signal?: AbortSignal) =>
      get<MercuryAttachmentsResult>(co(c, `/entries/${id(entryId)}/mercury-attachments`), signal),
    dataLocation: (signal?: AbortSignal) => get<DataLocation>("/data-location", signal),
    revealDataLocation: (which: DataLocationKey) => call<undefined>("POST", "/data-location/reveal", { which }),
    aiProviders: (signal?: AbortSignal) => get<AiProviders>("/ai/providers", signal),
    /** The owner's AI choices alone: no provider is probed for them. */
    aiSettings: (signal?: AbortSignal) => get<AiSettings>("/ai/settings", signal),
    updateAiSettings: (patch: AiSettingsPatch) => call<AiSettings>("PUT", "/ai/settings", patch),
    setAiProviderKey: (providerId: AiProviderId, key: string) =>
      call<undefined>("PUT", `/ai/providers/${id(providerId)}/key`, { key }),
    removeAiProviderKey: (providerId: AiProviderId) => call<undefined>("DELETE", `/ai/providers/${id(providerId)}/key`),
    checkAiProvider: (providerId: AiProviderId) =>
      call<AiProviderStatus>("POST", `/ai/providers/${id(providerId)}/check`),
    /** "Test a run": one tiny request through the real path, recorded against business `companyId`. */
    testAiProvider: (providerId: AiProviderId, companyId: string) =>
      call<AiTestRun>("POST", `/ai/providers/${id(providerId)}/test`, { companyId }),
    /** The local model's address, preset and models, with the presets' addresses. Contacts no model. */
    localModelSettings: (signal?: AbortSignal) => get<LocalModelSettingsBody>("/ai/local", signal),
    /** Saves a preset, a typed address (on this computer only, or a 422) or the models. Probes nothing. */
    updateLocalModelSettings: (patch: LocalModelPatch) => call<LocalModelSettingsBody>("PUT", "/ai/local", patch),
    aiUsage: (params: { since?: IsoDate } = {}, signal?: AbortSignal) =>
      get<AiUsageSummary[]>(`/ai/usage${toQuery(params)}`, signal),
  };
}

type Call = ReturnType<typeof requester>;
type Upload = ReturnType<typeof uploader>;

/** The statement import routes (`/companies/:id/imports…`). */
function importCalls(call: Call, upload: Upload, co: (companyId: string, path: string) => string) {
  const get = <T>(path: string, signal?: AbortSignal) => call<T>("GET", path, undefined, signal);
  const b = (c: string, batchId: string, path = "") => co(c, `/imports/${encodeURIComponent(batchId)}${path}`);
  const row = (rowId: string) => encodeURIComponent(rowId);
  return {
    uploadStatement: (c: string, v: { sourceAccountId: string; kind: ImportStatementKind; file: UploadFile }) =>
      upload<ImportUploadResult>(
        co(c, `/imports${toQuery({ sourceAccountId: v.sourceAccountId, kind: v.kind })}`),
        v.file,
      ),
    importHistory: (
      c: string,
      filter: { sourceAccountId?: string; status?: ImportBatchStatus },
      signal?: AbortSignal,
    ) => get<ImportHistoryRow[]>(co(c, `/imports${toQuery(filter)}`), signal),
    importReview: (c: string, batchId: string, signal?: AbortSignal) => get<BatchReview>(b(c, batchId), signal),
    importCsvPreview: (c: string, batchId: string, signal?: AbortSignal) =>
      get<CsvPreview>(b(c, batchId, "/csv-preview"), signal),
    applyImportMapping: (c: string, batchId: string, body: ImportMappingInput) =>
      call<MappingApplied>("PUT", b(c, batchId, "/mapping"), body),
    setImportBalances: (c: string, batchId: string, patch: ImportBalancesPatch) =>
      call<undefined>("PUT", b(c, batchId, "/balances"), patch),
    acknowledgeImportSkips: (c: string, batchId: string) => call<undefined>("POST", b(c, batchId, "/acknowledge")),
    editImportRow: (c: string, batchId: string, rowId: string, patch: ImportRowPatch) =>
      call<undefined>("PATCH", b(c, batchId, `/rows/${row(rowId)}`), patch),
    addImportRow: (c: string, batchId: string, input: ImportRowInput) =>
      call<ImportRowAdded>("POST", b(c, batchId, "/rows"), input),
    setImportTransfer: (c: string, batchId: string, rowId: string, counterpartId: string | null) => {
      const body: ImportTransferChoice = { counterpartId };
      return call<undefined>("PUT", b(c, batchId, `/rows/${row(rowId)}/transfer`), body);
    },
    categorizeImportGroup: (c: string, batchId: string, input: GroupCategorizeInput) =>
      call<GroupCategorizeResult>("POST", b(c, batchId, "/groups"), input),
    dismissHeldRow: (c: string, batchId: string, rowId: string) =>
      call<undefined>("POST", b(c, batchId, `/held/${row(rowId)}/dismiss`)),
    postHeldCorrection: (c: string, batchId: string, rowId: string, input: HeldCorrectionInput) =>
      call<HeldCorrectionResult>("POST", b(c, batchId, `/held/${row(rowId)}/correction`), input),
    readImportWithAi: (c: string, batchId: string) => call<BatchReview>("POST", b(c, batchId, "/read-with-ai")),
    suggestImportCategories: (c: string, batchId: string) =>
      call<CategorySuggestions>("POST", b(c, batchId, "/suggest-categories")),
    postImport: (c: string, batchId: string) => call<ImportPostResult>("POST", b(c, batchId, "/post")),
    categorizeWaiting: (c: string) => call<CategorizeOutcome>("POST", co(c, "/categorize-waiting")),
    discardImport: (c: string, batchId: string) => call<undefined>("POST", b(c, batchId, "/discard")),
    undoImport: (c: string, batchId: string) => call<ImportUndoResult>("POST", b(c, batchId, "/undo")),
  };
}

/** The receipt routes (`/companies/:id/receipts…`). */
function receiptCalls(call: Call, upload: Upload, co: (companyId: string, path: string) => string) {
  const r = (c: string, receiptId: string, path = "") => co(c, `/receipts/${encodeURIComponent(receiptId)}${path}`);
  return {
    uploadReceipt: (c: string, file: UploadFile) => upload<ReceiptUploadResult>(co(c, "/receipts"), file),
    receipts: (c: string, filter: { status?: ReceiptStatus }, signal?: AbortSignal) =>
      call<Receipt[]>("GET", co(c, `/receipts${toQuery(filter)}`), undefined, signal),
    receipt: (c: string, receiptId: string, signal?: AbortSignal) =>
      call<Receipt>("GET", r(c, receiptId), undefined, signal),
    updateReceipt: (c: string, receiptId: string, input: ReceiptFieldsInput) =>
      call<Receipt>("PUT", r(c, receiptId), input),
    extractReceipt: (c: string, receiptId: string) => call<Receipt>("POST", r(c, receiptId, "/extract")),
    attachReceipt: (c: string, receiptId: string, entryId: string) =>
      call<Receipt>("POST", r(c, receiptId, "/attach"), { entryId }),
    detachReceipt: (c: string, receiptId: string) => call<Receipt>("POST", r(c, receiptId, "/detach")),
    applyReceiptCategory: (c: string, receiptId: string) => call<Receipt>("POST", r(c, receiptId, "/apply-category")),
    dismissReceipt: (c: string, receiptId: string) => call<Receipt>("POST", r(c, receiptId, "/dismiss")),
  };
}

/** The tax routes (`/companies/:id/tax/…`): a form's lines, the ledger mapping and the summary by form line. */
function taxCalls(call: Call, co: (companyId: string, path: string) => string, base: string) {
  const get = <T>(path: string, signal?: AbortSignal) => call<T>("GET", path, undefined, signal);
  return {
    taxCatalog: (c: string, params: TaxQuery, signal?: AbortSignal) =>
      get<TaxCatalogChoice>(co(c, `/tax/catalog${toQuery(params)}`), signal),
    taxMapping: (c: string, params: TaxQuery, signal?: AbortSignal) =>
      get<TaxMapping>(co(c, `/tax/mapping${toQuery(params)}`), signal),
    setTaxLine: (c: string, choice: TaxLineChoice) => call<TaxLineChoice>("PUT", co(c, "/tax/mapping"), choice),
    taxSummary: (c: string, params: TaxSummaryQuery, signal?: AbortSignal) =>
      get<TaxSummary>(co(c, `/tax/summary${toQuery(params)}`), signal),
    /** Where the summary's CSV downloads from (a plain link: the server names the file). */
    taxSummaryCsvUrl: (c: string, params: TaxSummaryQuery) => `${base}${co(c, `/tax/summary.csv${toQuery(params)}`)}`,
    yearEnd: (c: string, year: number, signal?: AbortSignal) =>
      get<YearEndChecklist>(co(c, `/tax/year-end${toQuery({ year })}`), signal),
    ...taxMoneyCalls(call, co),
    ...payeeCalls(call, co),
  };
}

/** Estimated tax: due dates, Home's tax money and the owner's settings; no `year` means the one Home shows today. */
function taxMoneyCalls(call: Call, co: (companyId: string, path: string) => string) {
  const get = <T>(path: string, signal?: AbortSignal) => call<T>("GET", path, undefined, signal);
  return {
    estimatedTax: (c: string, year: number | undefined, signal?: AbortSignal) =>
      get<EstimatedTaxDates>(co(c, `/tax/estimated${toQuery({ year })}`), signal),
    taxMoney: (c: string, year: number | undefined, signal?: AbortSignal) =>
      get<TaxMoney>(co(c, `/tax/money${toQuery({ year })}`), signal),
    taxMoneySettings: (c: string, year: number | undefined, signal?: AbortSignal) =>
      get<TaxMoneySettings>(co(c, `/tax/money/settings${toQuery({ year })}`), signal),
    updateTaxMoneySettings: (c: string, body: TaxMoneySettingsBody) =>
      call<TaxMoneySettings>("PUT", co(c, "/tax/money/settings"), body),
    setTaxMoneyPaid: (c: string, body: TaxMoneyPaidBody) => call<void>("PUT", co(c, "/tax/money/paid"), body),
  };
}

/** The prior-period corrections report and the CPA package (a zip download). */
function packageCalls(
  call: Call,
  download: (path: string) => Promise<DownloadedFile>,
  co: (companyId: string, path: string) => string,
  base: string,
) {
  return {
    priorPeriodCorrections: (c: string, range: CorrectionsQuery, signal?: AbortSignal) =>
      call<PriorPeriodCorrection[]>(
        "GET",
        co(c, `/reports/prior-period-corrections${toQuery(range)}`),
        undefined,
        signal,
      ),
    /** Where the corrections' CSV downloads from (a plain link: the server names the file). */
    priorPeriodCorrectionsCsvUrl: (c: string, range: CorrectionsQuery) =>
      `${base}${co(c, `/reports/prior-period-corrections.csv${toQuery(range)}`)}`,
    cpaPackage: (c: string, q: CpaPackageQuery) =>
      download(co(c, `/cpa-package?year=${q.year}&includeReceipts=${q.includeReceipts}`)),
    quickBooksFiles: (c: string, q: QuickBooksFilesQuery) =>
      download(co(c, `/quickbooks-files?from=${q.from}&to=${q.to}`)),
  };
}

/** Payees and 1099 contractors: TINs masked everywhere but `revealTin`, which the server audits. */
function payeeCalls(call: Call, co: (companyId: string, path: string) => string) {
  const get = <T>(path: string, signal?: AbortSignal) => call<T>("GET", path, undefined, signal);
  const p = (c: string, payeeId: string, rest = "") => co(c, `/payees/${encodeURIComponent(payeeId)}${rest}`);
  return {
    payees: (c: string, signal?: AbortSignal) => get<Payee[]>(co(c, "/payees"), signal),
    payeeCandidates: (c: string, year: number, signal?: AbortSignal) =>
      get<PayeeCandidate[]>(co(c, `/payees/candidates${toQuery({ year })}`), signal),
    createPayee: (c: string, input: PayeeInput) => call<Payee>("POST", co(c, "/payees"), input),
    updatePayee: (c: string, payeeId: string, input: PayeeInput) => call<Payee>("PUT", p(c, payeeId), input),
    revealTin: (c: string, payeeId: string) => call<{ tin: string }>("POST", p(c, payeeId, "/reveal-tin")),
    contractors: (c: string, year: number, signal?: AbortSignal) =>
      get<ContractorSummary>(co(c, `/contractors${toQuery({ year })}`), signal),
  };
}

/**
 * Reconciliation (`/companies/:id/reconciliation…`) and loading Mercury's statement history for it. Every write
 * answers with the account's periods for the year of the end date.
 */
function reconcileCalls(call: Call, co: (companyId: string, path: string) => string) {
  const get = <T>(path: string, signal?: AbortSignal) => call<T>("GET", path, undefined, signal);
  const a = (c: string, sourceAccountId: string, rest = "") =>
    co(c, `/reconciliation/${encodeURIComponent(sourceAccountId)}${rest}`);
  return {
    reconciliationAccounts: (c: string, signal?: AbortSignal) =>
      get<ReconciliationAccount[]>(co(c, "/reconciliation/accounts"), signal),
    reconciliationPeriods: (c: string, sourceAccountId: string, year: number, signal?: AbortSignal) =>
      get<ReconciliationPeriod[]>(a(c, sourceAccountId, toQuery({ year } satisfies ReconcileYearQuery)), signal),
    reconciliationRegister: (c: string, sourceAccountId: string, end: IsoDate, signal?: AbortSignal) =>
      get<ReconcileRegister>(a(c, sourceAccountId, `/register${toQuery({ end } satisfies ReconcileEndQuery)}`), signal),
    reconciliationDifferences: (c: string, sourceAccountId: string, end: IsoDate, signal?: AbortSignal) =>
      get<ReconcileDifferences>(
        a(c, sourceAccountId, `/differences${toQuery({ end } satisfies ReconcileEndQuery)}`),
        signal,
      ),
    setStatementBalance: (c: string, sourceAccountId: string, input: ReconcileStatementInput) =>
      call<ReconciliationPeriod[]>("PUT", a(c, sourceAccountId, "/statement"), input),
    unmarkReconciled: (c: string, sourceAccountId: string, endDate: IsoDate) =>
      call<ReconciliationPeriod[]>(
        "DELETE",
        a(c, sourceAccountId, `/reconciled${toQuery({ end: endDate } satisfies ReconcileEndQuery)}`),
      ),
  };
}

/**
 * Invoices (`/companies/:id/invoices…`): the list, one invoice, the deposits that could pay it, matching and
 * unmatching a payment, and the sync from Mercury Invoicing.
 */
function invoiceCalls(call: Call, co: (companyId: string, path: string) => string) {
  const get = <T>(path: string, signal?: AbortSignal) => call<T>("GET", path, undefined, signal);
  const one = (c: string, invoiceId: string, rest = "") => co(c, `/invoices/${encodeURIComponent(invoiceId)}${rest}`);
  return {
    invoices: (c: string, filter: InvoiceFilter = {}, signal?: AbortSignal) =>
      get<InvoiceRow[]>(co(c, `/invoices${toQuery(filter)}`), signal),
    invoice: (c: string, invoiceId: string, signal?: AbortSignal) => get<InvoiceDetail>(one(c, invoiceId), signal),
    invoiceSuggestions: (c: string, invoiceId: string, signal?: AbortSignal) =>
      get<DepositCandidate[]>(one(c, invoiceId, "/suggestions"), signal),
    unmatchedDeposits: (c: string, range: UnmatchedDepositsRange = {}, signal?: AbortSignal) =>
      get<UnmatchedDeposit[]>(co(c, `/invoices/unmatched-deposits${toQuery(range)}`), signal),
    matchPreview: (c: string, invoiceId: string, bankTransactionId: string, signal?: AbortSignal) =>
      get<InvoiceMatchPreview>(one(c, invoiceId, `/match-preview${toQuery({ bankTransactionId })}`), signal),
    matchInvoicePayment: (c: string, invoiceId: string, input: InvoiceMatchInput) =>
      call<{ applicationId: string }>("POST", one(c, invoiceId, "/payments"), input),
    unmatchInvoicePayment: (c: string, invoiceId: string, applicationId: string) =>
      call<undefined>("DELETE", one(c, invoiceId, `/payments/${encodeURIComponent(applicationId)}`)),
    /** Reads Mercury Invoicing: only ever sent when the owner presses "Sync invoices from Mercury". */
    syncInvoices: (c: string) => call<InvoiceSyncResult>("POST", co(c, "/invoices/sync"), {}),
  };
}

/**
 * The card-payment worksheet (`/companies/:id/card-payments…`): its rows and cards, the CSV's URL, what recording a
 * card would post, and recording it.
 */
function cardPaymentCalls(call: Call, co: (companyId: string, path: string) => string, base: string) {
  return {
    cardPayments: (c: string, status: "open" | "all", signal?: AbortSignal) =>
      call<CardPaymentWorksheet>("GET", co(c, `/card-payments${toQuery({ status })}`), undefined, signal),
    cardPaymentsCsvUrl: (c: string, status: "open" | "all") =>
      `${base}${co(c, `/card-payments.csv${toQuery({ status })}`)}`,
    /** A POST that writes nothing: the body is a selection of task ids, too long for a query string. */
    previewCardPaid: (c: string, input: CardPaidInput, signal?: AbortSignal) =>
      call<CardPaidPreview[]>("POST", co(c, "/card-payments/preview"), input, signal),
    recordCardPaid: (c: string, input: CardPaidInput) =>
      call<CardPaidResult>("POST", co(c, "/card-payments/paid"), input),
  };
}

/** Tag groups and tags (`/companies/:id/tag-groups`, `/tags`) and tagging transactions (`/entries/tags`). */
function tagCalls(call: Call, co: (companyId: string, path: string) => string) {
  const id = encodeURIComponent;
  return {
    tags: (c: string, signal?: AbortSignal) => call<TagGroupList>("GET", co(c, "/tags"), undefined, signal),
    createTagGroup: (c: string, name: string) => call<{ id: string }>("POST", co(c, "/tag-groups"), { name }),
    renameTagGroup: (c: string, groupId: string, name: string) =>
      call<undefined>("PATCH", co(c, `/tag-groups/${id(groupId)}`), { name }),
    deleteTagGroup: (c: string, groupId: string) => call<undefined>("DELETE", co(c, `/tag-groups/${id(groupId)}`)),
    createTag: (c: string, input: TagCreateInput) => call<{ id: string }>("POST", co(c, "/tags"), input),
    updateTag: (c: string, tagId: string, patch: TagPatch) =>
      call<undefined>("PATCH", co(c, `/tags/${id(tagId)}`), patch),
    deleteTag: (c: string, tagId: string) => call<undefined>("DELETE", co(c, `/tags/${id(tagId)}`)),
    setEntryTags: (c: string, input: EntryTagsInput) =>
      call<{ updated: number }>("POST", co(c, "/entries/tags"), input),
  };
}

export type BooksClient = ReturnType<typeof createBooksClient>;
