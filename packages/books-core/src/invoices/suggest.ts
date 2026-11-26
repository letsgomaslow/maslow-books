// Which deposits could pay an invoice, scored. Only suggestions: nothing here books anything, Mercury's own payment
// links included (the owner confirms every match).
import { and, eq, type SQL, sql } from "drizzle-orm";
import { daysBetween, isIsoDate } from "../dates.ts";
import { customers, invoices } from "../db/schema.ts";
import { similarity } from "../import/dedupe.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { EntryValidationError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { lockedSql } from "../queries/shared.ts";
import { addDays } from "../reports/periods.ts";
import { loadInvoice } from "./detail.ts";
import { openInvoiceSql } from "./open.ts";

export type CandidateReason =
  | "mercuryMatched"
  | "amountEqualsRemaining"
  | "amountWithinRemaining"
  | "nameMatches"
  | "nearDueDate";

export interface DepositCandidate {
  bankTransactionId: string;
  entryId: string;
  date: string;
  accountName: string;
  description: string;
  counterparty: string | null;
  amountCents: Cents;
  score: number;
  reasons: CandidateReason[];
}

export interface UnmatchedDeposit extends DepositCandidate {
  /** The open invoice this deposit fits best (its score), or null when it fits none. */
  bestInvoice: { invoiceId: string; number: string | null; score: number } | null;
}

/** A deposit as matching sees it: money in on a non-card account, booked only to inflow or revenue. */
export interface DepositRow {
  bankTransactionId: string;
  entryId: string;
  /** The bank line the application goes on. */
  lineId: string;
  date: string;
  accountName: string;
  description: string;
  counterparty: string | null;
  amountCents: Cents;
  extBankId: string | null;
  locked: boolean;
  /** An invoice payment is already applied to its bank line. */
  applied: boolean;
  /** Another entry corrects this one: Mercury reversed, cancelled or failed it after posting (`reverse`). */
  reversed: boolean;
}

interface DepositRaw extends Record<string, unknown> {
  bank_transaction_id: string;
  entry_id: string;
  line_id: string;
  date: string;
  account_name: string;
  description: string;
  counterparty: string | null;
  cents: string;
  ext_bank_id: string | null;
  locked: boolean;
  applied: boolean;
  reversed: boolean;
}

/** The deposit's entry `e` is corrected by another entry: a Mercury reversal (or any correction) points back at it. */
const REVERSED_SQL = sql`exists (select 1 from journal_entries r where r.corrects_entry_id = e.id)`;

/**
 * The deposit shape, over bank line `bl`, entry `e`, source account `sa` and its ledger `sg`: a positive bank line on a
 * non-card account, the entry's only bank line, and every other line on Uncategorized Cash Inflow or a revenue ledger.
 */
const DEPOSIT_SHAPE = sql`bl.amount_cents > 0
  and coalesce(sa.kind, sg.financial_account_type, '') <> 'creditCard'
  and not exists (select 1 from journal_lines ob
    where ob.journal_entry_id = e.id and ob.bank_transaction_id is not null and ob.id <> bl.id)
  and not exists (select 1 from journal_lines o join ledgers og on og.id = o.ledger_id
    where o.journal_entry_id = e.id and o.bank_transaction_id is null
      and og.type <> 'revenue' and og.required_purpose is distinct from 'uncatInflow')`;

/** Deposits of the company (see `DEPOSIT_SHAPE`), filtered by `where` over the same aliases. */
export async function depositRows(db: DbOrTx, companyId: string, where: SQL[] = []): Promise<DepositRow[]> {
  const res = await db.execute<DepositRaw>(sql`
    select bt.id as bank_transaction_id, e.id as entry_id, bl.id as line_id, e.entry_date::text as date,
      sa.name as account_name, coalesce(e.description, bt.description, '') as description, bt.counterparty,
      bl.amount_cents::text as cents, bt.ext_bank_id, ${lockedSql} as locked,
      exists (select 1 from payment_applications pa where pa.journal_line_id = bl.id) as applied,
      ${REVERSED_SQL} as reversed
    from journal_lines bl
    join bank_transactions bt on bt.id = bl.bank_transaction_id
    join journal_entries e on e.id = bl.journal_entry_id
    join companies c on c.id = e.company_id
    join source_accounts sa on sa.id = bt.source_account_id
    left join ledgers sg on sg.id = sa.ledger_id
    where bl.company_id = ${companyId} and ${DEPOSIT_SHAPE} ${sql.join(
      where.map((w) => sql` and ${w}`),
      sql``,
    )}
    order by e.entry_date desc, bt.id`);
  return res.rows.map((r) => ({
    bankTransactionId: r.bank_transaction_id,
    entryId: r.entry_id,
    lineId: r.line_id,
    date: r.date,
    accountName: r.account_name,
    description: r.description,
    counterparty: r.counterparty,
    amountCents: BigInt(r.cents),
    extBankId: r.ext_bank_id,
    locked: r.locked,
    applied: r.applied,
    reversed: r.reversed,
  }));
}

/** Open-period deposits with nothing applied to them and no reversal: the only ones a match may use. */
const MATCHABLE = [
  sql`not ${lockedSql}`,
  sql`not exists (select 1 from payment_applications pa where pa.journal_line_id = bl.id)`,
  sql`not ${REVERSED_SQL}`,
];

/** An open invoice as scoring needs it. */
interface OpenInvoice {
  id: string;
  number: string | null;
  issueDate: string | null;
  dueDate: string | null;
  remainingCents: Cents;
  customerName: string | null;
  /** Mercury transaction ids of Mercury's own `transaction` payments of this invoice. */
  mercuryTxnIds: Set<string>;
}

async function openInvoices(db: DbOrTx, companyId: string, invoiceId?: string): Promise<OpenInvoice[]> {
  const rows = await db
    .select({
      id: invoices.id,
      number: invoices.referenceNumber,
      issueDate: invoices.effectiveDate,
      dueDate: invoices.dueDate,
      remainingCents: invoices.remainingCents,
      customerName: customers.name,
      arPayments: invoices.arPayments,
    })
    .from(invoices)
    .leftJoin(customers, eq(customers.id, invoices.customerId))
    .where(and(eq(invoices.companyId, companyId), openInvoiceSql, invoiceId ? eq(invoices.id, invoiceId) : undefined))
    .orderBy(invoices.dueDate, invoices.referenceNumber, invoices.id);
  return rows.map(({ arPayments, ...r }) => ({
    ...r,
    mercuryTxnIds: new Set(
      (arPayments ?? []).flatMap((p) => (p.type === "transaction" && p.transactionId ? [p.transactionId] : [])),
    ),
  }));
}

const nameMatches = (name: string | null, d: DepositRow): boolean =>
  name !== null && Math.max(similarity(name, d.counterparty ?? ""), similarity(name, d.description)) >= 0.5;

/** The deposit's score for the invoice (in tenths, so sums stay exact), or null when it can't pay it. */
function scoreFor(inv: OpenInvoice, d: DepositRow): { score: number; reasons: CandidateReason[] } | null {
  if (d.amountCents > inv.remainingCents) return null;
  if (inv.issueDate !== null && d.date < addDays(inv.issueDate, -7)) return null;
  const parts: [CandidateReason, number][] = [];
  if (d.extBankId !== null && inv.mercuryTxnIds.has(d.extBankId)) parts.push(["mercuryMatched", 10]);
  parts.push(d.amountCents === inv.remainingCents ? ["amountEqualsRemaining", 6] : ["amountWithinRemaining", 3]);
  if (nameMatches(inv.customerName, d)) parts.push(["nameMatches", 3]);
  if (inv.dueDate !== null && Math.abs(daysBetween(d.date, inv.dueDate)) <= 14) parts.push(["nearDueDate", 1]);
  const tenths = parts.reduce((sum, [, t]) => sum + t, 0);
  return { score: tenths / 10, reasons: parts.map(([r]) => r) };
}

const MIN_SCORE = 0.3;

function candidateOf(d: DepositRow, scored: { score: number; reasons: CandidateReason[] }): DepositCandidate {
  const { bankTransactionId, entryId, date, accountName, description, counterparty, amountCents } = d;
  return { bankTransactionId, entryId, date, accountName, description, counterparty, amountCents, ...scored };
}

/**
 * The five deposits most likely to pay the invoice (score ≥ 0.3), best first, then oldest. A deposit Mercury
 * Invoicing names as this invoice's payment ranks first (`mercuryMatched`) but is never applied until matched.
 * Empty for an invoice that isn't open; NOT_FOUND for another company's invoice.
 */
export async function suggestDeposits(db: DbOrTx, companyId: string, invoiceId: string): Promise<DepositCandidate[]> {
  await loadInvoice(db, companyId, invoiceId);
  const [inv] = await openInvoices(db, companyId, invoiceId);
  if (!inv) return [];
  const where = [...MATCHABLE, sql`bl.amount_cents <= ${inv.remainingCents.toString()}::bigint`];
  const out: DepositCandidate[] = [];
  for (const d of await depositRows(db, companyId, where)) {
    const scored = scoreFor(inv, d);
    if (scored && scored.score >= MIN_SCORE) out.push(candidateOf(d, scored));
  }
  out.sort(
    (a, b) =>
      b.score - a.score || a.date.localeCompare(b.date) || a.bankTransactionId.localeCompare(b.bankTransactionId),
  );
  return out.slice(0, 5);
}

/**
 * Every open invoice's candidates (score ≥ 0.3) among all open-period unmatched deposits, uncapped and unsorted, keyed
 * by invoice id in due-date order. Two queries in all. Unlike `suggestDeposits`' top five, this shows every invoice a
 * deposit could pay, which is what deciding that only one invoice is in play needs.
 */
export async function candidatesByInvoice(db: DbOrTx, companyId: string): Promise<Map<string, DepositCandidate[]>> {
  const invs = await openInvoices(db, companyId);
  const deposits = await depositRows(db, companyId, MATCHABLE);
  const out = new Map<string, DepositCandidate[]>();
  for (const inv of invs) {
    const list: DepositCandidate[] = [];
    for (const d of deposits) {
      const scored = scoreFor(inv, d);
      if (scored && scored.score >= MIN_SCORE) list.push(candidateOf(d, scored));
    }
    out.set(inv.id, list);
  }
  return out;
}

function bestOf(invs: OpenInvoice[], d: DepositRow): UnmatchedDeposit {
  let best: { inv: OpenInvoice; scored: { score: number; reasons: CandidateReason[] } } | null = null;
  for (const inv of invs) {
    const scored = scoreFor(inv, d);
    if (scored && scored.score >= MIN_SCORE && (!best || scored.score > best.scored.score)) best = { inv, scored };
  }
  if (!best) return { ...candidateOf(d, { score: 0, reasons: [] }), bestInvoice: null };
  const bestInvoice = { invoiceId: best.inv.id, number: best.inv.number, score: best.scored.score };
  return { ...candidateOf(d, best.scored), bestInvoice };
}

/**
 * Open-period deposits no invoice payment is applied to, newest first, each with the open invoice it fits best (its
 * score and reasons; 0 and none when it fits no invoice). `from` and `to` bound the deposit date.
 */
export async function unmatchedDeposits(
  db: DbOrTx,
  companyId: string,
  opts: { from?: string; to?: string },
): Promise<UnmatchedDeposit[]> {
  for (const date of [opts.from, opts.to]) {
    if (date !== undefined && !isIsoDate(date)) throw new EntryValidationError("INVALID_DATE", "Dates are YYYY-MM-DD");
  }
  const where = [...MATCHABLE];
  if (opts.from) where.push(sql`e.entry_date >= ${opts.from}::date`);
  if (opts.to) where.push(sql`e.entry_date <= ${opts.to}::date`);
  const invs = await openInvoices(db, companyId);
  return (await depositRows(db, companyId, where)).map((d) => bestOf(invs, d));
}
