import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { customers, invoices } from "../db/schema.ts";
import { openInvoiceSql } from "../invoices/open.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import type { Cents } from "../money.ts";

export interface InvoiceFilter {
  /** The stored (Mercury) status, e.g. `paid`. */
  status?: string;
  customerId?: string;
  /** Only invoices open for a payment (the invoice picker when matching a deposit). */
  open?: boolean;
}

export interface InvoiceRow {
  id: string;
  /** Reference number, e.g. `INV-0001`. */
  number: string | null;
  customerId: string | null;
  customerName: string | null;
  issueDate: string | null;
  dueDate: string | null;
  status: string | null;
  /**
   * Mercury Invoicing's own status (`Unpaid`, `Paid`, `Cancelled`, `Processing`), or null for an invoice the sync
   * hasn't seen. Shown beside the books' status: a Mercury payment never lowers what the books say is owed.
   */
  mercuryStatus: string | null;
  /** Gross amount. */
  amountCents: Cents;
  /** Amount still owed. */
  balanceCents: Cents;
  /** Gross minus the amount still owed. */
  paidCents: Cents;
}

async function invoiceRows(db: DbOrTx, companyId: string, where: SQL[]): Promise<InvoiceRow[]> {
  const rows = await db
    .select({
      id: invoices.id,
      number: invoices.referenceNumber,
      customerId: invoices.customerId,
      customerName: customers.name,
      issueDate: invoices.effectiveDate,
      dueDate: invoices.dueDate,
      status: invoices.status,
      mercuryStatus: invoices.arStatus,
      amountCents: invoices.grossCents,
      balanceCents: invoices.remainingCents,
    })
    .from(invoices)
    .leftJoin(customers, and(eq(customers.id, invoices.customerId), eq(customers.companyId, companyId)))
    .where(and(eq(invoices.companyId, companyId), ...where))
    .orderBy(sql`${invoices.effectiveDate} desc nulls last`, desc(invoices.referenceNumber), invoices.id);
  return rows.map((r) => ({ ...r, paidCents: r.amountCents - r.balanceCents }));
}

/** Imported and synced invoices with their customer, newest issue date first (undated last). */
export async function listInvoices(db: BooksDb, companyId: string, filter: InvoiceFilter): Promise<InvoiceRow[]> {
  const where: SQL[] = [];
  if (filter.status !== undefined) where.push(eq(invoices.status, filter.status));
  if (filter.customerId !== undefined) where.push(eq(invoices.customerId, filter.customerId));
  if (filter.open) where.push(openInvoiceSql);
  return invoiceRows(db, companyId, where);
}

/** One invoice of the company, or null. */
export async function invoiceRowById(db: DbOrTx, companyId: string, invoiceId: string): Promise<InvoiceRow | null> {
  const [row] = await invoiceRows(db, companyId, [eq(invoices.id, invoiceId)]);
  return row ?? null;
}
