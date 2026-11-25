import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;
type Issues = ErrorBody & { error: { details: { issues: { path: string; message: string }[] } } };

describe("business profile", () => {
  it("GET returns an empty profile before anything is saved, on both companies", async () => {
    for (const path of [w("/business-profile"), m("/business-profile")]) {
      const r = await call<Record<string, unknown>>(h, "GET", path);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ legalName: null, ein: null, taxClassification: null, registeredStates: [] });
    }
  });

  it("PUT saves a partial update, normalized, and GET returns the saved values", async () => {
    const r = await call<Record<string, unknown>>(h, "PUT", w("/business-profile"), {
      legalName: "Maslow AI LLC",
      ein: "123456789",
      registeredStates: ["de", "CA"],
      addressZip: "94105",
      bogus: "stripped",
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ legalName: "Maslow AI LLC", ein: "12-3456789", registeredStates: ["CA", "DE"] });
    expect(r.body).not.toHaveProperty("bogus");
    await call(h, "PUT", w("/business-profile"), { taxClassification: "s_corp_1120s" });
    const get = await call<Record<string, unknown>>(h, "GET", w("/business-profile"));
    expect(get.body).toMatchObject({
      legalName: "Maslow AI LLC",
      ein: "12-3456789",
      taxClassification: "s_corp_1120s",
      addressZip: "94105",
    });
  });

  it.each([
    [{ ein: "12-34" }, "ein", "EIN must be 9 digits, written NN-NNNNNNN"],
    [{ addressZip: "941" }, "addressZip", "ZIP code must be NNNNN or NNNNN-NNNN"],
    [{ formationState: "ZZ" }, "formationState", "Choose a US state"],
    [{ registeredStates: ["CA", "QQ"] }, "registeredStates", 'Unknown state code "QQ"'],
    [{ naicsCode: "12" }, "naicsCode", "Business activity code must be 6 digits"],
    [{ duns: "1234" }, "duns", "D-U-N-S Number must be 9 digits"],
  ])("rejects %j with 400 and a field-level issue", async (body, path, message) => {
    const r = await call<Issues>(h, "PUT", w("/business-profile"), body);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
    expect(r.body.error.details.issues).toEqual([{ path, message }]);
  });

  it("PUT stores a D-U-N-S typed with dashes as 9 digits and never echoes a bad one", async () => {
    const ok = await call<Record<string, unknown>>(h, "PUT", w("/business-profile"), { duns: "04-123-4567" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ duns: "041234567" });
    const bad = await call<Issues>(h, "PUT", w("/business-profile"), { duns: "QZX-7319-4" });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toMatch(/QZX|7319/);
    const cleared = await call<Record<string, unknown>>(h, "PUT", w("/business-profile"), { duns: null });
    expect(cleared.body).toMatchObject({ duns: null });
  });

  it("rejects a wrongly typed body with 400 naming the field", async () => {
    const r = await call<Issues>(h, "PUT", w("/business-profile"), { ein: 123456789 });
    expect(r.status).toBe(400);
    expect(r.body.error.details.issues.map((i) => i.path)).toEqual(["ein"]);
  });

  it("refuses the mirror with 409 READ_ONLY_COMPANY", async () => {
    const r = await call<ErrorBody>(h, "PUT", m("/business-profile"), { legalName: "x" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
  });
});
