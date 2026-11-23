import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

interface CompanyJson {
  id: string;
  name: string;
  isDemo: boolean;
  onboardedAt: string | null;
}

let h: Harness;
/** Any call to Mercury fails the test: the demo is built offline. */
const mercuryFetch = vi.fn(async () => {
  throw new Error("the demo must never call Mercury");
});

beforeAll(async () => {
  h = await startHarness({ mercury: { fetch: mercuryFetch as unknown as typeof fetch } });
});
afterAll(async () => {
  await h.close();
});

describe("POST /api/companies/demo", () => {
  it("builds the demo once; a second call opens the same one", async () => {
    const first = await call<CompanyJson>(h, "POST", "/api/companies/demo", {});
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ name: "Riverbend Studio (Demo)", isDemo: true });
    expect(first.body.onboardedAt).not.toBeNull();
    const second = await call<CompanyJson>(h, "POST", "/api/companies/demo", {});
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    const accounts = await call<unknown[]>(h, "GET", `/api/companies/${first.body.id}/source-accounts`);
    expect(accounts.body).toHaveLength(2);
    expect(mercuryFetch).not.toHaveBeenCalled();
  }, 120_000);

  it("reset builds a fresh demo and leaves the other businesses alone", async () => {
    const before = await call<CompanyJson[]>(h, "GET", "/api/companies");
    const old = before.body.find((c) => c.isDemo);
    const working = await call(h, "GET", `/api/companies/${h.workingId}/transactions?limit=500`);
    const reset = await call<CompanyJson>(h, "POST", "/api/companies/demo", { reset: true });
    expect(reset.status).toBe(201);
    expect(reset.body.id).not.toBe(old?.id);
    const after = await call<CompanyJson[]>(h, "GET", "/api/companies");
    expect(after.body.filter((c) => c.isDemo).map((c) => c.id)).toEqual([reset.body.id]);
    expect(after.body.filter((c) => !c.isDemo)).toEqual(before.body.filter((c) => !c.isDemo));
    expect(await call(h, "GET", `/api/companies/${h.workingId}/transactions?limit=500`)).toEqual(working);
  }, 120_000);

  it("refuses an unknown field", async () => {
    const r = await call<ErrorBody>(h, "POST", "/api/companies/demo", { reset: true, everything: true });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });
});
