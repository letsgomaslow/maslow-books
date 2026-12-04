import { schema } from "@maslow/books-core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

interface CompanyJson {
  id: string;
  name: string;
  kind: string;
  isDemo: boolean;
  onboardedAt: string | null;
  booksStartDate: string;
}

describe("companies", () => {
  it("POST /api/companies creates a business with the starter chart (201)", async () => {
    const r = await call<CompanyJson>(h, "POST", "/api/companies", {
      name: "  Fictional Studio  ",
      booksStartDate: "2026-01-01",
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      name: "Fictional Studio",
      kind: "working",
      isDemo: false,
      onboardedAt: null,
      booksStartDate: "2026-01-01",
    });
    const list = await call<CompanyJson[]>(h, "GET", "/api/companies");
    expect(list.body.map((c) => c.name)).toContain("Fictional Studio");
    const ledgers = await call<{ sortCode: string; children: unknown[] }[]>(
      h,
      "GET",
      `/api/companies/${r.body.id}/ledgers`,
    );
    expect(ledgers.body.map((l) => l.sortCode)).toContain("80100");
  });

  it.each([
    [{ name: "", booksStartDate: "2026-01-01" }],
    [{ name: "   ", booksStartDate: "2026-01-01" }],
    [{ name: "x".repeat(121), booksStartDate: "2026-01-01" }],
    [{ name: "Acme", booksStartDate: "2026-02-30" }],
    [{ name: "Acme" }],
  ])("POST /api/companies refuses %j with 400", async (body) => {
    const r = await call<ErrorBody>(h, "POST", "/api/companies", body);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("PUT /:id/name renames a business; the mirror is refused", async () => {
    const created = await call<CompanyJson>(h, "POST", "/api/companies", {
      name: "Rename me",
      booksStartDate: "2026-01-01",
    });
    const r = await call<CompanyJson>(h, "PUT", `/api/companies/${created.body.id}/name`, { name: "Renamed LLC" });
    expect(r.status).toBe(200);
    expect(r.body.name).toBe("Renamed LLC");
    const mirror = await call<ErrorBody>(h, "PUT", `/api/companies/${h.mirrorId}/name`, { name: "x" });
    expect(mirror.status).toBe(409);
    expect(mirror.body.error.code).toBe("READ_ONLY_COMPANY");
    const blank = await call<ErrorBody>(h, "PUT", `/api/companies/${created.body.id}/name`, { name: " " });
    expect(blank.status).toBe(400);
    const unknown = await call<ErrorBody>(h, "PUT", "/api/companies/nope/name", { name: "x" });
    expect(unknown.status).toBe(404);
  });

  it("POST /:id/onboarding/complete sets onboardedAt (204)", async () => {
    const created = await call<CompanyJson>(h, "POST", "/api/companies", {
      name: "Onboard me",
      booksStartDate: "2026-01-01",
    });
    const r = await call(h, "POST", `/api/companies/${created.body.id}/onboarding/complete`);
    expect(r.status).toBe(204);
    const list = await call<CompanyJson[]>(h, "GET", "/api/companies");
    const row = list.body.find((c) => c.id === created.body.id);
    expect(row?.onboardedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("POST /:id/onboarding/complete for an unknown business is 404, and the mirror is refused", async () => {
    const onboarded = async () => {
      const { body } = await call<CompanyJson[]>(h, "GET", "/api/companies");
      return body.map((c) => [c.id, c.onboardedAt]);
    };
    await h.db.update(schema.companies).set({ onboardedAt: null }).where(eq(schema.companies.id, h.mirrorId));
    const before = await onboarded();
    const unknown = await call<ErrorBody>(h, "POST", "/api/companies/nope/onboarding/complete");
    expect(unknown).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    const mirror = await call<ErrorBody>(h, "POST", `/api/companies/${h.mirrorId}/onboarding/complete`);
    expect(mirror).toMatchObject({ status: 409, body: { error: { code: "READ_ONLY_COMPANY" } } });
    expect(await onboarded()).toEqual(before);
  });
});
