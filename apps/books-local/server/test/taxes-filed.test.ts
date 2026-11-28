import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

// A harness of its own: these tests move the working books' close date and taxes-filed date.
let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;

interface CompanyJson {
  id: string;
  closeDate: string | null;
  taxesFiledThrough: string | null;
}
const working = async (): Promise<CompanyJson | undefined> =>
  (await call<CompanyJson[]>(h, "GET", "/api/companies")).body.find((c) => c.id === h.workingId);

describe("taxes filed through", () => {
  it("GET /api/companies carries taxesFiledThrough, null until the owner sets it", async () => {
    const r = await call<CompanyJson[]>(h, "GET", "/api/companies");
    expect(r.status).toBe(200);
    expect(r.body.map((c) => c.taxesFiledThrough)).toEqual([null, null]);
  });

  it("PUT sets the date and the companies JSON reflects it", async () => {
    const r = await call<{ taxesFiledThrough: string | null }>(h, "PUT", w("/taxes-filed-through"), {
      date: "2025-06-30",
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ taxesFiledThrough: "2025-06-30" });
    expect(await working()).toMatchObject({ closeDate: "2025-12-31", taxesFiledThrough: "2025-06-30" });
  });

  it("refuses the mirror with 409 READ_ONLY_COMPANY", async () => {
    const r = await call<ErrorBody>(h, "PUT", m("/taxes-filed-through"), { date: null });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
  });

  it("refuses a date after the close date with 409 TAXES_FILED_AFTER_CLOSE", async () => {
    const r = await call<ErrorBody>(h, "PUT", w("/taxes-filed-through"), { date: "2026-01-31" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("TAXES_FILED_AFTER_CLOSE");
  });

  it.each([[{ date: "2025-02-30" }], [{ date: "12/31/2025" }], [{}], [{ date: 20251231 }]])(
    "rejects a bad body %j with 400",
    async (body) => {
      const r = await call<ErrorBody>(h, "PUT", w("/taxes-filed-through"), body);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("VALIDATION_ERROR");
    },
  );

  it("reopening before it is refused with 409 TAXES_FILED; reopening to it succeeds", async () => {
    const r = await call<ErrorBody>(h, "POST", w("/close/reopen"), { date: "2025-05-31" });
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual({
      code: "TAXES_FILED",
      message:
        'Your return is filed through Jun 30, 2025, so those years stay locked. To unlock them, change "Return filed through" in Settings → Taxes first.',
    });
    const ok = await call<{ closeDate: string }>(h, "POST", w("/close/reopen"), { date: "2025-06-30" });
    expect(ok.status).toBe(200);
    expect(await working()).toMatchObject({ closeDate: "2025-06-30", taxesFiledThrough: "2025-06-30" });
  });

  it("PUT null clears it, and reopening earlier works again", async () => {
    const r = await call<{ taxesFiledThrough: string | null }>(h, "PUT", w("/taxes-filed-through"), { date: null });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ taxesFiledThrough: null });
    expect((await call(h, "POST", w("/close/reopen"), { date: "2025-03-31" })).status).toBe(200);
    expect(await working()).toMatchObject({ closeDate: "2025-03-31", taxesFiledThrough: null });
  });

  it("an unknown company is 404", async () => {
    const r = await call<ErrorBody>(h, "PUT", "/api/companies/nope/taxes-filed-through", { date: null });
    expect(r.status).toBe(404);
  });
});
