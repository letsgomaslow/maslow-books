// Every owner page, filled with data, for the plain-words guard (spec §5.12). Each page's data is taken from that
// screen's own test file; `ready` is text that only shows once the page's main content has loaded.
import { createElement } from "react";
import type { RouteObject } from "react-router";
import {
  AccountsScreen,
  type ApproveGroup,
  type BalanceSheet,
  type BatchReview,
  type BusinessProfile,
  type CardPaymentRow,
  CardPaymentsScreen,
  type CashFlow,
  ChartOfAccountsScreen,
  type CloseChecklist,
  type ContractorSummary,
  ContractorsScreen,
  type Dashboard,
  HelpScreen,
  HomeScreen,
  ImportChooser,
  type ImportReviewRow,
  type InvoiceRow,
  InvoicesScreen,
  type LedgerNode,
  LockMonthScreen,
  MercuryComparisonScreen,
  MoneyOverview,
  type NeedsYouItem,
  OnboardingFlow,
  type ProfitAndLoss,
  type Receipt,
  ReceiptsScreen,
  ReceiptUpload,
  type ReconcileDifferences,
  type ReconciliationAccount,
  type ReconciliationPeriod,
  ReconciliationScreen,
  type ReportRow,
  ReportScreen,
  ReviewScreen,
  type RowGroup,
  type Rule,
  RulesScreen,
  SettingsScreen,
  type ShadowReport,
  type Task,
  TasksScreen,
  TaxMoneyScreen,
  type TaxSummary,
  TaxSummaryScreen,
  type TransactionRow,
  TransactionsScreen,
  YearEndScreen,
} from "../../src/index";
import {
  AI_SETTINGS,
  defaultRoutes,
  ESTIMATED_2026,
  ledgerNode,
  MIRROR,
  NO_AI_ROUTES,
  NOT_CONNECTED,
  noTaxMoneyRoutes,
  sourceAccount,
  WORKING,
} from "../helpers";
import { NOT_READY } from "../year-end-fixtures";

export interface OwnerPage {
  /** The URL the page opens at. */
  path: string;
  screens: RouteObject[];
  routes: () => Record<string, unknown>;
  /** Text that proves the page's main content has rendered. */
  ready: string;
}

const co = `/api/companies/${WORKING.id}`;
const TODAY = "2026-12-05";

/** One screen at `path` (its own route, as in apps/books-local/src/routes.tsx). */
const at = (path: string, element: ReturnType<typeof createElement>): RouteObject[] => [
  { path: path.slice(1), element },
];

/** What the shell reads on every page: the defaults, no Mercury connection, and nothing in Needs you. */
const shellRoutes = (): Record<string, unknown> => ({
  ...defaultRoutes(),
  [`GET ${co}/mercury/connection`]: NOT_CONNECTED,
  [`GET ${co}/needs-you`]: { items: [], count: 0, syncedAt: "2026-11-26T09:02:00" },
});

/** Business details, filled in (the shape of `NO_PROFILE` in settings.test.tsx and onboarding.test.tsx). */
const PROFILE: BusinessProfile = {
  legalName: "Working books LLC",
  tradeName: null,
  legalStructure: "llc_multi_member",
  taxClassification: "s_corp_1120s",
  ein: "12-3456789",
  duns: null,
  formationState: "DE",
  dateFormed: "2024-03-01",
  registeredStates: ["DE"],
  naicsCode: "541511",
  addressStreet: "1 Main St",
  addressCity: "Springfield",
  addressState: "DE",
  addressZip: "19901",
};

// ---- Home (home.test.tsx) ----

/** January 2026 of the mini export. */
const DASHBOARD: Dashboard = {
  period: { from: "2026-01-01", to: "2026-01-31" },
  prior: { from: "2025-12-01", to: "2025-12-31" },
  cash: {
    netCents: "-15750",
    inCents: "12000",
    outCents: "27750",
    netChangePct: -12.5,
    endingCents: "94250",
    coverageMonths: 6,
    monthlyBuildCents: "-15750",
    weekly: [
      { weekStart: "2025-12-29", netCents: "0", inCents: "0", outCents: "0" },
      { weekStart: "2026-01-05", netCents: "-15000", inCents: "0", outCents: "15000" },
      { weekStart: "2026-01-12", netCents: "12000", inCents: "12000", outCents: "0" },
      { weekStart: "2026-01-19", netCents: "-750", inCents: "0", outCents: "750" },
      { weekStart: "2026-01-26", netCents: "-12000", inCents: "0", outCents: "12000" },
    ],
    byAccount: [
      { ledgerId: "checking", name: "Checking", balanceCents: "84250" },
      { ledgerId: "savings", name: "Savings", balanceCents: "10000" },
    ],
  },
  expenses: {
    totalCents: "2000",
    changePct: 12,
    netMarginPct: 98.4,
    expenseRatioPct: 1.6,
    byLedger: [
      { ledgerId: "software", name: "Software and Subscriptions", cents: "1500", sharePct: 75 },
      { ledgerId: "meals", name: "Meals", cents: "500", sharePct: 25 },
    ],
  },
  revenue: {
    totalCents: "123450",
    changePct: null,
    weekly: [
      { weekStart: "2025-12-29", cents: "0" },
      { weekStart: "2026-01-05", cents: "123450" },
      { weekStart: "2026-01-12", cents: "0" },
      { weekStart: "2026-01-19", cents: "0" },
      { weekStart: "2026-01-26", cents: "0" },
    ],
    byLedger: [{ ledgerId: "sales", name: "Sales Revenue", cents: "123450", sharePct: 100 }],
  },
  attention: { unreviewed: 3, openTasks: 2, uncategorizedCents: "750", bankMismatch: 1, noStatement: 3 },
};

const group = (over: Partial<RowGroup> & Pick<RowGroup, "key" | "label" | "entryIds">): RowGroup => ({
  direction: "out",
  count: over.entryIds.length,
  totalCents: "-1000",
  date: null,
  locked: false,
  ...over,
});
const approveGroup = (
  over: Partial<ApproveGroup> & Pick<ApproveGroup, "key" | "label" | "entryIds" | "source">,
): ApproveGroup => ({
  ledgerId: "software",
  ledgerName: "Software and Subscriptions",
  invoiceId: null,
  invoiceNumber: null,
  ...group(over),
  ...over,
});

/** One Needs you item of every kind, in the engine's order. */
const EVERY_KIND: NeedsYouItem[] = [
  {
    kind: "syncProblem",
    code: "UNAUTHORIZED",
    message: "Mercury didn't accept the saved token.",
    fix: "replaceToken",
    mercuryAccountId: null,
  },
  { kind: "aiNote", code: "RATE_LIMITED" },
  { kind: "continueImport", batchId: "b-7", name: "Mercury: Checking", rows: 3 },
  { kind: "newMercuryAccount", mercuryAccountId: "mx-sav", name: "Mercury Savings" },
  {
    kind: "booksNotBank",
    sourceAccountId: "sa-chk",
    accountName: "Mercury Checking",
    endDate: "2025-12-31",
    booksCents: "94250",
    bankCents: "-100",
    changedAfterMatch: false,
  },
  {
    kind: "toFix",
    taskId: "t-1",
    taskKind: "debtWithoutOrigination",
    title: "Debt with no recorded borrowing",
    journalEntryId: null,
    ledgerId: "debt",
    periodDate: "2026-10-01",
    priorPeriod: false,
  },
  {
    kind: "matchPayment",
    bankTransactionId: "bt-9",
    entryId: "e-9",
    invoiceId: "inv-2",
    invoiceNumber: "INV-0002",
    amountCents: "125000",
  },
  {
    kind: "checkAndApprove",
    total: 5,
    groups: [
      approveGroup({ key: "GOOGLE", label: "GOOGLE", source: "aiUnsure", entryIds: ["g1", "g2", "g3"] }),
      approveGroup({ key: "ZOOM", label: "ZOOM", source: "sameAsLast", entryIds: ["z1"], date: "2026-11-03" }),
      approveGroup({
        key: "ADOBE",
        label: "ADOBE",
        source: "rule",
        entryIds: ["a1"],
        date: "2025-12-12",
        locked: true,
      }),
    ],
  },
  {
    kind: "needsCategory",
    total: 1,
    groups: [group({ key: "BLUE BOTTLE", label: "BLUE BOTTLE", entryIds: ["c1"], date: "2026-11-02" })],
  },
  { kind: "readyToLock", month: "2026-11", through: "2026-11-30" },
  { kind: "cpaReady", taxYear: 2025, stepsLeft: 3 },
];

/** Home's tax card: the 2026 dates, nothing entered. */
const TAX_MONEY = (() => {
  const dates = ESTIMATED_2026.dates.map((d, i) => ({
    ...d,
    installment: (i + 1) as 1 | 2 | 3 | 4,
    amountCents: null,
    enteredOn: null,
    paidOn: null,
    next: i === 3,
    progress: null,
  }));
  const { taxYear, who, source, note } = ESTIMATED_2026;
  const base = { taxYear, who, source, note, tracked: true, accountantName: null, personalNote: null };
  return { ...base, account: null, dates, rate: null };
})();

const home: OwnerPage = {
  path: "/",
  screens: [{ index: true, element: createElement(HomeScreen, { today: TODAY }) }],
  routes: () => ({
    ...shellRoutes(),
    // The getting-started checklist (onboarding.test.tsx), with some steps done.
    [`GET ${co}/business-profile`]: PROFILE,
    [`GET ${co}/source-accounts`]: [sourceAccount()],
    [`GET ${co}/transactions`]: { rows: [], total: 0 },
    [`GET ${co}/rules`]: [],
    [`GET ${co}/ledgers`]: [],
    [`GET ${co}/mercury/accounts`]: [],
    [`GET ${co}/dashboard`]: DASHBOARD,
    [`GET ${co}/needs-you`]: { items: EVERY_KIND, count: EVERY_KIND.length, syncedAt: "2026-11-26T09:02:00" },
    [`GET ${co}/tax/money`]: TAX_MONEY,
  }),
  // The letter (its sync problem comes first), shown once everything it reads has loaded.
  ready: "Can't tell yet.",
};

// ---- Money › Overview (money-overview.test.tsx): cash today and the period's figures (ruling R23) ----

const money: OwnerPage = {
  path: "/money",
  screens: at("/money", createElement(MoneyOverview, { today: TODAY })),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/source-accounts`]: [sourceAccount({ balanceCents: "84250" })],
    [`GET ${co}/dashboard`]: DASHBOARD,
  }),
  ready: "Where money went",
};

// ---- Transactions (transactions.test.tsx) ----

const txRow = (over: Partial<TransactionRow> & Pick<TransactionRow, "entryId" | "description">): TransactionRow => ({
  bankTransactionId: `bt-${over.entryId}`,
  date: "2026-03-01",
  sourceAccountId: "sa-checking",
  sourceAccountName: "Mercury Checking",
  sourceKind: "bank",
  counterparty: null,
  amountCents: "-1000",
  categories: [],
  badge: "auto",
  reviewStatus: "unreviewed",
  locked: false,
  paidInvoice: null,
  tags: [],
  ...over,
});

const TX_LEDGERS: LedgerNode[] = [
  ledgerNode("checking", "10100", "Checking", "asset"),
  ledgerNode("owner", "30100", "Owner Contributions", "equity"),
  ledgerNode("sales", "40100", "Sales Revenue", "revenue"),
  ledgerNode("software", "60100", "Software and Subscriptions", "expense"),
  ledgerNode("meals", "60300", "Meals", "expense"),
];

const TX_ROWS: TransactionRow[] = [
  txRow({
    entryId: "e9",
    description: "E9 Owner deposit",
    counterparty: "Owner Example",
    amountCents: "25000",
    categories: [{ ledgerId: "owner", ledgerName: "Owner Contributions", ledgerCode: "30100", amountCents: "-25000" }],
  }),
  txRow({
    entryId: "e6",
    date: "2026-01-15",
    sourceAccountId: "sa-credit",
    sourceAccountName: "Summit card",
    sourceKind: "card",
    description: "E6 Placeholder Software",
    counterparty: "Placeholder Software",
    amountCents: "-2000",
    categories: [
      { ledgerId: "software", ledgerName: "Software and Subscriptions", ledgerCode: "60100", amountCents: "2000" },
    ],
    reviewStatus: "reviewed",
  }),
  txRow({
    entryId: "e3",
    date: "2025-07-05",
    sourceAccountId: "sa-credit",
    sourceAccountName: "Summit card",
    sourceKind: "card",
    description: "E3 Sample Bistro",
    amountCents: "-4025",
    categories: [{ ledgerId: "meals", ledgerName: "Meals", ledgerCode: "60300", amountCents: "4025" }],
    reviewStatus: "reviewed",
    locked: true,
  }),
];

const transactions: OwnerPage = {
  path: "/transactions",
  screens: at("/transactions", createElement(TransactionsScreen)),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/transactions`]: { rows: TX_ROWS, total: TX_ROWS.length },
    [`GET ${co}/ledgers`]: TX_LEDGERS,
  }),
  ready: "E6 Placeholder Software",
};

// ---- Mercury comparison (mercury-comparison.test.tsx) ----

const COMPARISON: ShadowReport = {
  compared: 3,
  agree: 2,
  disagree: 1,
  agreementPct: 66.7,
  frozenOn: null,
  pausedMessage: null,
  byMethod: [
    { mercuryMethod: "llmClassifier", oursSource: "uncategorized", n: 1, agree: 0 },
    { mercuryMethod: "rule", oursSource: "rule", n: 1, agree: 1 },
  ],
  rows: [
    {
      entryId: "e-figma",
      date: "2026-03-04",
      description: "Figma",
      amountCents: "-4050",
      locked: false,
      ours: {
        ledgers: [{ ledgerId: "l-uncat", name: "Uncategorized Cash Outflow", amountCents: "4050" }],
        source: "uncategorized",
        ruleName: null,
      },
      mercury: {
        ledgers: [{ ledgerId: "l-soft", name: "Software", amountCents: "4050" }],
        method: "llmClassifier",
        confidence: 0.82,
      },
      agree: false,
      decision: null,
    },
    {
      entryId: "e-coffee",
      date: "2026-03-03",
      description: "Blue Bottle Coffee",
      amountCents: "-1200",
      locked: true,
      ours: {
        ledgers: [{ ledgerId: "l-meals", name: "Meals", amountCents: "1200" }],
        source: "rule",
        ruleName: "Coffee",
      },
      mercury: {
        ledgers: [{ ledgerId: "l-meals", name: "Meals", amountCents: "1200" }],
        method: "rule",
        confidence: 1,
      },
      agree: true,
      decision: null,
    },
  ],
};

const CONNECTED = { ...NOT_CONNECTED, connected: true, tokenLast4: "3456", status: "connected" } as const;
const SYNC_STATUS = {
  lastRun: null,
  lastOkAt: null,
  nextRunAfter: null,
  accounts: [],
  pendingReviewBatches: 0,
  reviewBatches: [],
  lastInvoiceSync: null,
};

const mercuryComparison: OwnerPage = {
  path: "/transactions/mercury-comparison",
  screens: at("/transactions/mercury-comparison", createElement(MercuryComparisonScreen)),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/mercury/connection`]: CONNECTED,
    [`GET ${co}/mercury/sync/status`]: SYNC_STATUS,
    [`GET ${co}/mercury/comparison`]: COMPARISON,
    [`GET ${co}/ledgers`]: [],
  }),
  ready: "Blue Bottle Coffee",
};

// ---- Accounts (accounts.test.tsx) ----

const accounts: OwnerPage = {
  path: "/accounts",
  screens: at("/accounts", createElement(AccountsScreen)),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/source-accounts`]: [
      sourceAccount({
        id: "sa-1",
        name: "Mercury Checking",
        kind: null,
        origin: "mercury",
        ledgerId: "l-1101",
        balanceCents: "123456",
      }),
      sourceAccount({
        id: "sa-2",
        name: "Amex",
        kind: "creditCard",
        accountClass: "card",
        origin: "manual",
        institution: "American Express",
        last4: "4242",
        ledgerCode: "2101",
        balanceCents: "80000",
      }),
    ],
  }),
  ready: "American Express",
};

// ---- Reconciliation (reconciliation.test.tsx) ----

const recAccount = (over: Partial<ReconciliationAccount>): ReconciliationAccount => ({
  sourceAccountId: "sa-chk",
  name: "Checking",
  kind: "bank",
  ledgerId: "l-chk",
  archived: false,
  hasMercuryStatements: false,
  mismatchedOpen: 1,
  noStatementOpen: 3,
  ...over,
});

function recPeriod(
  endDate: string,
  status: ReconciliationPeriod["status"],
  ledgerCents: string,
  statementCents: string | null,
): ReconciliationPeriod {
  const difference = statementCents === null ? null : (BigInt(ledgerCents) - BigInt(statementCents)).toString();
  const marked = status === "reconciled" || status === "stale";
  return {
    month: endDate.slice(0, 7),
    startDate: `${endDate.slice(0, 7)}-01`,
    endDate,
    statement: statementCents === null ? null : { endDate, endingCents: statementCents, source: "mercury" },
    ledgerCents,
    differenceCents: difference,
    status,
    reconciledAt: marked ? "2026-03-02T10:00:00.000Z" : null,
    reconciledBy: marked ? "owner" : null,
    locked: false,
  };
}

const REC_DIFFERENCES: ReconcileDifferences = {
  differenceCents: "2000",
  signReversed: false,
  firstDivergence: { date: "2026-04-30", booksCents: "72000", statementCents: "70000", basis: "statementPeriod" },
  suspects: [
    {
      kind: "duplicate",
      date: "2026-04-12",
      amountCents: "-4000",
      entryIds: ["e-1", "e-2"],
      bankTransactionIds: ["bt-1", "bt-2"],
      description: "ACME SUPPLIES",
    },
  ],
};

const reconciliation: OwnerPage = {
  path: "/reconciliation",
  screens: at("/reconciliation", createElement(ReconciliationScreen, { today: "2026-11-24" })),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/reconciliation/accounts`]: [
      recAccount({}),
      recAccount({ sourceAccountId: "sa-card", name: "Card", kind: "card", ledgerId: "l-card", mismatchedOpen: 0 }),
    ],
    [`GET ${co}/reconciliation/sa-chk`]: [
      recPeriod("2026-01-31", "reconciled", "100000", "100000"),
      recPeriod("2026-02-28", "stale", "95000", "90000"),
      recPeriod("2026-03-31", "ready", "80000", "80000"),
      recPeriod("2026-04-30", "different", "72000", "70000"),
      recPeriod("2026-05-31", "noStatement", "2500", null),
      recPeriod("2026-06-30", "nothingToReconcile", "0", null),
    ],
    [`GET ${co}/source-accounts/sa-chk/starting-balance-fix`]: null,
    [`GET ${co}/reconciliation/sa-chk/register`]: {
      startDate: "2026-04-01",
      endDate: "2026-04-30",
      openingCents: "80000",
      closingCents: "72000",
      lines: [
        {
          date: "2026-04-12",
          entryId: "e-1",
          bankTransactionId: "bt-1",
          description: "ACME SUPPLIES",
          amountCents: "-4000",
          runningCents: "76000",
        },
      ],
      truncated: false,
    },
    [`GET ${co}/reconciliation/sa-chk/differences`]: REC_DIFFERENCES,
  }),
  ready: "Matches your statement",
};

// ---- Import (imports.test.tsx) ----

const IMPORT_ACCOUNTS = [
  sourceAccount({ ledgerCode: "10100" }),
  sourceAccount({ id: "sa-card", name: "Summit card", kind: "creditCard", accountClass: "card", ledgerCode: "20100" }),
];
const IMPORT_SCREENS: RouteObject[] = [
  { path: "import", element: createElement(ImportChooser) },
  { path: "import/:batchId", element: createElement(ReviewScreen) },
];

const importChooser: OwnerPage = {
  path: "/import",
  screens: IMPORT_SCREENS,
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/source-accounts`]: IMPORT_ACCOUNTS,
    [`GET ${co}/needs-you`]: {
      items: [{ kind: "continueImport", batchId: "b-1", name: "february.csv", rows: 3 }],
      count: 1,
      syncedAt: null,
    },
  }),
  ready: "Continue where you left off",
};

const importRow = (over: Partial<ImportReviewRow>): ImportReviewRow => ({
  id: "r-1",
  index: 0,
  date: "2026-02-03",
  description: "GITHUB INC",
  amountCents: "-400",
  runningBalanceCents: null,
  excluded: false,
  edited: false,
  added: false,
  status: "new",
  decision: "post",
  duplicateOf: null,
  transfer: null,
  category: { ledgerId: null, ledgerName: null, source: null, ruleId: null },
  correctionEntryId: null,
  alreadyInBooks: false,
  ...over,
});

/** One statement waiting for the owner: two new rows and one dated in a locked month. */
const BATCH_REVIEW: BatchReview = {
  batch: {
    id: "b-1",
    sourceAccountId: "sa-chk",
    sourceAccountName: "Checking",
    statementKind: "bank",
    format: "csv",
    extractor: "csv",
    fileName: "february.csv",
    status: "staged",
    createdAt: "2026-03-01T10:00:00.000Z",
    postedAt: null,
    sameFileBatch: null,
  },
  parse: { ok: true },
  aiAttempt: null,
  aiOffer: null,
  csv: null,
  balances: {
    periodStart: "2026-02-01",
    periodEnd: "2026-02-28",
    beginningCents: "100000",
    endingCents: "120975",
    source: "file",
  },
  tieOut: { status: "tiesOut", expectedEndingCents: "120975", differenceCents: "0", firstBreak: null },
  continuity: { status: "connected", ledgerBalanceCents: "100000" },
  startingBalanceFix: null,
  rows: [
    importRow({}),
    importRow({ id: "r-2", index: 1, description: "CLIENT PAYMENT", amountCents: "21375" }),
    importRow({ id: "r-3", index: 2, date: "2025-12-30", description: "OLD COFFEE", status: "held", decision: null }),
  ],
  groups: [],
  counts: { total: 3, toPost: 2, duplicates: 0, probable: 0, held: 1, transfers: 0, undecided: 0 },
  canPost: true,
  blockers: [],
  warnings: [],
  acknowledge: { items: [], acknowledgedAt: null },
};

const importReview: OwnerPage = {
  path: "/import/b-1",
  screens: IMPORT_SCREENS,
  routes: () => ({
    ...shellRoutes(),
    ...NO_AI_ROUTES,
    [`GET ${co}/source-accounts`]: IMPORT_ACCOUNTS,
    [`GET ${co}/ledgers`]: [
      ledgerNode("l-chk", "10100", "Checking", "asset"),
      ledgerNode("l-soft", "60100", "Software", "expense"),
    ],
    [`GET ${co}/imports/b-1`]: BATCH_REVIEW,
  }),
  ready: "CLIENT PAYMENT",
};

/** The review of a bank's QuickBooks file (`format: "ofx"`) at `/import/{id}`, showing `ready` once loaded. */
const ofxReview = (id: string, over: Partial<BatchReview>, ready: string): OwnerPage => ({
  path: `/import/${id}`,
  screens: IMPORT_SCREENS,
  routes: () => ({
    ...shellRoutes(),
    ...NO_AI_ROUTES,
    [`GET ${co}/source-accounts`]: IMPORT_ACCOUNTS,
    [`GET ${co}/ledgers`]: [ledgerNode("l-chk", "10100", "Checking", "asset")],
    [`GET ${co}/imports/${id}`]: {
      ...BATCH_REVIEW,
      batch: { ...BATCH_REVIEW.batch, id, format: "ofx", extractor: "ofx", fileName: "january.qbo" },
      ...over,
    },
  }),
  ready,
});

/** A bank's file with one point to check: the "Check this file" panel and its reason for not adding yet. */
const importReviewBankFile = ofxReview(
  "b-ofx",
  {
    acknowledge: {
      items: ["This file is for the account ending 5678. Check it is Checking before adding."],
      acknowledgedAt: null,
    },
    canPost: false,
    blockers: ["UNACKNOWLEDGED_SKIPS"],
  },
  "Check this file",
);

/** A bank's file the reader refused: the reader's own words under "Can't read it". */
const importReviewBankFileRefused = ofxReview(
  "b-ofx-refused",
  {
    parse: {
      ok: false,
      reason: "unrecognized",
      message: "This is a credit card file. Choose Credit card statement and the card.",
    },
    rows: [],
    counts: { total: 0, toPost: 0, duplicates: 0, probable: 0, held: 0, transfers: 0, undecided: 0 },
    balances: { periodStart: null, periodEnd: null, beginningCents: null, endingCents: null, source: null },
    tieOut: { status: "needsBalances", expectedEndingCents: null, differenceCents: null, firstBreak: null },
    canPost: false,
    blockers: ["PARSE_FAILED", "NEEDS_BALANCES"],
  },
  "This is a credit card file",
);

// ---- Receipts (receipts.test.tsx) ----

const RECEIPT: Receipt = {
  id: "r-1",
  fileId: "f-1",
  fileName: "bistro.png",
  mediaType: "image/png",
  status: "needsReview",
  merchant: "Corner Bistro",
  date: "2026-03-03",
  totalCents: "4218",
  taxCents: "368",
  lineItems: [],
  suggestedLedger: null,
  matchedEntry: null,
  candidates: [
    {
      entryId: "e-7",
      date: "2026-03-04",
      description: "CORNER BISTRO",
      amountCents: "-4218",
      accountName: "Summit card",
      score: 0.65,
    },
  ],
  extractedBy: "ai",
  providerLabel: "Test provider",
  extractionMessage: null,
};
const RECEIPT_SCREENS: RouteObject[] = [
  { path: "receipts", element: createElement(ReceiptsScreen) },
  { path: "receipts/upload", element: createElement(ReceiptUpload) },
];

const receipts: OwnerPage = {
  path: "/receipts",
  screens: RECEIPT_SCREENS,
  routes: () => ({ ...shellRoutes(), [`GET ${co}/receipts`]: [RECEIPT] }),
  ready: "CORNER BISTRO",
};

const receiptUpload: OwnerPage = {
  path: "/receipts/upload",
  screens: RECEIPT_SCREENS,
  routes: () => ({ ...shellRoutes(), "GET /api/ai/settings": AI_SETTINGS }),
  ready: "No AI provider is on for receipts",
};

// ---- Cleanup tasks (tasks.test.tsx) ----

const task = (over: Partial<Task> & Pick<Task, "id" | "kind">): Task => ({
  companyId: WORKING.id,
  status: "open",
  periodDate: "2026-02-10",
  title: over.kind,
  detail: { amountCents: "0", priorPeriod: false },
  journalEntryId: null,
  ledgerId: null,
  createdAt: "2026-11-20T10:00:00Z",
  resolvedAt: null,
  entryDescription: null,
  ledgerName: null,
  priorPeriod: false,
  ...over,
});

const TASKS: Task[] = [
  task({
    id: "t-e4",
    kind: "cardPaymentToCardPayable",
    periodDate: "2025-08-01",
    detail: { amountCents: "30000", ledgerName: "Credit Cards Payable", priorPeriod: true },
    priorPeriod: true,
    journalEntryId: "e4",
    entryDescription: "E4 Card payment",
  }),
  task({
    id: "t-clearing",
    kind: "clearingBalanceNonZero",
    periodDate: "2026-11-20",
    detail: { amountCents: "15000", ledgerName: "Transfers Between Accounts", priorPeriod: false },
    ledgerId: "transfers",
    ledgerName: "Transfers Between Accounts",
  }),
];

const tasks: OwnerPage = {
  path: "/cleanup-tasks",
  screens: at("/cleanup-tasks", createElement(TasksScreen)),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/tasks`]: TASKS,
    [`GET ${co}/ledgers`]: [
      ledgerNode("checking", "10100", "Checking", "asset"),
      ledgerNode("transfers", "10400", "Transfers Between Accounts", "asset"),
      ledgerNode("ccp", "21000", "Credit Cards Payable", "liability"),
    ],
  }),
  ready: "E4 Card payment",
};

// ---- Card payments (card-payments.test.tsx) ----

const cardRow = (taskId: string, over: Partial<CardPaymentRow>): CardPaymentRow => ({
  taskId,
  status: "open",
  entryId: `e-${taskId}`,
  date: "2025-08-01",
  amountCents: "-30000",
  description: "Summit card",
  sourceAccountName: "Mercury Checking",
  counterparty: "Summit card",
  methodKind: "creditCardPayment",
  mercuryCategory: null,
  cardLast4: null,
  liabilityLedgerName: "Credit Cards Payable",
  locked: true,
  payeeGroup: "SUMMIT CARD",
  paidCard: null,
  movedTo: null,
  counterparts: [],
  ...over,
});

const CARD_SHEET = {
  rows: [
    cardRow("t-aug", {}),
    cardRow("t-amex", {
      date: "2026-02-16",
      amountCents: "-12000",
      description: "AMEX EPAYMENT",
      counterparty: "American Express",
      methodKind: "ach",
      mercuryCategory: "Credit card",
      cardLast4: "1234",
      locked: false,
      payeeGroup: "AMERICAN EXPRESS",
    }),
  ],
  cards: [
    { sourceAccountId: "card-1", name: "Summit card", last4: "9876", rowsInBooks: 12 },
    { sourceAccountId: "card-3", name: "Amex Gold", last4: null, rowsInBooks: 0 },
  ],
};

const cardPayments: OwnerPage = {
  path: "/cleanup-tasks/card-payments",
  screens: at("/cleanup-tasks/card-payments", createElement(CardPaymentsScreen)),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/card-payments?status=open`]: CARD_SHEET,
    [`GET ${co}/card-payments?status=all`]: CARD_SHEET,
  }),
  ready: "AMEX EPAYMENT",
};

// ---- Invoices (invoices.test.tsx) ----

const invoice = (id: string, over: Partial<InvoiceRow>): InvoiceRow => ({
  id,
  number: id.toUpperCase(),
  customerId: "acme",
  customerName: "Acme Corp",
  issueDate: "2026-10-01",
  dueDate: "2026-10-31",
  status: "open",
  mercuryStatus: null,
  amountCents: "100000",
  balanceCents: "100000",
  paidCents: "0",
  ...over,
});

const invoices: OwnerPage = {
  path: "/invoices",
  screens: at("/invoices", createElement(InvoicesScreen, { today: "2026-11-22" })),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/invoices`]: [
      invoice("inv-4", { issueDate: "2026-11-15", dueDate: "2026-11-22", balanceCents: "25000", paidCents: "75000" }),
      invoice("inv-3", { customerId: "globex", customerName: "Globex", dueDate: "2026-11-21" }),
      invoice("inv-1", {
        customerId: "globex",
        customerName: "Globex",
        issueDate: "2025-06-01",
        dueDate: "2025-06-30",
        status: "paid",
        amountCents: "50000",
        balanceCents: "0",
        paidCents: "50000",
      }),
    ],
  }),
  ready: "Acme Corp",
};

// ---- Reports (reports.test.tsx) ----

const JAN = { label: "2026-01", startDate: "2026-01-01", endDate: "2026-01-31", isPartial: false };
const FEB = { label: "2026-02", startDate: "2026-02-01", endDate: "2026-02-28", isPartial: false };

const reportRow = (name: string, kind: ReportRow["rowKind"], totals: string[], extra: Partial<ReportRow> = {}) => {
  const debit = extra.type === "asset" || extra.type === "expense";
  const row: ReportRow = {
    name,
    rowKind: kind,
    normalSide: debit ? "debit" : "credit",
    amounts: kind === "summary" ? totals.map(() => "0") : totals,
    totalAmounts: totals,
    children: [],
    ...extra,
  };
  return row;
};
const ledgerRow = (id: string, name: string, type: string, totals: string[], children: ReportRow[] = []) =>
  reportRow(name, "ledger", totals, { ledgerId: id, type, children });
const summaryRow = (name: string, type: string, totals: string[], children: ReportRow[]) =>
  reportRow(name, "summary", totals, { type, children });

/** Mercury's mini-export balance sheet, two monthly columns; it balances in both. */
const BALANCE_SHEET: BalanceSheet = {
  columns: [JAN, FEB],
  rows: [
    summaryRow(
      "Asset",
      "asset",
      ["110000", "109250"],
      [
        summaryRow(
          "Current Assets",
          "asset",
          ["110000", "94250"],
          [ledgerRow("checking", "Checking", "asset", ["110000", "94250"])],
        ),
        summaryRow(
          "Transfers Between Accounts",
          "asset",
          ["0", "15000"],
          [ledgerRow("transfers", "Transfers Between Accounts", "asset", ["0", "15000"])],
        ),
      ],
    ),
    summaryRow(
      "Liability",
      "liability",
      ["-33975", "-33975"],
      [
        summaryRow(
          "Current Liabilities",
          "liability",
          ["-33975", "-33975"],
          [
            ledgerRow("ccp", "Credit Cards Payable", "liability", ["-23975", "-23975"]),
            ledgerRow("debt", "Short Term Debt", "liability", ["-10000", "-10000"]),
          ],
        ),
      ],
    ),
    summaryRow(
      "Equity",
      "equity",
      ["143975", "143225"],
      [
        summaryRow(
          "Retained Earnings",
          "equity",
          ["143975", "143225"],
          [
            ledgerRow("obre", "Opening equity", "equity", ["100000", "100000"]),
            ledgerRow("re", "Retained Earnings", "equity", ["45975", "45975"]),
            ledgerRow("cye", "Current Year Earnings", "equity", ["-2000", "-2750"]),
          ],
        ),
      ],
    ),
  ],
  retainedEarnings: {
    calculatedRetainedEarnings: ["45975", "45975"],
    calculatedCurrentYearEarnings: ["-2000", "-2750"],
  },
};

const PROFIT_AND_LOSS: ProfitAndLoss = {
  columns: [JAN, FEB],
  rows: [
    summaryRow(
      "Operating Revenues",
      "revenue",
      ["123450", "0"],
      [ledgerRow("sales", "Sales Revenue", "revenue", ["123450", "0"])],
    ),
    summaryRow(
      "Operating Expenses",
      "expense",
      ["2000", "2000"],
      [ledgerRow("software", "Software and Subscriptions", "expense", ["2000", "2000"])],
    ),
    reportRow("Net Profit", "computed", ["121450", "-2000"]),
  ],
};

const cashRow = (balances: string[]) => ({
  ledgerId: "checking",
  name: "Checking",
  sortCode: "1101",
  balances,
  totalBalances: balances,
  children: [],
});
const flowRow = (ledgerId: string, name: string, flows: string[]) => ({
  ledgerId,
  name,
  sortCode: "19000",
  netCashFlows: flows,
  totalNetCashFlows: flows,
  children: [],
});

const CASH_FLOW: CashFlow = {
  columns: [JAN, FEB],
  startingBalances: [cashRow(["110000", "110000"])],
  endingBalances: [cashRow(["110000", "94250"])],
  ledgers: [
    flowRow("transfers", "Transfers Between Accounts", ["0", "-15000"]),
    flowRow("uncat", "Uncategorized Cash Outflow", ["0", "-750"]),
  ],
};

const report = (kind: "balance-sheet" | "profit-and-loss" | "cash-flow", ready: string): OwnerPage => ({
  path: `/reports/${kind}`,
  screens: at(`/reports/${kind}`, createElement(ReportScreen, { kind })),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/ledgers`]: [],
    [`GET ${co}/reports/balance-sheet`]: BALANCE_SHEET,
    [`GET ${co}/reports/profit-and-loss`]: PROFIT_AND_LOSS,
    [`GET ${co}/reports/cash-flow`]: CASH_FLOW,
  }),
  ready,
});

// ---- Taxes (taxes.test.tsx, contractors.test.tsx, year-end.test.tsx) ----

const TAX_SUMMARY: TaxSummary = {
  form: "schedule_c",
  formName: "Schedule C (Form 1040)",
  taxYear: 2026,
  basedOnYear: 2026,
  exact: true,
  disclaimer: "Suggested mapping, not tax advice. Review it with your tax professional.",
  caveat: null,
  period: { from: "2026-01-01", to: "2026-12-31" },
  sections: [
    {
      section: "income",
      lines: [
        {
          key: "sc.grossReceipts",
          line: "1",
          label: "Gross receipts or sales",
          amountCents: "1000000",
          deductibleCents: null,
          deductiblePct: null,
          rule: null,
          note: null,
          ledgers: [
            { ledgerId: "L-sales", code: "41000", name: "Sales Revenue", amountCents: "1000000", remainderOf: null },
          ],
        },
      ],
    },
    {
      section: "deductions",
      lines: [
        {
          key: "sc.meals",
          line: "24b",
          label: "Deductible meals",
          amountCents: "40000",
          deductibleCents: "20000",
          deductiblePct: 50,
          rule: {
            text: "In most cases, you can deduct only 50% of your business meal expenses.",
            source: "https://www.irs.gov/pub/irs-pdf/i1040sc.pdf",
            section: "Line 24b — Amount of deduction",
          },
          note: null,
          ledgers: [{ ledgerId: "L-meals", code: "55500", name: "Meals", amountCents: "40000", remainderOf: null }],
        },
      ],
    },
    {
      section: "notOnForm",
      lines: [
        {
          key: "review",
          line: null,
          label: "Not mapped — review",
          amountCents: "5000",
          deductibleCents: null,
          deductiblePct: null,
          rule: null,
          note: null,
          ledgers: [
            {
              ledgerId: "L-uncat",
              code: "59900",
              name: "Uncategorized Cash Outflow",
              amountCents: "5000",
              remainderOf: null,
            },
          ],
        },
      ],
    },
  ],
  totals: {
    incomeCents: "1000000",
    deductionsCents: "40000",
    deductibleDeductionsCents: "20000",
    otherNetCents: "5000",
  },
  // Uncategorized is never listed as needing a tax category (A10): only a real category without one is.
  unmapped: [{ ledgerId: "L-pay", code: "58800", name: "Owner Pay", amountCents: "7000" }],
  uncategorizedCents: "5000",
};

const taxSummary: OwnerPage = {
  path: "/taxes/summary",
  screens: at("/taxes/summary", createElement(TaxSummaryScreen, { today: "2027-03-01" })),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/business-profile`]: { taxClassification: "schedule_c" },
    [`GET ${co}/tax/summary`]: TAX_SUMMARY,
    [`GET ${co}/tax/money`]: TAX_MONEY,
    [`GET ${co}/transactions`]: { rows: [], total: 2 },
    [`GET ${co}/ledgers`]: [],
  }),
  ready: "Gross receipts or sales",
};

const contractorRow = (over: Partial<ContractorSummary["rows"][number]>): ContractorSummary["rows"][number] => ({
  payeeId: "p-ada",
  name: "Ada Contracting",
  entityType: "individual",
  tinMasked: "••-•••1234",
  w9ReceivedOn: "2026-02-01",
  reportableCents: "960000",
  excludedCents: "61250",
  exclusions: [{ reason: "cardPayment", amountCents: "61250" }],
  needs1099: true,
  missing: [],
  exemptReason: null,
  ...over,
});

const CONTRACTORS: ContractorSummary = {
  taxYear: 2026,
  thresholdCents: "200000",
  thresholdSource:
    "https://www.irs.gov/faqs/small-business-self-employed-other-business/form-1099-misc-independent-contractors",
  thresholdNote: null,
  dueDate: "2027-01-31",
  dueSource: "https://www.irs.gov/pub/irs-pdf/p1099.pdf",
  dueNote: "Jan 31, 2027 is a Sunday: the IRS accepts it on the next business day, Feb 1, 2027.",
  rows: [
    contractorRow({}),
    contractorRow({
      payeeId: "p-bea",
      name: "Bea Design",
      missing: ["tin", "w9"],
      tinMasked: null,
      w9ReceivedOn: null,
    }),
    contractorRow({
      payeeId: "p-dee",
      name: "Dee Corp",
      entityType: "corporation",
      needs1099: false,
      exemptReason: "corporation",
      missing: ["tin", "w9", "address", "entityType"],
    }),
  ],
};

const contractors: OwnerPage = {
  path: "/taxes/contractors",
  screens: at("/taxes/contractors", createElement(ContractorsScreen, { today: "2026-11-23" })),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/contractors`]: CONTRACTORS,
    [`GET ${co}/payees`]: [],
    [`GET ${co}/payees/candidates`]: [
      { aliasKey: "NORTHWIND CLOUD", sampleDescription: "Northwind Cloud 0423", payments: 4, totalCents: "120000" },
    ],
  }),
  ready: "Bea Design",
};

const yearEnd: OwnerPage = {
  path: "/taxes/year-end",
  screens: at("/taxes/year-end", createElement(YearEndScreen, { today: "2026-11-23" })),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/tax/year-end`]: NOT_READY,
    [`GET ${co}/tax/money`]: TAX_MONEY,
    [`GET ${co}/transactions`]: { rows: [], total: 3 },
  }),
  ready: "All transactions reviewed",
};

// ---- Chart of accounts (chart.test.tsx) ----

const opex = { subType: "operatingExpenses" };
const CHART: LedgerNode[] = [
  ledgerNode("cash", "10000", "Cash and Cash Equivalents", "asset", {
    subType: "currentAssets",
    balanceCents: "119350",
    children: [
      ledgerNode("checking", "1101", "Checking", "asset", {
        subType: "currentAssets",
        parentId: "cash",
        balanceCents: "119350",
      }),
    ],
  }),
  ledgerNode("ccp", "21000", "Credit Cards Payable", "liability", {
    subType: "currentLiabilities",
    balanceCents: "-30000",
  }),
  ledgerNode("re", "80200", "Retained Earnings", "equity", {
    subType: "retainedEarnings",
    isRequired: true,
    requiredPurpose: "retainedEarnings",
  }),
  ledgerNode("sales", "41000", "Sales Revenue", "revenue", { subType: "operatingRevenues", balanceCents: "50000" }),
  ledgerNode("tech", "54000", "Technology", "expense", {
    ...opex,
    children: [
      ledgerNode("software", "54020", "Software and Subscriptions", "expense", {
        ...opex,
        parentId: "tech",
        balanceCents: "2000",
      }),
    ],
  }),
];

const chart: OwnerPage = {
  path: "/chart-of-accounts",
  screens: at("/chart-of-accounts", createElement(ChartOfAccountsScreen)),
  routes: () => ({ ...shellRoutes(), [`GET ${co}/ledgers`]: CHART }),
  ready: "Cash and Cash Equivalents",
};

// ---- Rules (rules.test.tsx) ----

const rule = (over: Partial<Rule>): Rule => ({
  id: "r-a",
  name: "First rule",
  priority: 10,
  enabled: true,
  match: { descriptionContains: ["GITHUB"], direction: "out" },
  ledgerId: "l-office",
  ledgerName: "Office Supplies",
  hitCount: 3,
  lastAppliedAt: "2026-03-01T10:00:00.000Z",
  createdAt: "2026-02-01T10:00:00.000Z",
  ...over,
});

const rules: OwnerPage = {
  path: "/rules",
  screens: at("/rules", createElement(RulesScreen)),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/ledgers`]: [
      ledgerNode("l-chk", "10100", "Checking", "asset"),
      ledgerNode("l-office", "55620", "Office Supplies", "expense"),
    ],
    [`GET ${co}/source-accounts`]: [],
    [`GET ${co}/rules`]: [
      rule({}),
      rule({ id: "r-b", name: "Second rule", priority: 20, match: { descriptionContains: ["ZOOM"] } }),
    ],
  }),
  ready: "Second rule",
};

// ---- Help (help.test.tsx) ----

/** Help reads the 1099 threshold from the contractors response; its words come from the glossary. */
const help: OwnerPage = {
  path: "/help",
  screens: at("/help", createElement(HelpScreen)),
  routes: () => ({ ...shellRoutes(), [`GET ${co}/contractors`]: CONTRACTORS }),
  ready: "If something looks wrong",
};

// ---- Settings (settings.test.tsx) ----

const counted = { amountCents: null, carryOverCents: null, ledgerId: null };
const CLOSE_CHECKLIST: CloseChecklist = {
  date: "2026-10-31",
  currentCloseDate: "2025-12-31",
  items: [
    { key: "unreviewed", label: "Transactions to review", count: 1, ...counted, ok: false, blocks: true },
    { key: "openTasks", label: "Things to fix", count: 0, ...counted, ok: true, blocks: true },
    {
      key: "uncategorized",
      label: "Uncategorized balance",
      count: 0,
      amountCents: "0",
      carryOverCents: "0",
      ledgerId: null,
      ok: true,
      blocks: true,
    },
    {
      key: "clearing",
      label: "Transfers that don't match up",
      count: 0,
      amountCents: "0",
      carryOverCents: "0",
      ledgerId: null,
      ok: true,
      blocks: true,
    },
    { key: "bankMatch", label: "Bank statements match", count: 0, ...counted, ok: true, blocks: true },
    { key: "noStatement", label: "Months with no statement", count: 3, ...counted, ok: false, blocks: false },
  ],
  startingBalanceFixes: [],
  canClose: false,
};

const settings: OwnerPage = {
  path: "/settings",
  screens: at("/settings", createElement(SettingsScreen, { today: "2026-11-22" })),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/tags`]: {
      groups: [
        {
          id: "g1",
          name: "Department",
          tags: [
            { id: "t1", name: "Engineering", enabled: false, usageCount: 0 },
            { id: "t2", name: "Sales", enabled: true, usageCount: 3 },
          ],
        },
      ],
    },
    [`GET ${co}/close/checklist`]: CLOSE_CHECKLIST,
    [`GET ${co}/business-profile`]: PROFILE,
    "GET /api/data-location": {
      booksFile: "/Users/o/books/.data/books.db",
      receiptsFolder: "/Users/o/books/.data/files",
    },
    ...NO_AI_ROUTES,
    ...noTaxMoneyRoutes(WORKING.id),
  }),
  ready: "Engineering",
};

// ---- Lock a month (lock-month.test.tsx) and Tax money (tax-money-settings.test.tsx) ----

const lockMonth: OwnerPage = {
  path: "/month-end/lock",
  screens: at("/month-end/lock", createElement(LockMonthScreen, { today: "2026-11-22" })),
  routes: () => ({ ...shellRoutes(), [`GET ${co}/close/checklist`]: CLOSE_CHECKLIST }),
  ready: "Locked through",
};

const taxMoney: OwnerPage = {
  path: "/taxes/tax-money",
  screens: at("/taxes/tax-money", createElement(TaxMoneyScreen, { today: "2026-11-22" })),
  routes: () => ({
    ...shellRoutes(),
    [`GET ${co}/business-profile`]: PROFILE,
    ...NO_AI_ROUTES,
    ...noTaxMoneyRoutes(WORKING.id),
    [`GET ${co}/tax/money`]: TAX_MONEY,
  }),
  ready: "Ask your accountant how much",
};

// ---- Onboarding (onboarding.test.tsx): a business that hasn't finished setup, resuming at its accounts ----

const onboarding: OwnerPage = {
  path: "/onboarding",
  screens: [
    { path: "onboarding", element: createElement(OnboardingFlow) },
    { path: "onboarding/:step", element: createElement(OnboardingFlow) },
  ],
  routes: () => ({
    ...shellRoutes(),
    "GET /api/companies": [{ ...WORKING, onboardedAt: null }, MIRROR],
    [`GET ${co}/business-profile`]: PROFILE,
    [`GET ${co}/source-accounts`]: [],
  }),
  ready: "Which accounts does the business use?",
};

/**
 * Every owner page: each nav item but the accountant's five (`/journal-entries`, `/reports/general-ledger`,
 * `/reports/trial-balance`, `/reports/prior-period-corrections`, `/taxes/mapping`), plus the pages reached from them.
 */
export const OWNER_PAGES: OwnerPage[] = [
  home,
  money,
  transactions,
  mercuryComparison,
  accounts,
  reconciliation,
  importChooser,
  importReview,
  importReviewBankFile,
  importReviewBankFileRefused,
  receipts,
  receiptUpload,
  tasks,
  cardPayments,
  invoices,
  report("balance-sheet", "Current Assets"),
  report("profit-and-loss", "Operating Revenues"),
  report("cash-flow", "Uncategorized Cash Outflow"),
  taxSummary,
  contractors,
  yearEnd,
  taxMoney,
  lockMonth,
  chart,
  rules,
  settings,
  onboarding,
  help,
];
