// After posting: each closed Mercury statement of a synced account says what the account ledger should hold at its
// end. The sync stores what Mercury says; the `mercuryStatementMismatch` detector compares it with the books.
import { sql } from "drizzle-orm";
import { isIsoDate } from "../dates.ts";
import { mercuryStatements } from "../db/schema.ts";
import type { Tx } from "../ledger/audit.ts";
import { type Cents, toCents } from "../money.ts";
import { addDays } from "../reports/periods.ts";
import { addMonths } from "../synth/ledger.ts";
import type { MercuryAccountRow } from "./accounts.ts";
import { type CardSign, type MercuryStatement, statementField } from "./card-sign.ts";
import type { MercuryClient } from "./client.ts";

/** One closed statement, in the account ledger's debit-positive terms (see `expectedOf`). */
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

interface StatementPage {
  statements?: MercuryStatement[];
  page?: { nextPage?: string | null } | null;
}

/**
 * The windows a depository account's statements are read in: consecutive calendar quarters of months, the first
 * starting on the 1st of `since`'s month, the last ending today (ruling G11).
 */
function statementWindows(since: string, today: string): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  for (let start = `${since.slice(0, 7)}-01`; start <= today; start = addMonths(start, 3)) {
    const end = addDays(addMonths(start, 3), -1);
    out.push({ start, end: end < today ? end : today });
  }
  return out;
}

/**
 * `GET /account/{id}/statements` (https://docs.mercury.com/reference/getaccountstatements): `start`/`end` filter on
 * the period's start date, both inclusive, 3 months at most per request; up to 1000 statements a page.
 */
async function depositoryStatements(client: MercuryClient, id: string, since: string, today: string) {
  const out: MercuryStatement[] = [];
  for (const w of statementWindows(since, today)) {
    const { statements = [] } = await client.get<StatementPage>(`/account/${id}/statements`, w);
    out.push(...statements);
  }
  return out;
}

/**
 * `GET /credit/{id}/statements` (https://docs.mercury.com/reference/getcreditaccountstatements): the whole history,
 * cursor-paged (`limit` defaults to 25 and is at most 100; `page.nextPage` goes back as `start_after`).
 */
async function cardStatements(client: MercuryClient, id: string) {
  const out: MercuryStatement[] = [];
  const seen = new Set<string>();
  for (let after: string | null = null; ; ) {
    const query = after ? { limit: 100, start_after: after } : { limit: 100 };
    const reply: StatementPage = await client.get<StatementPage>(`/credit/${id}/statements`, query);
    out.push(...(reply.statements ?? []));
    after = reply.page?.nextPage ?? null;
    if (!after || seen.has(after)) return out;
    seen.add(after);
  }
}

function statementsOf(client: MercuryClient, row: MercuryAccountRow, opts: { since: string; today: string }) {
  const id = encodeURIComponent(row.mercuryAccountId);
  return row.source === "credit"
    ? cardStatements(client, id)
    : depositoryStatements(client, id, opts.since, opts.today);
}

/** The day a statement ends: Mercury sends a UTC timestamp (`yyyy-mm-ddThh:MM:ssZ`); its date part is the day. */
function endDayOf(s: MercuryStatement): string | null {
  const day = statementField(s, "endDate")?.slice(0, 10) ?? "";
  return isIsoDate(day) ? day : null;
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
 * A statement's ending balance in the account ledger's debit-positive terms. A card's follows what Mercury's credit
 * statement fields mean, never the card's transaction sign (Task 7b): "amounts owed are negative"
 * (https://docs.mercury.com/reference/getcreditaccountstatements), which is the debit-positive balance of the card's
 * credit-normal ledger, so it is taken as-is. A depository balance follows the account's confirmed sign (a flipped
 * depository account is paused, so in practice as-is too).
 */
function expectedOf(account: CheckedAccount, endingCents: Cents): Cents {
  if (account.row.source === "credit") return endingCents;
  return account.sign === "flipped" ? -endingCents : endingCents;
}

/**
 * Mercury's closed statements of `account` that end on or after `since` and before today (the daily sync passes the
 * later of its sync start and today − 89 days; the history load, the books start). A statement without a readable end
 * date or ending balance is skipped: no check, never a mismatch. `expectedCents` is `expectedOf` the ending balance.
 */
export async function readStatementChecks(
  client: MercuryClient,
  account: CheckedAccount,
  opts: { since: string; today: string },
): Promise<StatementCheck[]> {
  const out: StatementCheck[] = [];
  for (const s of await statementsOf(client, account.row, opts)) {
    const endDate = endDayOf(s);
    const endingCents = amount(statementField(s, "endingBalance"));
    if (!endDate || endingCents === null || endDate >= opts.today || endDate < opts.since) continue;
    const expectedCents = expectedOf(account, endingCents);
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
