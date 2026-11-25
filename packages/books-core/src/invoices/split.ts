// How a deposit is spread over an invoice's lines: one rule for the match itself and for its preview (the Match
// dialog shows what the server would book, so books-ui keeps no copy of it).
import type { Cents } from "../money.ts";
import type { InvoiceDetailLine } from "./detail.ts";
import { InvoiceMatchError } from "./errors.ts";

/**
 * Spreads `amount` over the invoice lines. A payment of exactly the lines' total takes each line's own amount (zero
 * and credit lines included); otherwise it is pro rata, by largest remainder in bigint cents, ties to the earlier
 * line. PARTIAL_NEEDS_POSITIVE_LINES when a partial payment meets a zero or negative line.
 */
export function allocatePayment(amount: Cents, lineCents: readonly Cents[]): Cents[] {
  const total = lineCents.reduce((sum, c) => sum + c, 0n);
  if (amount === total) return [...lineCents];
  if (lineCents.length === 0 || lineCents.some((c) => c <= 0n)) {
    throw new InvoiceMatchError(
      "PARTIAL_NEEDS_POSITIVE_LINES",
      "An invoice with a zero or credit line can only be matched in full",
    );
  }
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

/** One category line a match books: an invoice line's share of the deposit (never zero). */
export interface PlannedLine {
  description: string | null;
  /** Null: the line has no ledger, so it goes to the revenue ledger the owner picks (`ledgerForUnmapped`). */
  ledgerId: string | null;
  ledgerName: string | null;
  amountCents: Cents;
}

export interface SplitPlan {
  /** In invoice order; zero shares are dropped (ruling G14), so they need no ledger either. */
  lines: PlannedLine[];
  /** A booked line has no ledger: the match needs `ledgerForUnmapped`. */
  needsLedger: boolean;
}

/**
 * The deposit's category lines for a payment of `amount`. An invoice with no stored lines is one line of its gross
 * with no ledger. Throws PARTIAL_NEEDS_POSITIVE_LINES like `allocatePayment`.
 */
export function planSplit(stored: readonly InvoiceDetailLine[], grossCents: Cents, amount: Cents): SplitPlan {
  const lines =
    stored.length > 0 ? stored : [{ description: null, ledgerId: null, ledgerName: null, amountCents: grossCents }];
  const shares = allocatePayment(
    amount,
    lines.map((l) => l.amountCents),
  );
  const planned = lines.flatMap((l, i) => {
    const amountCents = shares[i] ?? 0n;
    return amountCents === 0n ? [] : [{ ...l, amountCents }];
  });
  return { lines: planned, needsLedger: planned.some((l) => l.ledgerId === null) };
}
