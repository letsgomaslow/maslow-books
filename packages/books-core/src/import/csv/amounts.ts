import type { Cents } from "../../money.ts";

/** Whole part with optional thousands groups, then 0–2 decimals, for each decimal mark (spaces already removed). */
const NUMBER: Record<"." | ",", RegExp> = {
  ".": /^(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{0,2}))?$/,
  ",": /^(\d{1,3}(?:\.\d{3})+|\d+)?(?:,(\d{0,2}))?$/,
};

/** A money or date cell longer than this is not one (and never reaches a regex): untrusted cells stay cheap. */
export const MAX_CELL_LENGTH = 64;

/** Strips currency, spaces and the sign: `(x)`, `-x`, `+x`, `x-`, `CR` (+) / `DR` (−). Two signs at once: null. */
function stripSign(raw: string): { text: string; negative: boolean } | null {
  let text = raw.replace(/[\s ]+/g, " ").trim();
  const signs: boolean[] = [];
  const suffix = text.slice(-2).toUpperCase();
  if (suffix === "CR" || suffix === "DR") {
    signs.push(suffix === "DR");
    text = text.slice(0, -2).trim();
  }
  text = text.replace(/USD|\$/gi, "").trim();
  if (/^\(.*\)$/.test(text)) {
    signs.push(true);
    text = text.slice(1, -1).trim();
  }
  const lead = /^([-+])\s*/.exec(text);
  if (lead) {
    signs.push(lead[1] === "-");
    text = text.slice(lead[0].length);
  }
  if (text.endsWith("-")) {
    signs.push(true);
    text = text.slice(0, -1);
  }
  if (signs.length > 1) return null;
  return { text: text.replaceAll(" ", ""), negative: signs[0] ?? false };
}

/**
 * A money cell as cents, or null when it isn't one: `$`, `USD`, spaces, thousands separators, `(1,234.56)`,
 * `-1234.56`, `1234.56-`, `CR` (positive) / `DR` (negative) suffixes, and `1.234,56` when `decimal` is `,`.
 */
export function parseAmount(raw: string, decimal: "." | ","): Cents | null {
  if (raw.length > MAX_CELL_LENGTH) return null;
  const signed = stripSign(raw);
  if (!signed || signed.text === "") return null;
  const m = NUMBER[decimal].exec(signed.text);
  if (!m || (m[1] === undefined && !m[2])) return null;
  const whole = (m[1] ?? "0").replace(/[,.]/g, "");
  const cents = BigInt(whole) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
  return signed.negative ? -cents : cents;
}

/** Whether a money cell carries its own sign (`-`, parentheses, a trailing minus, `CR`/`DR`). */
export function hasExplicitSign(raw: string): boolean {
  if (raw.length > MAX_CELL_LENGTH) return false;
  const t = raw.trim();
  return /^[-+(]/.test(t) || /^\$\s?-/.test(t) || t.endsWith("-") || /^(CR|DR)$/i.test(t.slice(-2));
}
