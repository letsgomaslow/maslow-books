// One invoice with its lines, the payments applied to it (imported or matched here) and what Mercury Invoicing says.
import { and, asc, eq, sql } from "drizzle-orm";
import { invoiceLines, invoices, ledgers } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { type InvoiceRow, invoiceRowById } from "../queries/invoices.ts";
import { lockedSql } from "../queries/shared.ts";

export interface InvoiceDetailLine {
  description: string | null;
  ledgerId: string | null;
  ledgerName: string | null;
  amountCents: Cents;
}

export interface InvoicePayment {
  applicationId: string;
  /** `import`: Mercury's, from the export; `user`: the owner's match. */
  method: "import" | "user" | "auto";
  /** The deposit's date. */
  date: string;
  /** The deposit's entry. */
  entryId: string;
  amountCents: Cents;
  /** The deposit is in a closed period: it can't be unmatched. */
  locked: boolean;
  /** Why Unmatch is refused (`closedPeriod` first), or null when the payment can be unmatched. */
  unmatchable: { reason: UnmatchBlock } | null;
}

/**
 * - `closedPeriod`: the deposit is on or before the close date (CLOSED_PERIOD);
 * - `sharedDeposit`: Mercury applied the deposit to several invoices (SHARED_DEPOSIT); none can be unmatched here.
 */
export type UnmatchBlock = "closedPeriod" | "sharedDeposit";

/** A payment Mercury Invoicing lists for the invoice: shown only, it never posts or lowers what is owed. */
export interface MercuryInvoicePayment {
  amountCents: Cents;
  appliedDate: string;
  /** `transaction`, `cardCharge` or `manual`. */
  type: string;
  transactionId: string | null;
}

export interface InvoiceDetail {
  invoice: InvoiceRow;
  /** In invoice order. */
  lines: InvoiceDetailLine[];
  /** Oldest deposit first. */
  payments: InvoicePayment[];
  /** Null for an invoice the sync hasn't seen. */
  mercury: { status: string | null; payments: MercuryInvoicePayment[] } | null;
}

type StoredInvoice = typeof invoices.$inferSelect;

/** The invoice's own row (NOT_FOUND when it isn't one of the company's). */
export async function loadInvoice(db: DbOrTx, companyId: string, invoiceId: string): Promise<StoredInvoice> {
  const [row] = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)));
  if (!row) throw new NotFoundError(`Invoice ${invoiceId} not found`);
  return row;
}

/** The invoice's lines in invoice order (rows from before migration 0030 share sort order 0: then by id). */
export async function orderedLines(db: DbOrTx, invoiceId: string): Promise<InvoiceDetailLine[]> {
  return db
    .select({
      description: invoiceLines.description,
      ledgerId: invoiceLines.ledgerId,
      ledgerName: ledgers.name,
      amountCents: invoiceLines.amountCents,
    })
    .from(invoiceLines)
    .leftJoin(ledgers, eq(ledgers.id, invoiceLines.ledgerId))
    .where(eq(invoiceLines.invoiceId, invoiceId))
    .orderBy(asc(invoiceLines.sortOrder), asc(invoiceLines.id));
}

interface PaymentRaw extends Record<string, unknown> {
  id: string;
  method: "import" | "user" | "auto";
  date: string;
  entry_id: string;
  cents: string;
  locked: boolean;
  shared: boolean;
}

/** Over application `pa`: the deposit's bank line carries another application too. */
export const sharedDepositSql = sql`exists (select 1 from payment_applications other
  where other.journal_line_id = pa.journal_line_id and other.id <> pa.id)`;

const blockOf = (r: { locked: boolean; shared: boolean }): InvoicePayment["unmatchable"] =>
  r.locked ? { reason: "closedPeriod" } : r.shared ? { reason: "sharedDeposit" } : null;

async function paymentsOf(db: DbOrTx, invoiceId: string): Promise<InvoicePayment[]> {
  const res = await db.execute<PaymentRaw>(sql`
    select pa.id, pa.method, e.entry_date::text as date, e.id as entry_id,
      pa.matched_cents::text as cents, ${lockedSql} as locked, ${sharedDepositSql} as shared
    from payment_applications pa
    join journal_lines jl on jl.id = pa.journal_line_id
    join journal_entries e on e.id = jl.journal_entry_id
    join companies c on c.id = e.company_id
    where pa.invoice_id = ${invoiceId}
    order by e.entry_date, pa.created_at, pa.id`);
  return res.rows.map((r) => ({
    applicationId: r.id,
    method: r.method,
    date: r.date,
    entryId: r.entry_id,
    amountCents: BigInt(r.cents),
    locked: r.locked,
    unmatchable: blockOf(r),
  }));
}

function mercuryOf(row: StoredInvoice): InvoiceDetail["mercury"] {
  if (row.extArId === null) return null;
  const payments = (row.arPayments ?? []).map((p) => ({
    amountCents: BigInt(p.amountCents),
    appliedDate: p.appliedDate,
    type: p.type,
    transactionId: p.transactionId,
  }));
  return { status: row.arStatus, payments };
}

/** The invoice, its lines, its payments and Mercury's own view of it. NOT_FOUND for another company's invoice. */
export async function invoiceDetail(db: DbOrTx, companyId: string, invoiceId: string): Promise<InvoiceDetail> {
  const row = await loadInvoice(db, companyId, invoiceId);
  const invoice = await invoiceRowById(db, companyId, invoiceId);
  if (!invoice) throw new NotFoundError(`Invoice ${invoiceId} not found`);
  return {
    invoice,
    lines: await orderedLines(db, invoiceId),
    payments: await paymentsOf(db, invoiceId),
    mercury: mercuryOf(row),
  };
}
