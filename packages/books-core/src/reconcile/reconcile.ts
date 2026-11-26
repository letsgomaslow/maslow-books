// Reconciliation: the accounts list, the unreconciled count, and the owner's writes (a typed statement balance, the
// reconciled mark). Reconciling is metadata: allowed in closed periods, refused on the Mercury mirror, always audited.
import { and, eq, sql } from "drizzle-orm";
import { isIsoDate, lastMonthEnd, localToday, nextDate } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { reconciliations } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import type { Cents } from "../money.ts";
import { bankMatch } from "./bank-match.ts";
import { ReconcileError } from "./errors.ts";
import {
  type CompanyFacts,
  clipToBooks,
  companyFacts,
  ledgerAt,
  type PeriodStatus,
  type PeriodWithActivity,
  periodsBetween,
  type ReconciliationRow,
  reconciliationRows,
  statementOf,
} from "./periods.ts";
import {
  ledgersWithMercuryStatements,
  loadReconcileAccount,
  type ReconcileAccount,
  reconcileAccounts,
  sourceStatements,
} from "./statements.ts";

export interface ReconciliationAccount {
  sourceAccountId: string;
  name: string;
  kind: "bank" | "card";
  ledgerId: string;
  archived: boolean;
  hasMercuryStatements: boolean;
  /** Periods after the close date through the end of last month with a statement the books don't match. */
  mismatchedOpen: number;
  /** Periods in that window with no statement yet. */
  noStatementOpen: number;
}

const UNRECONCILED: ReadonlySet<PeriodStatus> = new Set(["stale", "different", "noStatement", "ready"]);

/**
 * Whether a period counts as still to reconcile. P5-6 counts accounts "with activity or a non-zero balance", so a
 * `ready` period with no lines and a zero ledger (a $0 statement on an idle, empty account) is left out. A `stale` or
 * `different` period always counts, even at zero: an undone reconciled batch, or a statement the books don't match.
 */
function countsAsUnreconciled(p: PeriodWithActivity): boolean {
  if (!UNRECONCILED.has(p.status)) return false;
  return !(p.status === "ready" && !p.activity && p.ledgerCents === 0n);
}

/** The account's unreconciled periods ending after `after` (if any) and on or before `through`. */
async function unreconciledIn(
  db: DbOrTx,
  companyId: string,
  account: ReconcileAccount,
  facts: CompanyFacts,
  window: { after: string | null; through: string },
): Promise<number> {
  const from = window.after === null ? facts.booksStartDate : nextDate(window.after);
  const months = clipToBooks(facts, from.slice(0, 7), window.through.slice(0, 7));
  if (!months) return 0;
  const periods = await periodsBetween(db, companyId, account, { ...months, closeDate: facts.closeDate });
  return periods.filter(
    (p) =>
      (window.after === null || p.endDate > window.after) && p.endDate <= window.through && countsAsUnreconciled(p),
  ).length;
}

/**
 * Periods still to reconcile (changed since reconciled, different, without a statement, or ready to mark) that end
 * after `after` (the close date) and on or before `through`, over the non-archived accounts. An idle $0 period that is
 * ready to mark is not counted (P5-6).
 */
export async function countUnreconciled(
  db: DbOrTx,
  companyId: string,
  opts: { after: string | null; through: string },
): Promise<number> {
  const facts = await companyFacts(db, companyId);
  let total = 0;
  for (const account of await reconcileAccounts(db, companyId)) {
    if (!account.archived) total += await unreconciledIn(db, companyId, account, facts, opts);
  }
  return total;
}

/** The bank and card accounts to reconcile (archived last), each with its open bank-match counts as of `today`. */
export async function listReconciliationAccounts(
  db: DbOrTx,
  companyId: string,
  today: string = localToday(),
): Promise<ReconciliationAccount[]> {
  const facts = await companyFacts(db, companyId);
  const withStatements = await ledgersWithMercuryStatements(db, companyId);
  const match = await bankMatch(db, companyId, { after: facts.closeDate, through: lastMonthEnd(today) });
  const out: ReconciliationAccount[] = [];
  for (const a of await reconcileAccounts(db, companyId)) {
    const found = match.accounts.find((m) => m.sourceAccountId === a.id);
    out.push({
      sourceAccountId: a.id,
      name: a.name,
      kind: a.kind,
      ledgerId: a.ledgerId,
      archived: a.archived,
      hasMercuryStatements: withStatements.has(a.ledgerId),
      mismatchedOpen: found?.mismatchedEnds.length ?? 0,
      noStatementOpen: found?.noStatementEnds.length ?? 0,
    });
  }
  return out;
}

interface At {
  sourceAccountId: string;
  endDate: string;
}

/** The mirror refused, the date checked, the account found: the start of every write. */
async function begin(
  tx: Tx,
  companyId: string,
  at: At,
): Promise<{ account: ReconcileAccount; row: ReconciliationRow | undefined }> {
  await loadWritableCompany(tx, companyId);
  if (!isIsoDate(at.endDate)) throw new ReconcileError("INVALID_DATE", "The end date must be a real date (YYYY-MM-DD)");
  const account = await loadReconcileAccount(tx, companyId, at.sourceAccountId);
  const rows = await reconciliationRows(tx, companyId, account.id, { from: at.endDate, to: at.endDate });
  return { account, row: rows.get(at.endDate) };
}

const audited = (at: At) => ({ entityType: "reconciliation", entityId: `${at.sourceAccountId}:${at.endDate}` });
const text = (cents: Cents | null): string | null => (cents === null ? null : cents.toString());
const key = (companyId: string, at: At) =>
  and(
    eq(reconciliations.companyId, companyId),
    eq(reconciliations.sourceAccountId, at.sourceAccountId),
    eq(reconciliations.endDate, at.endDate),
  );

/** Writes the row's new fields, inserting it if it isn't there yet. */
async function upsertRow(tx: Tx, companyId: string, at: At, set: Partial<typeof reconciliations.$inferInsert>) {
  await tx
    .insert(reconciliations)
    .values({ companyId, sourceAccountId: at.sourceAccountId, endDate: at.endDate, ...set })
    .onConflictDoUpdate({
      target: [reconciliations.companyId, reconciliations.sourceAccountId, reconciliations.endDate],
      set: { ...set, updatedAt: sql`now()` },
    });
}

/** A typed end date must be a day inside the books: not before their start, not after today (ruling G23). */
async function assertTypedDate(tx: Tx, companyId: string, endDate: string): Promise<void> {
  const { booksStartDate } = await companyFacts(tx, companyId);
  if (endDate > localToday()) throw new ReconcileError("INVALID_DATE", "A statement can't end after today");
  if (endDate < booksStartDate)
    throw new ReconcileError("INVALID_DATE", "A statement can't end before the books start");
}

/**
 * Types (or, with `endingCents: null`, clears) the statement balance at `endDate`, in natural terms. Its end date is
 * then a period of its own. Refused with `STATEMENT_FROM_SOURCE` where Mercury or a statement file ends that day.
 * Clearing removes the period (ruling G23), with a mark made on the typed balance, which is audited as an unmark too.
 * Audited `reconcile.statement`.
 */
export async function setTypedStatementBalance(
  db: BooksDb,
  companyId: string,
  input: At & { endingCents: Cents | null },
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const { account, row } = await begin(tx, companyId, input);
    if (input.endingCents !== null) {
      await assertTypedDate(tx, companyId, input.endDate);
      const sources = await sourceStatements(tx, companyId, account, { from: input.endDate, to: input.endDate });
      if (sources.has(input.endDate)) {
        throw new ReconcileError("STATEMENT_FROM_SOURCE", "Mercury or a statement file already gives this balance");
      }
    }
    const before = row?.typedEndingCents ?? null;
    if (before === input.endingCents) return;
    // A mark made on a Mercury or file statement stays when a typed balance it never used is cleared.
    const dropsRow = input.endingCents === null && (!row?.reconciledAt || row.reconciledSource === "typed");
    if (dropsRow) await tx.delete(reconciliations).where(key(companyId, input));
    else await upsertRow(tx, companyId, input, { typedEndingCents: input.endingCents });
    await writeAudit(tx, companyId, {
      actor,
      action: "reconcile.statement",
      ...audited(input),
      before: { typedEndingCents: text(before) },
      after: { typedEndingCents: text(input.endingCents) },
    });
    const mark = markOf(row);
    if (dropsRow && mark) {
      await writeAudit(tx, companyId, {
        actor,
        action: "reconcile.unmark",
        ...audited(input),
        before: mark,
        after: null,
      });
    }
  });
}

/** A mark as the audit log records it. */
function markOf(row: ReconciliationRow | undefined) {
  if (!row?.reconciledAt) return null;
  return {
    ledgerCents: text(row.reconciledLedgerCents),
    statementCents: text(row.reconciledStatementCents),
    source: row.reconciledSource,
  };
}

/**
 * Marks the period ending `endDate` reconciled, keeping the ledger and statement balances it agreed at. Needs a
 * statement (`NO_STATEMENT`) and a difference of exactly zero (`NOT_BALANCED`). Allowed in closed periods.
 */
export async function markReconciled(db: BooksDb, companyId: string, input: At, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { account, row } = await begin(tx, companyId, input);
    const sources = await sourceStatements(tx, companyId, account, { from: input.endDate, to: input.endDate });
    const statement = statementOf(input.endDate, sources, row);
    if (!statement) throw new ReconcileError("NO_STATEMENT", "There's no statement balance for this period yet");
    const [balance] = await ledgerAt(tx, companyId, account, [{ startDate: input.endDate, endDate: input.endDate }]);
    const ledgerCents = balance?.ledgerCents ?? 0n;
    if (ledgerCents !== statement.endingCents) {
      throw new ReconcileError("NOT_BALANCED", "The books and the statement must agree before marking it reconciled");
    }
    const mark = {
      ledgerCents: text(ledgerCents),
      statementCents: text(statement.endingCents),
      source: statement.source,
    };
    await upsertRow(tx, companyId, input, {
      reconciledAt: new Date(),
      reconciledBy: actor,
      reconciledLedgerCents: ledgerCents,
      reconciledStatementCents: statement.endingCents,
      reconciledSource: statement.source,
    });
    await writeAudit(tx, companyId, {
      actor,
      action: "reconcile.mark",
      ...audited(input),
      before: markOf(row),
      after: mark,
    });
  });
}

/** Takes the mark off the period ending `endDate` (nothing to do if it has none). Audited `reconcile.unmark`. */
export async function unmarkReconciled(db: BooksDb, companyId: string, input: At, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { row } = await begin(tx, companyId, input);
    const before = markOf(row);
    if (!before) return;
    if (row?.typedEndingCents === null) await tx.delete(reconciliations).where(key(companyId, input));
    else {
      await upsertRow(tx, companyId, input, {
        reconciledAt: null,
        reconciledBy: null,
        reconciledLedgerCents: null,
        reconciledStatementCents: null,
        reconciledSource: null,
      });
    }
    await writeAudit(tx, companyId, { actor, action: "reconcile.unmark", ...audited(input), before, after: null });
  });
}
