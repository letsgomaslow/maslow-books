// Noisy statement variants for the PDF accuracy test, and the generator's truth as AI extractor answers.
import { createHash } from "node:crypto";
import type { StatementJson } from "../import/ai/statement.ts";
import { formatCents } from "../money.ts";
import type { ReceiptJson } from "../receipts/extract.ts";
import { addDays } from "../reports/periods.ts";
import { HARBOR_POINT, type LayoutSpec, LEDGERLINE, PRAIRIE, PRAIRIE_TRAILING_MINUS, SUMMIT } from "./banks.ts";
import { generateStatement, type SynthStatement } from "./ledger.ts";
import type { SynthReceipt } from "./receipts.ts";
import { createRng, type Rng } from "./rng.ts";

const BASES: readonly LayoutSpec[] = [LEDGERLINE, HARBOR_POINT, SUMMIT, PRAIRIE, PRAIRIE_TRAILING_MINUS];
const pad = (n: number): string => String(n).padStart(2, "0");

function randomStatement(rng: Rng, layout: LayoutSpec): SynthStatement {
  const periodStart = `${rng.int(2024, 2026)}-${pad(rng.int(1, 12))}-${pad(rng.int(1, 28))}`;
  const periodEnd = addDays(periodStart, rng.int(27, 30));
  const beginningCents = BigInt(rng.int(0, layout.kind === "bank" ? 5_000_000 : 500_000));
  const rowCount = rng.int(5, 120);
  const maxSuffixes = rng.int(0, 4);
  return generateStatement(rng, { kind: layout.kind, periodStart, periodEnd, beginningCents, rowCount, maxSuffixes });
}

function noisyLayout(rng: Rng, base: LayoutSpec, rowCount: number): LayoutSpec {
  const breaks = Array.from({ length: rng.int(0, 3) }, () => rng.int(1, Math.max(1, rowCount - 1)));
  return {
    ...base,
    rowsPerPage: rng.int(8, 40),
    pageBreaks: [...new Set(breaks)].sort((a, b) => a - b),
    wrapAt: base.wrapAt === null ? null : rng.int(16, 32),
    jitter: { seed: rng.int(1, 1_000_000), px: 2 },
  };
}

/**
 * `count` statements in random variants of the four text layouts: month lengths, 5–120 rows, description lengths,
 * page breaks at random rows, and ±2 pt jitter (per row in y, per cell in x).
 */
export function noisyVariants(seed: number, count: number): { layout: LayoutSpec; statement: SynthStatement }[] {
  const rng = createRng(seed);
  return Array.from({ length: count }, () => {
    const base = rng.pick(BASES);
    const statement = randomStatement(rng, base);
    return { layout: noisyLayout(rng, base, statement.rows.length), statement };
  });
}

export type FakeAiItem =
  | { bytes: Uint8Array; statement: SynthStatement }
  | { bytes: Uint8Array; receipt: SynthReceipt };

/**
 * The statement as the AI statement reader's answer (`StatementJson`), figures as printed. A bank statement prints
 * signed amounts and a running balance; a card statement prints every amount positive under "Payments and Credits"
 * (money in) or "Purchases and Adjustments" (charges), with no running balance, as the Summit layout does.
 */
export function statementJson(s: SynthStatement): StatementJson {
  let balance = s.beginningCents;
  const transactions = s.rows.map((r) => {
    if (s.kind === "card") {
      const section = r.amountCents > 0n ? "Payments and Credits" : "Purchases and Adjustments";
      const amount = formatCents(r.amountCents < 0n ? -r.amountCents : r.amountCents);
      return { date: r.date, description: r.description, amount, section, runningBalance: null };
    }
    balance += r.amountCents;
    const amount = formatCents(r.amountCents);
    return { date: r.date, description: r.description, amount, section: null, runningBalance: formatCents(balance) };
  });
  return {
    periodStart: s.periodStart,
    periodEnd: s.periodEnd,
    beginningBalance: formatCents(s.beginningCents),
    endingBalance: formatCents(s.endingCents),
    transactions,
  };
}

/** The receipt as the AI receipt reader's answer (`ReceiptJson`): figures as printed, no suggested category. */
export const receiptJson = (r: SynthReceipt): ReceiptJson => ({
  merchant: r.merchant,
  date: r.date,
  total: formatCents(r.totalCents),
  tax: formatCents(r.taxCents),
  currency: "USD",
  lineItems: r.lineItems.map((i) => ({ description: i.label, amount: formatCents(i.amountCents) })),
  suggestedCategory: null,
});

/** The truth for generated files, keyed by the sha256 of their bytes, so a fake AI provider can answer for them. */
export function fakeAiResponses(items: readonly FakeAiItem[]): Map<string, unknown> {
  return new Map(
    items.map((item) => [
      createHash("sha256").update(item.bytes).digest("hex"),
      "statement" in item ? statementJson(item.statement) : receiptJson(item.receipt),
    ]),
  );
}
