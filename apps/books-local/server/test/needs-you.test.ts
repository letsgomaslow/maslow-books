import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

interface NeedsYouJson {
  items: { kind: string }[];
  count: number;
  syncedAt: string | null;
}

describe("GET /needs-you", () => {
  it("answers the working company's ordered list and its count", async () => {
    const res = await call<NeedsYouJson>(h, "GET", `/api/companies/${h.workingId}/needs-you`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.count).toBe(res.body.items.length);
    expect(res.body.syncedAt).toBeNull();
  });

  it("the read-only mirror needs nothing", async () => {
    const res = await call<NeedsYouJson>(h, "GET", `/api/companies/${h.mirrorId}/needs-you`);
    expect(res).toEqual({ status: 200, body: { items: [], count: 0, syncedAt: null } });
  });
});
