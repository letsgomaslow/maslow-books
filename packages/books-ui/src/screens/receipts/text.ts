import type { Receipt } from "../../api/types";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";

const abs = (c: string): bigint => (toBigCents(c) < 0n ? -toBigCents(c) : toBigCents(c));

/** `CORNER BISTRO · Mar 4 · 42.18`: how a transaction is named on buttons and in text. */
export const matchLabel = (m: { description: string; date: string; amountCents: string }): string =>
  `${m.description} · ${formatDate(m.date, "short")} · ${formatCents(abs(m.amountCents))}`;

/** "Matched to Corner Bistro · Mar 3 · 42.18" (the receipt's figures, else the transaction's), or "Needs a match". */
export function receiptStatusText(r: Receipt): string {
  if (r.status === "dismissed") return "Dismissed";
  if (r.status !== "matched" || !r.matchedEntry) return "Needs a match";
  const e = r.matchedEntry;
  const name = r.merchant ?? e.description;
  const date = formatDate(r.date ?? e.date, "short");
  return `Matched to ${name} · ${date} · ${formatCents(r.totalCents ?? abs(e.amountCents))}`;
}
