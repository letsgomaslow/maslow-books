import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog } from "../src/db/schema.ts";
import {
  applyMercuryProfile,
  createCompany,
  createMemorySecretStore,
  createMercuryClient,
  EMPTY_BUSINESS_PROFILE,
  getBusinessProfile,
  getMercuryConnection,
  listCompanies,
  mercuryProfileSuggestion,
  type SecretStore,
  saveMercuryToken,
  testMercuryConnection,
  UNAUTHORIZED_MESSAGE,
  updateBusinessProfile,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { answer, type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

const TOKEN = "secret-token:TEST-abcdef123456";
const ORG = {
  organization: {
    id: "org-fictional",
    legalBusinessName: "Fictional Studio LLC",
    dbas: [
      { dbaName: "Old Name", dbaIsDefault: false },
      { dbaName: "Fictional", dbaIsDefault: true },
    ],
    ein: "00-0001234",
  },
};
const ACCOUNTS = {
  accounts: [
    { id: "acc-old", type: "mercury", status: "archived", kind: "checking", name: "Old", accountNumber: "11110000" },
    { id: "acc-chk", type: "mercury", status: "active", kind: "checking", name: "Checking", accountNumber: "22224321" },
  ],
};
const CA = {
  address1: "1 Example Way",
  address2: "Suite 5",
  city: "Exampleton",
  region: "CA",
  postalCode: "94105",
  country: "US",
};
const statements = (address: unknown) => ({
  statements: [{ id: "st-1", endDate: "2026-10-31", companyLegalAddress: address }],
});

let db: BooksDb;
let secrets: SecretStore;
let mock: MercuryMock;
let companyId: string;

beforeAll(async () => {
  db = await newTestDb();
  secrets = createMemorySecretStore();
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.reset();
  mock.on("GET", "/organization", ORG);
  mock.on("GET", "/accounts", ACCOUNTS);
  mock.on("GET", "/account/acc-chk/statements", statements(CA));
  ({ id: companyId } = await createCompany(db, { name: "My Business", booksStartDate: "2026-01-01" }));
});

const client = () => createMercuryClient({ baseUrl: mock.baseUrl, token: TOKEN, baseDelayMs: 1, maxRetries: 0 });

describe("test connection", () => {
  it("stores the org name and id, and marks the connection connected", async () => {
    await saveMercuryToken(db, secrets, companyId, TOKEN, "test");
    expect(await testMercuryConnection(db, secrets, companyId, client())).toBe("connected");
    const c = await getMercuryConnection(db, companyId);
    expect(c).toMatchObject({ status: "connected", org: { id: "org-fictional", name: "Fictional Studio LLC" } });
    expect(c.statusMessage).toBeNull();
  });

  it("401 gives the 45-day message", async () => {
    await saveMercuryToken(db, secrets, companyId, TOKEN, "test");
    mock.on("GET", "/organization", answer(401));
    expect(await testMercuryConnection(db, secrets, companyId, client())).toBe("unauthorized");
    const c = await getMercuryConnection(db, companyId);
    expect(c.statusMessage).toBe(UNAUTHORIZED_MESSAGE);
    expect(UNAUTHORIZED_MESSAGE).toBe(
      "Mercury rejected this token. It may have been deleted after 45 days unused; create a new Read Only token.",
    );
  });

  it("403 gives the admin message", async () => {
    await saveMercuryToken(db, secrets, companyId, TOKEN, "test");
    mock.on("GET", "/organization", answer(403));
    expect(await testMercuryConnection(db, secrets, companyId, client())).toBe("forbidden");
    expect((await getMercuryConnection(db, companyId)).statusMessage).toBe(
      "This token can't read the accounts. Ask a Mercury admin for access.",
    );
  });

  it("a token replaced while Mercury answers keeps its own status: the answer was about the old one", async () => {
    await saveMercuryToken(db, secrets, companyId, TOKEN, "test");
    mock.on("GET", "/organization", answer(401));
    const old = client();
    const slow = {
      ...old,
      get: async <T>(path: string, query?: Parameters<typeof old.get>[1]): Promise<T> => {
        await saveMercuryToken(db, secrets, companyId, "secret-token:TEST-second1234", "test");
        return old.get<T>(path, query);
      },
    };
    expect(await testMercuryConnection(db, secrets, companyId, slow)).toBe("unauthorized");
    expect(await getMercuryConnection(db, companyId)).toMatchObject({ status: "untested", tokenLast4: "1234" });
  });

  it("without a token it is NOT_CONNECTED and Mercury is never called", async () => {
    const err = await testMercuryConnection(db, secrets, companyId, client()).catch((e: unknown) => e);
    expect((err as { code: string }).code).toBe("NOT_CONNECTED");
    expect(mock.requests).toHaveLength(0);
  });
});

describe("profile suggestion", () => {
  it("uses only documented fields: legal name, default DBA, EIN and the statement address", async () => {
    const s = await mercuryProfileSuggestion(client(), { ...EMPTY_BUSINESS_PROFILE, registeredStates: [] });
    expect(s.companyName).toBe("Fictional Studio LLC");
    expect(s.fields).toEqual([
      { field: "legalName", current: null, mercury: "Fictional Studio LLC", masked: false },
      { field: "tradeName", current: null, mercury: "Fictional", masked: false },
      { field: "ein", current: null, mercury: "00-0001234", masked: true },
      { field: "addressStreet", current: null, mercury: "1 Example Way, Suite 5", masked: false },
      { field: "addressCity", current: null, mercury: "Exampleton", masked: false },
      { field: "addressState", current: null, mercury: "CA", masked: false },
      { field: "addressZip", current: null, mercury: "94105", masked: false },
    ]);
    expect(mock.requests.every((r) => r.method === "GET")).toBe(true);
    const statement = mock.requests.find((r) => r.path === "/account/acc-chk/statements");
    expect(statement?.query.get("limit")).toBe("1");
  });

  it("a non-US address gives no address fields", async () => {
    mock.on("GET", "/account/acc-chk/statements", statements({ ...CA, region: "ON", country: "CA" }));
    const s = await mercuryProfileSuggestion(client(), { ...EMPTY_BUSINESS_PROFILE, registeredStates: [] });
    expect(s.fields.map((f) => f.field)).toEqual(["legalName", "tradeName", "ein"]);
  });

  it("a ZIP in the wrong format and a region that is not a state are left out; an empty EIN too", async () => {
    mock.on("GET", "/organization", { organization: { ...ORG.organization, ein: "" } });
    mock.on("GET", "/account/acc-chk/statements", statements({ ...CA, region: "Calif.", postalCode: "9410" }));
    const s = await mercuryProfileSuggestion(client(), { ...EMPTY_BUSINESS_PROFILE, registeredStates: [] });
    expect(s.fields.map((f) => f.field)).toEqual(["legalName", "tradeName", "addressStreet", "addressCity"]);
  });

  it("fields already equal to Mercury's are not suggested; different ones show the current value", async () => {
    const current = {
      ...EMPTY_BUSINESS_PROFILE,
      registeredStates: [],
      legalName: "Fictional Studio LLC",
      tradeName: "FS",
    };
    const s = await mercuryProfileSuggestion(client(), current);
    expect(s.fields.find((f) => f.field === "legalName")).toBeUndefined();
    expect(s.fields.find((f) => f.field === "tradeName")).toMatchObject({ current: "FS", mercury: "Fictional" });
  });
});

describe("apply", () => {
  it("saves only the checked fields, renames when asked, and the audit masks the EIN", async () => {
    await updateBusinessProfile(db, companyId, { addressCity: "Keep City" }, "test");
    const s = await mercuryProfileSuggestion(client(), await getBusinessProfile(db, companyId));
    const result = await applyMercuryProfile(
      db,
      companyId,
      s,
      { fields: ["legalName", "ein", "addressZip"], renameCompany: true, ein: "00-0001234" },
      "test",
    );
    expect(result).toEqual({ applied: ["legalName", "ein", "addressZip"], companyName: "Fictional Studio LLC" });
    const p = await getBusinessProfile(db, companyId);
    expect(p).toMatchObject({ legalName: "Fictional Studio LLC", ein: "00-0001234", addressZip: "94105" });
    expect(p).toMatchObject({ tradeName: null, addressStreet: null, addressCity: "Keep City" });
    expect((await listCompanies(db)).find((c) => c.id === companyId)?.name).toBe("Fictional Studio LLC");
    const rows = await db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, "company.update_business_profile")));
    expect(JSON.stringify(rows)).toContain("••-•••1234");
    expect(JSON.stringify(rows)).not.toContain("00-0001234");
  });

  it("without the rename flag the name stays", async () => {
    const s = await mercuryProfileSuggestion(client(), await getBusinessProfile(db, companyId));
    await applyMercuryProfile(db, companyId, s, { fields: ["tradeName"], renameCompany: false }, "test");
    expect((await listCompanies(db)).find((c) => c.id === companyId)?.name).toBe("My Business");
    expect((await getBusinessProfile(db, companyId)).tradeName).toBe("Fictional");
  });
});
