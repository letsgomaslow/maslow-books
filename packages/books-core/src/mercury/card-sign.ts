// How Mercury signs an account's banking amounts, confirmed from evidence before anything syncs (Review Focus 8).
// Mercury documents neither the card `amount` sign nor how a card links to its credit account, so it is measured:
// against amounts already in the books (overlap) and against a closed card statement's balances (statement).
import { and, eq, inArray, sql } from "drizzle-orm";
import { localToday } from "../dates.ts";
import { bankTransactions, mercuryAccounts } from "../db/schema.ts";
import { bookedCentsSql } from "../import/booked-cents.ts";
import { type DbOrTx, writeAudit } from "../ledger/audit.ts";
import { type Cents, toCents } from "../money.ts";
import { addDays } from "../reports/periods.ts";
import {
  fetchMercuryTransactions,
  loadMercuryAccountRow,
  type MercuryAccountRow,
  type MercuryTransaction,
} from "./accounts.ts";
import type { MercuryClient } from "./client.ts";
import { loadMercuryCompany } from "./errors.ts";

/** `asIs`: Mercury's amount is the books' amount (money in positive). `flipped`: it is the negation. */
export type CardSign = "asIs" | "flipped";

export interface CardSignEvidence {
  method: "overlap" | "statement";
  matches: number;
  agreeing: number;
  detail: string;
}

export interface CardSignResult {
  /** Null stops the account: nothing syncs until a later check confirms the sign. */
  sign: CardSign | null;
  evidence: CardSignEvidence[];
}

/** One method's finding: a sign, `inconsistent` (it contradicts itself), or null (nothing to go on). */
type Verdict = CardSign | "inconsistent" | null;
interface Finding {
  verdict: Verdict;
  /** Evidence too thin to confirm (fewer than 3 overlap matches) still points one way, and vetoes the other. */
  lean?: CardSign;
  evidence?: CardSignEvidence;
}

const OVERLAP_DAYS = 365;

function cents(amount: unknown): Cents | null {
  if (typeof amount !== "number") return null;
  try {
    return toCents(amount);
  } catch {
    return null;
  }
}

/**
 * Mercury's amount for each banking id the books already hold, beside the books' amount (zeros say nothing): the
 * ledger effect (`bookedCentsSql`), which is what a synced row posts, never the export's stored card amount (Task 7b).
 * Once the account has a source account, only rows booked to it count: another account's rows say nothing about it.
 */
async function overlapPairs(db: DbOrTx, row: MercuryAccountRow, txns: MercuryTransaction[]) {
  const byId = new Map(txns.map((t) => [t.id, cents(t.amount)]));
  if (byId.size === 0) return [];
  const scope = row.sourceAccountId ? eq(bankTransactions.sourceAccountId, row.sourceAccountId) : undefined;
  const stored = await db
    .select({
      id: bankTransactions.extBankId,
      cents: sql<string>`${bookedCentsSql(sql.raw(`"bank_transactions"`))}::text`,
    })
    .from(bankTransactions)
    .where(
      and(eq(bankTransactions.companyId, row.companyId), inArray(bankTransactions.extBankId, [...byId.keys()]), scope),
    );
  return stored.flatMap((s) => {
    const bank = byId.get(s.id ?? "");
    const books = BigInt(s.cents);
    return bank === undefined || bank === 0n || books === 0n ? [] : [{ bank, books }];
  });
}

function overlapFinding(pairs: { bank: Cents | null; books: Cents }[]): Finding {
  const asIs = pairs.filter((p) => p.bank === p.books).length;
  const flipped = pairs.filter((p) => p.bank === -p.books).length;
  const matches = pairs.length;
  if (matches === 0) return { verdict: null };
  const agreeing = Math.max(asIs, flipped);
  const base = { method: "overlap" as const, matches, agreeing };
  if (agreeing < matches) {
    const detail = `Of ${matches} transactions already in your books, ${asIs} have the same sign and ${flipped} the opposite sign`;
    return { verdict: "inconsistent", evidence: { ...base, detail } };
  }
  const sign: CardSign = asIs === matches ? "asIs" : "flipped";
  const same = sign === "asIs" ? "the same amounts" : "the opposite sign";
  if (matches < 3) {
    const detail = `Only ${matches} transactions overlap with your books (they have ${same}); at least 3 are needed`;
    return { verdict: null, lean: sign, evidence: { ...base, detail } };
  }
  return { verdict: sign, evidence: { ...base, detail: `${matches} transactions already in your books have ${same}` } };
}

export interface MercuryStatementBalances {
  startDate?: string | null;
  endDate?: string | null;
  startingBalance?: number | null;
  endingBalance?: number | null;
}

/**
 * A credit statement. Mercury documents the balances under `details.accountDetails` and the lines as a
 * `transactions[]` id list (spec §8); top-level fields and inline line amounts are read only as a fallback.
 */
export interface MercuryStatement extends MercuryStatementBalances {
  details?: { accountDetails?: MercuryStatementBalances | null } | null;
  transactions?: (string | { id: string; amount?: number | null })[] | null;
}

/** A statement field from the documented place, else from the top level. */
export function statementField<K extends keyof MercuryStatementBalances>(
  s: MercuryStatement,
  key: K,
): MercuryStatementBalances[K] | undefined {
  return s.details?.accountDetails?.[key] ?? s[key];
}

/** The latest statement that has closed (ends before today). */
async function latestClosedStatement(client: MercuryClient, cardId: string): Promise<MercuryStatement | null> {
  const { statements = [] } = await client.get<{ statements?: MercuryStatement[] }>(
    `/credit/${encodeURIComponent(cardId)}/statements`,
  );
  const today = localToday();
  const endOf = (s: MercuryStatement) => statementField(s, "endDate") ?? "";
  const closed = statements.filter((s) => endOf(s) !== "" && endOf(s) < today);
  return closed.reduce<MercuryStatement | null>((best, s) => (!best || endOf(s) > endOf(best) ? s : best), null);
}

/** Each statement line's amount: its own, or the card transaction with its id; null when one is missing. */
async function statementAmounts(client: MercuryClient, cardId: string, s: MercuryStatement): Promise<Cents[] | null> {
  const items = (s.transactions ?? []).map((t) => (typeof t === "string" ? { id: t, amount: undefined } : t));
  let fetched: Map<string, number> | null = null;
  const out: Cents[] = [];
  for (const item of items) {
    let amount = cents(item.amount);
    if (amount === null) {
      fetched ??= new Map(
        (
          await fetchMercuryTransactions(client, cardId, {
            postedStart: statementField(s, "startDate") ?? undefined,
            postedEnd: statementField(s, "endDate") ?? undefined,
          })
        ).map((t) => [t.id, t.amount]),
      );
      amount = cents(fetched.get(item.id));
    }
    if (amount === null) return null;
    out.push(amount);
  }
  return out;
}

/**
 * Statement balances are signed account amounts (owed is negative): start + Σ amounts = end decides the sign. A
 * statement that can't be read (no balances, or a line Mercury doesn't return) is no evidence: it neither confirms
 * nor vetoes (controller ruling on I2).
 */
async function statementFinding(client: MercuryClient, cardId: string): Promise<Finding> {
  const s = await latestClosedStatement(client, cardId);
  if (!s) return { verdict: null };
  const amounts = await statementAmounts(client, cardId, s);
  const start = cents(statementField(s, "startingBalance"));
  const end = cents(statementField(s, "endingBalance"));
  if (amounts === null || start === null || end === null) return { verdict: null };
  const base = { method: "statement" as const, matches: amounts.length };
  const label = `Statement ending ${statementField(s, "endDate")}`;
  const sum = amounts.reduce((a, b) => a + b, 0n);
  if (sum === 0n) return { verdict: null };
  const asIs = start + sum === end;
  const flipped = start - sum === end;
  if (asIs === flipped) {
    return {
      verdict: "inconsistent",
      evidence: { ...base, agreeing: 0, detail: `${label} doesn't tie out either way` },
    };
  }
  const detail = asIs
    ? `${label}: the starting balance plus its transactions equals the ending balance`
    : `${label} ties out only with its transactions' amounts negated`;
  return { verdict: asIs ? "asIs" : "flipped", evidence: { ...base, agreeing: base.matches, detail } };
}

const confirmed = (f: Finding): CardSign | null => (f.verdict === "asIs" || f.verdict === "flipped" ? f.verdict : null);

/**
 * Every method with evidence must agree, thin evidence included: any inconsistent method, or any two directions,
 * stops the account. Only a confirmed method can set a card's sign; a card with none stops. A depository account
 * with nothing pointing to a flip follows Mercury's documented sign (as-is); any flip stops it.
 */
function combine(findings: Finding[], depository: boolean): CardSign | null {
  if (findings.some((f) => f.verdict === "inconsistent")) return null;
  const directions = new Set(
    findings.flatMap((f) => {
      const direction = confirmed(f) ?? f.lean;
      return direction ? [direction] : [];
    }),
  );
  if (directions.size > 1) return null;
  if (depository) return directions.has("flipped") ? null : "asIs";
  return findings.map(confirmed).find((sign) => sign !== null) ?? null;
}

async function store(db: DbOrTx, row: MercuryAccountRow, result: CardSignResult): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(mercuryAccounts)
      .set({
        cardSign: result.sign,
        cardSignEvidence: result.evidence,
        // A different sign was never checked against a statement (ruling C2-4).
        ...(result.sign !== row.cardSign ? { signVerifiedOn: null } : {}),
        updatedAt: sql`now()`,
      })
      .where(
        and(eq(mercuryAccounts.companyId, row.companyId), eq(mercuryAccounts.mercuryAccountId, row.mercuryAccountId)),
      );
    await writeAudit(tx, row.companyId, {
      actor: "system",
      action: "mercury.detect_sign",
      entityType: "mercury_account",
      entityId: row.mercuryAccountId,
      before: { sign: row.cardSign },
      after: result,
    });
  });
}

/**
 * Detect and store how Mercury signs `mercuryAccountId`'s amounts. Overlap: its transactions whose banking id the
 * books hold, compared with the books' amount (`bookedCentsSql`, never the stored `amount_cents`, which an export
 * keeps in the opposite sign for card rows) (≥ 3 matches, 100% agreeing). Statement (cards): the latest
 * closed statement's balances. A null sign pauses the account (see `pausedText`); "Check again" re-runs this.
 */
export async function detectCardSign(
  db: DbOrTx,
  client: MercuryClient,
  companyId: string,
  mercuryAccountId: string,
): Promise<CardSignResult> {
  await loadMercuryCompany(db, companyId);
  const row = await loadMercuryAccountRow(db, companyId, mercuryAccountId);
  const card = row.source === "credit";
  const txns = (
    await fetchMercuryTransactions(client, mercuryAccountId, { postedStart: addDays(localToday(), -OVERLAP_DAYS) })
  ).filter((t) => !t.accountId || t.accountId === mercuryAccountId || (card && t.kind?.startsWith("creditCard")));
  const findings = [overlapFinding(await overlapPairs(db, row, txns))];
  if (card) findings.push(await statementFinding(client, mercuryAccountId));
  const result: CardSignResult = {
    sign: combine(findings, !card),
    evidence: findings.flatMap((f) => (f.evidence ? [f.evidence] : [])),
  };
  await store(db, row, result);
  return result;
}
