import { and, eq, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { journalLines, ledgers } from "../db/schema.ts";
import { writeAudit } from "./audit.ts";
import { loadWritableCompany } from "./company-state.ts";
import { LedgerEditError, NotFoundError } from "./errors.ts";

/**
 * Archive a ledger. Refused, in order, with LEDGER_REQUIRED (required or purpose ledger), LEDGER_HAS_CHILDREN
 * (a non-archived child) and LEDGER_HAS_BALANCE (non-zero all-time balance). `archived` is not structure-locked,
 * so a zero-balance ledger with closed-period lines can be archived; it still reports while it has activity.
 * Unknown ledger: NotFoundError. Mirror: READ_ONLY_COMPANY. Archiving an archived ledger is a no-op.
 */
export async function archiveLedger(db: BooksDb, companyId: string, ledgerId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [ledger] = await tx
      .select()
      .from(ledgers)
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.id, ledgerId)));
    if (!ledger) throw new NotFoundError(`Ledger ${ledgerId} not found`);
    await loadWritableCompany(tx, companyId);
    if (ledger.archived) return;
    if (ledger.isRequired || ledger.requiredPurpose !== null) {
      throw new LedgerEditError("LEDGER_REQUIRED", `Ledger ${ledger.name} is required and cannot be archived`);
    }
    const [children] = await tx
      .select({ n: sql<string>`count(*)::text` })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.parentId, ledgerId), eq(ledgers.archived, false)));
    if (Number(children?.n ?? 0) > 0) {
      throw new LedgerEditError("LEDGER_HAS_CHILDREN", `Ledger ${ledger.name} has ledgers nested under it`);
    }
    const [balance] = await tx
      .select({ total: sql<string>`coalesce(sum(${journalLines.amountCents}), 0)::text` })
      .from(journalLines)
      .where(and(eq(journalLines.companyId, companyId), eq(journalLines.ledgerId, ledgerId)));
    if (BigInt(balance?.total ?? "0") !== 0n) {
      throw new LedgerEditError("LEDGER_HAS_BALANCE", `Ledger ${ledger.name} has a non-zero balance`);
    }
    await tx
      .update(ledgers)
      .set({ archived: true })
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.id, ledgerId)));
    await writeAudit(tx, companyId, {
      actor,
      action: "ledger.archive",
      entityType: "ledger",
      entityId: ledgerId,
      before: { archived: false },
      after: { archived: true },
    });
  });
}
