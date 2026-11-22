// Internal (not re-exported from the package): entry validation shared by postEntry and the edit services.
import { and, eq, inArray } from "drizzle-orm";
import { isIsoDate } from "../dates.ts";
import { journalEntries, ledgers } from "../db/schema.ts";
import type { Cents } from "../money.ts";
import type { DbOrTx } from "./audit.ts";
import { EntryValidationError } from "./errors.ts";

export type CreationSource = (typeof journalEntries.creationSource.enumValues)[number];

export function validateSource(source: string): CreationSource {
  const valid = journalEntries.creationSource.enumValues.find((v) => v === source);
  if (!valid) throw new EntryValidationError("INVALID_SOURCE", `Unknown creation source "${source}"`);
  return valid;
}

export function validateDate(date: string): void {
  if (!isIsoDate(date)) {
    throw new EntryValidationError("INVALID_DATE", `Invalid entry date "${date}" (expected YYYY-MM-DD)`);
  }
}

export function validateLines(lines: readonly { amountCents: Cents }[]): void {
  if (lines.length < 2) throw new EntryValidationError("TOO_FEW_LINES", "An entry needs at least two lines");
  if (lines.some((l) => l.amountCents === 0n)) {
    throw new EntryValidationError("ZERO_LINE", "Lines must have a non-zero amount");
  }
  const sum = lines.reduce((acc, l) => acc + l.amountCents, 0n);
  if (sum !== 0n) throw new EntryValidationError("UNBALANCED", `Entry lines sum to ${sum} cents, expected 0`);
}

/** Entries dated on or before the close date are locked. */
export function isLocked(date: string, closeDate: string | null): boolean {
  return closeDate !== null && date <= closeDate;
}

export function assertDateOpen(date: string, closeDate: string | null): void {
  if (closeDate !== null && date <= closeDate) {
    throw new EntryValidationError("CLOSED_PERIOD", `${date} is on or before close date ${closeDate}`);
  }
}

export async function assertLedgersExist(tx: DbOrTx, companyId: string, ledgerIds: readonly string[]): Promise<void> {
  const unique = [...new Set(ledgerIds)];
  const found = await tx
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), inArray(ledgers.id, unique)));
  if (found.length !== unique.length) {
    throw new EntryValidationError("UNKNOWN_LEDGER", "One or more ledgers do not exist in this company");
  }
}
