import type { BooksDb } from "../db/client.ts";
import { journalEntries, journalLines } from "../db/schema.ts";
import type { Cents } from "../money.ts";
import { writeAudit } from "./audit.ts";
import { loadWritableCompany } from "./company-state.ts";
import { assertDateOpen, assertLedgersExist, validateDate, validateLines, validateSource } from "./entry-validation.ts";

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

/** Validate in TypeScript, then write entry + lines + audit row in one transaction. */
export async function postEntry(
  db: BooksDb,
  companyId: string,
  input: PostEntryInput,
  actor: string,
): Promise<{ id: string }> {
  validateDate(input.date);
  const creationSource = validateSource(input.creationSource);
  validateLines(input.lines);
  return db.transaction(async (tx) => {
    const company = await loadWritableCompany(tx, companyId);
    assertDateOpen(input.date, company.closeDate);
    await assertLedgersExist(
      tx,
      companyId,
      input.lines.map((l) => l.ledgerId),
    );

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
