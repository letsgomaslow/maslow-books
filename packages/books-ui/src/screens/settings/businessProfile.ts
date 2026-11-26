import type {
  BusinessProfile,
  BusinessProfilePatch,
  LegalStructure,
  TaxClassification,
  UsState,
} from "../../api/types";
import { isIsoDate } from "../../format/date";

export const LEGAL_STRUCTURE_LABELS: Record<LegalStructure, string> = {
  sole_proprietorship: "Sole proprietorship",
  llc_single_member: "LLC (one owner)",
  llc_multi_member: "LLC (multiple owners)",
  corporation: "Corporation",
  partnership: "Partnership",
  other: "Other",
};

export const TAX_CLASSIFICATION_LABELS: Record<TaxClassification, string> = {
  schedule_c: "Reported on owner's personal return (Schedule C)",
  partnership_1065: "Partnership return (Form 1065)",
  s_corp_1120s: "S corporation (Form 1120-S)",
  c_corp_1120: "C corporation (Form 1120)",
  unknown: "Not sure",
};

/** The 50 states and DC, in the engine's order (by name; DC after Delaware). */
// biome-ignore format: a few states per line reads better than 51 lines
export const US_STATE_NAMES: Record<UsState, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii",
  ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana",
  ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi",
  MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota",
  TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

export const US_STATE_CODES = Object.keys(US_STATE_NAMES) as UsState[];

export const TAX_READY_NOTE = "Set this to get tax-ready reports.";

/** `12-3451234` → `••-•••1234`. */
export const maskEin = (ein: string): string => `••-•••${ein.slice(-4)}`;

/** The form's working copy: text inputs hold strings ("" = not set). */
export type Draft = { [K in Exclude<keyof BusinessProfile, "registeredStates">]: string } & {
  registeredStates: UsState[];
};
export type DraftField = keyof Draft;

export function draftOf(p: BusinessProfile): Draft {
  return {
    legalName: p.legalName ?? "",
    tradeName: p.tradeName ?? "",
    legalStructure: p.legalStructure ?? "",
    taxClassification: p.taxClassification ?? "",
    ein: p.ein ?? "",
    duns: p.duns ?? "",
    formationState: p.formationState ?? "",
    dateFormed: p.dateFormed ?? "",
    registeredStates: p.registeredStates,
    naicsCode: p.naicsCode ?? "",
    addressStreet: p.addressStreet ?? "",
    addressCity: p.addressCity ?? "",
    addressState: p.addressState ?? "",
    addressZip: p.addressZip ?? "",
  };
}

const MAX_TEXT = 200;
const EIN = /^(\d{2})-?(\d{7})$/;
/** Spaces, hyphens, Unicode dashes U+2010–U+2015 and minus U+2212: what a pasted D-U-N-S may carry (as the engine). */
const stripDunsSeparators = (v: string) => v.replace(/[\s\-\u2010-\u2015\u2212]/g, "");
const tooLong = (v: string) => (v.trim().length > MAX_TEXT ? `Must be ${MAX_TEXT} characters or fewer` : null);

/** The same format rules the engine applies, so a bad value is caught before Save. Blank is always fine. */
const CHECKS: Partial<Record<DraftField, (v: string) => string | null>> = {
  legalName: tooLong,
  tradeName: tooLong,
  addressStreet: tooLong,
  addressCity: tooLong,
  ein: (v) => (EIN.test(v) ? null : "EIN must be 9 digits, written NN-NNNNNNN"),
  duns: (v) => (/^\d{9}$/.test(stripDunsSeparators(v)) ? null : "D-U-N-S Number must be 9 digits"),
  naicsCode: (v) => (/^\d{6}$/.test(v) ? null : "Business activity code must be 6 digits"),
  addressZip: (v) => (/^\d{5}(-\d{4})?$/.test(v) ? null : "ZIP code must be NNNNN or NNNNN-NNNN"),
  dateFormed: (v) => (isIsoDate(v) ? null : "Enter a real date as YYYY-MM-DD"),
};

export type FieldErrors = Partial<Record<DraftField, string>>;

export function draftErrors(d: Draft): FieldErrors {
  const errors: FieldErrors = {};
  for (const [field, check] of Object.entries(CHECKS) as [DraftField, (v: string) => string | null][]) {
    const value = d[field];
    const problem = typeof value === "string" && value.trim() !== "" ? check(value.trim()) : null;
    if (problem) errors[field] = problem;
  }
  return errors;
}

/** A text value as the engine would store it: trimmed, blank → null, an EIN dashed, a D-U-N-S bare digits. */
function normalized(field: DraftField, v: string): string | null {
  const t = v.trim();
  if (t === "") return null;
  if (field === "duns") return stripDunsSeparators(t) || null;
  const m = field === "ein" ? EIN.exec(t) : null;
  return m ? `${m[1]}-${m[2]}` : t;
}

/** Only the fields whose normalized value differs from the saved profile. */
export function patchOf(saved: BusinessProfile, d: Draft): BusinessProfilePatch {
  const patch: Record<string, unknown> = {};
  for (const field of Object.keys(d) as DraftField[]) {
    if (field === "registeredStates") {
      const states = [...d.registeredStates].sort();
      if (states.join() !== saved.registeredStates.join()) patch.registeredStates = states;
      continue;
    }
    const next = normalized(field, d[field]);
    if (next !== saved[field]) patch[field] = next;
  }
  // Select values come only from the typed option lists, so each value fits its field's type.
  return patch as BusinessProfilePatch;
}
