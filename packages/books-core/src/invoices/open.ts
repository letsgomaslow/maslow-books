// Internal: which invoices can take a payment. One rule for suggestions, the best invoice of a deposit, the match
// guard and the invoice picker.
import { type SQL, sql } from "drizzle-orm";
import { invoices } from "../db/schema.ts";
import type { Cents } from "../money.ts";

/** Statuses that never take a payment, whatever is still owed. */
const CLOSED_STATUSES = ["draft", "void", "cancelled"];

/**
 * Open for a payment: something is still owed, the books' status is not draft, void or cancelled, and Mercury hasn't
 * cancelled it (an exported invoice the sync adopted keeps the books' own `open` status when Mercury cancels it).
 */
export function isOpenInvoice(i: { remainingCents: Cents; status: string | null; arStatus: string | null }): boolean {
  return i.remainingCents > 0n && !CLOSED_STATUSES.includes(i.status ?? "") && i.arStatus !== "Cancelled";
}

/** `isOpenInvoice` in SQL, over the `invoices` table. */
export const openInvoiceSql: SQL = sql`(${invoices.remainingCents} > 0
  and coalesce(${invoices.status}, '') not in ('draft', 'void', 'cancelled')
  and ${invoices.arStatus} is distinct from 'Cancelled')`;
