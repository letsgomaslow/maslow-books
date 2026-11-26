import { sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { bookedCentsSql } from "../import/booked-cents.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { badgeSql, isoSql, lockedSql, toCents } from "./shared.ts";
import type { Badge } from "./transactions.ts";

export interface EntryDetail {
  entry: {
    id: string;
    date: string;
    at: string | null;
    description: string;
    creationSource: string;
    reviewStatus: "reviewed" | "unreviewed";
    /** Null when the entry has no bank-linked line (e.g. a manual entry). */
    badge: Badge | null;
    isOpeningBalance: boolean;
    priorPeriodCorrection: boolean;
    correctsEntryId: string | null;
    locked: boolean;
  };
  lines: EntryLine[];
  bankTransactions: EntryBankTransaction[];
  autocat: {
    source: string;
    method: string;
    confidence: number | null;
    ledgerName: string | null;
    /** For a rule's categorization: the rule's name and the words it matched. */
    rule: { name: string; matched: string | null } | null;
  } | null;
  history: { at: string; actor: string; action: string; before: unknown; after: unknown }[];
  /** Files attached to the entry (receipts), oldest first. */
  attachments: EntryAttachment[];
  /** The invoices this deposit pays (an application on one of its bank lines), by invoice number. */
  invoicePayments: EntryInvoicePayment[];
  /** The distinct tags on the entry's non-bank lines, by name: what `setEntryTags` adds to and removes from. */
  tags: { id: string; name: string }[];
}

export interface EntryInvoicePayment {
  invoiceId: string;
  number: string | null;
}

export interface EntryAttachment {
  fileId: string;
  fileName: string;
  mediaType: string;
  receiptId: string | null;
}

export interface EntryLine {
  id: string;
  ledgerId: string;
  ledgerName: string;
  ledgerCode: string;
  amountCents: Cents;
  memo: string | null;
  bankTransactionId: string | null;
  tags: string[];
}

export interface EntryBankTransaction {
  id: string;
  sourceAccountName: string;
  amountCents: Cents;
  postedAt: string | null;
  description: string | null;
  counterparty: string | null;
  merchantType: string | null;
  methodKind: string | null;
  cardLast4: string | null;
  teamMember: string | null;
  mercuryCategory: string | null;
  note: string | null;
}

type EntryRow = {
  id: string;
  date: string;
  at: string | null;
  description: string | null;
  creation_source: string;
  review_status: "reviewed" | "unreviewed";
  badge: Badge | null;
  is_opening_balance: boolean;
  prior_period_correction: boolean;
  corrects_entry_id: string | null;
  locked: boolean;
};

async function loadEntry(db: BooksDb, companyId: string, entryId: string): Promise<EntryDetail["entry"]> {
  const res = await db.execute<EntryRow>(sql`
    select e.id, e.entry_date::text as date, ${isoSql(sql`e.entry_at`)} as at, e.description, e.creation_source,
      e.review_status, e.is_opening_balance, e.prior_period_correction, e.corrects_entry_id,
      ${lockedSql} as locked,
      case when exists (select 1 from journal_lines x where x.journal_entry_id = e.id and x.bank_transaction_id is not null)
        then ${badgeSql} end as badge
    from journal_entries e join companies c on c.id = e.company_id
    where e.id = ${entryId} and e.company_id = ${companyId}`);
  const r = res.rows[0];
  if (!r) throw new NotFoundError(`Journal entry ${entryId} not found`);
  return {
    id: r.id,
    date: r.date,
    at: r.at,
    description: r.description ?? "",
    creationSource: r.creation_source,
    reviewStatus: r.review_status,
    badge: r.badge,
    isOpeningBalance: r.is_opening_balance,
    priorPeriodCorrection: r.prior_period_correction,
    correctsEntryId: r.corrects_entry_id,
    locked: r.locked,
  };
}

async function loadLines(db: BooksDb, companyId: string, entryId: string): Promise<EntryLine[]> {
  const res = await db.execute<{
    id: string;
    ledger_id: string;
    ledger_name: string;
    ledger_code: string;
    amount_cents: string;
    memo: string | null;
    bank_transaction_id: string | null;
    tags: string;
  }>(sql`
    select l.id, l.ledger_id, lg.name as ledger_name, lg.sort_code as ledger_code, l.amount_cents::text as amount_cents,
      l.memo, l.bank_transaction_id,
      (select coalesce(json_agg(t.name order by t.name), '[]') from line_tags lt join tags t on t.id = lt.tag_id
        where lt.journal_line_id = l.id)::text as tags
    from journal_lines l join ledgers lg on lg.id = l.ledger_id
    where l.journal_entry_id = ${entryId} and l.company_id = ${companyId}
    order by l.sort_order, l.id`);
  return res.rows.map((r) => ({
    id: r.id,
    ledgerId: r.ledger_id,
    ledgerName: r.ledger_name,
    ledgerCode: r.ledger_code,
    amountCents: toCents(r.amount_cents),
    memo: r.memo,
    bankTransactionId: r.bank_transaction_id,
    tags: JSON.parse(r.tags) as string[],
  }));
}

async function loadBankTransactions(db: BooksDb, companyId: string, entryId: string): Promise<EntryBankTransaction[]> {
  const res = await db.execute<{
    id: string;
    source_account_name: string;
    amount_cents: string;
    posted_at: string | null;
    description: string | null;
    counterparty: string | null;
    merchant_type: string | null;
    method_kind: string | null;
    card_last4: string | null;
    team_member: string | null;
    mercury_category: string | null;
    note: string | null;
  }>(sql`
    select bt.id, sa.name as source_account_name, ${bookedCentsSql(sql.raw("bt"))}::text as amount_cents,
      ${isoSql(sql`bt.posted_at`)} as posted_at, bt.description, bt.counterparty, bt.merchant_type, bt.method_kind,
      bt.card_last4, bt.team_member, bt.mercury_category, bt.note
    from bank_transactions bt join source_accounts sa on sa.id = bt.source_account_id
    where bt.company_id = ${companyId}
      and bt.id in (select bank_transaction_id from journal_lines where journal_entry_id = ${entryId})
    order by bt.posted_at nulls last, bt.id`);
  return res.rows.map((r) => ({
    id: r.id,
    sourceAccountName: r.source_account_name,
    amountCents: toCents(r.amount_cents),
    postedAt: r.posted_at,
    description: r.description,
    counterparty: r.counterparty,
    merchantType: r.merchant_type,
    methodKind: r.method_kind,
    cardLast4: r.card_last4,
    teamMember: r.team_member,
    mercuryCategory: r.mercury_category,
    note: r.note,
  }));
}

async function loadAutocat(db: BooksDb, companyId: string, entryId: string): Promise<EntryDetail["autocat"]> {
  const res = await db.execute<{
    source: string;
    method: string | null;
    confidence: string | null;
    ledger_name: string | null;
    evidence: unknown;
  }>(sql`
    select ar.source, ar.method, ar.confidence::text as confidence, lg.name as ledger_name, ar.evidence
    from autocat_results ar left join ledgers lg on lg.id = ar.ledger_id
    where ar.journal_entry_id = ${entryId} and ar.company_id = ${companyId}
    order by ar.created_at desc nulls last, ar.id desc limit 1`);
  const r = res.rows[0];
  if (!r) return null;
  return {
    source: r.source,
    method: r.method ?? "",
    confidence: r.confidence === null ? null : Number(r.confidence),
    ledgerName: r.ledger_name,
    rule: r.source === "rule" ? ruleEvidence(r.evidence) : null,
  };
}

/** `{ ruleName, matched }` from a rule's autocat evidence (written by `recordRuleCategory`). */
function ruleEvidence(evidence: unknown): { name: string; matched: string | null } | null {
  if (typeof evidence !== "object" || evidence === null || !("ruleName" in evidence)) return null;
  const { ruleName } = evidence;
  const matched = "matched" in evidence ? evidence.matched : null;
  if (typeof ruleName !== "string") return null;
  return { name: ruleName, matched: typeof matched === "string" ? matched : null };
}

async function loadHistory(db: BooksDb, companyId: string, entryId: string): Promise<EntryDetail["history"]> {
  const res = await db.execute<{ at: string; actor: string | null; action: string; before: unknown; after: unknown }>(
    sql`
    select ${isoSql(sql`a.at`)} as at, a.actor, a.action, a."before" as before, a."after" as after
    from audit_log a where a.company_id = ${companyId} and a.entity_id = ${entryId}
    order by a.at, a.id`,
  );
  return res.rows.map((r) => ({ at: r.at, actor: r.actor ?? "", action: r.action, before: r.before, after: r.after }));
}

async function loadAttachments(db: BooksDb, companyId: string, entryId: string): Promise<EntryAttachment[]> {
  const res = await db.execute<{ file_id: string; file_name: string; media_type: string; receipt_id: string | null }>(
    sql`
    select a.file_id, f.file_name, f.media_type, a.receipt_id
    from entry_attachments a join files f on f.id = a.file_id
    where a.entry_id = ${entryId} and a.company_id = ${companyId}
    order by a.created_at, a.file_id`,
  );
  return res.rows.map((r) => ({
    fileId: r.file_id,
    fileName: r.file_name,
    mediaType: r.media_type,
    receiptId: r.receipt_id,
  }));
}

async function loadInvoicePayments(db: BooksDb, companyId: string, entryId: string): Promise<EntryInvoicePayment[]> {
  const res = await db.execute<{ invoice_id: string; number: string | null }>(sql`
    select distinct i.id as invoice_id, i.reference_number as number
    from payment_applications pa
    join journal_lines l on l.id = pa.journal_line_id
    join invoices i on i.id = pa.invoice_id
    where l.journal_entry_id = ${entryId} and pa.company_id = ${companyId}
    order by i.reference_number nulls last, i.id`);
  return res.rows.map((r) => ({ invoiceId: r.invoice_id, number: r.number }));
}

/** The distinct tags on the entry's non-bank lines, as the Transactions row lists them. */
async function loadEntryTags(db: BooksDb, companyId: string, entryId: string): Promise<EntryDetail["tags"]> {
  const res = await db.execute<{ id: string; name: string }>(sql`
    select distinct t.id, t.name from journal_lines l join line_tags lt on lt.journal_line_id = l.id
      join tags t on t.id = lt.tag_id
    where l.journal_entry_id = ${entryId} and l.company_id = ${companyId} and l.bank_transaction_id is null
    order by t.name, t.id`);
  return res.rows.map((r) => ({ id: r.id, name: r.name }));
}

/** Everything the entry panel shows. Throws `NotFoundError` for an unknown id or another company's entry. */
export async function getEntryDetail(db: BooksDb, companyId: string, entryId: string): Promise<EntryDetail> {
  const entry = await loadEntry(db, companyId, entryId);
  const [lines, bankTransactions, autocat, history, attachments, invoicePayments, tags] = await Promise.all([
    loadLines(db, companyId, entryId),
    loadBankTransactions(db, companyId, entryId),
    loadAutocat(db, companyId, entryId),
    loadHistory(db, companyId, entryId),
    loadAttachments(db, companyId, entryId),
    loadInvoicePayments(db, companyId, entryId),
    loadEntryTags(db, companyId, entryId),
  ]);
  return { entry, lines, bankTransactions, autocat, history, attachments, invoicePayments, tags };
}
