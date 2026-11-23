// After posting: each closed Mercury statement of a synced account says what the account ledger should hold at its
// end. The sync stores what Mercury says; the `mercuryStatementMismatch` detector compares it with the books.
import { sql } from "drizzle-orm";
import { mercuryStatements } from "../db/schema.ts";
import type { Tx } from "../ledger/audit.ts";
import { type Cents, toCents } from "../money.ts";
import { addDays } from "../reports/periods.ts";
import type { MercuryAccountRow } from "./accounts.ts";
import { type CardSign, type MercuryStatement, statementField } from "./card-sign.ts";
import type { MercuryClient } from "./client.ts";

/** One closed statement, in the account ledger's debit-positive terms (the account's sign applied). */
export interface StatementCheck {
  mercuryAccountId: string;
  ledgerId: string;
  endDate: string;
  endingCents: Cents;
  expectedCents: Cents;
}

export interface CheckedAccount {
  row: MercuryAccountRow;
  sign: CardSign;
  ledgerId: string;
}

/** Depository statements filter by start date, three months at most per request; card statements come whole. */
async function statementsOf(client: MercuryClient, row: MercuryAccountRow, today: string) {
  const id = encodeURIComponent(row.mercuryAccountId);
  const path = row.source === "credit" ? `/credit/${id}/statements` : `/account/${id}/statements`;
  const query = row.source === "credit" ? {} : { start: addDays(today, -89), end: today };
  const { statements = [] } = await client.get<{ statements?: MercuryStatement[] }>(path, query);
  return statements;
}

function amount(value: unknown): Cents | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  try {
    return toCents(value);
  } catch {
    return null;
  }
}

/**
 * Mercury's closed statements of `account` that end on or after the sync start (the months the sync owns) and before
 * today. A statement without a readable end date or ending balance is skipped: no check, never a mismatch.
 * Balances follow Mercury's amount sign (a card's owed balance is negative), so the account's sign applies to them too.
 */
export async function readStatementChecks(
  client: MercuryClient,
  account: CheckedAccount,
  opts: { syncStart: string; today: string },
): Promise<StatementCheck[]> {
  const out: StatementCheck[] = [];
  for (const s of await statementsOf(client, account.row, opts.today)) {
    const endDate = statementField(s, "endDate");
    const endingCents = amount(statementField(s, "endingBalance"));
    if (!endDate || endingCents === null || endDate >= opts.today || endDate < opts.syncStart) continue;
    const expectedCents = account.sign === "flipped" ? -endingCents : endingCents;
    out.push({
      mercuryAccountId: account.row.mercuryAccountId,
      ledgerId: account.ledgerId,
      endDate,
      endingCents,
      expectedCents,
    });
  }
  return out;
}

/** Keeps what Mercury's statements say (the detector compares them with the ledger on every detection run). */
export async function storeStatementChecks(tx: Tx, companyId: string, checks: StatementCheck[]): Promise<void> {
  for (const c of checks) {
    await tx
      .insert(mercuryStatements)
      .values({ companyId, ...c })
      .onConflictDoUpdate({
        target: [mercuryStatements.companyId, mercuryStatements.mercuryAccountId, mercuryStatements.endDate],
        set: {
          ledgerId: c.ledgerId,
          endingCents: c.endingCents,
          expectedCents: c.expectedCents,
          checkedAt: sql`now()`,
        },
      });
  }
}
