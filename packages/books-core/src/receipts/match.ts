// Which money-out transaction a receipt belongs to: amount, date and merchant, scored as the spec says.
import { and, eq, sql } from "drizzle-orm";
import { daysBetween } from "../dates.ts";
import { receipts } from "../db/schema.ts";
import { bookedCentsSql } from "../import/booked-cents.ts";
import { similarity } from "../import/dedupe.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { addDays } from "../reports/periods.ts";

/**
 * A transaction the receipt may belong to. `amountCents` is the books' amount (`bookedCentsSql`, negative: money
 * out), never the stored `amount_cents` (an exported card row keeps the opposite sign there).
 */
export interface ReceiptMatch {
  entryId: string;
  date: string;
  description: string;
  amountCents: Cents;
  accountName: string;
  score: number;
}

/** What a receipt is matched on. */
export interface ReceiptFacts {
  id: string;
  merchant: string | null;
  date: string | null;
  totalCents: Cents | null;
}

const FLOAT_SLACK = 1e-9;
/** Auto-attach only a clear winner: at least this score … */
export const AUTO_ATTACH_SCORE = 0.75;
/** … and this far ahead of the runner-up. */
export const AUTO_ATTACH_LEAD = 0.15;

/**
 * The amount's factor: exact 1.0; within 1% and at most a dollar 0.8; up to 25% more from the same merchant
 * (similarity ≥ 0.6: a tip) 0.6; otherwise no match (null). `chargeCents` is the money paid, positive.
 */
export function amountFactor(totalCents: Cents, chargeCents: Cents, merchantSimilarity: number): number | null {
  const diff = chargeCents - totalCents;
  const abs = diff < 0n ? -diff : diff;
  if (abs === 0n) return 1;
  if (abs <= 100n && abs * 100n <= totalCents) return 0.8;
  if (diff > 0n && diff * 4n <= totalCents && merchantSimilarity >= 0.6) return 0.6;
  return null;
}

/** The date's factor: the entry 0–5 days after the receipt scores 1 − d/10; earlier or later, no match (ruling P20). */
export function dateFactor(receiptDate: string, entryDate: string): number | null {
  const d = daysBetween(receiptDate, entryDate);
  return d >= 0 && d <= 5 ? 1 - d / 10 : null;
}

/** `amount × date × (0.5 + 0.5 × merchant)`, the merchant's similarity floored at 0.3; null when either excludes. */
export function scoreCandidate(
  receipt: { merchant: string; date: string; totalCents: Cents },
  entry: { date: string; text: string; chargeCents: Cents },
): number | null {
  const merchant = similarity(receipt.merchant, entry.text);
  const amount = amountFactor(receipt.totalCents, entry.chargeCents, merchant);
  const date = dateFactor(receipt.date, entry.date);
  if (amount === null || date === null) return null;
  return amount * date * (0.5 + 0.5 * Math.max(merchant, 0.3));
}

/** Whether the best candidate is clear enough to attach without asking. */
export function isClearWinner(candidates: readonly ReceiptMatch[]): boolean {
  const [best, second] = candidates;
  if (!best || best.score < AUTO_ATTACH_SCORE - FLOAT_SLACK) return false;
  return !second || best.score - second.score >= AUTO_ATTACH_LEAD - FLOAT_SLACK;
}

type CandidateRow = {
  entry_id: string;
  date: string;
  description: string;
  counterparty: string | null;
  amount_cents: string;
  account_name: string;
};

/** Money-out bank lines (books' terms, `bookedCentsSql`) dated in the window, on entries holding no other receipt. */
async function candidateRows(db: DbOrTx, companyId: string, r: ReceiptFacts & { date: string }) {
  const res = await db.execute<CandidateRow>(sql`
    select e.id as entry_id, e.entry_date::text as date, coalesce(bt.description, e.description, '') as description,
      bt.counterparty, b.cents::text as amount_cents, sa.name as account_name
    from bank_transactions bt
      cross join lateral (select ${bookedCentsSql(sql.raw("bt"))} as cents) b
      join journal_lines l on l.bank_transaction_id = bt.id
      join journal_entries e on e.id = l.journal_entry_id
      join source_accounts sa on sa.id = bt.source_account_id
    where bt.company_id = ${companyId} and b.cents < 0
      and e.entry_date between ${r.date}::date and ${addDays(r.date, 5)}::date
      and not exists (select 1 from entry_attachments a
        where a.entry_id = e.id and a.receipt_id is not null and a.receipt_id <> ${r.id})
    order by e.entry_date, e.id`);
  return res.rows;
}

/** The scored candidates for a receipt with a merchant, date and total, best first (top 5). */
export async function candidatesFor(db: DbOrTx, companyId: string, r: ReceiptFacts): Promise<ReceiptMatch[]> {
  const { date, totalCents } = r;
  if (date === null || totalCents === null) return [];
  const facts = { merchant: r.merchant ?? "", date, totalCents };
  const seen = new Set<string>();
  const out: ReceiptMatch[] = [];
  for (const row of await candidateRows(db, companyId, { ...r, date })) {
    if (seen.has(row.entry_id)) continue;
    seen.add(row.entry_id);
    const amountCents = BigInt(row.amount_cents);
    const text = `${row.description} ${row.counterparty ?? ""}`;
    const score = scoreCandidate(facts, { date: row.date, text, chargeCents: -amountCents });
    if (score === null) continue;
    const { entry_id: entryId, description, account_name: accountName } = row;
    out.push({ entryId, date: row.date, description, amountCents, accountName, score });
  }
  return out.sort((a, b) => b.score - a.score || a.date.localeCompare(b.date)).slice(0, 5);
}

/** The receipt's candidates (money-out bank entries of any account), best first; NOT_FOUND for another company's. */
export async function matchReceipt(db: DbOrTx, companyId: string, receiptId: string): Promise<ReceiptMatch[]> {
  const [r] = await db
    .select({
      id: receipts.id,
      merchant: receipts.merchant,
      date: receipts.receiptDate,
      totalCents: receipts.totalCents,
    })
    .from(receipts)
    .where(and(eq(receipts.companyId, companyId), eq(receipts.id, receiptId)));
  if (!r) throw new NotFoundError(`Receipt ${receiptId} not found`);
  return candidatesFor(db, companyId, r);
}
