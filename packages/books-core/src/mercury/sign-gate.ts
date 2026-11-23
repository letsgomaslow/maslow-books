// Ruling C2-4: an account whose sign is only the default (no evidence; ruling C1-3) never auto-posts until a closed
// statement ties out with it. Until then its synced batches stay staged for the owner's review.
import { and, eq, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { mercuryAccounts } from "../db/schema.ts";
import { writeAudit } from "../ledger/audit.ts";
import type { CardSignEvidence } from "./card-sign.ts";
import type { StatementCheck } from "./statements-check.ts";
import type { ReadyAccount } from "./sync-fetch.ts";

/** A method that confirmed the sign: ≥ 3 overlap matches all agreeing, or a statement that tied out. */
export function signFromEvidence(evidence: unknown): boolean {
  const list = Array.isArray(evidence) ? (evidence as CardSignEvidence[]) : [];
  return list.some(
    (e) =>
      e.agreeing === e.matches &&
      e.matches > 0 &&
      (e.method === "statement" || (e.method === "overlap" && e.matches >= 3)),
  );
}

/**
 * The ledger's debit-positive balance at the statement's end, plus the rows still staged for the account (they would
 * post), against what the statement says. Held, duplicate, skipped and excluded rows don't count. It tests the sign
 * only when the staged rows in the window sum to something other than zero: otherwise the opposite sign would tie
 * too (re-review I5), and the account waits for a later statement.
 */
async function tiesOut(db: BooksDb, companyId: string, a: ReadyAccount, check: StatementCheck): Promise<boolean> {
  const res = await db.execute<{ ledger: string; staged: string }>(sql`
    select
      coalesce((select sum(l.amount_cents) from journal_lines l join journal_entries e on e.id = l.journal_entry_id
        where l.ledger_id = ${check.ledgerId} and e.company_id = ${companyId} and e.entry_date <= ${check.endDate}::date), 0)::text as ledger,
      coalesce((select sum(r.amount_cents) from import_rows r join import_batches b on b.id = r.batch_id
        where b.company_id = ${companyId} and b.source_account_id = ${a.sourceAccountId} and b.status = 'staged'
          and b.format = 'mercuryApi' and not r.excluded and r.status not in ('held', 'duplicate')
          and r.decision is distinct from 'skip' and r.date <= ${check.endDate}::date), 0)::text as staged`);
  const row = res.rows[0];
  const staged = BigInt(row?.staged ?? "0");
  return staged !== 0n && BigInt(row?.ledger ?? "0") + staged === check.expectedCents;
}

async function markVerified(db: BooksDb, companyId: string, a: ReadyAccount, check: StatementCheck, today: string) {
  await db.transaction(async (tx) => {
    await tx
      .update(mercuryAccounts)
      .set({ signVerifiedOn: today, updatedAt: sql`now()` })
      .where(
        and(eq(mercuryAccounts.companyId, companyId), eq(mercuryAccounts.mercuryAccountId, a.row.mercuryAccountId)),
      );
    await writeAudit(tx, companyId, {
      actor: "mercury-sync",
      action: "mercury.sign_verified",
      entityType: "mercury_account",
      entityId: a.row.mercuryAccountId,
      after: { sign: a.sign, statementEnd: check.endDate },
    });
  });
}

/** Which ready accounts may auto-post now; the rest await their first statement check (their batches stay staged). */
export async function signGate(
  db: BooksDb,
  companyId: string,
  accounts: ReadyAccount[],
  checks: StatementCheck[],
  today: string,
): Promise<{ postable: ReadyAccount[]; awaiting: ReadyAccount[] }> {
  const postable: ReadyAccount[] = [];
  const awaiting: ReadyAccount[] = [];
  for (const a of accounts) {
    if (a.row.signVerifiedOn || signFromEvidence(a.row.cardSignEvidence)) {
      postable.push(a);
      continue;
    }
    const mine = checks.filter((c) => c.mercuryAccountId === a.row.mercuryAccountId);
    const latest = mine.reduce<StatementCheck | null>(
      (best, c) => (!best || c.endDate > best.endDate ? c : best),
      null,
    );
    if (latest && (await tiesOut(db, companyId, a, latest))) {
      await markVerified(db, companyId, a, latest, today);
      postable.push(a);
    } else awaiting.push(a);
  }
  return { postable, awaiting };
}
