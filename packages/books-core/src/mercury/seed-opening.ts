// Spec goal 7: a Mercury account new to the books (no starting balance, nothing posted) gets its starting balance from
// Mercury's own statement before the sync start, so its rows never wait forever at the sign gate (sign-gate.ts). The
// sync then reads its transactions from the day after that statement (`seededOpenings`), so none is counted twice.
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { listSourceAccounts, type SourceAccountView, updateSourceAccount } from "../accounts/source-accounts.ts";
import type { BooksDb } from "../db/client.ts";
import { journalLines, mercuryStatements } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";
import { type MercuryAccountRow, selectMercuryAccountRows } from "./accounts.ts";
import { loadMercuryCompany } from "./errors.ts";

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

/**
 * Seeds the starting balance of each mapped Mercury account whose source account is live, has none, has no journal
 * line at all, and whose sign is set: dated the end of the latest stored statement before `syncStart`, for the balance
 * Mercury states. A checking or savings balance is taken as Mercury signs it (owner decision 2026-11-26: no sign
 * question); a card's, which Mercury states as negative when owed, becomes the positive amount owed. A zero balance is
 * seeded too and posts nothing. Each through `updateSourceAccount` (audited `source_account.update`), which refuses a
 * statement date in a locked period. Accounts without such a statement are left for a later sync.
 */
export async function seedStartingBalances(
  db: BooksDb,
  companyId: string,
  opts: { syncStart: string },
  actor: string,
): Promise<SeededBalance[]> {
  await loadMercuryCompany(db, companyId);
  const out: SeededBalance[] = [];
  for (const { row, account } of await syncedAccounts(db, companyId)) {
    if (account.startingBalance !== null || !account.ledgerId || (await hasLines(db, account.ledgerId))) continue;
    const statement = await statementBefore(db, companyId, row.mercuryAccountId, opts.syncStart);
    if (!statement) continue;
    const { endingCents } = statement;
    const opening = { date: statement.endDate, amountCents: row.source === "credit" ? -endingCents : endingCents };
    await updateSourceAccount(db, companyId, account.id, { openingBalance: opening }, actor);
    out.push({ sourceAccountId: account.id, ...opening });
  }
  return out;
}

/**
 * Per Mercury account, the date its books start from a Mercury statement: the source account's own starting balance
 * is dated the end of a statement stored for that account (as `seedStartingBalances` leaves it). The balance already
 * holds every transaction to that day, so the sync reads the account from the day after.
 */
export async function seededOpenings(db: DbOrTx, companyId: string): Promise<Map<string, string>> {
  const ends = await db
    .select({ id: mercuryStatements.mercuryAccountId, endDate: mercuryStatements.endDate })
    .from(mercuryStatements)
    .where(eq(mercuryStatements.companyId, companyId));
  const stored = new Set(ends.map((e) => `${e.id}|${e.endDate}`));
  const out = new Map<string, string>();
  for (const { row, account } of await syncedAccounts(db, companyId)) {
    const opening = account.startingBalance;
    if (opening && !opening.shared && stored.has(`${row.mercuryAccountId}|${opening.date}`)) {
      out.set(row.mercuryAccountId, opening.date);
    }
  }
  return out;
}
