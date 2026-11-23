// The demo's receipts: rendered images and PDFs, filled in as the owner would (no AI), four attached, two waiting.
import { createAiRegistry } from "../ai/registry.ts";
import type { Cents } from "../money.ts";
import { attachReceipt } from "../receipts/attach.ts";
import { matchReceipt } from "../receipts/match.ts";
import { updateReceipt, uploadReceipt } from "../receipts/receipts.ts";
import { addDays } from "../reports/periods.ts";
import { SPEND_MERCHANTS, type SynthLedger, type SynthRow } from "../synth/ledger.ts";
import { renderReceipt, type SynthReceipt } from "../synth/receipts.ts";
import type { DemoContext } from "./statements.ts";

interface DemoReceipt {
  receipt: SynthReceipt;
  as: "png" | "pdf";
  /** Attach it to its transaction (the other two wait in the inbox). */
  attach: boolean;
}

/** About 8% of the total is tax, the rest one line item. */
function receiptFor(merchant: string, date: string, totalCents: Cents): SynthReceipt {
  const taxCents = (totalCents * 2n) / 27n;
  return {
    merchant,
    date,
    lineItems: [{ label: "Purchase", amountCents: totalCents - taxCents }],
    taxCents,
    totalCents,
  };
}

type Merchant = (typeof SPEND_MERCHANTS)[number];

const merchantOf = (row: SynthRow): Merchant | null =>
  SPEND_MERCHANTS.find((m) => row.description.startsWith(m)) ?? null;

/**
 * One card charge from each month: a merchant purchase whose amount appears once in all the activity, so its receipt
 * has a single possible match.
 */
function attachTargets(ledger: SynthLedger): { row: SynthRow; merchant: Merchant }[] {
  const rows = ledger.accounts.flatMap((a) => a.statements.flatMap((s) => s.rows));
  const seen = new Map<Cents, number>();
  for (const r of rows) seen.set(r.amountCents, (seen.get(r.amountCents) ?? 0) + 1);
  const card = ledger.accounts.find((a) => a.kind === "creditCard");
  return (card?.statements ?? []).flatMap((s) => {
    const row = s.rows.find((r) => r.amountCents < 0n && merchantOf(r) !== null && seen.get(r.amountCents) === 1);
    const merchant = row ? merchantOf(row) : null;
    return row && merchant ? [{ row, merchant }] : [];
  });
}

const later = (a: string, b: string): string => (a > b ? a : b);

/**
 * Six receipts (four PNG, two PDF). Four match a charge; two are from the last few days, after the last statement,
 * so nothing in the books can match them yet and they wait in the inbox.
 */
export function demoReceipts(ledger: SynthLedger, lastPeriodEnd: string, today: string): DemoReceipt[] {
  const attached = attachTargets(ledger).map(
    ({ row, merchant }, i): DemoReceipt => ({
      receipt: receiptFor(merchant, row.date, -row.amountCents),
      as: i === 3 ? "pdf" : "png",
      attach: true,
    }),
  );
  if (attached.length !== 4) throw new Error(`The demo needs 4 receipt matches, found ${attached.length}`);
  const after = addDays(lastPeriodEnd, 1);
  const recent = (daysAgo: number) => later(after, addDays(today, -daysAgo));
  return [
    ...attached,
    { receipt: receiptFor("Tidewater Shipping", recent(2), 4_875n), as: "png", attach: false },
    { receipt: receiptFor("Blue Heron Travel", recent(1), 18_640n), as: "pdf", attach: false },
  ];
}

/** Uploads each receipt (with no AI provider: nothing is read or sent), fills its fields, and attaches the four. */
export async function addReceipts(ctx: DemoContext, receipts: DemoReceipt[]): Promise<void> {
  const { db, store, companyId, actor } = ctx;
  const noAi = createAiRegistry([]);
  for (const [i, r] of receipts.entries()) {
    const bytes = await renderReceipt(r.receipt, r.as);
    const fileName = `receipt-${i + 1}.${r.as}`;
    const mediaType = r.as === "png" ? "image/png" : "application/pdf";
    const uploaded = await uploadReceipt(db, store, noAi, companyId, { fileName, mediaType, bytes }, actor);
    const { merchant, date, totalCents, taxCents } = r.receipt;
    const filled = await updateReceipt(db, companyId, uploaded.id, { merchant, date, totalCents, taxCents }, actor);
    if (!r.attach || filled.status === "matched") continue;
    const [best] = await matchReceipt(db, companyId, uploaded.id);
    if (!best) throw new Error(`The demo's receipt from ${merchant} matches no transaction`);
    await attachReceipt(db, companyId, uploaded.id, best.entryId, actor);
  }
}
