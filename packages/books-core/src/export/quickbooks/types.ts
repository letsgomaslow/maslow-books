import { formatLongDate } from "../../dates.ts";
import type { Cents } from "../../money.ts";

/** A QuickBooks account type; the IIF `ACCNTTYPE` is the same word. No A/R or A/P type exists here (R7, R9). */
export type QbType =
  | "BANK"
  | "CCARD"
  | "OCASSET"
  | "FIXASSET"
  | "OASSET"
  | "OCLIAB"
  | "LTLIAB"
  | "EQUITY"
  | "INC"
  | "EXINC"
  | "COGS"
  | "EXP"
  | "EXEXP";

/** One account as both QuickBooks files name and type it (R5, R7, R10). */
export interface QbAccount {
  ledgerId: string;
  sortCode: string;
  /** `Parent:Child`; unique case-insensitively across the list, every segment at most 31 characters. */
  fullName: string;
  segments: string[];
  qbType: QbType;
  /** QuickBooks Online's account Type and Detail Type words (the R7 table). */
  onlineType: string;
  onlineDetail: string;
  /** The ledger's own name when its segment differs from it (cleaned, cut or given a ` (n)`), else null. */
  shortenedFrom: string | null;
  /** Exported without its parent prefix because its siblings' types (or its parent's) differ (R7). */
  flat: boolean;
}

/** One line of an exported entry, debit-positive like `journal_lines.amount_cents`. */
export interface QbLine {
  ledgerId: string;
  amountCents: Cents;
  memo: string | null;
}

/** One journal entry in the range, in R4 order, with its journal number (`MB2601-0007`). */
export interface QbEntry {
  entryId: string;
  date: string;
  /** The entry's description as stored (`""` when none); the writers clean it. */
  description: string;
  journalNo: string;
  reviewed: boolean;
  lines: QbLine[];
}

/** `2026-01-05` → `01/05/2026`, the date both QuickBooks files use (R8, R9). */
export const usDate = (iso: string): string => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;

export type QuickBooksExportErrorCode = "ENTRY_TOO_LONG" | "BAD_RANGE";

/** An export the files can't hold. The message reaches the owner's screen, so it uses plain words (R9). */
export class QuickBooksExportError extends Error {
  readonly code: QuickBooksExportErrorCode;

  constructor(code: QuickBooksExportErrorCode, message: string) {
    super(message);
    this.name = "QuickBooksExportError";
    this.code = code;
  }

  static entryTooLong(entryDate: string, description: string, maxRows: number): QuickBooksExportError {
    return new QuickBooksExportError(
      "ENTRY_TOO_LONG",
      `The transaction on ${formatLongDate(entryDate)} (${description}) has more than ${maxRows} lines, too many for one QuickBooks file.`,
    );
  }

  static badRange(from: string, to: string): QuickBooksExportError {
    return new QuickBooksExportError("BAD_RANGE", `The start date ${from} is after the end date ${to}.`);
  }
}
