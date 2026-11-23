import { createMemorySecretStore, type SecretStore } from "@maslow/books-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  answer,
  type MercuryMock,
  startMercuryMock,
} from "../../../../packages/books-core/test/support/mock-server.ts";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

const TOKEN = "secret-token:TEST-abcdef123456";
const FULL_EIN = "00-0001234";
const ORG = {
  organization: {
    id: "org-fictional",
    legalBusinessName: "Fictional Studio LLC",
    dbas: [{ dbaName: "Fictional", dbaIsDefault: true }],
    ein: FULL_EIN,
  },
};
const ADDRESS = { address1: "1 Example Way", city: "Exampleton", region: "CA", postalCode: "94105", country: "US" };

let h: Harness;
let mock: MercuryMock;
let secrets: SecretStore;

beforeAll(async () => {
  mock = await startMercuryMock();
  secrets = createMemorySecretStore();
  h = await startHarness({ secrets, mercury: { baseUrl: mock.baseUrl } });
});
afterAll(async () => {
  await h.close();
  await mock.close();
});
beforeEach(() => {
  mock.reset();
  mock.on("GET", "/organization", ORG);
  mock.on("GET", "/accounts", { accounts: [{ id: "acc-1", type: "mercury", status: "active", kind: "checking" }] });
  mock.on("GET", "/account/acc-1/statements", { statements: [{ companyLegalAddress: ADDRESS }] });
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
type Field = { field: string; current: string | null; mercury: string; masked: boolean };
type Suggestion = { fields: Field[]; companyName: string; einToken: string | null };

async function newBusiness(name: string): Promise<string> {
  const r = await call<{ id: string }>(h, "POST", "/api/companies", { name, booksStartDate: "2026-01-01" });
  return r.body.id;
}

describe("Mercury connection test and Fill from Mercury", () => {
  it("before a token: the test and the suggestion are NOT_CONNECTED, and Mercury is not called", async () => {
    const test = await call<ErrorBody>(h, "POST", w("/mercury/connection/test"));
    expect(test.status).toBe(409);
    expect(test.body.error.code).toBe("NOT_CONNECTED");
    const s = await call<ErrorBody>(h, "GET", w("/mercury/profile-suggestion"));
    expect(s.body.error.code).toBe("NOT_CONNECTED");
    expect(mock.requests).toHaveLength(0);
  });

  it("POST /mercury/connection/test stores the org name", async () => {
    await call(h, "PUT", w("/mercury/token"), { token: TOKEN });
    const r = await call<{ status: string; org: { name: string } }>(h, "POST", w("/mercury/connection/test"));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "connected", org: { name: "Fictional Studio LLC" } });
    expect(mock.requests[0]?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("the suggestion masks the EIN (current and Mercury's) and the JSON holds no full EIN", async () => {
    await call(h, "PUT", w("/business-profile"), { ein: "12-3451234" });
    const r = await call<Suggestion>(h, "GET", w("/mercury/profile-suggestion"));
    expect(r.status).toBe(200);
    const ein = r.body.fields.find((f) => f.field === "ein");
    expect(ein).toEqual({ field: "ein", current: "••-•••1234", mercury: "••-•••1234", masked: true });
    expect(r.body.einToken).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    const json = JSON.stringify(r.body);
    expect(json).not.toContain(FULL_EIN);
    expect(json).not.toContain("0001234");
    expect(json).not.toContain("3451234");
    expect(r.body.companyName).toBe("Fictional Studio LLC");
  });

  it("apply saves only the checked fields, the EIN through its token, and renames when asked", async () => {
    const s = await call<Suggestion>(h, "GET", w("/mercury/profile-suggestion"));
    const r = await call<{ applied: string[]; companyName: string | null }>(
      h,
      "POST",
      w("/mercury/profile-suggestion/apply"),
      { fields: ["legalName", "ein"], renameCompany: true, einToken: s.body.einToken },
    );
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ applied: ["legalName", "ein"], companyName: "Fictional Studio LLC" });
    expect(JSON.stringify(r.body)).not.toContain("0001234");
    const profile = await call<Record<string, unknown>>(h, "GET", w("/business-profile"));
    expect(profile.body).toMatchObject({ legalName: "Fictional Studio LLC", ein: FULL_EIN, tradeName: null });
    const companies = await call<{ id: string; name: string }[]>(h, "GET", "/api/companies");
    expect(companies.body.find((c) => c.id === h.workingId)?.name).toBe("Fictional Studio LLC");
  });

  it("an EIN without a valid token, or with another business's token, is EIN_TOKEN_EXPIRED", async () => {
    const other = await newBusiness("Other Co");
    await call(h, "PUT", `/api/companies/${other}/mercury/token`, { token: TOKEN });
    const theirs = await call<Suggestion>(h, "GET", `/api/companies/${other}/mercury/profile-suggestion`);
    await call(h, "PUT", w("/business-profile"), { ein: null });
    for (const einToken of [undefined, "not-a-token", theirs.body.einToken]) {
      const r = await call<ErrorBody>(h, "POST", w("/mercury/profile-suggestion/apply"), {
        fields: ["ein"],
        renameCompany: false,
        einToken,
      });
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe("EIN_TOKEN_EXPIRED");
    }
  });

  it("Mercury's 401 on a suggestion is 502 with the 45-day message", async () => {
    mock.on("GET", "/organization", answer(401, { message: TOKEN }));
    const r = await call<ErrorBody>(h, "GET", w("/mercury/profile-suggestion"));
    expect(r.status).toBe(502);
    expect(r.body.error.code).toBe("MERCURY_UNAUTHORIZED");
    expect(r.body.error.message).toContain("45 days");
    expect(JSON.stringify(r.body)).not.toContain("abcdef");
  });

  it("apply refuses fields Mercury can't provide", async () => {
    const r = await call<ErrorBody>(h, "POST", w("/mercury/profile-suggestion/apply"), {
      fields: ["naicsCode"],
      renameCompany: false,
    });
    expect(r.status).toBe(400);
  });
});
