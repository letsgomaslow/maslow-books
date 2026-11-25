import type { InvoiceDetail } from "../../api/types";
import { toBigCents } from "../../format/money";

/**
 * How a deposit is spread over the invoice lines, for the Match dialog's preview. The same rule as books-core's
 * `allocatePayment` (books-ui can't call it): a payment of exactly the lines' total takes each line's own amount;
 * otherwise it is pro rata by largest remainder in bigint cents, ties to the earlier line. Null when a partial
 * payment meets a zero or negative line (the server refuses it: PARTIAL_NEEDS_POSITIVE_LINES).
 */
export function allocatePayment(amount: bigint, lineCents: readonly bigint[]): bigint[] | null {
  const total = lineCents.reduce((sum, c) => sum + c, 0n);
  if (amount === total) return [...lineCents];
  if (lineCents.length === 0 || lineCents.some((c) => c <= 0n)) return null;
  const shares = lineCents.map((c) => (amount * c) / total);
  const order = lineCents
    .map((c, i) => ({ i, rem: (amount * c) % total }))
    .sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  let left = amount - shares.reduce((sum, c) => sum + c, 0n);
  for (const { i } of order) {
    if (left === 0n) break;
    shares[i] = (shares[i] ?? 0n) + 1n;
    left -= 1n;
  }
  return shares;
}

export interface SplitLine {
  description: string | null;
  /** Null: the owner picks a revenue ledger for it. */
  ledgerId: string | null;
  ledgerName: string | null;
  cents: bigint;
}

/**
 * The deposit's category lines after a match, in invoice order. An invoice with no stored lines is one line of its
 * gross with no ledger (as the server books it). Lines whose share is zero are left out (the server drops them).
 */
export function splitFor(detail: InvoiceDetail, depositCents: bigint): SplitLine[] | null {
  const lines =
    detail.lines.length > 0
      ? detail.lines
      : [{ description: null, ledgerId: null, ledgerName: null, amountCents: detail.invoice.amountCents }];
  const shares = allocatePayment(
    depositCents,
    lines.map((l) => toBigCents(l.amountCents)),
  );
  if (shares === null) return null;
  return lines.flatMap((l, i) => {
    const cents = shares[i] ?? 0n;
    return cents === 0n ? [] : [{ description: l.description, ledgerId: l.ledgerId, ledgerName: l.ledgerName, cents }];
  });
}
