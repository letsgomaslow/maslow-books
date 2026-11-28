import type { BusinessProfile } from "../api/types";

/**
 * What the business details still lack for a return: field names, never values. Home's checklist and Year end's
 * "Business details" row both say Done when this is empty, so it follows books-core's `missingBusinessDetails`
 * (`tax/year-end.ts`) case for case; the two have the same tests. The UI has no core dependency, so it holds a copy.
 */
export function missingBusinessDetails(p: BusinessProfile): string[] {
  const missing: string[] = [];
  if (p.legalName === null) missing.push("legal name");
  if (p.taxClassification === null || p.taxClassification === "unknown") missing.push("tax classification");
  if (p.ein === null && p.taxClassification !== "schedule_c") missing.push("EIN");
  if ([p.addressStreet, p.addressCity, p.addressState, p.addressZip].some((v) => v === null)) missing.push("address");
  return missing;
}
