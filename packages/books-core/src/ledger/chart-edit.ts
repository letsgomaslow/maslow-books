import { and, eq, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { journalLines, ledgers } from "../db/schema.ts";
import { writeAudit } from "./audit.ts";
import type { LedgerInput } from "./chart.ts";
import { assertWorking, loadWritableCompany, lockCompany } from "./company-state.ts";
import { LedgerEditError, NotFoundError } from "./errors.ts";
import { applyLedgerUpserts } from "./upsert.ts";

/**
 * Create a ledger (optionally under `parentKey`, a parent's sort code or external id). Checks, in order:
 * READ_ONLY_COMPANY, LEDGER_EXISTS (the sort code is taken), UNKNOWN_LEDGER (no such parent). A structure-lock refusal
 * surfaces as LEDGER_LOCKED.
 */
export async function createLedger(
  db: BooksDb,
  companyId: string,
  input: LedgerInput,
  actor: string,
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const [taken] = await tx
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, input.sortCode)));
    if (taken) throw new LedgerEditError("LEDGER_EXISTS", `A ledger with code ${input.sortCode} already exists`);
    const { ids } = await applyLedgerUpserts(tx, companyId, [input], actor);
    const id = ids.get(input.extBooksId ?? input.sortCode);
    if (!id) throw new Error(`Ledger ${input.sortCode} was not created`);
    return { id };
  });
}

/** Fields `updateLedger` can change; the sort code identifies the ledger and stays. */
export type LedgerPatch = Partial<Omit<LedgerInput, "sortCode" | "extBooksId">>;

/**
 * Change the supplied fields of one ledger. Checks, in order: NOT_FOUND, READ_ONLY_COMPANY, UNKNOWN_LEDGER (no such
 * parent), LEDGER_PARENT_LOOP; a structure-lock refusal surfaces as LEDGER_LOCKED. Only supplied fields change (a null
 * subType stays null); a null parentKey clears the parent (the HTTP API only ever sets one).
 */
export async function updateLedger(
  db: BooksDb,
  companyId: string,
  ledgerId: string,
  patch: LedgerPatch,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const company = await lockCompany(tx, companyId);
    const [row] = await tx
      .select()
      .from(ledgers)
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.id, ledgerId)));
    if (!row) throw new NotFoundError(`Ledger ${ledgerId} not found`);
    assertWorking(company, companyId);
    await applyLedgerUpserts(
      tx,
      companyId,
      [
        {
          ...patch,
          sortCode: row.sortCode,
          extBooksId: row.extBooksId ?? undefined,
          name: patch.name ?? row.name,
          type: patch.type ?? row.type,
          normalSide: patch.normalSide ?? row.normalSide,
        },
      ],
      actor,
    );
  });
}

/**
 * Archive a ledger. Refused, in order, with LEDGER_REQUIRED (required or purpose ledger), LEDGER_HAS_CHILDREN
 * (a non-archived child) and LEDGER_HAS_BALANCE (non-zero all-time balance). `archived` is not structure-locked,
 * so a zero-balance ledger with closed-period lines can be archived; it still reports while it has activity.
 * Unknown ledger: NotFoundError. Mirror: READ_ONLY_COMPANY. Archiving an archived ledger is a no-op.
 */
export async function archiveLedger(db: BooksDb, companyId: string, ledgerId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    const company = await lockCompany(tx, companyId);
    const [ledger] = await tx
      .select()
      .from(ledgers)
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.id, ledgerId)));
    if (!ledger) throw new NotFoundError(`Ledger ${ledgerId} not found`);
    assertWorking(company, companyId);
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
