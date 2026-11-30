/** Integer cents as the API sends them (`"-123450"`) or as a bigint. Never a `number`. */
export type CentsInput = string | bigint;

const INTEGER = /^-?\d+$/;

/** Parses an integer cents string to bigint; throws on anything else (decimals, blanks, exponents). */
export function toBigCents(cents: CentsInput): bigint {
  if (typeof cents === "bigint") return cents;
  if (!INTEGER.test(cents)) throw new Error(`Not an integer cents string: ${JSON.stringify(cents)}`);
  return BigInt(cents);
}

/**
 * `-1,234.50`: exact bigint arithmetic, no currency symbol, a leading minus for negatives.
 * `sign: 'always'` also marks positives with `+` (zero stays unsigned).
 */
export function formatCents(cents: CentsInput, opts: { sign?: "auto" | "always" } = {}): string {
  const value = toBigCents(cents);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (abs % 100n).toString().padStart(2, "0");
  const sign = negative ? "-" : opts.sign === "always" && abs > 0n ? "+" : "";
  return `${sign}${whole}.${fraction}`;
}

/** `$1,234.50`, or `-$1.00` for a negative amount: money as the owner reads it in a sentence. */
export function dollars(cents: CentsInput): string {
  const value = toBigCents(cents);
  return value < 0n ? `-$${formatCents(-value)}` : `$${formatCents(value)}`;
}

/** `+$50.00` / `-$157.50` / `$0.00`: a change in money always says which way it went. */
export const signedDollars = (cents: bigint): string => (cents > 0n ? `+${dollars(cents)}` : dollars(cents));

/** Sum of cent strings, in bigint. */
export function sumCents(values: readonly CentsInput[]): bigint {
  return values.reduce<bigint>((acc, v) => acc + toBigCents(v), 0n);
}

// Optional minus; whole part plain or comma-grouped (or absent, as in ".99"); at most two decimals.
const DECIMAL = /^(-)?(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{0,2}))?$/;

/**
 * Typed dollars (`1,234.5`, `-40`, `.99`) to bigint cents, by string handling only (no float).
 * Null when empty or malformed, including more than two decimals.
 */
export function parseDecimalCents(input: string): bigint | null {
  const m = DECIMAL.exec(input.trim());
  if (!m) return null;
  const [, minus, whole, fraction] = m;
  if (whole === undefined && !fraction) return null;
  const cents = BigInt((whole ?? "0").replaceAll(",", "")) * 100n + BigInt((fraction ?? "").padEnd(2, "0"));
  return minus ? -cents : cents;
}
