import type {
  DashboardRange,
  IsoDate,
  JournalFilter,
  LineFilter,
  ReportKind,
  TaskStatus,
  TransactionFilter,
} from "./types";

/**
 * Stable TanStack Query keys. Every company-scoped key starts `['books', 'company', id, <scope>]`, so
 * `queryKeys.<scope>(id)` without its last argument is the prefix that invalidates all of that scope.
 */
const company = (companyId: string) => ["books", "company", companyId] as const;
function scoped<P>(scope: Scope) {
  return (companyId: string, params?: P): readonly unknown[] =>
    params === undefined ? [...company(companyId), scope] : [...company(companyId), scope, params];
}

export const queryKeys = {
  all: ["books"] as const,
  companies: () => ["books", "companies"] as const,
  company,
  transactions: scoped<TransactionFilter>("transactions"),
  entry: scoped<string>("entry"),
  journal: scoped<JournalFilter>("journal"),
  ledgers: scoped<never>("ledgers"),
  lineEntries: scoped<LineFilter>("lineEntries"),
  reports: (companyId: string, kind?: ReportKind, params?: object): readonly unknown[] =>
    kind === undefined ? [...company(companyId), "reports"] : [...company(companyId), "reports", kind, params ?? {}],
  dashboard: scoped<DashboardRange>("dashboard"),
  /** Home's "Needs you" list: every ledger, review, task, reconcile, import, rules, close and Mercury write refreshes it. */
  needsYou: scoped<never>("needsYou"),
  tasks: scoped<{ status?: TaskStatus }>("tasks"),
  /** The card-payment worksheet (rows and cards): in the `tasks` scope, so every write that touches tasks refreshes it. */
  cardPayments: (companyId: string, params: object): readonly unknown[] => [
    ...company(companyId),
    "tasks",
    "cardPayments",
    params,
  ],
  /**
   * What recording a selection would post: in no write scope. Recording invalidates `tasks` while the confirm dialog
   * is still open; a preview there would be asked again for the tasks just recorded and show their refusal.
   */
  cardPaidPreview: (companyId: string, input: object | null): readonly unknown[] => [
    ...company(companyId),
    "cardPaidPreview",
    input,
  ],
  /**
   * The Match dialog's split for one invoice and deposit: in no write scope. A match invalidates `invoices` while the
   * dialog is still open; a preview there would be asked again for the deposit just matched and show its refusal.
   */
  invoiceMatchPreview: (companyId: string, invoiceId: string | null, bankTransactionId: string | null) => [
    ...company(companyId),
    "invoiceMatchPreview",
    invoiceId,
    bankTransactionId,
  ],
  /**
   * An entry's files in Mercury: in no write scope, so no edit or sync refetches it from Mercury while it is open (it
   * reads Mercury once per bank line).
   */
  mercuryAttachments: (companyId: string, entryId: string): readonly unknown[] => [
    ...company(companyId),
    "mercuryAttachments",
    entryId,
  ],
  checklist: scoped<IsoDate>("checklist"),
  /** Invoices: the list by filter, one invoice's detail and suggestions, and the unmatched deposits. */
  invoices: scoped<object>("invoices"),
  tags: scoped<never>("tags"),
  businessProfile: scoped<never>("businessProfile"),
  booksStart: scoped<never>("booksStart"),
  sourceAccounts: scoped<never>("sourceAccounts"),
  mercury: scoped<string>("mercury"),
  /** Import batches: an account's history, a batch's review and its CSV preview. */
  imports: scoped<object>("imports"),
  /** Receipts: the inbox by status, and one receipt. */
  receipts: scoped<object>("receipts"),
  /** Categorization rules: the list and a draft's preview. */
  rules: scoped<object>("rules"),
  /** Tax lines: a form's catalog, the ledger mapping and the summary, by form and year. */
  tax: scoped<object>("tax"),
  /** Reconciliation: the accounts, an account's year of periods, a period's register and its differences. */
  reconciliation: scoped<object>("reconciliation"),
  /** An account's starting-balance fix: in the `reconciliation` scope, so ledger and reconciliation writes refresh it. */
  startingBalanceFix: (companyId: string, sourceAccountId: string | null): readonly unknown[] => [
    ...company(companyId),
    "reconciliation",
    "startingBalanceFix",
    sourceAccountId,
  ],
  /** App-wide, not per company: the AI providers and their usage. `ai()` is the prefix that invalidates both. */
  dataLocation: () => ["books", "dataLocation"] as const,
  ai: (part?: "providers" | "usage" | "settings" | "local", params?: object): readonly unknown[] =>
    part === undefined ? ["books", "ai"] : params === undefined ? ["books", "ai", part] : ["books", "ai", part, params],
};

/** Query scopes a write can make stale. */
export type Scope =
  | "transactions"
  | "entry"
  | "journal"
  | "ledgers"
  | "lineEntries"
  | "reports"
  | "dashboard"
  | "needsYou"
  | "tasks"
  | "checklist"
  | "invoices"
  | "tags"
  | "businessProfile"
  | "booksStart"
  | "sourceAccounts"
  | "mercury"
  | "imports"
  | "receipts"
  | "rules"
  | "tax"
  | "reconciliation";
