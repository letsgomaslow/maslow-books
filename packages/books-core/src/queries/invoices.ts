import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { customers, invoices } from "../db/schema.ts";
import type { Cents } from "../money.ts";

export interface InvoiceFilter {
  /** The stored (Mercury) status, e.g. `paid`. */
  status?: string;
  customerId?: string;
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
  /** Gross amount. */
  amountCents: Cents;
  /** Amount still owed. */
  balanceCents: Cents;
  /** Gross minus the amount still owed. */
  paidCents: Cents;
}

/** Imported invoices with their customer, newest issue date first (undated last). Read-only until Plan 3. */
export async function listInvoices(db: BooksDb, companyId: string, filter: InvoiceFilter): Promise<InvoiceRow[]> {
  const where: SQL[] = [eq(invoices.companyId, companyId)];
  if (filter.status !== undefined) where.push(eq(invoices.status, filter.status));
  if (filter.customerId !== undefined) where.push(eq(invoices.customerId, filter.customerId));
  const rows = await db
    .select({
      id: invoices.id,
      number: invoices.referenceNumber,
      customerId: invoices.customerId,
      customerName: customers.name,
      issueDate: invoices.effectiveDate,
      dueDate: invoices.dueDate,
      status: invoices.status,
      amountCents: invoices.grossCents,
      balanceCents: invoices.remainingCents,
    })
    .from(invoices)
    .leftJoin(customers, and(eq(customers.id, invoices.customerId), eq(customers.companyId, companyId)))
    .where(and(...where))
    .orderBy(sql`${invoices.effectiveDate} desc nulls last`, desc(invoices.referenceNumber), invoices.id);
  return rows.map((r) => ({ ...r, paidCents: r.amountCents - r.balanceCents }));
}
