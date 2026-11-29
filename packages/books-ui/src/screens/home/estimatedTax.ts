/** Where the owner enters amounts, the rate and the tax account. */
export const TAX_MONEY_SETTINGS = "/taxes/tax-money";

export const NOT_TRACKED_TEXT =
  "With more than one owner, each owner keeps their own tax money, so Maslow Books doesn't track it here.";

/** Basis points as a percentage with no trailing zeros: 2500 → "25", 2750 → "27.5", 3333 → "33.33". */
export function percentOf(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const fraction = String(basisPoints % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** `Mercury Savings ••4410`, or the name alone with no last 4. */
export const accountLabel = (name: string, last4: string | null): string => (last4 ? `${name} ••${last4}` : name);
