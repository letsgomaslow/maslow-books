import { ApiError } from "../../api/client";
import type { ContractorRow, EntityType, MissingItem, Payee, PayeeInput } from "../../api/types";

/** The W-9's names for each entity type. */
export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  individual: "Individual",
  soleProprietor: "Sole proprietor",
  partnership: "Partnership",
  llc: "LLC",
  corporation: "C corporation",
  sCorporation: "S corporation",
  other: "Other",
};

const ENTITY_TYPES = Object.keys(ENTITY_TYPE_LABELS) as EntityType[];

const MISSING_LABELS: Record<MissingItem, string> = {
  tin: "TIN",
  w9: "W-9",
  address: "address",
  entityType: "entity type",
};

/**
 * A row's status as text, in the ruled order (F20): exempt, below threshold, missing items, needs a 1099. By default it
 * is the words the downloaded CSV uses (core's `contractorStatusText`, pinned by the CSV parity test); `onScreen` says
 * "Tax ID" where the CSV says "TIN".
 */
export function contractorStatus(row: ContractorRow, onScreen = false): string {
  if (row.exemptReason === "corporation") return "Exempt: corporation";
  if (!row.needs1099) return "Below threshold";
  if (row.missing.length > 0)
    return `Missing: ${row.missing.map((m) => (onScreen && m === "tin" ? "Tax ID" : MISSING_LABELS[m])).join(", ")}`;
  return "Needs a 1099";
}

/** `ADA CONTRACTING` → `Ada Contracting`: a payee key as a name. */
export const titleCase = (s: string): string => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** The panel's form: every field as text; the TIN starts blank (blank keeps the stored one). */
export interface PayeeDraft {
  name: string;
  is1099: boolean;
  entityType: string;
  legalServices: boolean;
  tinType: string;
  tin: string;
  w9ReceivedOn: string;
  addressStreet: string;
  addressCity: string;
  addressState: string;
  addressZip: string;
  email: string;
  aliasKeys: string[];
}

export type PayeeDraftField = keyof PayeeDraft;
export type PayeeFieldErrors = Partial<Record<PayeeDraftField, string>>;

export function draftOf(p: Payee): PayeeDraft {
  return {
    name: p.name,
    is1099: p.is1099,
    entityType: p.entityType ?? "",
    legalServices: p.legalServices,
    tinType: p.tinType ?? "",
    tin: "",
    w9ReceivedOn: p.w9ReceivedOn ?? "",
    addressStreet: p.addressStreet ?? "",
    addressCity: p.addressCity ?? "",
    addressState: p.addressState ?? "",
    addressZip: p.addressZip ?? "",
    email: p.email ?? "",
    aliasKeys: p.aliasKeys,
  };
}

const orNull = (v: string): string | null => (v.trim() === "" ? null : v.trim());

/** The body to send: blanks are null, and a blank TIN is left out so the stored one is kept. */
export function inputOf(d: PayeeDraft): PayeeInput {
  const tin = d.tin.trim();
  return {
    name: d.name.trim(),
    is1099: d.is1099,
    entityType: ENTITY_TYPES.find((t) => t === d.entityType) ?? null,
    legalServices: d.legalServices,
    tinType: d.tinType === "ssn" || d.tinType === "ein" ? d.tinType : null,
    ...(tin === "" ? {} : { tin }),
    w9ReceivedOn: orNull(d.w9ReceivedOn),
    addressStreet: orNull(d.addressStreet),
    addressCity: orNull(d.addressCity),
    addressState: orNull(d.addressState),
    addressZip: orNull(d.addressZip),
    email: orNull(d.email),
    aliasKeys: d.aliasKeys,
  };
}

/** Field errors from a 400's `details.issues` (the server's shape for engine refusals), or null if none names a field. */
export function serverFieldErrors(e: unknown): PayeeFieldErrors | null {
  if (!(e instanceof ApiError) || e.code !== "VALIDATION_ERROR") return null;
  const issues = (e.details as { issues?: { path: string; message: string }[] } | undefined)?.issues ?? [];
  const errors: PayeeFieldErrors = {};
  for (const issue of issues) errors[(issue.path.split(".")[0] ?? "name") as PayeeDraftField] = issue.message;
  return Object.keys(errors).length > 0 ? errors : null;
}
