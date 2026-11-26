// The business profile's fields: allowed values, formats and per-field normalization. No database access here.
import { isIsoDate } from "../dates.ts";

export const LEGAL_STRUCTURES = [
  "sole_proprietorship",
  "llc_single_member",
  "llc_multi_member",
  "corporation",
  "partnership",
  "other",
] as const;
export type LegalStructure = (typeof LEGAL_STRUCTURES)[number];

/** Which return the business files; this later decides how accounts map to tax lines. */
export const TAX_CLASSIFICATIONS = [
  "schedule_c",
  "partnership_1065",
  "s_corp_1120s",
  "c_corp_1120",
  "unknown",
] as const;
export type TaxClassification = (typeof TAX_CLASSIFICATIONS)[number];

/** The 50 states and DC, by USPS code. */
// biome-ignore format: a grid of codes reads better than one per line
export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS",
  "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC",
  "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
] as const;
export type UsState = (typeof US_STATES)[number];

export interface BusinessProfile {
  legalName: string | null;
  /** Trade name (DBA). */
  tradeName: string | null;
  legalStructure: LegalStructure | null;
  taxClassification: TaxClassification | null;
  /** `NN-NNNNNNN`. */
  ein: string | null;
  /** 9 digits, in full: a business identifier, not a tax ID. */
  duns: string | null;
  formationState: UsState | null;
  dateFormed: string | null;
  /** Sorted, no duplicates. */
  registeredStates: UsState[];
  /** 6-digit NAICS business activity code. */
  naicsCode: string | null;
  addressStreet: string | null;
  addressCity: string | null;
  addressState: UsState | null;
  /** `NNNNN` or `NNNNN-NNNN`. */
  addressZip: string | null;
}

export type ProfileField = keyof BusinessProfile;

/** What a caller may send: any subset of fields, unvalidated; blank or null clears a field. */
export type BusinessProfileInput = { [K in Exclude<ProfileField, "registeredStates">]?: string | null } & {
  registeredStates?: readonly string[];
};

export const EMPTY_BUSINESS_PROFILE: Readonly<BusinessProfile> = Object.freeze({
  legalName: null,
  tradeName: null,
  legalStructure: null,
  taxClassification: null,
  ein: null,
  duns: null,
  formationState: null,
  dateFormed: null,
  registeredStates: [],
  naicsCode: null,
  addressStreet: null,
  addressCity: null,
  addressState: null,
  addressZip: null,
});

/** A field's value was refused. The message names the expected format and never repeats the input. */
export class ProfileFieldError extends Error {
  readonly code = "INVALID_FIELD";
  readonly field: ProfileField;
  constructor(field: ProfileField, message: string) {
    super(message);
    this.name = "ProfileFieldError";
    this.field = field;
  }
}

/** `12-3451234` → `••-•••1234`: the only form an EIN takes outside the profile itself. */
export function maskEin(ein: string | null): string | null {
  return ein === null ? null : `••-•••${ein.slice(-4)}`;
}

const MAX_TEXT = 200;
const blankToNull = (v: string | null | undefined): string | null => (v == null || v.trim() === "" ? null : v.trim());
const isOneOf = <T extends string>(list: readonly T[], v: string): v is T => (list as readonly string[]).includes(v);

function text(field: ProfileField, v: string | null): string | null {
  if (v !== null && v.length > MAX_TEXT) throw new ProfileFieldError(field, `Must be ${MAX_TEXT} characters or fewer`);
  return v;
}

function pattern(field: ProfileField, v: string | null, re: RegExp, message: string): string | null {
  if (v !== null && !re.test(v)) throw new ProfileFieldError(field, message);
  return v;
}

function oneOf<T extends string>(field: ProfileField, list: readonly T[], v: string | null, message: string): T | null {
  if (v === null) return null;
  if (!isOneOf(list, v)) throw new ProfileFieldError(field, message);
  return v;
}

const state = (field: ProfileField, v: string | null): UsState | null =>
  oneOf(field, US_STATES, v === null ? null : v.toUpperCase(), "Choose a US state");

function isoDate(v: string | null): string | null {
  if (v !== null && !isIsoDate(v)) throw new ProfileFieldError("dateFormed", "Enter a real date as YYYY-MM-DD");
  return v;
}

function ein(v: string | null): string | null {
  const m = v === null ? null : /^(\d{2})-?(\d{7})$/.exec(v);
  if (v !== null && !m) throw new ProfileFieldError("ein", "EIN must be 9 digits, written NN-NNNNNNN");
  return m ? `${m[1]}-${m[2]}` : null;
}

/** Spaces and dashes are dropped; empty → null. The message never repeats the input. */
/** What a D-U-N-S may be typed or pasted with: spaces, ASCII hyphens, Unicode dashes U+2010–U+2015 and minus U+2212. */
const DUNS_SEPARATORS = /[\s\-\u2010-\u2015\u2212]/g;

function duns(v: string | null): string | null {
  const digits = v === null ? "" : v.replace(DUNS_SEPARATORS, "");
  if (digits === "") return null;
  if (!/^\d{9}$/.test(digits)) throw new ProfileFieldError("duns", "D-U-N-S Number must be 9 digits");
  return digits;
}

function states(list: readonly string[]): UsState[] {
  const out = new Set<UsState>();
  for (const raw of list) {
    const code = raw.trim().toUpperCase();
    if (!isOneOf(US_STATES, code)) throw new ProfileFieldError("registeredStates", `Unknown state code "${code}"`);
    out.add(code);
  }
  return [...out].sort();
}

type Normalizers = { [K in Exclude<ProfileField, "registeredStates">]: (v: string | null) => BusinessProfile[K] };

const NORMALIZE: Normalizers = {
  legalName: (v) => text("legalName", v),
  tradeName: (v) => text("tradeName", v),
  legalStructure: (v) => oneOf("legalStructure", LEGAL_STRUCTURES, v, "Choose one of the listed legal structures"),
  taxClassification: (v) =>
    oneOf("taxClassification", TAX_CLASSIFICATIONS, v, "Choose one of the listed tax classifications"),
  ein,
  duns,
  formationState: (v) => state("formationState", v),
  dateFormed: isoDate,
  naicsCode: (v) => pattern("naicsCode", v, /^\d{6}$/, "Business activity code must be 6 digits"),
  addressStreet: (v) => text("addressStreet", v),
  addressCity: (v) => text("addressCity", v),
  addressState: (v) => state("addressState", v),
  addressZip: (v) => pattern("addressZip", v, /^\d{5}(-\d{4})?$/, "ZIP code must be NNNNN or NNNNN-NNNN"),
};

function normalizeInto<K extends keyof Normalizers>(out: Partial<BusinessProfile>, key: K, raw: string | null): void {
  out[key] = NORMALIZE[key](blankToNull(raw));
}

/** Validates and normalizes the fields `input` names (trimmed, blank → null, EIN dashed, states sorted). */
export function normalizeProfileInput(input: BusinessProfileInput): Partial<BusinessProfile> {
  const out: Partial<BusinessProfile> = {};
  for (const key of Object.keys(NORMALIZE) as (keyof Normalizers)[]) {
    const raw = input[key];
    if (raw !== undefined) normalizeInto(out, key, raw);
  }
  if (input.registeredStates !== undefined) out.registeredStates = states(input.registeredStates);
  return out;
}
