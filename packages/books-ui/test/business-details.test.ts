import { describe, expect, it } from "vitest";
import type { BusinessProfile } from "../src/api/types";
import { missingBusinessDetails } from "../src/format/businessDetails";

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

/** The same cases as books-core's `missingBusinessDetails`: Home and Year end use one rule for "Done". */
describe("missingBusinessDetails", () => {
  it("is empty when the name, classification, EIN and address are on file", () => {
    expect(missingBusinessDetails(COMPLETE)).toEqual([]);
  });
  it("names what is missing, in the order Year end lists it", () => {
    const bare = { ...COMPLETE, legalName: null, ein: null, addressCity: null };
    expect(missingBusinessDetails(bare)).toEqual(["legal name", "EIN", "address"]);
  });
  it("treats an unknown or missing classification as missing", () => {
    expect(missingBusinessDetails({ ...COMPLETE, taxClassification: "unknown" })).toEqual(["tax classification"]);
    expect(missingBusinessDetails({ ...COMPLETE, taxClassification: null })).toEqual(["tax classification"]);
  });
  it("needs no EIN for a Schedule C business", () => {
    expect(missingBusinessDetails({ ...COMPLETE, taxClassification: "schedule_c", ein: null })).toEqual([]);
  });
});
