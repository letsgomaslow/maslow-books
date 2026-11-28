/**
 * The profile fields the rule reads. Declared here, with no import, so books-core's tests can load this file and
 * run the same cases against both copies (`business-details-rule.test.ts`).
 */
export interface BusinessDetailsFields {
  legalName: string | null;
  taxClassification: string | null;
  ein: string | null;
  addressStreet: string | null;
  addressCity: string | null;
  addressState: string | null;
  addressZip: string | null;
}

/**
 * What the business details still lack for a return: field names, never values. Home's checklist and Year end's
 * "Business details" row both say Done when this is empty, so it follows books-core's `missingBusinessDetails`
 * (`tax/year-end.ts`) case for case; the two have the same tests. The UI has no core dependency, so it holds a copy.
 */
export function missingBusinessDetails(p: BusinessDetailsFields): string[] {
  const missing: string[] = [];
  if (p.legalName === null) missing.push("legal name");
  if (p.taxClassification === null || p.taxClassification === "unknown") missing.push("tax classification");
  if (p.ein === null && p.taxClassification !== "schedule_c") missing.push("EIN");
  if ([p.addressStreet, p.addressCity, p.addressState, p.addressZip].some((v) => v === null)) missing.push("address");
  return missing;
}
