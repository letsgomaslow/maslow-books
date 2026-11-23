// The receipt provider's reading: a strict JSON answer, checked again here before anything is stored.
import { z } from "zod";
import { aiErrorMessage } from "../ai/types.ts";
import { isIsoDate } from "../dates.ts";
import { parseAmount } from "../import/csv/amounts.ts";
import type { Cents } from "../money.ts";

/** The receipt as the provider reads it, figures as printed. Optional fields are nullable (strict JSON Schema). */
export const receiptJsonSchema = z.object({
  merchant: z.string(),
  /** YYYY-MM-DD. */
  date: z.string(),
  /** As printed, e.g. "42.18". */
  total: z.string(),
  tax: z.string().nullable(),
  /** ISO 4217, e.g. "USD". */
  currency: z.string(),
  lineItems: z.array(z.object({ description: z.string(), amount: z.string() })),
  /** One of the expense ledger names offered in the prompt, or null. */
  suggestedCategory: z.string().nullable(),
});

export type ReceiptJson = z.infer<typeof receiptJsonSchema>;

/** The prompt: what to read, and the expense ledgers a suggested category must come from. */
export function receiptPrompt(expenseLedgerNames: readonly string[]): string {
  return [
    "Read the attached receipt.",
    "Give the merchant's name as printed, the purchase date as ISO YYYY-MM-DD, the total paid and the tax as",
    'printed (e.g. "42.18"; tax null if none is printed), and the currency as a 3-letter ISO code (e.g. "USD").',
    "List each line item with its description and amount as printed.",
    "Suggest the expense category this purchase belongs to: exactly one name from this list, or null if none fits:",
    ...expenseLedgerNames.map((n) => `- ${n}`),
    "Do not invent anything: leave out what you can't read.",
    "Answer only with the JSON.",
  ].join("\n");
}

export interface ReceiptFields {
  merchant: string;
  date: string;
  totalCents: Cents;
  taxCents: Cents | null;
  currency: string;
  lineItems: { description: string; amountCents: Cents }[];
  /** The suggested category as offered (the caller maps it to a ledger), or null. */
  suggestedCategory: string | null;
}

/** Why a reading was refused: the fixed "expected format" text, with the field (never the provider's value). */
export const invalidReading = (what: string): string => aiErrorMessage("INVALID_OUTPUT", `receipt reading: ${what}`);

const positiveOrNull = (text: string): Cents | null => {
  const cents = parseAmount(text.trim().replace(/^\$/, ""), ".");
  return cents !== null && cents >= 0n ? cents : null;
};

/**
 * The provider's answer as checked receipt fields, or the reason it can't be used: the date must be a real
 * YYYY-MM-DD, the total above zero, the tax between zero and the total, the currency three letters. A line item
 * whose amount can't be read is left out (line items never reach the books). The category is kept only when it is
 * one of `offered`, matched without regard to case.
 */
export function checkReceiptJson(v: ReceiptJson, offered: readonly string[]): ReceiptFields | { invalid: string } {
  const merchant = v.merchant.trim();
  if (merchant === "") return { invalid: invalidReading("the merchant") };
  if (!isIsoDate(v.date)) return { invalid: invalidReading("the date") };
  const totalCents = positiveOrNull(v.total);
  if (totalCents === null || totalCents === 0n) return { invalid: invalidReading("the total") };
  const taxCents = v.tax === null ? null : positiveOrNull(v.tax);
  if (v.tax !== null && (taxCents === null || taxCents > totalCents)) return { invalid: invalidReading("the tax") };
  const currency = v.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { invalid: invalidReading("the currency") };
  const lineItems = v.lineItems.flatMap((i) => {
    const amountCents = parseAmount(i.amount.trim().replace(/^\$/, ""), ".");
    return amountCents === null ? [] : [{ description: i.description.trim(), amountCents }];
  });
  const wanted = v.suggestedCategory?.trim().toLowerCase() ?? null;
  const suggestedCategory = offered.find((name) => name.toLowerCase() === wanted) ?? null;
  return { merchant, date: v.date, totalCents, taxCents, currency, lineItems, suggestedCategory };
}
