// JSON types of the statement import routes (`/companies/:id/imports…`, Plan 3 Task 22). Cents are integer strings
// and timestamps ISO strings, as the server sends them; `apps/books-local/contract` keeps them matching the server.
import type { AiProviderId, CentsString, IsoDate, IsoTimestamp, StartingBalanceFix } from "./types";

/** What the user said the file is (the import chooser): a bank account or a credit card statement. */
export type ImportStatementKind = "bank" | "card";
export type ImportFormat = "csv" | "pdf" | "mercuryApi" | "ofx";
export type ImportExtractor = "csv" | "pdfLocal" | "ai" | "mercuryApi" | "ofx";
export type ImportBatchStatus = "staged" | "posted" | "discarded" | "undone";
export type ParseFailureReason = "imageOnly" | "unrecognized" | "unreadable" | "needsMapping" | "aiFailed";
export type ImportRowStatus = "new" | "duplicate" | "probableDuplicate" | "held";
export type ImportRowDecision = "post" | "skip";
export type ImportCategorySource = "rule" | "user" | "transfer" | "ai";
/** Why a batch can't post yet. */
export type ImportBlocker =
  | "PARSE_FAILED"
  | "NEEDS_BALANCES"
  | "NOT_TIED_OUT"
  | "UNDECIDED_ROWS"
  | "TRANSFER_TAKEN"
  | "UNACKNOWLEDGED_SKIPS";

// ---- CSV column mapping ----

export type CsvDateFormat =
  | "YYYY-MM-DD"
  | "MM/DD/YYYY"
  | "DD/MM/YYYY"
  | "M/D/YY"
  | "D/M/YY"
  | "DD-Mon-YYYY"
  | "Mon DD, YYYY";

export type CsvAmountMapping =
  | { mode: "signed"; column: number }
  | { mode: "debitCredit"; debit: number; credit: number }
  | { mode: "amountWithType"; column: number; typeColumn: number; debitWords: string[] };

/** Which columns hold what (0-based; `headerRow` −1 for a file without a header). */
export interface CsvMapping {
  headerRow: number;
  date: number;
  /** Joined with a space. */
  description: number[];
  amount: CsvAmountMapping;
  balance: number | null;
  reference: number | null;
  dateFormat: CsvDateFormat;
  /** For a signed amount column: whether money in prints positive or money out does. */
  signConvention: "moneyInPositive" | "moneyOutPositive";
  decimal: "." | ",";
}

/** `GET /imports/:batchId/csv-preview` (and a needs-mapping review's `csv`): headers, the first 8 rows, a guess. */
export interface CsvPreview {
  headers: string[];
  sample: string[][];
  mapping: CsvMapping;
  confidence: "high" | "low";
  reasons: string[];
  /** Day and month could be either way round ("03/04/2026"). */
  dateAmbiguous: boolean;
  profileId: string | null;
}

// ---- The review ----

/** In statement terms: the bank balance, or a card's amount owed. */
export interface StatementBalances {
  periodStart: IsoDate | null;
  periodEnd: IsoDate | null;
  beginningCents: CentsString | null;
  endingCents: CentsString | null;
  source: "file" | "user" | null;
}

export interface TieOut {
  status: "tiesOut" | "difference" | "needsBalances" | "notVerifiable";
  expectedEndingCents: CentsString | null;
  differenceCents: CentsString | null;
  /** The first row whose printed running balance disagrees with the computed one. */
  firstBreak: { index: number; computedCents: CentsString; statedCents: CentsString } | null;
}

/** Whether the statement starts where the books leave off (never blocking). */
export interface Continuity {
  /** `unknown`: nothing to compare (no period start or beginning balance, no ledger, or a Mercury sync). */
  status: "connected" | "gap" | "unknown";
  /** The account's balance in the books (statement terms) the day before the statement starts; 0 when `unknown`. */
  ledgerBalanceCents: CentsString;
}

export interface DuplicateOf {
  bankTransactionId: string | null;
  importRowId: string | null;
  date: IsoDate;
  description: string;
  amountCents: CentsString;
  batchId: string | null;
  correctionEntryId: string | null;
}

export interface TransferCounterpart {
  type: "staged" | "posted" | "existingCardPayable";
  id: string;
  accountName: string;
  date: IsoDate;
  amountCents: CentsString;
  description: string;
  locked: boolean;
}

export interface TransferProposal {
  kind: "cardPayment" | "ownTransfer";
  counterpart: TransferCounterpart;
  score: number;
  existingEntryAction: "repointToClearing" | "needsCorrection" | null;
  confirmed: boolean;
  /** The existing-entry action spelled out, or why it can't post. */
  note: string | null;
  correctionLink: string | null;
}

export interface ImportReviewRow {
  id: string;
  index: number;
  date: IsoDate;
  description: string;
  /** + money in to the account's side (deposit, card payment); − money out (withdrawal, card charge). */
  amountCents: CentsString;
  runningBalanceCents: CentsString | null;
  excluded: boolean;
  edited: boolean;
  added: boolean;
  status: ImportRowStatus;
  decision: ImportRowDecision | null;
  duplicateOf: DuplicateOf | null;
  transfer: TransferProposal | null;
  category: {
    ledgerId: string | null;
    ledgerName: string | null;
    source: ImportCategorySource | null;
    ruleId: string | null;
  };
  correctionEntryId: string | null;
  /** A held row the books already hold: dismiss it, don't correct it. */
  alreadyInBooks: boolean;
}

/** Uncategorized new rows of one payee. */
export interface ImportReviewGroup {
  payeeKey: string;
  label: string;
  count: number;
  totalCents: CentsString;
  ledgerId: string | null;
}

/** A failed AI reading that left a good reading as it was: a note, never a blocker. */
export interface AiAttempt {
  ok: false;
  message: string;
  providerId: string | null;
}

/** "Read with <label>", or the hint to turn a provider on. */
export type AiOffer = { providerId: AiProviderId; label: string } | { reason: string };

/** `GET /imports/:batchId`: everything the review screen shows, and whether the batch may post. */
export interface BatchReview {
  batch: {
    id: string;
    sourceAccountId: string;
    sourceAccountName: string;
    statementKind: ImportStatementKind;
    format: ImportFormat;
    extractor: ImportExtractor;
    fileName: string | null;
    status: ImportBatchStatus;
    createdAt: IsoTimestamp;
    postedAt: IsoTimestamp | null;
    sameFileBatch: { id: string; createdAt: IsoTimestamp } | null;
  };
  parse: { ok: true } | { ok: false; reason: ParseFailureReason; message: string };
  aiAttempt: AiAttempt | null;
  aiOffer: AiOffer | null;
  csv: CsvPreview | null;
  balances: StatementBalances;
  tieOut: TieOut;
  continuity: Continuity;
  /** The starting balance that would connect a staged statement file with a gap; null otherwise. */
  startingBalanceFix: StartingBalanceFix | null;
  rows: ImportReviewRow[];
  groups: ImportReviewGroup[];
  counts: {
    total: number;
    toPost: number;
    duplicates: number;
    probable: number;
    held: number;
    transfers: number;
    undecided: number;
  };
  canPost: boolean;
  blockers: ImportBlocker[];
  warnings: string[];
  /** Skipped lines that may be transactions; the batch posts once the user acknowledges them. */
  acknowledge: { items: string[]; acknowledgedAt: IsoTimestamp | null };
}

/** `GET /imports?sourceAccountId&status`: one import in an account's history, newest first. */
export interface ImportHistoryRow {
  id: string;
  fileName: string | null;
  sourceAccountId: string;
  sourceAccountName: string;
  statementKind: ImportStatementKind;
  format: ImportFormat;
  status: ImportBatchStatus;
  periodStart: IsoDate | null;
  periodEnd: IsoDate | null;
  posted: number;
  createdAt: IsoTimestamp;
  postedAt: IsoTimestamp | null;
}

// ---- Writes ----

export interface ImportUploadResult {
  batchId: string;
  /** The file was brought in before: `batchId` is that batch (added, or still waiting) and nothing new was staged. */
  sameFile?: "posted" | "waiting";
}

/** `PUT /imports/:batchId/mapping`. */
export interface MappingApplied {
  batchId: string;
  rows: number;
  profileId: string | null;
}

/** `PUT /imports/:batchId/mapping`: the columns, and whether to remember them for the account. */
export interface ImportMappingInput {
  mapping: CsvMapping;
  saveProfile: boolean;
}

/** `PUT /imports/:batchId/rows/:rowId/transfer`: the row's other side (one of its candidates), or null for none. */
export interface ImportTransferChoice {
  counterpartId: string | null;
}

/** `PUT /imports/:batchId/balances`: only the fields that change; null clears one. */
export interface ImportBalancesPatch {
  periodStart?: IsoDate | null;
  periodEnd?: IsoDate | null;
  beginningCents?: CentsString | null;
  endingCents?: CentsString | null;
}

/** `PATCH /imports/:batchId/rows/:rowId`. */
export interface ImportRowPatch {
  date?: IsoDate;
  description?: string;
  amountCents?: CentsString;
  excluded?: boolean;
  decision?: ImportRowDecision;
  /** Null clears the user's choice. */
  ledgerId?: string | null;
}

/** `POST /imports/:batchId/rows`: a row the file missed. */
export interface ImportRowInput {
  date: IsoDate;
  description: string;
  amountCents: CentsString;
}

export interface ImportRowAdded {
  rowId: string;
}

/** `POST /imports/:batchId/groups`. */
export interface GroupCategorizeInput {
  payeeKey: string;
  ledgerId: string;
  saveRule: boolean;
  /** `ai` only when the user applied an AI suggestion as it was offered. */
  source?: "user" | "ai";
}

/** `POST /imports/:batchId/held/:rowId/correction`. */
export interface HeldCorrectionInput {
  ledgerId: string;
  note: string;
  /** Default: the first open day. */
  date?: IsoDate;
  ignoreDuplicate?: boolean;
}

export interface HeldCorrectionResult {
  entryId: string;
}

/** `POST /imports/:batchId/post`. */
export interface ImportPostResult {
  posted: number;
  skipped: number;
  held: number;
  transfersMatched: number;
  entriesRepointed: number;
  needsCorrection: { entryId: string; link: string }[];
  warnings: string[];
}

/** `POST /imports/:batchId/undo`. */
export interface ImportUndoResult {
  removed: number;
}

export interface CategorySuggestion {
  payeeKey: string;
  ledgerId: string;
  ledgerName: string;
  why: string;
}

/** `POST /imports/:batchId/suggest-categories`: suggestions only; nothing changes until the user applies a group. */
export interface CategorySuggestions {
  providerId: AiProviderId | null;
  providerLabel: string | null;
  suggestions: CategorySuggestion[];
}
