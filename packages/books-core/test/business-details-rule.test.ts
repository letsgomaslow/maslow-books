import { describe, expect, it } from "vitest";
import { missingBusinessDetails as uiRule } from "../../books-ui/src/format/businessDetails.ts";
import type { BusinessProfile } from "../src/profile/fields.ts";
import { missingBusinessDetails as coreRule } from "../src/tax/year-end.ts";

/**
 * "Business details: Done" has one rule in two places: books-core's (Year end) and books-ui's copy (Home). One case
 * table runs against both, so they can't drift apart.
 */
const COMPLETE: BusinessProfile = {
  legalName: "Acme Studio, Inc.",
  tradeName: null,
  legalStructure: null,
  taxClassification: "s_corp_1120s",
  ein: "00-0000123",
  duns: null,
  formationState: null,
  dateFormed: null,
  registeredStates: [],
  naicsCode: null,
  addressStreet: "1 Test Way",
  addressCity: "Sampletown",
  addressState: "OR",
  addressZip: "97000",
};

const CASES: [string, BusinessProfile, string[]][] = [
  ["everything present", COMPLETE, []],
  ["no legal name", { ...COMPLETE, legalName: null }, ["legal name"]],
  ["no tax classification", { ...COMPLETE, taxClassification: null }, ["tax classification"]],
  ["unknown classification", { ...COMPLETE, taxClassification: "unknown" }, ["tax classification"]],
  ["no EIN", { ...COMPLETE, ein: null }, ["EIN"]],
  ["no EIN on Schedule C", { ...COMPLETE, taxClassification: "schedule_c", ein: null }, []],
  ["no street", { ...COMPLETE, addressStreet: null }, ["address"]],
  ["no city", { ...COMPLETE, addressCity: null }, ["address"]],
  ["no state", { ...COMPLETE, addressState: null }, ["address"]],
  ["no zip", { ...COMPLETE, addressZip: null }, ["address"]],
  ["blank strings are present", { ...COMPLETE, legalName: "", ein: "", addressStreet: "" }, []],
  ["whitespace is present", { ...COMPLETE, legalName: "  ", addressCity: " " }, []],
  [
    "everything missing",
    {
      ...COMPLETE,
      legalName: null,
      taxClassification: null,
      ein: null,
      addressStreet: null,
      addressCity: null,
      addressState: null,
      addressZip: null,
    },
    ["legal name", "tax classification", "EIN", "address"],
  ],
];

describe("missingBusinessDetails: core and UI agree", () => {
  it.each(CASES)("%s", (_name, profile, expected) => {
    expect(coreRule(profile)).toEqual(expected);
    expect(uiRule(profile)).toEqual(expected);
  });
});
