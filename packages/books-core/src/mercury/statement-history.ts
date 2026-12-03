// Mercury statement history (Plan 5 Task 7, design A1): on request, every closed Mercury statement of the mapped
// accounts back to `since` (the books start) is stored in `mercury_statements`, so years of months can be
// reconciled. Read-only against Mercury. The cleanup detector compares only statements from the sync start on, so
// history that disagrees with the books is a reconciliation finding, never a flood of cleanup tasks (P5-2).
import { and, eq, max } from "drizzle-orm";
import { listSourceAccounts } from "../accounts/source-accounts.ts";
import type { BooksDb } from "../db/client.ts";
import { auditLog, companies, mercuryStatements } from "../db/schema.ts";
import { loadImportAccount } from "../import/batch-data.ts";
import { type DbOrTx, writeAudit } from "../ledger/audit.ts";
import { addDays } from "../reports/periods.ts";
import { type MercuryAccountRow, refusesAccount, selectMercuryAccountRows } from "./accounts.ts";
import type { MercuryClient } from "./client.ts";
import { assertMercuryCompany, loadMercuryCompany } from "./errors.ts";
import { readStatementChecks, type StatementCheck, storeStatementChecks } from "./statements-check.ts";

/**
 * Why an account's history wasn't read: no Mercury account is mapped to it (or it isn't mapped to one), its amount sign
 * isn't confirmed (its balances couldn't be signed), Mercury no longer lists it (404: a closed account), or Mercury
 * refused it (any other 4xx: N3).
 */
export type StatementHistorySkip = "notMapped" | "signUnconfirmed" | "notListed" | "refused";

export interface StatementHistoryAccount {
  /** The books' account; null for a Mercury account not mapped to one. */
  sourceAccountId: string | null;
  name: string;
  /** The account's closed statements from `since` now held (stored this load or already identical). */
  stored: number;
  skipped: null | StatementHistorySkip;
}

/** A Mercury account whose statements Mercury refused (404 or another 4xx); the other accounts still loaded. */
export interface RefusedStatements {
  mercuryAccountId: string;
  code: string;
}

export interface StatementHistoryResult {
  statements: number;
  accounts: StatementHistoryAccount[];
  refused: RefusedStatements[];
}

export interface StatementHistoryOptions {
  /** The first day whose statements count: a statement ending before it is left out. */
  since: string;
  /** The owner's calendar date: only statements that ended before it are closed. */
  today: string;
}

/** The read window per Mercury account and the ledger it maps to: statements ending before `since` are left out. */
interface ReadWindow {
  sinceOf: (mercuryAccountId: string, ledgerId: string) => string;
  today: string;
}

/** An account Mercury answered for: from which day, into which ledger. */
interface ReadFrom {
  mercuryAccountId: string;
  ledgerId: string;
  since: string;
}

interface AccountRead {
  account: StatementHistoryAccount;
  checks: StatementCheck[];
  /** Set when the account was read (not skipped). */
  read?: ReadFrom;
  /** Set when Mercury refused the account. */
  refused?: RefusedStatements;
}

const skipped = (sourceAccountId: string | null, name: string, why: StatementHistorySkip): AccountRead => ({
  account: { sourceAccountId, name, stored: 0, skipped: why },
  checks: [],
});

/**
 * One mapped account's statements (read once its sign is confirmed). Mercury refusing the account (`refusesAccount`:
 * 404, no longer listed, or another 4xx) skips only it (N3); any other failure throws.
 */
async function readAccount(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  mapped: { row: MercuryAccountRow; sourceAccountId: string; name: string },
  w: ReadWindow,
): Promise<AccountRead> {
  const { row, sourceAccountId, name } = mapped;
  if (row.cardSign === null) return skipped(sourceAccountId, name, "signUnconfirmed");
  const { ledgerId } = await loadImportAccount(db, companyId, sourceAccountId);
  const opts = { since: w.sinceOf(row.mercuryAccountId, ledgerId), today: w.today };
  try {
    const checks = await readStatementChecks(client, { row, sign: row.cardSign, ledgerId }, opts);
    const read = { mercuryAccountId: row.mercuryAccountId, ledgerId, since: opts.since };
    return { account: { sourceAccountId, name, stored: checks.length, skipped: null }, checks, read };
  } catch (e) {
    if (!refusesAccount(e)) throw e;
    const why = e.code === "NOT_FOUND" ? "notListed" : "refused";
    return {
      ...skipped(sourceAccountId, name, why),
      refused: { mercuryAccountId: row.mercuryAccountId, code: e.code },
    };
  }
}

/**
 * Every Mercury account row: mapped ones are read (named as the books name them), unmapped ones reported; then the
 * Mercury-origin bank and card accounts no Mercury account is mapped to. "Don't sync" accounts are left out.
 */
async function readAll(db: BooksDb, client: MercuryClient, companyId: string, w: ReadWindow): Promise<AccountRead[]> {
  const sources = await listSourceAccounts(db, companyId);
  const rows = await selectMercuryAccountRows(db, companyId);
  const out: AccountRead[] = [];
  for (const row of rows) {
    if (row.mapping === null) out.push(skipped(null, row.name, "notMapped"));
    if (row.mapping === null || row.sourceAccountId === null) continue;
    const name = sources.find((a) => a.id === row.sourceAccountId)?.name ?? row.name;
    out.push(await readAccount(db, client, companyId, { row, sourceAccountId: row.sourceAccountId, name }, w));
  }
  const mapped = new Set(rows.flatMap((r) => (r.mapping && r.sourceAccountId ? [r.sourceAccountId] : [])));
  for (const a of sources) {
    if (a.origin === "mercury" && a.accountClass !== "loan" && !mapped.has(a.id)) {
      out.push(skipped(a.id, a.name, "notMapped"));
    }
  }
  return out;
}

/** The checks not already stored exactly so (a second load writes no statement rows). */
async function changedChecks(db: DbOrTx, companyId: string, checks: StatementCheck[]): Promise<StatementCheck[]> {
  const held = await db.select().from(mercuryStatements).where(eq(mercuryStatements.companyId, companyId));
  const key = (c: Pick<StatementCheck, "mercuryAccountId" | "endDate">) => `${c.mercuryAccountId}|${c.endDate}`;
  const byKey = new Map(held.map((h) => [key(h), h]));
  return checks.filter((c) => {
    const h = byKey.get(key(c));
    return !h || h.ledgerId !== c.ledgerId || h.endingCents !== c.endingCents || h.expectedCents !== c.expectedCents;
  });
}

/** The audit row marking an account's one-time full history load into a ledger (what `historyMarks` reads). */
const HISTORY_ACTION = "mercury.statements_history";

const markKey = (mercuryAccountId: string, ledgerId: string) => `${mercuryAccountId}|${ledgerId}`;

/** The Mercury accounts and ledgers whose full history has been loaded (`markKey`). */
async function historyMarks(db: DbOrTx, companyId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: auditLog.entityId, after: auditLog.after })
    .from(auditLog)
    .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, HISTORY_ACTION)));
  return new Set(
    rows.flatMap((r) => {
      const ledgerId = (r.after as { ledgerId?: unknown } | null)?.ledgerId;
      return r.id && typeof ledgerId === "string" ? [markKey(r.id, ledgerId)] : [];
    }),
  );
}

/**
 * Stores what `reads` found that is new or changed, in one transaction with one `mercury.statements_load` audit row of
 * counts (no names: never Mercury's text), and one `mercury.statements_history` mark per account in `fullLoads`.
 * `window` is what the audit row records about the read.
 */
async function storeReads(
  db: BooksDb,
  companyId: string,
  reads: AccountRead[],
  audit: { actor: string; window: Record<string, unknown>; fullLoads?: ReadFrom[] },
): Promise<StatementHistoryResult> {
  const checks = reads.flatMap((r) => r.checks);
  const result: StatementHistoryResult = {
    statements: checks.length,
    accounts: reads.map((r) => r.account),
    refused: reads.flatMap((r) => (r.refused ? [r.refused] : [])),
  };
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const fresh = await changedChecks(tx, companyId, checks);
    await storeStatementChecks(tx, companyId, fresh);
    await writeAudit(tx, companyId, {
      actor: audit.actor,
      action: "mercury.statements_load",
      entityType: "mercury_connection",
      entityId: companyId,
      after: {
        ...audit.window,
        statements: result.statements,
        written: fresh.length,
        accounts: result.accounts.map(({ name: _n, ...a }) => a),
        ...(result.refused.length > 0 ? { refused: result.refused } : {}),
      },
    });
    for (const f of audit.fullLoads ?? []) {
      await writeAudit(tx, companyId, {
        actor: audit.actor,
        action: HISTORY_ACTION,
        entityType: "mercury_account",
        entityId: f.mercuryAccountId,
        after: { ledgerId: f.ledgerId, since: f.since },
      });
    }
  });
  return result;
}

/**
 * Loads Mercury's closed statements of every mapped account with a confirmed sign, from `since` to `today`, into
 * `mercury_statements` (debit-positive by `expectedOf` in statements-check.ts, as the daily sync stores them and
 * reconciliation reads them). Reports accounts it couldn't read. All of Mercury is read first; then one transaction
 * stores what is new or changed (`storeReads`). Mercury refusing one account (404 or 400) skips only it (N3); any
 * other Mercury failure fails the whole load, storing nothing. Throws `READ_ONLY_COMPANY` (mirror) and
 * `NOT_A_WORKING_COMPANY` (demo) before calling Mercury.
 */
export async function loadMercuryStatementHistory(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  opts: StatementHistoryOptions,
  actor: string,
): Promise<StatementHistoryResult> {
  await assertMercuryCompany(db, companyId);
  const reads = await readAll(db, client, companyId, { sinceOf: () => opts.since, today: opts.today });
  return storeReads(db, companyId, reads, { actor, window: { since: opts.since, today: opts.today } });
}

/** Per Mercury account and ledger (`markKey`), the day after the latest statement stored for it on that ledger. */
async function storedThrough(db: BooksDb, companyId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({
      id: mercuryStatements.mercuryAccountId,
      ledgerId: mercuryStatements.ledgerId,
      last: max(mercuryStatements.endDate),
    })
    .from(mercuryStatements)
    .where(eq(mercuryStatements.companyId, companyId))
    .groupBy(mercuryStatements.mercuryAccountId, mercuryStatements.ledgerId);
  return new Map(rows.flatMap((r) => (r.last ? [[markKey(r.id, r.ledgerId), addDays(r.last, 1)]] : [])));
}

/**
 * The sync's statement step (spec §5.1 step 2): `loadMercuryStatementHistory` made incremental. Once per Mercury
 * account and the ledger it maps to now, the account's whole history is read from the books start (ruling R-T4b: the
 * owner's "Load statements" is gone), and a `mercury.statements_history` mark records it; a remapped account is read
 * again for its new ledger (#23). After that, each account is read from the day after its latest statement stored on
 * its current ledger, so a sync never re-downloads history; an account with no new statements stores nothing. Skips
 * and throws as the history load does.
 */
export async function loadNewStatements(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  opts: { today: string },
  actor: string,
): Promise<StatementHistoryResult> {
  await assertMercuryCompany(db, companyId);
  const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
  const booksStart = company?.booksStartDate ?? opts.today;
  const loaded = await historyMarks(db, companyId);
  const after = await storedThrough(db, companyId);
  const sinceOf = (id: string, ledgerId: string) => {
    const key = markKey(id, ledgerId);
    return loaded.has(key) ? (after.get(key) ?? booksStart) : booksStart;
  };
  const reads = await readAll(db, client, companyId, { sinceOf, today: opts.today });
  const done = reads.flatMap((r) => (r.read ? [r.read] : []));
  const fullLoads = done.filter((r) => !loaded.has(markKey(r.mercuryAccountId, r.ledgerId)));
  const sinceByAccount = Object.fromEntries(done.map((r) => [r.mercuryAccountId, r.since]));
  const window = { since: booksStart, sinceByAccount, today: opts.today };
  return storeReads(db, companyId, reads, { actor, window, fullLoads });
}
