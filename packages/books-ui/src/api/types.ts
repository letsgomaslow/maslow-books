/**
 * JSON shapes of the local API (`apps/books-local/server/routes`). Mirrors books-core's types with every
 * bigint cent amount as an integer string (`"-123450"`). Defined here, not imported, because books-core's
 * runtime (PGlite) must never reach the browser bundle.
 */

/** Integer cents as a string. Format with `formatCents`; do arithmetic only via `BigInt`. */
export type CentsString = string;
/** `YYYY-MM-DD`. */
export type IsoDate = string;
/** ISO-8601 UTC timestamp. */
export type IsoTimestamp = string;

export type LedgerType = "asset" | "liability" | "equity" | "revenue" | "expense";
export type NormalSide = "debit" | "credit";
export type ReviewStatus = "reviewed" | "unreviewed";
export type Badge = "auto" | "rule" | "manual" | "matched" | "uncategorized";
export type TaskStatus = "open" | "resolved" | "dismissed";

export interface Company {
  id: string;
  name: string;
  kind: "working" | "mirror";
  closeDate: IsoDate | null;
  /** Tax returns are filed through this date: the books can't be reopened before it. Null until set. */
  taxesFiledThrough: IsoDate | null;
  booksStartDate: IsoDate;
  /** A sample business: shown only in demo mode, never opened by default. */
  isDemo: boolean;
  /** When onboarding finished; null while the business is still being set up. */
  onboardedAt: IsoTimestamp | null;
}

/** `POST /companies`: a new business (it gets the starter chart). */
export interface CompanyCreateInput {
  /** 1–120 characters (trimmed). */
  name: string;
  booksStartDate: IsoDate;
}

/** `GET|PUT /books-start-date`: the first day the books cover; it may change only until the books have entries. */
export interface BooksStartDateStatus {
  booksStartDate: IsoDate;
  changeable: boolean;
  /** Why it can't change now, in words; null when it can. */
  reason: string | null;
}

/** `POST /companies/demo`: opens the Demo business (building it the first time); `reset` builds it again. */
export interface DemoOpenInput {
  reset?: boolean;
}

export type LegalStructure =
  | "sole_proprietorship"
  | "llc_single_member"
  | "llc_multi_member"
  | "corporation"
  | "partnership"
  | "other";
/** Which return the business files: later decides how accounts map to tax lines. */
export type TaxClassification = "schedule_c" | "partnership_1065" | "s_corp_1120s" | "c_corp_1120" | "unknown";
/** A USPS code for one of the 50 states or DC (the list is `US_STATE_NAMES`). */
// biome-ignore format: a grid of codes reads better than one per line
export type UsState =
  | "AL" | "AK" | "AZ" | "AR" | "CA" | "CO" | "CT" | "DE" | "DC" | "FL" | "GA" | "HI" | "ID" | "IL" | "IN"
  | "IA" | "KS" | "KY" | "LA" | "ME" | "MD" | "MA" | "MI" | "MN" | "MS" | "MO" | "MT" | "NE" | "NV" | "NH"
  | "NJ" | "NM" | "NY" | "NC" | "ND" | "OH" | "OK" | "OR" | "PA" | "RI" | "SC" | "SD" | "TN" | "TX" | "UT"
  | "VT" | "VA" | "WA" | "WV" | "WI" | "WY";

/** `GET /business-profile`: every field optional (null until filled in). */
export interface BusinessProfile {
  legalName: string | null;
  tradeName: string | null;
  legalStructure: LegalStructure | null;
  taxClassification: TaxClassification | null;
  /** `NN-NNNNNNN`, in full: mask it for display. */
  ein: string | null;
  /** 9 digits, in full (not a tax ID, so never masked). */
  duns: string | null;
  formationState: UsState | null;
  dateFormed: IsoDate | null;
  /** Sorted. */
  registeredStates: UsState[];
  naicsCode: string | null;
  addressStreet: string | null;
  addressCity: string | null;
  addressState: UsState | null;
  addressZip: string | null;
}

/** `PUT /business-profile`: only the fields that changed; null clears one. */
export type BusinessProfilePatch = Partial<BusinessProfile>;

// ---- Mercury connection ----

export type MercuryConnectionStatus =
  | "notConnected"
  | "untested"
  | "connected"
  | "unauthorized"
  | "forbidden"
  | "unreachable";

/** `GET /mercury/connection` (and every token write's answer). The token itself never reaches the browser. */
export interface MercuryConnection {
  connected: boolean;
  tokenLast4: string | null;
  org: { id: string; name: string } | null;
  syncStart: IsoDate | null;
  status: MercuryConnectionStatus;
  statusMessage: string | null;
  /** `maslow-books/.env.local` exists, so its token can be imported. */
  envFileExists: boolean;
  /** Mercury Books categorizations are stored: the Mercury comparison has something to show. */
  hasComparison: boolean;
}

/** A business-details field name. */
export type ProfileField = keyof BusinessProfile;

// ---- Mercury daily sync ----

/** `awaitingStatement`: the sign is only the default; synced batches wait for review until a statement ties out. */
export type MercurySyncAccountStatus = "synced" | "needsMapping" | "paused" | "awaitingStatement" | "error";

/** One account in a sync's result: its status and what the run did. */
export interface MercurySyncAccount {
  mercuryAccountId: string;
  name: string;
  status: MercurySyncAccountStatus;
  fetched: number;
  posted: number;
  pending: number;
  duplicates: number;
  held: number;
  needsReview: number;
}

/**
 * What a sync's categorize step did (after the run is recorded "Synced"): rows filled by "Same as last time" and by AI,
 * and how many still wait in Uncategorized. `aiOff`: AI is off or no provider is set; `aiFailed`: the AI call failed.
 */
export type CategorizeOutcome =
  | { status: "done"; sameAsLast: number; ai: number; left: number }
  | { status: "aiOff"; sameAsLast: number; left: number }
  | { status: "aiFailed"; code: AiErrorCode; sameAsLast: number; left: number };

/**
 * `POST /mercury/sync` (the header's Sync). `message` is a fixed sentence for the owner; `categorize` is null when
 * the run failed (the step is skipped).
 */
export interface MercurySyncResult {
  ok: boolean;
  accounts: MercurySyncAccount[];
  errorCode: string | null;
  message: string | null;
  categorize: CategorizeOutcome | null;
}

/**
 * `POST /invoices/sync` (Plan 5 Task 5): the invoice sync from Mercury Invoicing. `unavailable` carries a fixed
 * message safe to show; `notConnected` means no Mercury token is saved.
 */
export type InvoiceSyncResult =
  | {
      status: "ok";
      customers: { created: number; updated: number };
      invoices: {
        created: number;
        updated: number;
        adopted: number;
        unchanged: number;
        skipped: { invoiceNumber: string; reason: "currency" | "numberConflict" | "notFound" | "malformed" }[];
      };
    }
  | { status: "unavailable"; reason: "forbidden" | "notFound"; message: string }
  | { status: "notConnected" };

/** An invoice sync that ran: what it did, or why Mercury said no. */
export type InvoiceSyncOutcome = Exclude<InvoiceSyncResult, { status: "notConnected" }>;

/**
 * `POST /mercury/statements/load` (Plan 5 Task 7): Mercury's statement history, loaded for reconciliation. `stored`
 * counts the account's closed statements now held; `skipped` says why an account wasn't read.
 */
/** `POST /mercury/statements/load`: the app sends `{}`, so statements load from the books start date. */
export interface StatementsLoadInput {
  since?: IsoDate;
}

export interface StatementHistoryResult {
  statements: number;
  accounts: {
    sourceAccountId: string | null;
    name: string;
    stored: number;
    skipped: null | "notMapped" | "signUnconfirmed" | "notListed" | "refused";
  }[];
  refused: { mercuryAccountId: string; code: string }[];
}

/** One synced batch waiting for the owner's OK: `/import/:batchId` is its review screen. */
export interface MercuryReviewBatch {
  batchId: string;
  sourceAccountId: string;
  accountName: string;
  rows: number;
}

/** `GET /mercury/sync/status`. Timestamps are ISO strings; `lastRun.ok` is null while a run is in progress. */
export interface MercurySyncStatus {
  lastRun: {
    id: string;
    startedAt: string;
    finishedAt: string | null;
    ok: boolean | null;
    message: string | null;
    /** Why a failed run stopped; a stored message is worded plainly by this code (`plainError`). Null for an old run. */
    errorCode: string | null;
  } | null;
  lastOkAt: string | null;
  nextRunAfter: string | null;
  accounts: MercurySyncAccount[];
  pendingReviewBatches: number;
  /** The staged Mercury batches (by account name) the owner can check and post; `rows` still wait in each. */
  reviewBatches: MercuryReviewBatch[];
  /**
   * What the latest daily run's invoice sync did (Invoices shows it): the counts and skipped invoices, Mercury's
   * refusal, or `error` (no detail is sent). Null before a run that synced invoices.
   */
  lastInvoiceSync: { at: IsoTimestamp; outcome: InvoiceSyncOutcome | { status: "error" } } | null;
  /** The run in progress: its bank part (`sync`), or the categorize step after "Synced" ("Categorizing…"); else null. */
  running: "sync" | "categorize" | null;
  /** What the latest run's categorize step did; null while it runs, after a failed run, or before any. */
  lastCategorize: CategorizeOutcome | null;
}

/** `POST /mercury/changes/:mercuryId/apply`. */
export interface MercuryChangeApplied {
  applied: boolean;
}

/** A file Mercury holds for one of an entry's bank lines. `url` is a time-limited link: never stored or logged. */
export interface MercuryAttachment {
  /** The bank line's id (as `EntryLine.bankTransactionId`). */
  bankTransactionId: string;
  fileName: string;
  kind: "receipt" | "checkImage" | "other";
  url: string;
}

/** `GET /entries/:entryId/mercury-attachments`: `notMercury` when no bank line came from Mercury. */
export type MercuryAttachmentsResult =
  | { status: "ok"; items: MercuryAttachment[] }
  | { status: "notConnected" | "notMercury" };

// ---- Shadow comparison with Mercury Books ----

export type ShadowSource = "rule" | "user" | "transfer" | "uncategorized" | "ai";
export type ShadowFilter = "all" | "disagree" | "agree" | "mercuryOnly";
export type ShadowDecision = "useMercury" | "keepOurs";

/** One synced transaction: our non-bank lines beside Mercury Books' (amounts debit-positive). */
export interface ShadowRow {
  /** Null for a transaction Mercury Books has and the sync never booked. */
  entryId: string | null;
  date: IsoDate | null;
  description: string;
  amountCents: CentsString;
  locked: boolean;
  ours: {
    ledgers: { ledgerId: string; name: string; amountCents: CentsString }[];
    source: ShadowSource;
    ruleName: string | null;
  };
  mercury: {
    ledgers: { ledgerId: string | null; name: string; amountCents: CentsString }[];
    method: string | null;
    confidence: number | null;
  };
  agree: boolean;
  decision: ShadowDecision | null;
}

/** `GET /mercury/comparison`. */
export interface ShadowReport {
  compared: number;
  agree: number;
  disagree: number;
  agreementPct: number | null;
  frozenOn: IsoDate | null;
  pausedMessage: string | null;
  byMethod: { mercuryMethod: string; oursSource: ShadowSource; n: number; agree: number }[];
  rows: ShadowRow[];
}

/** `POST /mercury/comparison/:entryId/use-mercury` and `/keep-ours`. */
export interface ShadowDecisionResult {
  entryId: string;
  decision: ShadowDecision;
}

/** `POST /mercury/books-pull`. */
export interface BooksPullResult {
  fetched: number;
  stopped: "booksEnded" | "notFound" | "forbidden" | null;
}

/** `POST /rules` (a new rule) and `PUT /rules/:id` (the whole rule, changed). */
export interface RuleInput {
  name: string;
  /** Rules are tried lowest first; a new rule goes last when this is left out. */
  priority?: number;
  enabled?: boolean;
  match: RuleMatch;
  ledgerId: string;
}

/** The business-details fields Mercury's API can fill in. */
export type MercuryProfileField =
  | "legalName"
  | "tradeName"
  | "ein"
  | "addressStreet"
  | "addressCity"
  | "addressState"
  | "addressZip";

/**
 * `GET /mercury/profile-suggestion`: Mercury's values beside the current ones. EIN values arrive masked
 * (`••-•••1234`); `einToken` stands in for the real one, which stays on the server.
 */
export interface MercuryProfileSuggestion {
  fields: { field: ProfileField; current: string | null; mercury: string; masked: boolean }[];
  companyName: string;
  einToken: string | null;
}

/** `POST /mercury/profile-suggestion/apply`. */
export interface MercuryProfileApplyInput {
  fields: MercuryProfileField[];
  renameCompany: boolean;
  einToken?: string | null;
}

export interface MercuryProfileApplyResult {
  applied: ProfileField[];
  companyName: string | null;
}

export type CardSign = "asIs" | "flipped";

export interface CardSignEvidence {
  method: "overlap" | "statement";
  matches: number;
  agreeing: number;
  detail: string;
}

/** `ready` is the only state the daily sync posts from. */
export type MercurySyncState = "unmapped" | "ignored" | "signUnchecked" | "paused" | "ready";

/** `GET /mercury/accounts`: a Mercury account and the source account it syncs into. */
export interface MercuryAccount {
  mercuryAccountId: string;
  source: "accounts" | "credit";
  name: string;
  kind: string | null;
  last4: string | null;
  status: string | null;
  /** Mapped (or, while `mapping` is null, suggested) source account. */
  sourceAccountId: string | null;
  mapping: "auto" | "user" | null;
  ignored: boolean;
  proposal: { sourceAccountId: string } | { create: { name: string; kind: SourceAccountKind | null } } | null;
  cardSign: CardSign | null;
  cardSignEvidence: CardSignEvidence[] | null;
  syncState: MercurySyncState;
  statusText: string;
}

/** `PUT /mercury/accounts/:id/mapping`. */
export type MercuryMappingChoice =
  | { sourceAccountId: string }
  | { create: { name: string; kind: SourceAccountKind } }
  | { ignore: true };

// ---- Accounts (source accounts) ----

export type SourceAccountKind = "checking" | "savings" | "creditCard" | "loan" | "cash" | "other";
export type AccountClass = "bank" | "card" | "loan";

/** `GET /source-accounts`: an account the books are kept for, with its own ledger. */
export interface SourceAccount {
  id: string;
  name: string;
  /** Null for accounts imported from Mercury (`accountClass` comes from their ledger). */
  kind: SourceAccountKind | null;
  accountClass: AccountClass;
  origin: string;
  institution: string | null;
  /** Last 4 digits, display only. */
  last4: string | null;
  ledgerId: string | null;
  ledgerCode: string | null;
  /** Statement terms: the bank balance, or the amount owed on a card or loan. */
  balanceCents: CentsString;
  /** The latest import batch; null until the account has one. */
  lastImport: { batchId: string; date: IsoDate; periodEnd: IsoDate | null } | null;
  /**
   * From the opening-balance entries on the account's ledger, in statement terms: the earliest date and their sum.
   * `shared` when one of them also opens other accounts (it can't be changed here). Null when there is none.
   */
  startingBalance: { date: IsoDate; amountCents: CentsString; shared: boolean } | null;
  archived: boolean;
}

/**
 * A starting balance the engine offers when every statement is off by the same amount (`GET …/starting-balance-fix`).
 * Amounts are in statement terms (a card's or loan's amount owed).
 */
export interface StartingBalanceFix {
  sourceAccountId: string;
  accountName: string;
  accountClass: AccountClass;
  date: IsoDate;
  /** The starting balance that closes the gap. */
  amountCents: CentsString;
  /** The starting balance today; null when there is none. */
  currentCents: CentsString | null;
  /** Books minus statement. */
  differenceCents: CentsString;
  /** The close date when `date` is inside locked months (no button then), else null. */
  lockedThrough: IsoDate | null;
}

/** An opening balance in statement terms, on `date`. */
export interface OpeningBalanceInput {
  date: IsoDate;
  amountCents: CentsString;
}

export interface SourceAccountCreateInput {
  name: string;
  kind: SourceAccountKind;
  institution?: string;
  last4?: string;
  openingBalance?: OpeningBalanceInput;
}

/** `PUT /source-accounts/:id`: only the fields that change; null clears one (the kind is not editable). */
export interface SourceAccountUpdateInput {
  name?: string;
  institution?: string | null;
  last4?: string | null;
  archived?: boolean;
  openingBalance?: OpeningBalanceInput | null;
}

export interface ListResult<T> {
  rows: T[];
  total: number;
}

// ---- Transactions ----

export interface TransactionFilter {
  tab?: "all" | "bank" | "card";
  review?: ReviewStatus;
  badges?: Badge[];
  from?: IsoDate;
  to?: IsoDate;
  ledgerId?: string;
  sourceAccountId?: string;
  /** Only the transactions one import posted. */
  batchId?: string;
  search?: string;
  /** Compared against the absolute amount. */
  minCents?: CentsString;
  maxCents?: CentsString;
  sort?: "dateDesc" | "dateAsc" | "amountDesc" | "amountAsc";
  /** Tag ids (`?tags=a,b`): rows carrying any of them on a category line. */
  tags?: string[];
  /** Server default 100, max 500. */
  limit?: number;
  offset?: number;
}

export interface TransactionCategory {
  ledgerId: string;
  ledgerName: string;
  ledgerCode: string;
  amountCents: CentsString;
}

export interface TransactionRow {
  bankTransactionId: string;
  entryId: string;
  date: IsoDate;
  sourceAccountId: string;
  sourceAccountName: string;
  sourceKind: "bank" | "card";
  description: string;
  counterparty: string | null;
  /** The row's own bank line, debit-positive. */
  amountCents: CentsString;
  categories: TransactionCategory[];
  badge: Badge;
  reviewStatus: ReviewStatus;
  locked: boolean;
  /** The invoice this deposit pays; it can't be recategorized until unmatched on Invoices. */
  paidInvoice: { invoiceId: string; number: string | null } | null;
  /** The distinct tags on the entry's non-bank lines, by name. */
  tags: { id: string; name: string }[];
}

// ---- Entry detail ----

export interface EntryLine {
  id: string;
  ledgerId: string;
  ledgerName: string;
  ledgerCode: string;
  amountCents: CentsString;
  memo: string | null;
  bankTransactionId: string | null;
  tags: string[];
}

export interface EntryBankTransaction {
  id: string;
  sourceAccountName: string;
  amountCents: CentsString;
  postedAt: IsoTimestamp | null;
  description: string | null;
  counterparty: string | null;
  merchantType: string | null;
  methodKind: string | null;
  cardLast4: string | null;
  teamMember: string | null;
  mercuryCategory: string | null;
  note: string | null;
}

export interface EntryDetail {
  entry: {
    id: string;
    date: IsoDate;
    at: IsoTimestamp | null;
    description: string;
    creationSource: string;
    reviewStatus: ReviewStatus;
    /** Null when the entry has no bank-linked line (e.g. a manual entry). */
    badge: Badge | null;
    isOpeningBalance: boolean;
    priorPeriodCorrection: boolean;
    correctsEntryId: string | null;
    /** Dated on or before the close date: read-only; only a correcting entry may be posted. */
    locked: boolean;
  };
  lines: EntryLine[];
  bankTransactions: EntryBankTransaction[];
  autocat: {
    source: string;
    method: string;
    confidence: number | null;
    ledgerName: string | null;
    /** A rule's categorization: the rule's name and the words it matched. */
    rule: { name: string; matched: string | null } | null;
  } | null;
  history: { at: IsoTimestamp; actor: string; action: string; before: unknown; after: unknown }[];
  /** Files attached to the entry (receipts), oldest first; served at `GET /files/:fileId`. */
  attachments: EntryAttachment[];
  /** The invoices this deposit pays: it can't be recategorized until it is unmatched on Invoices. */
  invoicePayments: { invoiceId: string; number: string | null }[];
  /** The distinct tags on the entry's non-bank lines, by name (what tagging adds to and removes from). */
  tags: { id: string; name: string }[];
}

export interface EntryAttachment {
  fileId: string;
  fileName: string;
  mediaType: string;
  receiptId: string | null;
}

export interface SplitInput {
  ledgerId: string;
  amountCents: CentsString;
  memo?: string;
  tagIds?: string[];
}

/** How an entry was categorized: the app's own methods and the Mercury Books export's (core `CATEGORIZATION_METHODS`). */
export type CategorizationMethod =
  | "user"
  | "ai"
  | "rule"
  | "matched"
  | "payee"
  | "auto-ai"
  | "auto-ai-unsure"
  | "manual"
  | "rules"
  | "similarity"
  | "transferBetweenAccounts"
  | "uncategorized";

/** An entry's categorization as it was: `recategorize` returns the prior one, `restoreCategorization` puts it back. */
export interface CategorizationSnapshot {
  entryId: string;
  splits: SplitInput[];
  method: CategorizationMethod | null;
  reviewStatus: ReviewStatus;
}

/** `POST /entries/categorize`: one category for a group of rows, which approves them ("Always do this": a rule too). */
export interface CategorizeEntriesInput {
  entryIds: string[];
  ledgerId: string;
  makeRule: boolean;
}

/** What `POST /entries/categorize` answers, and what its undo route takes back. */
export interface CategorizeEntriesResult {
  prior: CategorizationSnapshot[];
  ruleId: string | null;
}

// ---- Journal entries ----

export interface JournalFilter {
  creationSources?: string[];
  ledgerType?: LedgerType;
  from?: IsoDate;
  to?: IsoDate;
  limit?: number;
  offset?: number;
}

export interface JournalRow {
  entryId: string;
  date: IsoDate;
  createdAt: IsoTimestamp;
  description: string;
  debitLedgerNames: string[];
  creditLedgerNames: string[];
  /** Σ debits. */
  amountCents: CentsString;
  creationSource: string;
  locked: boolean;
  priorPeriodCorrection: boolean;
}

export interface EntryLineInput {
  ledgerId: string;
  amountCents: CentsString;
  memo?: string;
}

export interface ManualEntryInput {
  date: IsoDate;
  description: string;
  reviewStatus?: ReviewStatus;
  lines: (EntryLineInput & { tagIds?: string[] })[];
}

export interface CorrectionInput {
  correctsEntryId: string;
  date?: IsoDate;
  lines: EntryLineInput[];
  note: string;
}

// ---- Ledgers (chart of accounts) ----

export interface LedgerNode {
  id: string;
  companyId: string;
  sortCode: string;
  name: string;
  type: LedgerType;
  subType: string | null;
  normalSide: NormalSide;
  parentId: string | null;
  requiredPurpose: string | null;
  financialAccountType: string | null;
  isRequired: boolean;
  reportCashFlow: boolean;
  archived: boolean;
  extBooksId: string | null;
  openingBalanceCents: CentsString;
  /** Balance today on the ledger's normal side. */
  balanceCents: CentsString;
  children: LedgerNode[];
}

export interface LedgerFields {
  name: string;
  type: LedgerType;
  subType: string;
  normalSide: NormalSide;
  parentKey?: string;
  financialAccountType?: string;
  reportCashFlow?: boolean;
  openingBalanceCents?: CentsString;
}
export type LedgerCreateInput = LedgerFields & { sortCode: string };
/** Opening balance and account type are set at creation only (their editing waits for Plan 3). */
export type LedgerUpdateInput = Partial<Omit<LedgerFields, "financialAccountType" | "openingBalanceCents">>;

// ---- Line entries (general ledger) ----

export interface LineFilter {
  from: IsoDate;
  to: IsoDate;
  ledgerId?: string;
  includeDescendants?: boolean;
  /** Only lines in entries the cash flow analysis counts as cash movement (the report's own predicate). */
  cashMovement?: boolean;
  limit?: number;
  offset?: number;
}

export interface LineRow {
  lineId: string;
  entryId: string;
  date: IsoDate;
  ledgerId: string;
  ledgerName: string;
  ledgerCode: string;
  contraLedgerNames: string[];
  memo: string | null;
  description: string;
  counterparty: string | null;
  debitCents: CentsString;
  creditCents: CentsString;
  /** Natural-side running balance; null when no ledger is selected. */
  runningBalanceCents: CentsString | null;
}

export interface LineResult extends ListResult<LineRow> {
  openingBalanceCents: CentsString | null;
}

// ---- Reports ----

export type ReportPeriod = "monthly" | "quarterly" | "yearly" | "total";

export interface ReportParams {
  start: IsoDate;
  end: IsoDate;
  period: ReportPeriod;
  /** Caps the last (partial) column. */
  asOf?: IsoDate;
}

/** Inclusive dates. Labels: `2026-01`, `2026-Q1`, `2026`, `Total`. */
export interface ReportColumn {
  label: string;
  startDate: IsoDate;
  endDate: IsoDate;
  isPartial: boolean;
}

export interface ReportRow {
  name: string;
  rowKind: "summary" | "ledger" | "computed";
  ledgerId?: string;
  sortCode?: string;
  type?: string;
  subType?: string;
  normalSide: NormalSide;
  /** The ledger's own figure per column, on its natural side. */
  amounts: CentsString[];
  /** Own + all descendants. */
  totalAmounts: CentsString[];
  children: ReportRow[];
}

export interface BalanceSheet {
  columns: ReportColumn[];
  rows: ReportRow[];
  retainedEarnings: { calculatedRetainedEarnings: CentsString[]; calculatedCurrentYearEarnings: CentsString[] };
}

export interface ProfitAndLoss {
  columns: ReportColumn[];
  rows: ReportRow[];
}

export interface CashBalanceRow {
  ledgerId: string;
  name: string;
  sortCode: string;
  balances: CentsString[];
  totalBalances: CentsString[];
  children: CashBalanceRow[];
}

export interface CashFlowLedgerRow {
  ledgerId: string;
  name: string;
  sortCode: string;
  /** Inflow-positive. */
  netCashFlows: CentsString[];
  totalNetCashFlows: CentsString[];
  children: CashFlowLedgerRow[];
}

export interface CashFlow {
  columns: ReportColumn[];
  startingBalances: CashBalanceRow[];
  endingBalances: CashBalanceRow[];
  ledgers: CashFlowLedgerRow[];
}

export interface TrialBalanceRow {
  ledgerId: string;
  sortCode: string;
  name: string;
  debitCents: CentsString;
  creditCents: CentsString;
}

export interface TrialBalance {
  rows: TrialBalanceRow[];
  totalDebits: CentsString;
  totalCredits: CentsString;
}

/** Report kind → its query params and JSON result. */
export interface Reports {
  "balance-sheet": { params: ReportParams; result: BalanceSheet };
  "profit-and-loss": { params: ReportParams; result: ProfitAndLoss };
  "cash-flow": { params: ReportParams; result: CashFlow };
  "trial-balance": { params: { asOf: IsoDate }; result: TrialBalance };
}
export type ReportKind = keyof Reports;

// ---- Dashboard ----

export interface DateRange {
  from: IsoDate;
  to: IsoDate;
}

export interface LedgerShare {
  ledgerId: string;
  name: string;
  cents: CentsString;
  sharePct: number;
}

/** `GET /dashboard` takes `compare: "sameDays"` to compare with the same days of the month before. */
export interface DashboardRange extends DateRange {
  compare?: "sameDays";
}

/** Weekly in/out are netted per counter-ledger per week: only weekly nets reconcile to the period net. */
export interface Dashboard {
  period: DateRange;
  prior: DateRange;
  cash: {
    netCents: CentsString;
    inCents: CentsString;
    outCents: CentsString;
    netChangePct: number | null;
    endingCents: CentsString;
    coverageMonths: number | null;
    monthlyBuildCents: CentsString;
    weekly: { weekStart: IsoDate; netCents: CentsString; inCents: CentsString; outCents: CentsString }[];
    byAccount: { ledgerId: string; name: string; balanceCents: CentsString }[];
  };
  expenses: {
    totalCents: CentsString;
    changePct: number | null;
    netMarginPct: number | null;
    expenseRatioPct: number | null;
    byLedger: LedgerShare[];
  };
  revenue: {
    totalCents: CentsString;
    changePct: number | null;
    weekly: { weekStart: IsoDate; cents: CentsString }[];
    byLedger: LedgerShare[];
  };
  attention: {
    unreviewed: number;
    openTasks: number;
    uncategorizedCents: CentsString;
    /** Periods with a statement the books don't match, after the close date through the end of last month. */
    bankMismatch: number;
    /** Periods in that window with no statement yet. */
    noStatement: number;
  };
}

// ---- Needs you (Home's list) ----

/** Who chose a waiting row's category, in the order the list shows them. */
export type ApproveSource = "aiUnsure" | "ai" | "sameAsLast" | "rule" | "matched" | "imported";

/** Rows of one payee and direction, all in a locked month or all not. `date` only for a group of one. */
export interface RowGroup {
  key: string;
  /** The payee. */
  label: string;
  direction: "in" | "out";
  count: number;
  /** Signed bank total. */
  totalCents: CentsString;
  entryIds: string[];
  date: IsoDate | null;
  locked: boolean;
}

export interface ApproveGroup extends RowGroup {
  source: ApproveSource;
  ledgerId: string;
  ledgerName: string;
  /** The invoice the rows pay (a `matched` group matched to an invoice); null otherwise, a transfer match included. */
  invoiceId: string | null;
  invoiceNumber: string | null;
}

/**
 * `seeWhy`: a paused account; its Settings row shows the evidence and "Don't sync". `retryOrSkip`: an account Mercury
 * wouldn't answer for: Try again, or "Don't sync" on its Settings row.
 */
export type SyncFix = "replaceToken" | "tryAgain" | "archiveAccount" | "seeWhy" | "retryOrSkip";

export type NeedsYouItem =
  | { kind: "syncProblem"; code: string; message: string; fix: SyncFix; mercuryAccountId: string | null }
  | { kind: "aiNote"; code: AiErrorCode }
  | { kind: "continueImport"; batchId: string; name: string; rows: number }
  | { kind: "newMercuryAccount"; mercuryAccountId: string; name: string }
  | {
      kind: "booksNotBank";
      sourceAccountId: string;
      accountName: string;
      endDate: IsoDate;
      booksCents: CentsString;
      bankCents: CentsString;
      changedAfterMatch: boolean;
    }
  | {
      kind: "toFix";
      taskId: string;
      taskKind: string;
      title: string;
      journalEntryId: string | null;
      ledgerId: string | null;
      periodDate: IsoDate | null;
      /** The task's entry (or balance) is in a locked month: an entry fix is a correcting entry there. */
      priorPeriod: boolean;
    }
  | {
      kind: "matchPayment";
      bankTransactionId: string;
      entryId: string;
      invoiceId: string;
      invoiceNumber: string | null;
      amountCents: CentsString;
    }
  | { kind: "checkAndApprove"; total: number; groups: ApproveGroup[] }
  | { kind: "needsCategory"; total: number; groups: RowGroup[] }
  | { kind: "readyToLock"; month: string; through: IsoDate }
  | { kind: "cpaReady"; taxYear: number; stepsLeft: number };

/** Everything that needs the owner, in order; `count` is the header's number. */
export interface NeedsYou {
  items: NeedsYouItem[];
  count: number;
  /** The last good sync's finish; null before one. */
  syncedAt: IsoTimestamp | null;
}

// ---- Cleanup tasks ----

export interface Task {
  id: string;
  companyId: string;
  kind: string;
  status: TaskStatus;
  periodDate: IsoDate | null;
  title: string;
  detail: unknown;
  journalEntryId: string | null;
  ledgerId: string | null;
  createdAt: IsoTimestamp | null;
  resolvedAt: IsoTimestamp | null;
  entryDescription: string | null;
  ledgerName: string | null;
  /**
   * About a closed period (fixed by a correcting entry), judged by the server against the current close date.
   * Read this, not `detail.priorPeriod`, which is only as fresh as the last detection.
   */
  priorPeriod: boolean;
}

/** `POST /tasks/refresh`: `open` rows carry no entry/ledger names or live prior-period flag. */
export interface TaskRefreshResult {
  created: number;
  updated: number;
  autoResolved: number;
  reopened: number;
  open: Omit<Task, "entryDescription" | "ledgerName" | "priorPeriod">[];
}

// ---- Card-payment worksheet ----

/**
 * One `cardPaymentToCardPayable` task: a payment from a bank account booked straight to a card liability, with the
 * payment's bank row (books' amount: negative for money out) and Mercury's fields.
 */
export interface CardPaymentRow {
  taskId: string;
  status: TaskStatus;
  entryId: string;
  date: IsoDate;
  amountCents: CentsString;
  description: string;
  sourceAccountName: string;
  counterparty: string | null;
  methodKind: string | null;
  mercuryCategory: string | null;
  cardLast4: string | null;
  /** The card liability Mercury Books booked it to. */
  liabilityLedgerName: string;
  /** In a closed period: recorded by a correction, and "Something else…" opens the correction dialog. */
  locked: boolean;
  /** Rows sharing it are grouped (one issuer's autopay, month after month). */
  payeeGroup: string;
  paidCard: { sourceAccountId: string; name: string } | null;
  /** Where a recorded payment's liability lines went. */
  movedTo: { ledgerId: string; name: string } | null;
  /**
   * The card's own "payment received" rows: the opposite, equal amount within 5 business days, each with where its
   * other side is booked and what recording the payment to that card does.
   */
  counterparts: CardCounterpart[];
}

/**
 * How a counterpart pairs with the payment, by where its other side is booked: on Credit Card Payments in Transit
 * (the payment moves there), on the payment's own card liability (already nets: only marked done), or anywhere else
 * (recording to that card is refused).
 */
export type CounterpartPairing = "clearing" | "sameLedger" | "elsewhere";

export interface CardCounterpart {
  sourceAccountId: string;
  bankTransactionId: string;
  date: IsoDate;
  /** The one ledger its other side sits on; null when it is split or reversed. */
  bookedTo: { ledgerId: string; name: string } | null;
  pairing: CounterpartPairing;
}

/** A card the picker offers. */
export interface CardAccount {
  sourceAccountId: string;
  name: string;
  last4: string | null;
  rowsInBooks: number;
}

/** `GET /card-payments?status=open|all`. */
export interface CardPaymentWorksheet {
  rows: CardPaymentRow[];
  cards: CardAccount[];
}

/** `POST /card-payments/preview` and `/paid`. */
export interface CardPaidInput {
  taskIds: string[];
  cardSourceAccountId: string;
  /** Closed rows' correction date; the server's default is the day after the close date. */
  correctionDate?: IsoDate;
}

export interface CardPaidResult {
  corrected: number;
  recategorized: number;
  /** Already on the target: marked done, nothing posted. */
  unchanged: number;
}

/** How one task is recorded: a correction (closed period), a recategorize (open period) or only marked done. */
export type CardPaidAction = "correct" | "recategorize" | "resolveOnly";

/** What recording one task would post, from the server's own plan (the confirm dialog's text). */
export interface CardPaidPreview {
  taskId: string;
  action: CardPaidAction;
  /** The correction's date; else the entry's own. */
  date: IsoDate;
  targetLedger: { id: string; name: string };
  /** The card-liability lines that move, signed as on the original entry (debit positive). */
  liabilityLines: { ledgerName: string; amountCents: CentsString }[];
}

/** Why recording was refused (books-core `CardPaymentErrorCode`); the owner reads the server's plain message. */
export type CardPaymentErrorCode =
  | "WRONG_TASK_KIND"
  | "TASK_NOT_OPEN"
  | "NOT_A_CARD"
  | "NO_PAYMENT_LINE"
  | "COUNTERPART_BOOKED_ELSEWHERE"
  | "CARD_STATEMENTS_ALREADY_BALANCE"
  | "CARD_STATEMENTS_NOT_LOADED";

// ---- Month close ----

export interface ChecklistItem {
  key: "unreviewed" | "openTasks" | "uncategorized" | "clearing" | "bankMatch" | "noStatement";
  label: string;
  count: number;
  /** Balance items: Σ |activity| in the window being closed (this is what blocks). */
  amountCents: CentsString | null;
  /** Balance items: what closed periods left on these ledgers; shown, never blocking. Null for the counts. */
  carryOverCents: CentsString | null;
  /** Balance items: the one ledger with activity in the window (null when none or several, and for the counts). */
  ledgerId: string | null;
  ok: boolean;
  /** A failing item stops the close only when it blocks; "Months with no statement" is shown and never blocks. */
  blocks: boolean;
}

export interface CloseChecklist {
  date: IsoDate;
  currentCloseDate: IsoDate | null;
  items: ChecklistItem[];
  /** The one-click starting-balance offer for each account whose statements are all off by the same amount. */
  startingBalanceFixes: StartingBalanceFix[];
  canClose: boolean;
}

// ---- Reconciliation ----

/**
 * A period's state. `stale`: marked reconciled, but the books or the statement changed since ("Changed since
 * reconciled"). `ready`: the statement and the books agree, waiting for the mark. `nothingToReconcile`: no lines,
 * a zero balance and no statement.
 */
export type ReconcilePeriodStatus =
  | "reconciled"
  | "stale"
  | "ready"
  | "different"
  | "noStatement"
  | "nothingToReconcile";

/** Where a statement balance came from, in precedence: Mercury, a posted statement file, else typed by the owner. */
export type ReconcileStatementSource = "mercury" | "file" | "typed";

export interface ReconcileStatement {
  endDate: IsoDate;
  /** Natural terms: a bank account's balance, a card's amount owed. */
  endingCents: CentsString;
  source: ReconcileStatementSource;
}

/** `GET /reconciliation/accounts`: the bank and card accounts (archived last). */
export interface ReconciliationAccount {
  sourceAccountId: string;
  name: string;
  kind: "bank" | "card";
  ledgerId: string;
  archived: boolean;
  /** Any Mercury statement is stored for it (loaded from Mercury or by the daily sync). */
  hasMercuryStatements: boolean;
  /** Periods after the close date through the end of last month with a statement the books don't match. */
  mismatchedOpen: number;
  /** Periods in that window with no statement yet. */
  noStatementOpen: number;
}

/** `GET /reconciliation/:sourceAccountId?year=` (and every reconciliation write's answer): one period. */
export interface ReconciliationPeriod {
  /** `YYYY-MM` of `endDate`. */
  month: string;
  startDate: IsoDate;
  /** The statement's end date, else the month's last day. A card month can hold two periods. */
  endDate: IsoDate;
  statement: ReconcileStatement | null;
  /** The account's books balance at `endDate`, in natural terms. */
  ledgerCents: CentsString;
  /** Books minus statement; null without a statement. */
  differenceCents: CentsString | null;
  status: ReconcilePeriodStatus;
  reconciledAt: string | null;
  /** Who marked it: `sync` when the app marked a period that matches the bank; null when unmarked. */
  reconciledBy: string | null;
  /** On or before the close date (reconciling is still allowed). */
  locked: boolean;
}

export interface ReconcileRegisterLine {
  date: IsoDate;
  entryId: string;
  bankTransactionId: string | null;
  description: string;
  /** Natural terms: money into a bank account is positive, a card charge is positive. */
  amountCents: CentsString;
  runningCents: CentsString;
}

/** `GET /reconciliation/:sourceAccountId/register?end=`. */
export interface ReconcileRegister {
  startDate: IsoDate;
  endDate: IsoDate;
  openingCents: CentsString;
  closingCents: CentsString;
  lines: ReconcileRegisterLine[];
  /** More lines than the server lists: only the first ones are here. */
  truncated: boolean;
}

export type ReconcileSuspectKind = "duplicate" | "signFlip" | "equalsDifference";

/** A row of the period that could explain the difference (evidence, not a verdict). */
export interface ReconcileSuspect {
  kind: ReconcileSuspectKind;
  date: IsoDate;
  amountCents: CentsString;
  entryIds: string[];
  bankTransactionIds: string[];
  description: string;
}

/** Where the books and the statement part ways: a statement file's day, or a whole statement period. */
export interface ReconcileDivergence {
  date: IsoDate;
  booksCents: CentsString;
  statementCents: CentsString;
  basis: "runningBalance" | "statementPeriod";
}

/** `GET /reconciliation/:sourceAccountId/differences?end=`: the diff finder. */
export interface ReconcileDifferences {
  differenceCents: CentsString | null;
  /** The statement is the books' balance with the opposite sign, which accounts for the whole difference. */
  signReversed: boolean;
  firstDivergence: ReconcileDivergence | null;
  suspects: ReconcileSuspect[];
}

/** `GET /reconciliation/:sourceAccountId?year=`: the year of periods asked for. */
export interface ReconcileYearQuery {
  year: number;
}

/** `?end=` on a period's register, its differences and Unmark: the period's end date. */
export interface ReconcileEndQuery {
  end: IsoDate;
}

/** `PUT /reconciliation/:sourceAccountId/statement`: a typed balance in natural terms; null clears it. */
export interface ReconcileStatementInput {
  endDate: IsoDate;
  endingCents: CentsString | null;
}

// ---- Invoices ----

export interface InvoiceFilter {
  /** The stored (Mercury) status, e.g. `paid`. */
  status?: string;
  customerId?: string;
  /** Only invoices open for a payment (the invoice picker when matching a deposit). */
  open?: boolean;
}

export interface InvoiceRow {
  id: string;
  number: string | null;
  customerId: string | null;
  customerName: string | null;
  issueDate: IsoDate | null;
  dueDate: IsoDate | null;
  status: string | null;
  /** Mercury Invoicing's own status (`Unpaid`, `Paid`, `Cancelled`, `Processing`); null when the sync hasn't seen it. */
  mercuryStatus: string | null;
  /** Gross amount. */
  amountCents: CentsString;
  /** Amount still owed. */
  balanceCents: CentsString;
  paidCents: CentsString;
}

/** Why Unmatch is refused: the deposit is in a closed period, or Mercury applied it to several invoices. */
export type UnmatchBlock = "closedPeriod" | "sharedDeposit";

/** `GET /invoices/:invoiceId`: the invoice, its lines, the payments booked to it, and Mercury's own view. */
export interface InvoiceDetail {
  invoice: InvoiceRow;
  /** In invoice order (synced invoices: largest amount first). */
  lines: { description: string | null; ledgerId: string | null; ledgerName: string | null; amountCents: CentsString }[];
  /** Oldest deposit first. */
  payments: {
    applicationId: string;
    /** `import`: Mercury's, from the export; `user`: matched here; `auto`: matched by Sync (it unmatches as `user`). */
    method: "import" | "user" | "auto";
    date: IsoDate;
    entryId: string;
    amountCents: CentsString;
    locked: boolean;
    unmatchable: { reason: UnmatchBlock } | null;
  }[];
  /** Null for an invoice the sync hasn't seen. Mercury's payments are shown only: they never book anything. */
  mercury: {
    status: string | null;
    payments: { amountCents: CentsString; appliedDate: IsoDate; type: string; transactionId: string | null }[];
  } | null;
}

export type CandidateReason =
  | "mercuryMatched"
  | "amountEqualsRemaining"
  | "amountWithinRemaining"
  | "nameMatches"
  | "nearDueDate";

/** `GET /invoices/:invoiceId/suggestions`: a deposit that could pay the invoice, with why. */
export interface DepositCandidate {
  bankTransactionId: string;
  entryId: string;
  date: IsoDate;
  accountName: string;
  description: string;
  counterparty: string | null;
  amountCents: CentsString;
  score: number;
  reasons: CandidateReason[];
}

/** `GET /invoices/unmatched-deposits?from=&to=`: the deposit dates listed (both optional). */
export interface UnmatchedDepositsRange {
  from?: IsoDate;
  to?: IsoDate;
}

/** `GET /invoices/unmatched-deposits`: an open-period deposit with nothing applied, and the invoice it fits best. */
export interface UnmatchedDeposit extends DepositCandidate {
  bestInvoice: { invoiceId: string; number: string | null; score: number } | null;
}

/**
 * `GET /invoices/:invoiceId/match-preview?bankTransactionId=`: the category lines the match would book (computed by
 * the server's own match code, zero shares dropped) and whether a revenue ledger must be picked for them.
 */
export interface InvoiceMatchPreview {
  /** Null `ledgerId`: the line goes to the revenue ledger the owner picks. */
  lines: { description: string | null; ledgerId: string | null; ledgerName: string | null; amountCents: CentsString }[];
  needsLedger: boolean;
  depositCents: CentsString;
  /** What the invoice owes before the match. */
  remainingCents: CentsString;
}

/** `POST /invoices/:invoiceId/payments`. */
export interface InvoiceMatchInput {
  bankTransactionId: string;
  /** A revenue ledger for invoice lines that have none (a synced invoice's sales-tax line). */
  ledgerForUnmapped?: string;
}

/**
 * Why a match or its preview was refused (books-core `InvoiceMatchCode`). The owner reads the server's plain message
 * (a reversed deposit: "Mercury reversed this deposit, so the money came back and it can't pay an invoice").
 */
export type InvoiceMatchCode =
  | "INVOICE_NOT_OPEN"
  | "NOT_A_DEPOSIT"
  | "DEPOSIT_REVERSED"
  | "ALREADY_MATCHED"
  | "AMOUNT_EXCEEDS_REMAINING"
  | "PARTIAL_NEEDS_POSITIVE_LINES"
  | "LINE_NEEDS_LEDGER"
  | "SHARED_DEPOSIT";

// ---- Tags ----

/**
 * The id of the list's last bucket, for tags without a group (listed only when it has tags). It is not a group:
 * writes take `groupId: null` for it, and it can't be renamed or deleted.
 */
export type UngroupedTagGroupId = "ungrouped";

export interface TagItem {
  id: string;
  name: string;
  enabled: boolean;
  /** Entries that use the tag (on any line, or kept by a matched invoice deposit); 0 exactly when it can be deleted. */
  usageCount: number;
}

export interface TagGroup {
  id: string;
  name: string;
  tags: TagItem[];
}

export interface TagGroupList {
  groups: TagGroup[];
}

/** `POST /tags`: `groupId: null` for no group (never "ungrouped"). */
export interface TagCreateInput {
  name: string;
  groupId: string | null;
}

/** `PATCH /tags/:id`: rename, move (`null`: no group), enable or disable. */
export interface TagPatch {
  name?: string;
  groupId?: string | null;
  enabled?: boolean;
}

/** `POST /entries/tags`: tags only; any other key is refused (400). */
export interface EntryTagsInput {
  entryIds: string[];
  add?: string[];
  remove?: string[];
}

/** Why a tag write was refused (books-core `TagErrorCode`); the owner reads the server's plain message. */
export type TagErrorCode =
  | "TAG_EXISTS"
  | "TAG_IN_USE"
  | "TAG_GROUP_NOT_EMPTY"
  | "TAG_DISABLED"
  | "UNKNOWN_TAG"
  | "INVALID_NAME";

// ---- Categorization rules ----

/** What a rule looks for: any of the words (whole words, compared case-insensitively), and optional filters. */
export interface RuleMatch {
  descriptionContains: string[];
  direction?: "in" | "out";
  sourceAccountId?: string;
  /** Bounds on the absolute amount. */
  minCents?: CentsString;
  maxCents?: CentsString;
}

export interface Rule {
  id: string;
  name: string;
  /** Rules are tried lowest first. */
  priority: number;
  enabled: boolean;
  match: RuleMatch;
  ledgerId: string;
  ledgerName: string;
  hitCount: number;
  lastAppliedAt: IsoTimestamp | null;
  createdAt: IsoTimestamp;
}

/** `POST /rules/preview`: the unreviewed, open-period, uncategorized transactions a rule would change (10 shown). */
export interface RulePreview {
  count: number;
  sample: TransactionRow[];
}

/** `POST /rules/:id/apply`. */
export interface RuleApplyResult {
  updated: number;
}

/** `GET /entries/:entryId/rule-suggestion`: a rule prefilled from how the entry is categorized. */
export interface RuleSuggestion {
  suggested: { name: string; match: RuleMatch; ledgerId: string };
}

/** `POST /imports/:batchId/groups`: rows categorized, and the rule saved (when asked). */
export interface GroupCategorizeResult {
  updated: number;
  rule: Rule | null;
  /** `tooGeneral`: a rule was asked for, but the group's key is only bank prefixes (`WIRE IN`), so none was saved. */
  ruleSkipped: "tooGeneral" | null;
}

// ---- Receipts ----

export type ReceiptStatus = "extracting" | "needsReview" | "matched" | "dismissed";

/** A transaction a receipt may belong to; `amountCents` is its bank line (negative: money out). */
export interface ReceiptMatch {
  entryId: string;
  date: IsoDate;
  description: string;
  amountCents: CentsString;
  accountName: string;
  /** 0–1: amount × date × merchant. */
  score: number;
}

export interface ReceiptLineItem {
  description: string;
  amountCents: CentsString;
}

/** `GET /receipts/:id` (and every receipt write). */
export interface Receipt {
  id: string;
  fileId: string;
  fileName: string;
  mediaType: string;
  status: ReceiptStatus;
  merchant: string | null;
  date: IsoDate | null;
  totalCents: CentsString | null;
  taxCents: CentsString | null;
  lineItems: ReceiptLineItem[];
  suggestedLedger: { id: string; name: string } | null;
  matchedEntry: { id: string; date: IsoDate; description: string; amountCents: CentsString } | null;
  /** While it needs a match: the best five, best first. */
  candidates: ReceiptMatch[];
  extractedBy: "ai" | "user" | null;
  providerLabel: string | null;
  /** Why nothing was read (no receipt provider is on, or the reading failed). */
  extractionMessage: string | null;
}

/** `POST /receipts`: the receipt, and whether the same file was uploaded before. */
export type ReceiptUploadResult = Receipt & { duplicate: boolean };

/** `PUT /receipts/:id`: the owner's own figures; only the fields sent change. */
export interface ReceiptFieldsInput {
  merchant?: string;
  date?: IsoDate;
  totalCents?: CentsString;
  taxCents?: CentsString | null;
}

// ---- AI providers ----

export type AiTask = "statement" | "receipt" | "categorySuggestion";

export type AiProviderId =
  | "claude-code"
  | "codex"
  | "gemini-cli"
  | "anthropic"
  | "openai"
  | "gemini"
  | "local"
  | "fake";

export interface AiProviderCapabilities {
  pdf: boolean;
  /** Takes a PDF by reading its text on this computer (the local model). */
  pdfText: boolean;
  image: boolean;
  structuredJson: boolean;
  reportsUsage: boolean;
  reportsCost: boolean;
}

export interface AiProviderDescriptor {
  id: AiProviderId;
  kind: "cli" | "api" | "local";
  label: string;
  vendor: "Anthropic" | "OpenAI" | "Google" | "Local" | "Test";
  /** e.g. "Files are sent to Anthropic". */
  dataNote: string;
  signInHint: string;
  capabilities: AiProviderCapabilities;
  models: string[] | null;
  defaultModel: string | null;
  /** The subscription CLIs: for the owner's personal use on this Mac. */
  personalUseOnly: boolean;
}

export type AiProviderState =
  | "connected"
  | "installedNotSignedIn"
  | "notInstalled"
  | "keyMissing"
  | "keyInvalid"
  | "serverNotRunning"
  | "unsupported";

/** A provider's status; `POST /ai/providers/:id/check` answers with a fresh one. */
export interface AiProviderStatus {
  state: AiProviderState;
  version: string | null;
  detail: string;
  problems: string[];
}

/** A provider's runs (`GET /ai/usage`); `knownCostMicroUsd` is an integer string of micro-USD. */
export interface AiUsageSummary {
  providerId: AiProviderId;
  runs: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  knownCostMicroUsd: string;
  runsWithoutCost: number;
  /** Runs whose cost is an estimate from list prices, not the provider's own figure. */
  estimatedCostRuns: number;
}

/** Why an AI run failed or was refused (books-core `AiErrorCode`); shown to the owner as plain words, never the code. */
// biome-ignore format: a grid of codes reads better than one per line
export type AiErrorCode =
  | "DISABLED" | "NO_PROVIDER" | "UNSUPPORTED_INPUT" | "NOT_INSTALLED" | "NOT_SIGNED_IN" | "KEY_MISSING"
  | "AUTH_FAILED" | "RATE_LIMITED" | "TIMEOUT" | "REFUSED" | "NO_STRUCTURED_OUTPUT" | "INVALID_OUTPUT"
  | "PROVIDER_ERROR" | "SERVER_NOT_RUNNING";

/** A provider's latest run (any business, any task); `at` is an ISO timestamp. */
export interface AiLastRun {
  ok: boolean;
  errorCode: AiErrorCode | null;
  at: string;
}

/** `POST /ai/providers/:id/test`: "Test a run"'s outcome; `message` is fixed text, never the provider's own. */
export type AiTestRun = { ok: true } | { ok: false; code: AiErrorCode; message: string };

/** One provider in `GET /ai/providers`. The key itself never reaches the browser, only its last 4. */
export interface AiProviderListing {
  descriptor: AiProviderDescriptor;
  status: AiProviderStatus;
  /** False while `status` was told without contacting anyone (the provider is off and "Check again" wasn't used). */
  checked: boolean;
  enabled: boolean;
  hasKey: boolean;
  keyLast4: string | null;
  usage: AiUsageSummary;
  /** Null before the first run. "Connected" is only a sign-in or key check; a failed last run is shown beside it. */
  lastRun: AiLastRun | null;
}

/** The owner's AI choices (`PUT /ai/settings` takes any of the fields and answers with all of them). */
export interface AiSettings {
  /** Turning a provider on is the owner's consent to send it files. */
  enabled: AiProviderId[];
  defaultProvider: AiProviderId | null;
  overrides: Partial<Record<AiTask, AiProviderId>>;
  models: Partial<Record<AiProviderId, string>>;
  /** "Categorize new transactions with AI" (on by default). */
  autoCategorize: boolean;
}

export type AiSettingsPatch = Partial<AiSettings>;

/** `GET /ai/providers`. */
export interface AiProviders {
  providers: AiProviderListing[];
  settings: AiSettings;
}

/** The two address presets for a model on this computer. */
export type LocalModelPreset = "ollama" | "lmStudio";

/** The local model (Ollama or LM Studio): where it runs and which models it uses. */
export interface LocalModelSettings {
  preset: LocalModelPreset | "custom";
  /** Always on this computer: localhost, 127.0.0.1 or [::1]. */
  address: string;
  /** Statements, receipts as text, and category suggestions run on this. */
  textModel: string | null;
  /** Receipt photos run on this; with none, the local model doesn't read photos. */
  photoModel: string | null;
}

/** `PUT /ai/local`: any of the fields; a preset sets its own address, a typed address wins. */
export type LocalModelPatch = Partial<LocalModelSettings>;

/** `GET` and `PUT /ai/local`: the settings with the presets' addresses. */
export interface LocalModelSettingsBody extends LocalModelSettings {
  presets: Record<LocalModelPreset, string>;
}

/** `GET /data-location`: where the books and the receipts really live (absolute paths). */
export interface DataLocation {
  booksFile: string;
  receiptsFolder: string;
}

/** Which of the two the "Show in Finder" button names: the client never sends a path. */
export type DataLocationKey = keyof DataLocation;

/** `{ error }` body of every failed API call. */
export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export type * from "./importTypes";

/** A return a business files: a `TaxClassification` other than `unknown`. */
export type TaxForm = Exclude<TaxClassification, "unknown">;

/** A ledger's form-neutral tax hint (books-core `TAX_CATEGORIES`). */
// biome-ignore format: a grid of names reads better than one per line
export type TaxCategory =
  | "grossReceipts" | "returnsAllowances" | "otherIncome" | "interestIncome" | "costOfGoods" | "advertising"
  | "carTruck" | "commissions" | "contractLabor" | "depreciation" | "employeeBenefits" | "insurance"
  | "interestMortgage" | "interestOther" | "legalProfessional" | "officeExpense" | "retirementPlans"
  | "rentEquipment" | "rentProperty" | "repairs" | "supplies" | "taxesLicenses" | "travel" | "meals" | "utilities"
  | "wages" | "officerCompensation" | "guaranteedPayments" | "badDebts" | "charitable" | "otherExpenses"
  | "nonDeductible" | "incomeTaxes" | "ownerEquity" | "balanceSheet";

export type TaxLineSection = "income" | "cogs" | "deductions" | "scheduleK" | "scheduleM1" | "notOnForm";

/** An IRS rule, quoted from `source` (a URL) under the heading `section`. */
export interface TaxRule {
  text: string;
  source: string;
  section: string;
}

/** One line of a form for one tax year. `key` is stable across years; `line` is the printed number. */
export interface TaxLine {
  key: string;
  /** `24b`, `K16d`, `M-1 5c`; null when not on the form. */
  line: string | null;
  label: string;
  section: TaxLineSection;
  /** 50 for meals; null when the whole amount is deductible. */
  deductiblePct: number | null;
  /** Where the non-deductible remainder goes (another line's key). */
  remainderLineKey: string | null;
  source: string | null;
  rule: TaxRule | null;
  note: string | null;
}

export interface TaxSuggestion {
  lineKey: string;
  note: string | null;
  rule: TaxRule | null;
}

export interface FormCatalog {
  form: TaxForm;
  taxYear: number;
  formName: string;
  source: string;
  instructions: string;
  lines: TaxLine[];
  suggest: Record<TaxCategory, TaxSuggestion>;
}

/** `GET /tax/catalog?form&year`: the year's catalog, or the latest earlier one (`exact` false: "Based on the <year> form"). */
export interface TaxCatalogChoice {
  catalog: FormCatalog;
  basedOnYear: number;
  exact: boolean;
}

/** `user`: the owner chose it; `suggested`: from the tax category; `default`: nothing suggests a line. */
export type TaxMappingSource = "user" | "suggested" | "default";

export interface TaxMappingRow {
  ledgerId: string;
  code: string;
  name: string;
  type: LedgerType;
  taxCategory: TaxCategory | null;
  line: TaxLine;
  source: TaxMappingSource;
  note: string | null;
  rule: TaxRule | null;
  /** The tax year's activity on the ledger's normal side. */
  activityCents: CentsString;
}

/** `GET /tax/mapping?form&year`. */
export interface TaxMapping {
  form: TaxForm;
  taxYear: number;
  basedOnYear: number;
  exact: boolean;
  /** Shown verbatim wherever tax lines appear. */
  disclaimer: string;
  /** "Based on the <year> form; confirm against the final" when `exact` is false; else null. */
  caveat: string | null;
  ledgers: TaxMappingRow[];
}

/** `GET /tax/catalog` and `GET /tax/mapping`: which form, for which tax year. */
export interface TaxQuery {
  form: TaxForm;
  year: number;
}

/** `GET /tax/summary` and `/tax/summary.csv`: the year, and the form (default: the business profile's). */
export interface TaxSummaryQuery {
  year: number;
  form?: TaxForm;
}

/** `PUT /tax/mapping` (body and reply): one year, or every year (`taxYear` null); `lineKey` null clears it. */
export interface TaxLineChoice {
  ledgerId: string;
  form: TaxForm;
  taxYear: number | null;
  lineKey: string | null;
}

/** One ledger's part of a tax-summary line; `remainderOf` names the line whose non-deductible part this is. */
export interface TaxSummaryLedger {
  ledgerId: string;
  code: string;
  name: string;
  amountCents: CentsString;
  remainderOf: string | null;
}

export interface TaxSummaryLine {
  key: string;
  line: string | null;
  label: string;
  /** The book amount (its ledgers, remainder rows included). */
  amountCents: CentsString;
  /** What goes on the form: the amount, limited by `deductiblePct`; null for a line not on the form. */
  deductibleCents: CentsString | null;
  deductiblePct: number | null;
  rule: TaxRule | null;
  note: string | null;
  ledgers: TaxSummaryLedger[];
}

export interface TaxSummarySection {
  section: TaxLineSection;
  lines: TaxSummaryLine[];
}

/** `incomeCents − deductionsCents − otherNetCents` is the P&L's net income for the year. */
export interface TaxSummaryTotals {
  incomeCents: CentsString;
  deductionsCents: CentsString;
  deductibleDeductionsCents: CentsString;
  otherNetCents: CentsString;
}

/** `GET /tax/summary?year&form`: the books by form line for a calendar year (409 `NO_TAX_CLASSIFICATION`). */
export interface TaxSummary {
  form: TaxForm;
  formName: string;
  taxYear: number;
  basedOnYear: number;
  exact: boolean;
  disclaimer: string;
  caveat: string | null;
  period: { from: IsoDate; to: IsoDate };
  sections: TaxSummarySection[];
  totals: TaxSummaryTotals;
  unmapped: { ledgerId: string; code: string; name: string; amountCents: CentsString }[];
  uncategorizedCents: CentsString;
}

// ---------- Payees and 1099 contractors (Plan 4 Task 4) ----------

export type TinType = "ssn" | "ein";

/** How a payee is organized, as the W-9 asks. */
export type EntityType =
  | "individual"
  | "soleProprietor"
  | "partnership"
  | "llc"
  | "corporation"
  | "sCorporation"
  | "other";

/** `GET /payees`, `POST /payees`, `PUT /payees/:id`: a payee, its TIN only ever masked. */
export interface Payee {
  id: string;
  name: string;
  is1099: boolean;
  entityType: EntityType | null;
  legalServices: boolean;
  tinType: TinType | null;
  /** `•••-••-1234` / `••-•••1234`; the full TIN comes only from `POST /payees/:id/reveal-tin`. */
  tinMasked: string | null;
  w9ReceivedOn: IsoDate | null;
  addressStreet: string | null;
  addressCity: string | null;
  addressState: UsState | null;
  addressZip: string | null;
  email: string | null;
  archived: boolean;
  aliasKeys: string[];
}

/**
 * The body of `POST /payees` and `PUT /payees/:id`. Optional fields left out keep their value (on create: defaults);
 * `tin` left out keeps the stored one, null clears it. `aliasKeys` replaces the payee's keys.
 */
export interface PayeeInput {
  name: string;
  is1099: boolean;
  entityType?: EntityType | null;
  legalServices?: boolean;
  tinType?: TinType | null;
  tin?: string | null;
  w9ReceivedOn?: IsoDate | null;
  addressStreet?: string | null;
  addressCity?: string | null;
  addressState?: string | null;
  addressZip?: string | null;
  email?: string | null;
  archived?: boolean;
  aliasKeys: string[];
}

/** `GET /payees/candidates?year`: a payee key not yet on any payee, with the year's expense payments to it. */
export interface PayeeCandidate {
  aliasKey: string;
  sampleDescription: string;
  payments: number;
  totalCents: CentsString;
}

export type ExclusionReason = "cardPayment" | "paymentApp" | "transfer" | "refund" | "reversed";
export type MissingItem = "tin" | "w9" | "address" | "entityType";

export interface ContractorRow {
  payeeId: string;
  name: string;
  entityType: EntityType | null;
  tinMasked: string | null;
  w9ReceivedOn: IsoDate | null;
  reportableCents: CentsString;
  excludedCents: CentsString;
  exclusions: { reason: ExclusionReason; amountCents: CentsString }[];
  needs1099: boolean;
  missing: MissingItem[];
  exemptReason: "corporation" | null;
}

/** `GET /contractors?year`: who needs a Form 1099-NEC, with the year's threshold, due date and IRS sources. */
export interface ContractorSummary {
  taxYear: number;
  thresholdCents: CentsString;
  thresholdSource: string;
  thresholdNote: string | null;
  dueDate: IsoDate;
  dueSource: string;
  dueNote: string | null;
  rows: ContractorRow[];
}

export type YearEndKey =
  | "reviewed"
  | "uncategorized"
  | "clearing"
  | "bankMatch"
  | "contractors"
  | "business"
  | "closed"
  | "mapped";

/** One check before a year's books are ready for the tax return; `link` is the app route that fixes it. */
export interface YearEndItem {
  key: YearEndKey;
  label: string;
  ok: boolean;
  count: number | null;
  amountCents: CentsString | null;
  detail: string;
  link: string;
  /** Passing, but worth a look first (1099: payees nobody has checked yet). Never blocks. */
  look: boolean;
}

/** `GET /tax/year-end?year`: what's left before the year's books are tax-ready, in order. */
export interface YearEndChecklist {
  taxYear: number;
  ready: boolean;
  items: YearEndItem[];
  /** S corporations only: officer salary and distributions so far, as facts for the tax professional. */
  ownerPay: OwnerPayFacts | null;
}

/** Officer salary and distributions from the books, with the questions to ask the tax professional (no advice). */
export interface OwnerPayFacts {
  taxYear: number;
  from: IsoDate;
  through: IsoDate;
  officerSalaryCents: CentsString;
  distributionsCents: CentsString;
  ledgers: { ledgerId: string; name: string; kind: "salary" | "distribution"; amountCents: CentsString }[];
  uncategorizedOutCents: CentsString;
  uncounted: { ledgerId: string; name: string }[];
  title: string;
  lines: string[];
  questions: string[];
}

/**
 * `GET /reports/prior-period-corrections?from&to`: an entry posted in an open period to fix a closed one, with the
 * entry it corrects, or (a held statement row) that row's date and description.
 */
export interface PriorPeriodCorrection {
  entryId: string;
  date: IsoDate;
  originalEntryId: string | null;
  originalDate: IsoDate | null;
  originalDescription: string | null;
  note: string;
  /** Debit-positive. */
  lines: { ledgerName: string; amountCents: CentsString }[];
  heldImportRow: boolean;
}

/** The corrections' window: both ends optional. */
export interface CorrectionsQuery {
  from?: IsoDate;
  to?: IsoDate;
}

/** `GET /cpa-package?year&includeReceipts`: there is no tax-ID option (they are always masked). */
export interface CpaPackageQuery {
  year: number;
  includeReceipts: boolean;
}

/** `GET /quickbooks-files?from&to`: the files' range; there is no tax-ID option (they are always masked). */
export interface QuickBooksFilesQuery {
  from: IsoDate;
  to: IsoDate;
}

export type Installment = 1 | 2 | 3 | 4;

/** One estimated-tax due date: the income period it covers (or the corporation's installment). */
export interface EstimatedTaxDate {
  period: string;
  due: IsoDate;
  status: "published" | "computed";
}

/** `GET /tax/estimated?year`: the year's due dates for the business's classification, with their IRS source. */
export interface EstimatedTaxDates {
  taxYear: number;
  who: "owners" | "corporation";
  dates: EstimatedTaxDate[];
  source: string;
  note: string;
}

/** The owner's tax account on Home: its balance is "set aside so far". */
export interface TaxMoneyAccount {
  sourceAccountId: string;
  name: string;
  last4: string | null;
  balanceCents: CentsString;
  dataThrough: IsoDate | null;
  archived: boolean;
}

export interface TaxMoneyDate extends EstimatedTaxDate {
  installment: Installment;
  amountCents: CentsString | null;
  enteredOn: IsoDate | null;
  paidOn: IsoDate | null;
  next: boolean;
  progress: { setAsideCents: CentsString; toGoCents: CentsString; overCents: CentsString } | null;
}

export interface TaxMoneyRate {
  basisPoints: number;
  enteredOn: IsoDate;
  from: IsoDate;
  to: IsoDate;
  incomeCents: CentsString;
  shareCents: CentsString;
}

/** `GET /tax/money?year`: Home's estimated-tax card. Amounts come from the owner; the arithmetic is plain. */
export interface TaxMoney {
  taxYear: number;
  who: "owners" | "corporation";
  source: string;
  note: string;
  tracked: boolean;
  accountantName: string | null;
  personalNote: string | null;
  account: TaxMoneyAccount | null;
  dates: TaxMoneyDate[];
  rate: TaxMoneyRate | null;
}

/** `GET /tax/money/settings?year` (and the `PUT`'s answer): what the owner entered. */
export interface TaxMoneySettings {
  taxYear: number;
  taxAccountId: string | null;
  rate: { basisPoints: number; enteredOn: IsoDate } | null;
  accountantName: string | null;
  amounts: { installment: Installment; amountCents: CentsString; enteredOn: IsoDate }[];
}

/** `PUT /tax/money/paid`: marks an installment paid on a date, or clears the mark with `null`. */
export interface TaxMoneyPaidBody {
  taxYear: number;
  installment: Installment;
  paidOn: IsoDate | null;
}

/** `PUT /tax/money/settings`: only the fields sent change; `null` clears one. */
export interface TaxMoneySettingsBody {
  taxYear: number;
  taxAccountId?: string | null;
  rateBasisPoints?: number | null;
  accountantName?: string | null;
  amounts?: { installment: Installment; amountCents: CentsString | null }[];
}
