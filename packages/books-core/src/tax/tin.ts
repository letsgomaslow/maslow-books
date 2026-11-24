import { maskEin } from "../profile/fields.ts";
import { PayeeFieldError } from "./errors.ts";

/** A payee's taxpayer identification number: a social security number or an employer identification number. */
export const TIN_TYPES = ["ssn", "ein"] as const;
export type TinType = (typeof TIN_TYPES)[number];

/** How a payee is organized, as the W-9 asks (corporations are exempt from 1099-NEC unless for legal services). */
export const ENTITY_TYPES = [
  "individual",
  "soleProprietor",
  "partnership",
  "llc",
  "corporation",
  "sCorporation",
  "other",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

const FORMATS: Record<TinType, { re: RegExp; written: string; name: string }> = {
  ssn: { re: /^(\d{3})-?(\d{2})-?(\d{4})$/, written: "NNN-NN-NNNN", name: "An SSN" },
  ein: { re: /^(\d{2})-?(\d{7})$/, written: "NN-NNNNNNN", name: "An EIN" },
};

/**
 * The TIN written the one stored way (`NNN-NN-NNNN` / `NN-NNNNNNN`). `INVALID_TIN` names the expected format and
 * never echoes the input (a TIN goes nowhere but its own column). A TIN needs its type.
 */
export function normalizeTin(tin: string, type: TinType | null): string {
  if (type === null) throw new PayeeFieldError("tin", "INVALID_TIN", "Choose whether the TIN is an SSN or an EIN");
  const { re, written, name } = FORMATS[type];
  const m = re.exec(tin.trim());
  if (!m) throw new PayeeFieldError("tin", "INVALID_TIN", `${name} must be 9 digits, written ${written}`);
  return m.slice(1).join("-");
}

/** `000-00-1234` → `•••-••-1234`, `00-0001234` → `••-•••1234` (like the EIN): the only form a TIN takes outside its column. */
export function maskTin(tin: string | null, type: TinType | null): string | null {
  if (tin === null) return null;
  return type === "ein" ? maskEin(tin) : `•••-••-${tin.slice(-4)}`;
}
