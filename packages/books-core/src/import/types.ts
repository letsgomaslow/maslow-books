import type { Cents } from "../money.ts";
import type { CsvMapping } from "./csv/detect.ts";

/** What the user said the file is (the import chooser): it sets the sign convention and the account class. */
export type StatementKind = "bank" | "card";

export type ImportFormat = "csv" | "pdf" | "mercuryApi" | "ofx";
export type Extractor = "csv" | "pdfLocal" | "ai" | "mercuryApi" | "ofx";

/** The account a bank QuickBooks/Quicken file's chosen block belongs to: an unkeyed sha256 of its kind and number,
 * with the last 4. The number isn't written out, but the hash is not a secret: with the last 4 beside it, a short
 * account number can be recovered by guessing (accepted for now; see the outcome doc's backlog). */
export interface OfxAccount {
  key: string;
  last4: string | null;
  acctType: string | null;
}

/** One statement row, in the account's terms. */
export interface NormalizedRow {
  index: number;
  date: string;
  description: string;
  /** + money in to this account's side: deposit, card payment or credit; − money out: withdrawal, card charge. */
  amountCents: Cents;
  runningBalanceCents: Cents | null;
  /** The bank's own id for the row: a Mercury transaction id (sync), or a check or reference number (files). */
  bankRef: string | null;
  page: number | null;
  /** Mercury sync only: the Mercury ids the bank links to this row (the other side of a transfer). A hint the
   * transfer matcher trusts over amounts and dates; files never carry it. */
  relatedRefs?: string[];
}

/** In statement terms: the bank balance, or a card's amount owed. */
export interface StatementBalances {
  periodStart: string | null;
  periodEnd: string | null;
  beginningCents: Cents | null;
  endingCents: Cents | null;
  source: "file" | "user" | null;
}

/** A CSV the parser could not map on its own: its headers, the first rows, and the best guess to start from. */
export interface CsvPreview {
  headers: string[];
  /** The first 8 data rows. */
  sample: string[][];
  mapping: CsvMapping;
  confidence: "high" | "low";
  /** Why the guess is low-confidence (empty when it is high). */
  reasons: string[];
  dateAmbiguous: boolean;
  profileId: string | null;
}

/** What an extractor knows about the file it reads (the Mercury sync and AI extraction pass the same context). */
export interface ExtractContext {
  companyId: string;
  sourceAccountId: string;
  statementKind: StatementKind;
  fileName: string;
  mediaType: string;
}

export type ExtractResult =
  | {
      kind: "rows";
      rows: NormalizedRow[];
      balances: StatementBalances;
      warnings: string[];
      /** Skipped content that may be a transaction: posting waits until the user acknowledges it. */
      mustAcknowledge?: string[];
      extractor: "csv" | "pdfLocal" | "ai" | "ofx";
      /** Bank QuickBooks/Quicken files only: the account the file's block belongs to (stored when staged). */
      ofxAccount?: OfxAccount;
    }
  | { kind: "needsMapping"; csv: CsvPreview }
  | { kind: "imageOnly"; pages: number }
  | { kind: "unrecognized"; reason: string }
  | { kind: "unreadable"; reason: string };

export type Extract = (bytes: Uint8Array, ctx: ExtractContext) => Promise<ExtractResult>;

/**
 * An AI reading that failed on a batch whose own reading was fine: the reading stands (ruling E-6) and the review says
 * what happened, with a fixed message by code (never the provider's text).
 */
export interface AiAttempt {
  ok: false;
  message: string;
  providerId: string | null;
}

export type ParseFailureReason = "imageOnly" | "unrecognized" | "unreadable" | "needsMapping" | "aiFailed";

export type RowStatus = "new" | "duplicate" | "probableDuplicate" | "held";
export type RowDecision = "post" | "skip";
/** How a staged row got its category: a rule, the user's pick, a transfer, or an AI suggestion the user applied. */
export type CategorySource = "rule" | "user" | "transfer" | "ai";

/** A category the user chose (by hand, or by applying an AI suggestion): no analysis replaces it. */
export const chosenByUser = (source: CategorySource | null): boolean => source === "user" || source === "ai";

export type TransferKind = "cardPayment" | "ownTransfer";

/** The other side of a transfer: a row staged in another batch, a posted bank transaction on a clearing ledger, or an
 * existing bank-feed entry booked straight to a card liability (the `cardPaymentToCardPayable` shape). */
export interface TransferCounterpart {
  type: "staged" | "posted" | "existingCardPayable";
  /** The staged row's id, the posted bank transaction's id, or the existing entry's id. */
  id: string;
  accountName: string;
  date: string;
  amountCents: Cents;
  description: string;
  locked: boolean;
}

/** A proposed transfer pair for a row. */
export interface TransferProposal {
  kind: TransferKind;
  counterpart: TransferCounterpart;
  score: number;
  existingEntryAction: "repointToClearing" | "needsCorrection" | null;
  confirmed: boolean;
  /** The existing-entry action spelled out ("Also move … from Credit Cards Payable to …"), or why it can't post. */
  note: string | null;
  /** For a locked existing entry: Plan 2's correction dialog for it. */
  correctionLink: string | null;
}
