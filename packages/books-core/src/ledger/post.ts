import { and, eq, inArray } from "drizzle-orm";
import { isIsoDate } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { journalEntries, journalLines, ledgers } from "../db/schema.ts";
import type { Cents } from "../money.ts";
import { writeAudit } from "./audit.ts";
import { loadWritableCompany } from "./company-state.ts";
import { EntryValidationError } from "./errors.ts";

export { type EntryValidationCode, EntryValidationError } from "./errors.ts";

export interface PostEntryInput {
  date: string;
  at?: string;
  description: string;
  creationSource: string;
  lines: { ledgerId: string; amountCents: Cents; memo?: string; bankTransactionId?: string }[];
  reviewStatus?: "reviewed" | "unreviewed";
  isOpeningBalance?: boolean;
  categorizationMethod?: string;
  extBooksId?: string;
  priorPeriodCorrection?: boolean;
  correctsEntryId?: string;
}

type CreationSource = (typeof journalEntries.creationSource.enumValues)[number];

function validateSource(source: string): CreationSource {
  const valid = journalEntries.creationSource.enumValues.find((v) => v === source);
  if (!valid) throw new EntryValidationError("INVALID_SOURCE", `Unknown creation source "${source}"`);
  return valid;
}

function validateLines(lines: PostEntryInput["lines"]): void {
  if (lines.length < 2) throw new EntryValidationError("TOO_FEW_LINES", "An entry needs at least two lines");
  if (lines.some((l) => l.amountCents === 0n)) {
    throw new EntryValidationError("ZERO_LINE", "Lines must have a non-zero amount");
  }
  const sum = lines.reduce((acc, l) => acc + l.amountCents, 0n);
  if (sum !== 0n) throw new EntryValidationError("UNBALANCED", `Entry lines sum to ${sum} cents, expected 0`);
}

/** Validate in TypeScript, then write entry + lines + audit row in one transaction. */
export async function postEntry(
  db: BooksDb,
  companyId: string,
  input: PostEntryInput,
  actor: string,
): Promise<{ id: string }> {
  if (!isIsoDate(input.date)) {
    throw new EntryValidationError("INVALID_DATE", `Invalid entry date "${input.date}" (expected YYYY-MM-DD)`);
  }
  const creationSource = validateSource(input.creationSource);
  validateLines(input.lines);
  return db.transaction(async (tx) => {
    const company = await loadWritableCompany(tx, companyId);
    if (company.closeDate !== null && input.date <= company.closeDate) {
      throw new EntryValidationError("CLOSED_PERIOD", `${input.date} is on or before close date ${company.closeDate}`);
    }
    const ledgerIds = [...new Set(input.lines.map((l) => l.ledgerId))];
    const found = await tx
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, companyId), inArray(ledgers.id, ledgerIds)));
    if (found.length !== ledgerIds.length) {
      throw new EntryValidationError("UNKNOWN_LEDGER", "One or more ledgers do not exist in this company");
    }

    const id = crypto.randomUUID();
    await tx.insert(journalEntries).values({
      id,
      companyId,
      entryDate: input.date,
      entryAt: input.at ? new Date(input.at) : null,
      description: input.description,
      creationSource,
      isOpeningBalance: input.isOpeningBalance ?? false,
      reviewStatus: input.reviewStatus ?? "unreviewed",
      categorizationMethod: input.categorizationMethod ?? null,
      priorPeriodCorrection: input.priorPeriodCorrection ?? false,
      correctsEntryId: input.correctsEntryId ?? null,
      extBooksId: input.extBooksId ?? null,
    });
    await tx.insert(journalLines).values(
      input.lines.map((l, i) => ({
        id: crypto.randomUUID(),
        companyId,
        journalEntryId: id,
        ledgerId: l.ledgerId,
        amountCents: l.amountCents,
        memo: l.memo ?? null,
        bankTransactionId: l.bankTransactionId ?? null,
        sortOrder: i,
      })),
    );
    await writeAudit(tx, companyId, {
      actor,
      action: "entry.post",
      entityType: "journal_entry",
      entityId: id,
      after: { date: input.date, description: input.description, lines: input.lines.length },
    });
    return { id };
  });
}
