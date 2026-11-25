import type { InvoiceRow, IsoDate } from "../../api/types";
import type { BadgeTone } from "../../components/Badge";
import { toBigCents } from "../../format/money";

/** `inactive`: not a live receivable (draft or cancelled), listed under All only and never in an open balance. */
export type StatusKind = "open" | "paid" | "overdue" | "inactive";

export interface InvoiceStatus {
  kind: StatusKind;
  /** Always shown as text. */
  label: string;
  tone: BadgeTone;
}

/**
 * Mercury's stored invoice statuses are `open | paid | draft | cancelled | processing`; its display statuses add
 * `overdue | partiallyPaid` (docs/mercury-books/research/02). `void`/`voided` are accepted as cancelled too.
 */
const INACTIVE = new Set(["draft", "cancelled", "canceled", "void", "voided"]);
/** Statuses the balance and due date describe fully; any other (e.g. `processing`) keeps its own label. */
const PLAIN = new Set(["open", "paid", "overdue", "partiallyPaid"]);

/** `partiallyPaid` → `Partially paid`. */
const humanize = (key: string): string => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const BY_KIND: Record<Exclude<StatusKind, "inactive">, { label: string; tone: BadgeTone }> = {
  open: { label: "Open", tone: "info" },
  paid: { label: "Paid", tone: "positive" },
  overdue: { label: "Overdue", tone: "negative" },
};

/**
 * Draft and cancelled invoices show their own status and are set aside; so is one Mercury Invoicing cancelled (an
 * exported invoice the sync adopted keeps the books' `open`). Otherwise the balance decides: nothing owed is paid,
 * owed past the due date (before `today`) is overdue, else open. A status outside Mercury's plain set (e.g.
 * `processing`) keeps the balance's tab but shows its own label.
 */
export function invoiceStatus(inv: InvoiceRow, today: IsoDate): InvoiceStatus {
  const stored = inv.status;
  if (stored && INACTIVE.has(stored)) return { kind: "inactive", label: humanize(stored), tone: "neutral" };
  if (inv.mercuryStatus === "Cancelled") return { kind: "inactive", label: "Cancelled", tone: "neutral" };
  const kind: StatusKind =
    toBigCents(inv.balanceCents) === 0n ? "paid" : inv.dueDate !== null && inv.dueDate < today ? "overdue" : "open";
  const own = stored && !PLAIN.has(stored) && kind !== "paid" ? humanize(stored) : null;
  return { kind, tone: BY_KIND[kind].tone, label: own ?? BY_KIND[kind].label };
}

/** All lists everything; Open includes overdue (both still owe money); inactive invoices are in no status tab. */
export const inTab = (tab: "all" | Exclude<StatusKind, "inactive">, kind: StatusKind): boolean =>
  tab === "all" || tab === kind || (tab === "open" && kind === "overdue");
