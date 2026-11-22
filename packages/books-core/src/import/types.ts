import type { Cents } from "../money.ts";

/** What the user said the file is (the import chooser): it sets the sign convention and the account class. */
export type StatementKind = "bank" | "card";

export type ImportFormat = "csv" | "pdf" | "mercuryApi";
export type Extractor = "csv" | "pdfLocal" | "ai" | "mercuryApi";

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
}

/** In statement terms: the bank balance, or a card's amount owed. */
export interface StatementBalances {
  periodStart: string | null;
  periodEnd: string | null;
  beginningCents: Cents | null;
  endingCents: Cents | null;
  source: "file" | "user" | null;
}

/** A CSV the parser could not map on its own. A stub until the CSV importer (Plan 3 Task 15) fills it in. */
export interface CsvPreview {
  headers: string[];
  sampleRows: string[][];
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
      extractor: "csv" | "pdfLocal" | "ai";
    }
  | { kind: "needsMapping"; csv: CsvPreview }
  | { kind: "imageOnly"; pages: number }
  | { kind: "unrecognized"; reason: string }
  | { kind: "unreadable"; reason: string };

export type Extract = (bytes: Uint8Array, ctx: ExtractContext) => Promise<ExtractResult>;

export type ParseFailureReason = "imageOnly" | "unrecognized" | "unreadable" | "needsMapping" | "aiFailed";

export type RowStatus = "new" | "duplicate" | "probableDuplicate" | "held";
export type RowDecision = "post" | "skip";
export type CategorySource = "rule" | "user" | "transfer";

/** A proposed transfer pair for a row. A stub until transfer matching (Plan 3 Task 6) fills it in. */
export interface TransferProposal {
  kind: "cardPayment" | "ownTransfer";
  confirmed: boolean;
}
