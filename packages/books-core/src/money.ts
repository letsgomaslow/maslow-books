/** Money is integer cents held as bigint; `number` only crosses JSON boundaries. */
export type Cents = bigint;

// sign, optional single "$", whole part (plain or valid comma groups), optional fraction.
const AMOUNT = /^(-?)\$?(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d*))?$/;

/**
 * Parse a money amount into cents without float arithmetic on the value itself.
 * Accepts numbers or strings like "1,234.50", "$12.30", "-$5.00", "(42.10)" (accounting negative).
 * Throws on malformed input or real precision beyond 2 decimal places.
 */
export function toCents(amount: number | string): Cents {
  let text: string;
  let parenthesised = false;
  if (typeof amount === "number") {
    if (!Number.isFinite(amount)) throw new Error(`Invalid amount: ${amount}`);
    // 6 digits absorbs binary float noise (0.1 + 0.2) but keeps genuine extra precision.
    text = amount.toFixed(6);
  } else {
    text = amount.trim();
    if (text.startsWith("(") && text.endsWith(")")) {
      parenthesised = true;
      text = text.slice(1, -1);
    }
  }

  const match = AMOUNT.exec(text);
  if (!match || (match[2] === undefined && !match[3]) || (parenthesised && match[1])) {
    throw new Error(`Invalid amount: ${JSON.stringify(amount)}`);
  }
  const [, minus = "", wholeRaw = "", fraction = ""] = match;
  const whole = wholeRaw.replaceAll(",", "");
  const sign = parenthesised ? "-" : minus;
  const cents = fraction.padEnd(2, "0").slice(0, 2);
  if (/[1-9]/.test(fraction.slice(2))) {
    throw new Error(`Amount has more than 2 decimal places: ${JSON.stringify(amount)}`);
  }
  const magnitude = BigInt(whole || "0") * 100n + BigInt(cents);
  return sign === "-" ? -magnitude : magnitude;
}

export function fromCents(c: Cents): number {
  return Number(c) / 100;
}

/** Format as `-1,234.50` (no currency symbol). */
export function formatCents(c: Cents): string {
  const negative = c < 0n;
  const abs = negative ? -c : c;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}
