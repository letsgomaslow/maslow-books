// Spec goal 7: a Mercury account new to the books (no starting balance, nothing posted) gets its starting balance from
// Mercury's own statement before the sync start, so its rows never wait forever at the sign gate (sign-gate.ts). The
// sync then reads its transactions from the day after that statement (`seededOpenings`, from the seed's audit mark), so
// none is counted twice.
import { and, asc, desc, eq, inArray, lt, lte, sql } from "drizzle-orm";
import { listSourceAccounts, type SourceAccountView, updateSourceAccount } from "../accounts/source-accounts.ts";
import type { BooksDb } from "../db/client.ts";
import {
  auditLog,
  importBatches,
  importRows,
  journalLines,
  mercuryStatements,
  mercuryTransactions,
} from "../db/schema.ts";
import { analyzeBatch } from "../import/analyses.ts";
import { loadBatch } from "../import/batch-data.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { EntryValidationError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { type MercuryAccountRow, selectMercuryAccountRows } from "./accounts.ts";
import { assertMercuryCompany, loadMercuryCompany } from "./errors.ts";

export interface SeededBalance {
  sourceAccountId: string;
  date: string;
  /** In statement terms, as `updateSourceAccount` takes it: the bank balance, or the amount owed on a card. */
  amountCents: Cents;
}

/** A mapped, signed Mercury account and the live source account it syncs into. */
interface Synced {
  row: MercuryAccountRow;
  account: SourceAccountView;
}

async function syncedAccounts(db: DbOrTx, companyId: string): Promise<Synced[]> {
  const sources = new Map((await listSourceAccounts(db, companyId)).map((a) => [a.id, a]));
  return (await selectMercuryAccountRows(db, companyId)).flatMap((row) => {
    const account = row.mapping && row.sourceAccountId ? sources.get(row.sourceAccountId) : undefined;
    return account && !account.archived && row.cardSign !== null ? [{ row, account }] : [];
  });
}

async function hasLines(db: DbOrTx, ledgerId: string): Promise<boolean> {
  const [hit] = await db
    .select({ one: sql<number>`1` })
    .from(journalLines)
    .where(eq(journalLines.ledgerId, ledgerId))
    .limit(1);
  return hit !== undefined;
}

/** The latest statement stored for the Mercury account that ends before `syncStart`. */
async function statementBefore(db: DbOrTx, companyId: string, mercuryAccountId: string, syncStart: string) {
  const [hit] = await db
    .select({ endDate: mercuryStatements.endDate, endingCents: mercuryStatements.endingCents })
    .from(mercuryStatements)
    .where(
      and(
        eq(mercuryStatements.companyId, companyId),
        eq(mercuryStatements.mercuryAccountId, mercuryAccountId),
        lt(mercuryStatements.endDate, syncStart),
      ),
    )
    .orderBy(desc(mercuryStatements.endDate))
    .limit(1);
  return hit;
}

/** The audit row that records a seed: the durable mark `seededOpenings` reads (a zero seed posts no entry). */
const SEED_ACTION = "mercury.seed_opening";

interface SeedMark {
  sourceAccountId: string;
  date: string;
}

function markOf(after: unknown): SeedMark | null {
  if (typeof after !== "object" || after === null) return null;
  const { sourceAccountId, date } = after as Record<string, unknown>;
  return typeof sourceAccountId === "string" && typeof date === "string" ? { sourceAccountId, date } : null;
}

/** Per Mercury account, its latest seed mark. */
async function seedMarks(db: DbOrTx, companyId: string): Promise<Map<string, SeedMark>> {
  const rows = await db
    .select({ id: auditLog.entityId, after: auditLog.after })
    .from(auditLog)
    .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, SEED_ACTION)))
    .orderBy(asc(auditLog.id));
  const out = new Map<string, SeedMark>();
  for (const r of rows) {
    const mark = markOf(r.after);
    if (r.id && mark) out.set(r.id, mark);
  }
  return out;
}

const markedFor = (marks: Map<string, SeedMark>, { row, account }: Synced): SeedMark | null => {
  const mark = marks.get(row.mercuryAccountId);
  return mark?.sourceAccountId === account.id ? mark : null;
};

const IN_OPENING = "Already in the starting balance from Mercury's statement";

/**
 * Ruling C1: rows a sync staged for the account before it could be seeded (they waited for a statement), dated on or
 * before the seed date, are already in the opening. Each leaves its batch (excluded, audited `import.edit_row`, as a
 * stale staged copy does in sync-store.ts), its Mercury transaction is `skipped`, and the batch is analyzed again.
 */
async function leaveOpeningRows(tx: Tx, companyId: string, seed: SeededBalance, actor: string) {
  const rows = await tx
    .select({ id: importRows.id, batchId: importRows.batchId })
    .from(importRows)
    .innerJoin(importBatches, eq(importBatches.id, importRows.batchId))
    .where(
      and(
        eq(importBatches.companyId, companyId),
        eq(importBatches.sourceAccountId, seed.sourceAccountId),
        eq(importBatches.status, "staged"),
        eq(importBatches.format, "mercuryApi"),
        eq(importRows.excluded, false),
        lte(importRows.date, seed.date),
      ),
    );
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  await tx.update(importRows).set({ excluded: true }).where(inArray(importRows.id, ids));
  await tx
    .update(mercuryTransactions)
    .set({ state: "skipped", bankTransactionId: null })
    .where(and(eq(mercuryTransactions.companyId, companyId), inArray(mercuryTransactions.importRowId, ids)));
  for (const r of rows) {
    await writeAudit(tx, companyId, {
      actor,
      action: "import.edit_row",
      entityType: "import_row",
      entityId: r.id,
      after: { batchId: r.batchId, excluded: true, reason: IN_OPENING },
    });
  }
  for (const batchId of new Set(rows.map((r) => r.batchId)))
    await analyzeBatch(tx, await loadBatch(tx, companyId, batchId));
}

/** Whether a seed may still set the account's starting balance: it has none, no journal line, and no seed mark. */
async function unopened(db: DbOrTx, marks: Map<string, SeedMark>, a: Synced): Promise<boolean> {
  const { startingBalance, ledgerId } = a.account;
  return startingBalance === null && !markedFor(marks, a) && ledgerId !== null && !(await hasLines(db, ledgerId));
}

/** Under the lock: the Mercury account still books to this source account with this sign, still `unopened`. */
async function stillSeedable(tx: Tx, companyId: string, a: Synced): Promise<boolean> {
  const now = (await syncedAccounts(tx, companyId)).find((b) => b.row.mercuryAccountId === a.row.mercuryAccountId);
  if (now?.account.id !== a.account.id || now.row.cardSign !== a.row.cardSign) return false;
  return unopened(tx, await seedMarks(tx, companyId), now);
}

/**
 * Seeds one account in one transaction: the opening through `updateSourceAccount` (audited `source_account.update`),
 * the staged rows the opening already holds (`leaveOpeningRows`), and the seed mark. The account is skipped when the
 * owner got there first (`stillSeedable`), or when the statement date is in a locked period (CLOSED_PERIOD).
 */
async function seedOne(db: BooksDb, companyId: string, a: Synced, seed: SeededBalance, actor: string) {
  const opening = { date: seed.date, amountCents: seed.amountCents };
  try {
    return await db.transaction(async (tx) => {
      await loadMercuryCompany(tx, companyId);
      if (!(await stillSeedable(tx, companyId, a))) return false;
      await updateSourceAccount(tx, companyId, a.account.id, { openingBalance: opening }, actor);
      await leaveOpeningRows(tx, companyId, seed, actor);
      await writeAudit(tx, companyId, {
        actor,
        action: SEED_ACTION,
        entityType: "mercury_account",
        entityId: a.row.mercuryAccountId,
        after: { sourceAccountId: a.account.id, date: seed.date, amountCents: seed.amountCents.toString() },
      });
      return true;
    });
  } catch (e) {
    if (e instanceof EntryValidationError && e.code === "CLOSED_PERIOD") return false;
    throw e;
  }
}

/**
 * Seeds the starting balance of each mapped Mercury account whose source account is live, has none, has no journal
 * line at all, was never seeded, and whose sign is set: dated the end of the latest stored statement before
 * `syncStart`, for the balance Mercury states. A checking or savings balance is taken as Mercury signs it (owner
 * decision 2026-11-26: no sign question); a card's, which Mercury states as negative when owed, becomes the positive
 * amount owed. A zero balance is seeded too (once) and posts nothing. An account without such a statement is left for
 * a later sync; one whose statement date is locked is skipped (controller ruling), and the rest are still seeded.
 */
export async function seedStartingBalances(
  db: BooksDb,
  companyId: string,
  opts: { syncStart: string },
  actor: string,
): Promise<SeededBalance[]> {
  await assertMercuryCompany(db, companyId);
  const marks = await seedMarks(db, companyId);
  const out: SeededBalance[] = [];
  for (const a of await syncedAccounts(db, companyId)) {
    const { row, account } = a;
    if (!(await unopened(db, marks, a))) continue;
    const statement = await statementBefore(db, companyId, row.mercuryAccountId, opts.syncStart);
    if (!statement) continue;
    const amountCents = row.source === "credit" ? -statement.endingCents : statement.endingCents;
    const seed = { sourceAccountId: account.id, date: statement.endDate, amountCents };
    if (await seedOne(db, companyId, a, seed, actor)) out.push(seed);
  }
  return out;
}

/**
 * Per Mercury account, the date `seedStartingBalances` seeded it at (its mark, for the source account it maps to now),
 * while the account's starting balance is still that one (or none: a zero seed). The balance already holds every
 * transaction to that day, so the sync reads the account from the day after.
 */
export async function seededOpenings(db: DbOrTx, companyId: string): Promise<Map<string, string>> {
  const marks = await seedMarks(db, companyId);
  const out = new Map<string, string>();
  for (const a of await syncedAccounts(db, companyId)) {
    const mark = markedFor(marks, a);
    const opening = a.account.startingBalance;
    if (mark && (opening === null || opening.date === mark.date)) out.set(a.row.mercuryAccountId, mark.date);
  }
  return out;
}
