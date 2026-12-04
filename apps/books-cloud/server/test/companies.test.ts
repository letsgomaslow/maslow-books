import {
  approveCreator,
  type CompanySummary,
  importMercuryExport,
  inviteMember,
  listCompanies,
  listMembers,
  type Role,
  revokeMember,
} from "@maslow/books-core";
import { FIXTURE, transactionEntryId } from "@maslow/books-local/server/test/helpers.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  auditOf,
  business,
  captureConsole,
  type ErrorBody,
  emailOf,
  type Hosted,
  joins,
  ledgerIdOf,
  memberIdOf,
  person,
  startHosted,
} from "./helpers.ts";

type Listed = CompanySummary & { role: Role };

let h: Hosted;
beforeEach(async () => {
  h = await startHosted([person("olive"), person("pat"), person("stranger")]);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await h.close();
});

const list = async (as: string) => {
  const r = await h.call<Listed[]>("GET", "/api/companies", { as });
  expect(r.status).toBe(200);
  return r.body.map((c) => `${c.name}: ${c.role}`);
};
const invite = (companyId: string, email: string, role: Role = "viewer") =>
  inviteMember(h.db, companyId, { email, role }, "olive#owner");

const NEW = { name: "Pat's Shop", booksStartDate: "2026-01-01" };
const create = (as: string, body: unknown = NEW) => h.call<Listed & ErrorBody>("POST", "/api/companies", { as, body });

describe("GET /api/companies", () => {
  it("lists only the caller's businesses, each with their role", async () => {
    const a = await business(h.db, "A", "olive");
    await business(h.db, "B", "pat");
    await joins(h.db, a, "pat", "accountant");
    expect(await list("olive")).toEqual(["A: owner"]);
    expect(await list("pat")).toEqual(["A: accountant", "B: owner"]);
    expect(await list("stranger")).toEqual([]);
  });

  it("never lists the mirror, a demo, or a business the person was removed from", async () => {
    const a = await business(h.db, "A", "olive");
    await business(h.db, "Mirror", "pat", { kind: "mirror" });
    await business(h.db, "Demo", "pat", { isDemo: true });
    await revokeMember(h.db, a, await joins(h.db, a, "pat", "viewer"), "olive#owner");
    expect(await list("pat")).toEqual([]);
  });

  it("asks for a profile only while an invite is waiting", async () => {
    const a = await business(h.db, "A", "olive");
    await list("pat");
    expect(h.profile).not.toHaveBeenCalled();
    await invite(a, "someone.else@example.com");
    expect(await list("pat")).toEqual([]);
    expect(h.profile.mock.calls).toEqual([["pat"]]);
  });

  it("binds the caller's waiting invites first, so someone in A who is invited to B sees both", async () => {
    const a = await business(h.db, "A", "olive");
    await joins(h.db, a, "pat", "bookkeeper");
    const b = await business(h.db, "B", "olive");
    await invite(b, "Pat@Example.com", "accountant");
    expect(await list("pat")).toEqual(["A: bookkeeper", "B: accountant"]);
    expect(h.profile).toHaveBeenCalledTimes(1);
    await list("pat");
    expect(h.profile).toHaveBeenCalledTimes(1);
    expect((await auditOf(h.db, b, "member.join")).at(-1)).toMatchObject({ actor: "pat", actorRole: "accountant" });
  });

  it("matches invites on the verified addresses alone, never on one in the request", async () => {
    const b = await business(h.db, "B", "olive");
    await invite(b, emailOf("pat"));
    h.people.set(...person("pat", "pat@other.example"));
    const path = `/api/companies?email=${emailOf("pat")}&verifiedEmails=${emailOf("pat")}`;
    const headers = { "x-email": emailOf("pat"), from: emailOf("pat") };
    expect((await h.call("GET", path, { as: "pat", headers })).body).toEqual([]);
  });

  it("still lists A when the profile can't be read, and logs it without the message", async () => {
    const a = await business(h.db, "A", "olive");
    await joins(h.db, a, "pat", "viewer");
    await invite(await business(h.db, "B", "olive"), emailOf("pat"));
    const printed = captureConsole();
    h.profile.mockRejectedValueOnce(new Error("secret-token for pat@example.com"));
    expect(await list("pat")).toEqual(["A: viewer"]);
    expect(printed()).toContain("/companies");
    expect(printed()).not.toMatch(/secret-token|pat@example/);
    expect(await list("pat")).toEqual(["A: viewer", "B: viewer"]);
  });

  it("lists what did bind when binding fails in another business", async () => {
    const [b, c] = [await business(h.db, "B", "olive"), await business(h.db, "C", "olive")];
    await invite(b, emailOf("pat"));
    await invite(c, emailOf("pat"));
    await h.db.execute(`create function refuse() returns trigger language plpgsql as
      $$ begin if new.company_id = '${b}' then raise exception 'no %', new.email; end if; return new; end $$`);
    await h.db.execute("create trigger refuse before update on company_members for each row execute function refuse()");
    const printed = captureConsole();
    expect(await list("pat")).toEqual(["C: viewer"]);
    expect(printed()).toContain("P0001");
    expect(printed()).not.toContain(emailOf("pat"));
  });
});

describe("POST /api/companies", () => {
  it("is 403 for someone who isn't approved, and creates nothing", async () => {
    await approveCreator(h.db, emailOf("olive"));
    // A business they were invited to gives them no right to create one.
    await joins(h.db, await business(h.db, "A", "olive"), "pat", "owner");
    for (const body of [NEW, { ...NEW, email: emailOf("olive"), owner: { userId: "olive" } }, {}]) {
      const r = await create("pat", body);
      expect([r.status, r.body.error.code]).toEqual([403, "NOT_APPROVED"]);
    }
    expect((await listCompanies(h.db)).map((c) => c.name)).toEqual(["A"]);
  });

  it("creates the business and its owner together, in the caller's name", async () => {
    h.people.set(...person("pat", "pat@first.example", "Pat@Approved.example"));
    await approveCreator(h.db, "pat@approved.example");
    const r = await create("pat", { ...NEW, kind: "mirror", isDemo: true, owner: { userId: "olive" } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ...NEW, kind: "working", isDemo: false, onboardedAt: null, role: "owner" });
    expect(await list("pat")).toEqual(["Pat's Shop: owner"]);
    expect(await listMembers(h.db, r.body.id)).toMatchObject([
      { userId: "pat", email: "pat@approved.example", displayName: "Name of pat", role: "owner", status: "active" },
    ]);
    const [made] = await auditOf(h.db, r.body.id, "company.create");
    expect(made).toMatchObject({ actor: "pat", actorRole: "owner" });
    expect(await ledgerIdOf(h.db, r.body.id, "19000")).toBeTruthy(); // the starter chart
  });

  it("needs a name and a start date", async () => {
    await approveCreator(h.db, emailOf("pat"));
    expect((await create("pat", { name: " " })).status).toBe(400);
    expect(await listCompanies(h.db)).toEqual([]);
  });

  it("creates nothing when the profile can't be read", async () => {
    await approveCreator(h.db, emailOf("pat"));
    captureConsole();
    h.profile.mockRejectedValueOnce(new Error("unreachable"));
    expect((await create("pat")).status).toBe(500);
    expect(await listCompanies(h.db)).toEqual([]);
  });
});

describe("a business's own routes", () => {
  const name = (companyId: string) => `/api/companies/${companyId}/name`;

  it("answer one 404 for an unknown business, a stranger, someone invited or removed, a mirror and a demo", async () => {
    const a = await business(h.db, "A", "olive");
    const mirror = await business(h.db, "Mirror", "pat", { kind: "mirror" });
    const demo = await business(h.db, "Demo", "pat", { isDemo: true });
    const read = (id: string, as: string) => h.call("GET", `/api/companies/${id}/ledgers`, { as });
    const unknown = await read("no-such-business", "pat");
    expect(unknown).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });

    expect(await read(a, "stranger")).toEqual(unknown);
    for (const id of [mirror, demo, "demo"]) expect(await read(id, "pat"), id).toEqual(unknown);

    await invite(a, emailOf("pat"), "owner");
    expect(await read(a, "pat")).toEqual(unknown);
    await list("pat");
    expect((await read(a, "pat")).status).toBe(200);
    await revokeMember(h.db, a, await memberIdOf(h.db, a, "pat"), "olive#owner");
    expect(await read(a, "pat")).toEqual(unknown);
    expect(await h.call("PUT", name(a), { as: "pat", body: { name: "Mine" } })).toEqual(unknown);
  });

  it("record who did it and the role they had", async () => {
    const a = await business(h.db, "A", "olive");
    await joins(h.db, a, "pat", "accountant");
    expect((await h.call("PUT", name(a), { as: "olive", body: { name: "A & Co" } })).status).toBe(200);
    expect((await h.call("PUT", name(a), { as: "pat", body: { name: "Pat's" } })).status).toBe(403);
    expect(await auditOf(h.db, a, "company.rename")).toMatchObject([{ actor: "olive", actorRole: "owner" }]);
  });

  it("record an accountant's categorization as theirs", async () => {
    const a = await business(h.db, "A", "olive");
    await importMercuryExport(h.db, { exportDir: FIXTURE, companyId: a, mode: "working", actor: "test" });
    await joins(h.db, a, "pat", "accountant");
    const entryId = await transactionEntryId(h.db, a, "E6");
    const body = { entryIds: [entryId], ledgerId: await ledgerIdOf(h.db, a, "55500"), makeRule: false };
    expect((await h.call("POST", `/api/companies/${a}/entries/categorize`, { as: "pat", body })).status).toBe(200);
    const by = (await auditOf(h.db, a, "entry.recategorize")).filter((r) => r.actor === "pat");
    expect(by).toMatchObject([{ entityId: entryId, actorRole: "accountant" }]);
  });
});
