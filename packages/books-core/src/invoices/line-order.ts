// Internal: the one order of an invoice's lines (`invoice_lines.sort_order`). The export importer, the invoice sync
// and migration 0030's backfill of existing rows all use it, so the order never depends on random UUIDs or on when a
// row was written. The export keeps no line order we could recover for old rows, so the key is the line's content:
//   amount descending, then description ascending (byte order, no description last), then ledger id (none last).
// Lines equal in all three are interchangeable; they keep the order they were given (the backfill breaks that tie by
// id, the only tie it can't avoid).
import type { Cents } from "../money.ts";

interface OrderedLine {
  amountCents: Cents;
  description: string | null;
  ledgerId: string | null;
}

/** Byte-order compare (as Postgres `COLLATE "C"`), with null last. */
function compareText(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const [x, y] = [Buffer.from(a, "utf8"), Buffer.from(b, "utf8")];
  return Buffer.compare(x, y);
}

export function compareInvoiceLines(a: OrderedLine, b: OrderedLine): number {
  if (a.amountCents !== b.amountCents) return a.amountCents > b.amountCents ? -1 : 1;
  return compareText(a.description, b.description) || compareText(a.ledgerId, b.ledgerId);
}

/** `lines` in invoice order (a stable sort), each with its `sortOrder`. */
export function inInvoiceOrder<T extends OrderedLine>(lines: readonly T[]): (T & { sortOrder: number })[] {
  return [...lines].sort(compareInvoiceLines).map((l, sortOrder) => ({ ...l, sortOrder }));
}
