import type {
  ApiErrorBody,
  CloseChecklist,
  Company,
  CorrectionInput,
  Dashboard,
  DateRange,
  EntryDetail,
  InvoiceFilter,
  InvoiceRow,
  IsoDate,
  JournalFilter,
  JournalRow,
  LedgerCreateInput,
  LedgerNode,
  LedgerUpdateInput,
  LineFilter,
  LineResult,
  ListResult,
  ManualEntryInput,
  ReportKind,
  Reports,
  ReviewStatus,
  SplitInput,
  TagGroupList,
  Task,
  TaskRefreshResult,
  TaskStatus,
  TransactionFilter,
  TransactionRow,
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

function requester(opts: ClientOptions) {
  const base = opts.baseUrl.replace(/\/+$/, "");
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    const init: RequestInit = { method, headers: { accept: "application/json" } };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { ...init.headers, "content-type": "application/json" };
    }
    const res = await doFetch(`${base}${path}`, init);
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

/** Typed calls for every route of the local API. Company-scoped calls take the company id first. */
export function createBooksClient(opts: ClientOptions) {
  const call = requester(opts);
  const co = (companyId: string, path: string) => `/companies/${encodeURIComponent(companyId)}${path}`;
  const id = encodeURIComponent;
  return {
    companies: () => call<Company[]>("GET", "/companies"),
    transactions: (c: string, filter: TransactionFilter = {}) =>
      call<ListResult<TransactionRow>>("GET", co(c, `/transactions${toQuery(filter)}`)),
    entry: (c: string, entryId: string) => call<EntryDetail>("GET", co(c, `/entries/${id(entryId)}`)),
    recategorize: (c: string, entryId: string, splits: SplitInput[]) =>
      call<EntryDetail>("PUT", co(c, `/entries/${id(entryId)}/categorization`), { splits }),
    setReview: (c: string, body: { entryIds: string[]; status: ReviewStatus }) =>
      call<{ updated: number }>("POST", co(c, "/entries/review"), body),
    journalEntries: (c: string, filter: JournalFilter = {}) =>
      call<ListResult<JournalRow>>("GET", co(c, `/journal-entries${toQuery(filter)}`)),
    createManualEntry: (c: string, input: ManualEntryInput) =>
      call<{ id: string }>("POST", co(c, "/journal-entries"), input),
    updateManualEntry: (c: string, entryId: string, input: ManualEntryInput) =>
      call<{ id: string }>("PUT", co(c, `/journal-entries/${id(entryId)}`), input),
    deleteManualEntry: (c: string, entryId: string) =>
      call<undefined>("DELETE", co(c, `/journal-entries/${id(entryId)}`)),
    postCorrection: (c: string, input: CorrectionInput) => call<{ id: string }>("POST", co(c, "/corrections"), input),
    ledgers: (c: string) => call<LedgerNode[]>("GET", co(c, "/ledgers")),
    createLedger: (c: string, input: LedgerCreateInput) => call<{ id: string }>("POST", co(c, "/ledgers"), input),
    updateLedger: (c: string, ledgerId: string, input: LedgerUpdateInput) =>
      call<{ id: string }>("PUT", co(c, `/ledgers/${id(ledgerId)}`), input),
    archiveLedger: (c: string, ledgerId: string) =>
      call<{ id: string }>("POST", co(c, `/ledgers/${id(ledgerId)}/archive`)),
    report: <K extends ReportKind>(c: string, kind: K, params: Reports[K]["params"]) =>
      call<Reports[K]["result"]>("GET", co(c, `/reports/${kind}${toQuery(params)}`)),
    lineEntries: (c: string, filter: LineFilter) => call<LineResult>("GET", co(c, `/line-entries${toQuery(filter)}`)),
    dashboard: (c: string, range: DateRange) => call<Dashboard>("GET", co(c, `/dashboard${toQuery(range)}`)),
    tasks: (c: string, filter: { status?: TaskStatus } = {}) => call<Task[]>("GET", co(c, `/tasks${toQuery(filter)}`)),
    refreshTasks: (c: string, body: { asOf?: IsoDate } = {}) =>
      call<TaskRefreshResult>("POST", co(c, "/tasks/refresh"), body),
    setTaskStatus: (c: string, taskId: string, status: TaskStatus) =>
      call<{ id: string; status: TaskStatus }>("PATCH", co(c, `/tasks/${id(taskId)}`), { status }),
    checklist: (c: string, date: IsoDate) => call<CloseChecklist>("GET", co(c, `/close/checklist${toQuery({ date })}`)),
    closeBooks: (c: string, date: IsoDate) => call<{ closeDate: IsoDate }>("POST", co(c, "/close"), { date }),
    reopenBooks: (c: string, date: IsoDate) => call<{ closeDate: IsoDate }>("POST", co(c, "/close/reopen"), { date }),
    invoices: (c: string, filter: InvoiceFilter = {}) =>
      call<InvoiceRow[]>("GET", co(c, `/invoices${toQuery(filter)}`)),
    tags: (c: string) => call<TagGroupList>("GET", co(c, "/tags")),
  };
}

export type BooksClient = ReturnType<typeof createBooksClient>;
