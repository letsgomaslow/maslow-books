import { and, eq, lt, sql } from "drizzle-orm";
import { journalEntries, journalLines, sourceAccounts } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import type { StatementBalances, StatementKind } from "./types.ts";

export interface TieOut {
  /** `notVerifiable`: a Mercury sync window no closed statement covers yet (Plan 3 Task 11). */
  status: "tiesOut" | "difference" | "needsBalances" | "notVerifiable";
  expectedEndingCents: Cents | null;
  differenceCents: Cents | null;
  firstBreak: { index: number; computedCents: Cents; statedCents: Cents } | null;
}

export interface TieOutRow {
  amountCents: Cents;
  runningBalanceCents: Cents | null;
  /** The row's own index; its position in `rows` when omitted. */
  index?: number;
}

/** Card balances are amounts owed: a payment (+) lowers what is owed, a charge (−) raises it. */
const step = (kind: StatementKind, balance: Cents, amount: Cents): Cents =>
  kind === "bank" ? balance + amount : balance - amount;

function firstBreak(rows: readonly TieOutRow[], beginning: Cents, kind: StatementKind): TieOut["firstBreak"] {
  let balance = beginning;
  for (const [i, r] of rows.entries()) {
    balance = step(kind, balance, r.amountCents);
    if (r.runningBalanceCents !== null && r.runningBalanceCents !== balance) {
      return { index: r.index ?? i, computedCents: balance, statedCents: r.runningBalanceCents };
    }
  }
  return null;
}

/**
 * The accuracy gate. Bank: `expectedEnding = beginning + Σ amount`; card: `expectedEnding = beginning − Σ amount`;
 * `difference = ending − expectedEnding`. Only `tiesOut` may post a file. Rows are in statement order.
 */
export function tieOut(rows: readonly TieOutRow[], balances: StatementBalances, kind: StatementKind): TieOut {
  const { beginningCents: beginning, endingCents: ending } = balances;
  if (beginning === null || ending === null) {
    return { status: "needsBalances", expectedEndingCents: null, differenceCents: null, firstBreak: null };
  }
  const expected = rows.reduce((acc, r) => step(kind, acc, r.amountCents), beginning);
  const difference = ending - expected;
  return {
    status: difference === 0n ? "tiesOut" : "difference",
    expectedEndingCents: expected,
    differenceCents: difference,
    firstBreak: firstBreak(rows, beginning, kind),
  };
}

export interface Continuity {
  status: "connected" | "gap" | "firstImport";
  /** The account ledger's balance in statement terms the day before the statement starts. */
  ledgerBalanceCents: Cents;
}

/** The ledger's lines dated before `date`: their debit-positive sum and how many there are. One query for both uses. */
async function linesBefore(db: DbOrTx, companyId: string, ledgerId: string, date: string) {
  const [row] = await db
    .select({ total: sql<string | null>`sum(${journalLines.amountCents})`, n: sql<number>`count(*)::int` })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .where(
      and(
        eq(journalLines.ledgerId, ledgerId),
        eq(journalEntries.companyId, companyId),
        lt(journalEntries.entryDate, date),
      ),
    );
  return { debit: BigInt(row?.total ?? "0"), lines: row?.n ?? 0 };
}

const statementTerms = (debit: Cents, kind: StatementKind): Cents => (kind === "bank" ? debit : -debit);

/** The ledger's balance in statement terms from every line dated before `date`; 0 with none. */
export async function ledgerBalanceBefore(
  db: DbOrTx,
  companyId: string,
  ledgerId: string,
  date: string,
  kind: StatementKind,
): Promise<Cents> {
  return statementTerms((await linesBefore(db, companyId, ledgerId, date)).debit, kind);
}

/**
 * Whether this statement picks up where the books leave off: the account ledger's balance (statement terms) the day
 * before `periodStart` against the statement's beginning balance. Shown in the review, never blocking.
 */
export async function continuity(
  db: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  balances: StatementBalances,
  kind: StatementKind,
): Promise<Continuity> {
  const [account] = await db
    .select({ ledgerId: sourceAccounts.ledgerId })
    .from(sourceAccounts)
    .where(and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.id, sourceAccountId)));
  if (!account) throw new NotFoundError(`Account ${sourceAccountId} not found`);
  if (!account.ledgerId || balances.periodStart === null) return { status: "firstImport", ledgerBalanceCents: 0n };
  const { debit, lines } = await linesBefore(db, companyId, account.ledgerId, balances.periodStart);
  if (lines === 0) return { status: "firstImport", ledgerBalanceCents: 0n };
  const ledgerBalanceCents = statementTerms(debit, kind);
  return { status: balances.beginningCents === ledgerBalanceCents ? "connected" : "gap", ledgerBalanceCents };
}
