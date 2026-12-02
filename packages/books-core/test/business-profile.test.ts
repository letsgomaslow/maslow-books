import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog } from "../src/db/schema.ts";
import {
  type BusinessProfile,
  createCompany,
  EMPTY_BUSINESS_PROFILE,
  getBusinessProfile,
  maskEin,
  ProfileFieldError,
  US_STATES,
  updateBusinessProfile,
} from "../src/index.ts";
import { newTestDb, seedBasicCompany } from "./helpers.ts";

const ACTION = "company.update_business_profile";

describe("business profile", () => {
  let db: BooksDb;
  beforeAll(async () => {
    db = await newTestDb();
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  const fresh = async (): Promise<string> => (await seedBasicCompany(db)).companyId;
  const audits = (cid: string) =>
    db
      .select({ before: auditLog.before, after: auditLog.after, actor: auditLog.actor })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, cid), eq(auditLog.action, ACTION)))
      .orderBy(auditLog.id);

  it("is empty until the owner fills it in", async () => {
    expect(await getBusinessProfile(db, await fresh())).toEqual(EMPTY_BUSINESS_PROFILE);
    expect(EMPTY_BUSINESS_PROFILE).toMatchObject({ legalName: null, ein: null, registeredStates: [] });
  });

  it("saves a full profile, normalized, and returns what it saved", async () => {
    const cid = await fresh();
    const saved = await updateBusinessProfile(
      db,
      cid,
      {
        legalName: "  Maslow AI LLC ",
        tradeName: "Maslow",
        legalStructure: "llc_single_member",
        taxClassification: "s_corp_1120s",
        ein: "123456789",
        duns: "04-123-4567",
        formationState: "de",
        dateFormed: "2024-02-29",
        registeredStates: ["CA", "DE", "CA"],
        naicsCode: "541511",
        addressStreet: "1 Market St",
        addressCity: "San Francisco",
        addressState: "CA",
        addressZip: "94105-1234",
      },
      "me",
    );
    const expected: BusinessProfile = {
      legalName: "Maslow AI LLC",
      tradeName: "Maslow",
      legalStructure: "llc_single_member",
      taxClassification: "s_corp_1120s",
      ein: "12-3456789",
      duns: "041234567",
      formationState: "DE",
      dateFormed: "2024-02-29",
      registeredStates: ["CA", "DE"],
      naicsCode: "541511",
      addressStreet: "1 Market St",
      addressCity: "San Francisco",
      addressState: "CA",
      addressZip: "94105-1234",
    };
    expect(saved).toEqual(expected);
    expect(await getBusinessProfile(db, cid)).toEqual(expected);
  });

  it("a partial update changes only the fields it names; blank clears a field", async () => {
    const cid = await fresh();
    await updateBusinessProfile(db, cid, { legalName: "Acme LLC", naicsCode: "541511" }, "me");
    await updateBusinessProfile(db, cid, { taxClassification: "schedule_c", naicsCode: "  " }, "me");
    expect(await getBusinessProfile(db, cid)).toEqual({
      ...EMPTY_BUSINESS_PROFILE,
      legalName: "Acme LLC",
      taxClassification: "schedule_c",
    });
  });

  it("audits only the changed fields, with the EIN masked on both sides", async () => {
    const cid = await fresh();
    await updateBusinessProfile(db, cid, { ein: "12-3456789", legalName: "Acme" }, "me");
    await updateBusinessProfile(db, cid, { ein: "987654321", legalName: "Acme" }, "me");
    const rows = await audits(cid);
    expect(rows).toEqual([
      { actor: "me", before: { ein: null, legalName: null }, after: { ein: "••-•••6789", legalName: "Acme" } },
      { actor: "me", before: { ein: "••-•••6789" }, after: { ein: "••-•••4321" } },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/3456789|987654321|98-7654321/);
  });

  it("a D-U-N-S typed with dashes is stored as 9 digits", async () => {
    const cid = await fresh();
    const saved = await updateBusinessProfile(db, cid, { duns: "04-123-4567" }, "me");
    expect(saved.duns).toBe("041234567");
    expect((await getBusinessProfile(db, cid)).duns).toBe("041234567");
    expect((await updateBusinessProfile(db, cid, { duns: " 12 345 6789 " }, "me")).duns).toBe("123456789");
  });

  it("a D-U-N-S pasted with Unicode dashes (en, em, minus, non-breaking hyphen) is stored as 9 digits", async () => {
    const cid = await fresh();
    expect((await updateBusinessProfile(db, cid, { duns: "04\u2013123\u20134567" }, "me")).duns).toBe("041234567");
    for (const dash of ["\u2010", "\u2011", "\u2012", "\u2014", "\u2015", "\u2212"]) {
      const saved = await updateBusinessProfile(db, cid, { duns: `12${dash}345${dash}6789` }, "me");
      expect(saved.duns).toBe("123456789");
    }
  });

  it("a leading zero is kept", async () => {
    const cid = await fresh();
    await updateBusinessProfile(db, cid, { duns: "000000001" }, "me");
    expect((await getBusinessProfile(db, cid)).duns).toBe("000000001");
  });

  it("8 digits or letters are refused, and the error doesn't contain the input", async () => {
    const cid = await fresh();
    for (const bad of ["12345678", "1234567890", "12345678X", "ZQXW-9173-5"]) {
      const err = await updateBusinessProfile(db, cid, { duns: bad }, "me").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProfileFieldError);
      expect(err).toMatchObject({ field: "duns", message: "D-U-N-S Number must be 9 digits" });
      expect(JSON.stringify([(err as Error).message, (err as Error).stack])).not.toMatch(/12345678|ZQXW|9173/);
    }
    expect(await getBusinessProfile(db, cid)).toEqual(EMPTY_BUSINESS_PROFILE);
    expect(await audits(cid)).toEqual([]);
  });

  it("an empty value clears it", async () => {
    const cid = await fresh();
    await updateBusinessProfile(db, cid, { duns: "041234567" }, "me");
    expect((await updateBusinessProfile(db, cid, { duns: "  " }, "me")).duns).toBeNull();
    await updateBusinessProfile(db, cid, { duns: "041234567" }, "me");
    expect((await updateBusinessProfile(db, cid, { duns: null }, "me")).duns).toBeNull();
    await updateBusinessProfile(db, cid, { duns: "041234567" }, "me");
    expect((await updateBusinessProfile(db, cid, { duns: "- -" }, "me")).duns).toBeNull();
  });

  it("audits the D-U-N-S in full: it is not a tax ID", async () => {
    const cid = await fresh();
    await updateBusinessProfile(db, cid, { duns: "04-123-4567" }, "me");
    expect(await audits(cid)).toEqual([{ actor: "me", before: { duns: null }, after: { duns: "041234567" } }]);
  });

  it("writes nothing when nothing changes (after normalizing)", async () => {
    const cid = await fresh();
    await updateBusinessProfile(db, cid, { ein: "12-3456789", registeredStates: ["DE", "CA"] }, "me");
    await updateBusinessProfile(db, cid, { ein: "123456789", registeredStates: ["CA", "DE"] }, "me");
    await updateBusinessProfile(db, cid, {}, "me");
    expect(await audits(cid)).toHaveLength(1);
  });

  it("masks an EIN as ••-•••NNNN", () => {
    expect(maskEin("12-3451234")).toBe("••-•••1234");
    expect(maskEin(null)).toBeNull();
  });

  it("refuses the read-only mirror", async () => {
    const { id } = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    await expect(updateBusinessProfile(db, id, { legalName: "x" }, "me")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
    expect(await getBusinessProfile(db, id)).toEqual(EMPTY_BUSINESS_PROFILE);
  });

  it.each([
    [{ ein: "12-345678" }, "ein", "EIN must be 9 digits, written NN-NNNNNNN"],
    [{ ein: "1234567890" }, "ein", "EIN must be 9 digits, written NN-NNNNNNN"],
    [{ addressZip: "9410" }, "addressZip", "ZIP code must be NNNNN or NNNNN-NNNN"],
    [{ naicsCode: "54151" }, "naicsCode", "Business activity code must be 6 digits"],
    [{ formationState: "XX" }, "formationState", "Choose a US state"],
    [{ addressState: "Calif" }, "addressState", "Choose a US state"],
    [{ registeredStates: ["CA", "ZZ"] }, "registeredStates", 'Unknown state code "ZZ"'],
    [{ legalStructure: "llp" }, "legalStructure", "Choose one of the listed legal structures"],
    [{ taxClassification: "1040" }, "taxClassification", "Choose one of the listed tax classifications"],
    [{ dateFormed: "2025-02-30" }, "dateFormed", "Enter a real date as YYYY-MM-DD"],
    [{ legalName: "x".repeat(201) }, "legalName", "Must be 200 characters or fewer"],
  ])("refuses %j with a field-level error", async (patch, field, message) => {
    const cid = await fresh();
    const run = updateBusinessProfile(db, cid, patch, "me");
    await expect(run).rejects.toBeInstanceOf(ProfileFieldError);
    await expect(updateBusinessProfile(db, cid, patch, "me")).rejects.toMatchObject({ field, message });
    expect(await getBusinessProfile(db, cid)).toEqual(EMPTY_BUSINESS_PROFILE);
    expect(await audits(cid)).toEqual([]);
  });

  it("never echoes a bad EIN in its error", async () => {
    const cid = await fresh();
    await expect(updateBusinessProfile(db, cid, { ein: "98-76543210" }, "me")).rejects.toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("7654") }),
    );
  });

  it("a failed write is rethrown without the query parameters, so the EIN never reaches an error log", async () => {
    const cid = await fresh();
    await db.execute(sql`alter table business_profiles add constraint test_no_ein check (ein is null) not valid`);
    try {
      const run = updateBusinessProfile(db, cid, { ein: "98-7654321" }, "me");
      await expect(run).rejects.toThrow("Could not save the business profile");
      const err = await updateBusinessProfile(db, cid, { ein: "98-7654321" }, "me").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(JSON.stringify({ message: (err as Error).message, cause: String((err as Error).cause) })).not.toMatch(
        /7654321/,
      );
    } finally {
      await db.execute(sql`alter table business_profiles drop constraint test_no_ein`);
    }
  });

  it("knows the 50 states and DC", () => {
    expect(US_STATES).toHaveLength(51);
    expect(US_STATES).toContain("DC");
  });
});
