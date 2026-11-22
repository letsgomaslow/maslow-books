// Shared by the importer (load.ts) and the change report (changes.ts), so neither imports the other's module.
import type { MercuryChangeReport } from "./changes.ts";

/** Working books are locked through the end of 2025 (history imported as reviewed). */
export const WORKING_CLOSE_DATE = "2025-12-31";

export type ImportErrorCode = "WORKING_REIMPORT_WOULD_CHANGE" | "COMPANY_KIND_MISMATCH";

export class ImportError extends Error {
  readonly code: ImportErrorCode;
  /** A refused working re-run carries the change report, computed before the rollback. */
  readonly details?: { report: MercuryChangeReport };
  constructor(code: ImportErrorCode, message: string, details?: { report: MercuryChangeReport }) {
    super(message);
    this.name = "ImportError";
    this.code = code;
    if (details) this.details = details;
  }
}

/** UTC calendar date of an ISO-8601 timestamp (`datetime.slice(0, 10)` for `…Z` values). */
export const utcDate = (datetime: string): string => new Date(datetime).toISOString().slice(0, 10);
