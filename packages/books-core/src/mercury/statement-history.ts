// Mercury statement history (Plan 5 Task 7, design A1): on request, every closed Mercury statement of the mapped
// accounts back to `since` (the books start) is stored in `mercury_statements`, so years of months can be
// reconciled. Read-only against Mercury. The cleanup detector compares only statements from the sync start on, so
// history that disagrees with the books is a reconciliation finding, never a flood of cleanup tasks (P5-2).
import { eq } from "drizzle-orm";
import { listSourceAccounts } from "../accounts/source-accounts.ts";
import type { BooksDb } from "../db/client.ts";
import { mercuryStatements } from "../db/schema.ts";
import { loadImportAccount } from "../import/batch-data.ts";
import { type DbOrTx, writeAudit } from "../ledger/audit.ts";
import { type MercuryAccountRow, selectMercuryAccountRows } from "./accounts.ts";
import { MercuryApiError, type MercuryClient } from "./client.ts";
import { loadMercuryCompany } from "./errors.ts";
import { readStatementChecks, type StatementCheck, storeStatementChecks } from "./statements-check.ts";

/**
 * Why an account's history wasn't read: no Mercury account is mapped to it (or it isn't mapped to one), its amount sign
 * isn't confirmed (its balances couldn't be signed), or Mercury no longer lists it (404: a closed account).
 */
export type StatementHistorySkip = "notMapped" | "signUnconfirmed" | "notListed";

export interface StatementHistoryAccount {
  /** The books' account; null for a Mercury account not mapped to one. */
  sourceAccountId: string | null;
  name: string;
  /** The account's closed statements from `since` now held (stored this load or already identical). */
  stored: number;
  skipped: null | StatementHistorySkip;
}

export interface StatementHistoryResult {
  statements: number;
  accounts: StatementHistoryAccount[];
}

export interface StatementHistoryOptions {
  /** The first day whose statements count: a statement ending before it is left out. */
  since: string;
  /** The owner's calendar date: only statements that ended before it are closed. */
  today: string;
}

interface AccountRead {
  account: StatementHistoryAccount;
  checks: StatementCheck[];
}

const skipped = (sourceAccountId: string | null, name: string, why: StatementHistorySkip): AccountRead => ({
  account: { sourceAccountId, name, stored: 0, skipped: why },
  checks: [],
});

/** One mapped account's statements (read once its sign is confirmed); a 404 means Mercury no longer lists it. */
async function readAccount(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  mapped: { row: MercuryAccountRow; sourceAccountId: string; name: string },
  opts: StatementHistoryOptions,
): Promise<AccountRead> {
  const { row, sourceAccountId, name } = mapped;
  if (row.cardSign === null) return skipped(sourceAccountId, name, "signUnconfirmed");
  const { ledgerId } = await loadImportAccount(db, companyId, sourceAccountId);
  try {
    const checks = await readStatementChecks(client, { row, sign: row.cardSign, ledgerId }, opts);
    return { account: { sourceAccountId, name, stored: checks.length, skipped: null }, checks };
  } catch (e) {
    if (e instanceof MercuryApiError && e.code === "NOT_FOUND") return skipped(sourceAccountId, name, "notListed");
    throw e;
  }
}

/**
 * Every Mercury account row: mapped ones are read (named as the books name them), unmapped ones reported; then the
 * Mercury-origin bank and card accounts no Mercury account is mapped to. "Don't sync" accounts are left out.
 */
async function readAll(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  opts: StatementHistoryOptions,
): Promise<AccountRead[]> {
  const sources = await listSourceAccounts(db, companyId);
  const rows = await selectMercuryAccountRows(db, companyId);
  const out: AccountRead[] = [];
  for (const row of rows) {
    if (row.mapping === null) out.push(skipped(null, row.name, "notMapped"));
    if (row.mapping === null || row.sourceAccountId === null) continue;
    const name = sources.find((a) => a.id === row.sourceAccountId)?.name ?? row.name;
    out.push(await readAccount(db, client, companyId, { row, sourceAccountId: row.sourceAccountId, name }, opts));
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

/**
 * Loads Mercury's closed statements of every mapped account with a confirmed sign, from `since` to `today`, into
 * `mercury_statements` (debit-positive by `expectedOf` in statements-check.ts, as the daily sync stores them and
 * reconciliation reads them). Reports accounts it couldn't read. All of Mercury is read first; then one transaction stores what is
 * new or changed with one `mercury.statements_load` audit row of counts (no names: never Mercury's text). Any Mercury
 * failure other than an account's 404 fails the whole load, storing nothing. Throws `READ_ONLY_COMPANY` (mirror) and
 * `NOT_A_WORKING_COMPANY` (demo) before calling Mercury.
 */
export async function loadMercuryStatementHistory(
  db: BooksDb,
  client: MercuryClient,
  companyId: string,
  opts: StatementHistoryOptions,
  actor: string,
): Promise<StatementHistoryResult> {
  await loadMercuryCompany(db, companyId);
  const reads = await readAll(db, client, companyId, opts);
  const checks = reads.flatMap((r) => r.checks);
  const result: StatementHistoryResult = { statements: checks.length, accounts: reads.map((r) => r.account) };
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const fresh = await changedChecks(tx, companyId, checks);
    await storeStatementChecks(tx, companyId, fresh);
    await writeAudit(tx, companyId, {
      actor,
      action: "mercury.statements_load",
      entityType: "mercury_connection",
      entityId: companyId,
      after: {
        since: opts.since,
        today: opts.today,
        statements: result.statements,
        written: fresh.length,
        accounts: result.accounts.map(({ name: _n, ...a }) => a),
      },
    });
  });
  return result;
}
