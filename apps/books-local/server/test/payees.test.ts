import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;
const SSN = "000-00-4321";

interface Payee {
  id: string;
  name: string;
  tinMasked: string | null;
  aliasKeys: string[];
}

describe("payee routes", () => {
  it("POST /payees creates with defaults; GET /payees has no tin field; PUT updates; reveal-tin returns it", async () => {
    const created = await call<Payee>(h, "POST", w("/payees"), {
      name: "Ada Contracting",
      is1099: true,
      aliasKeys: ["ADA CONTRACTING"],
    });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ name: "Ada Contracting", entityType: null, tinMasked: null });
    const id = created.body.id;
    const put = await call<Payee>(h, "PUT", w(`/payees/${id}`), {
      name: "Ada Contracting",
      is1099: true,
      tinType: "ssn",
      tin: SSN,
      aliasKeys: ["ADA CONTRACTING"],
    });
    expect(put.status).toBe(200);
    expect(put.body.tinMasked).toBe("•••-••-4321");
    const list = await call<Payee[]>(h, "GET", w("/payees"));
    expect(list.status).toBe(200);
    expect(list.body.map((p) => p.name)).toEqual(["Ada Contracting"]);
    expect(Object.keys(list.body[0] ?? {})).not.toContain("tin");
    expect(JSON.stringify(list.body)).not.toContain(SSN);
    const reveal = await call<{ tin: string }>(h, "POST", w(`/payees/${id}/reveal-tin`));
    expect(reveal).toEqual({ status: 200, body: { tin: SSN } });
    const missing = await call<ErrorBody>(h, "PUT", w("/payees/nope"), { name: "X", is1099: true, aliasKeys: [] });
    expect([missing.status, missing.body.error.code]).toEqual([404, "NOT_FOUND"]);
  });

  it("INVALID_TIN is a 400 field error on tin that never echoes the input", async () => {
    const r = await call<ErrorBody>(h, "POST", w("/payees"), {
      name: "Bad TIN",
      is1099: true,
      tinType: "ssn",
      tin: "000-00-98765",
      aliasKeys: [],
    });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
    expect(r.body.error.details).toEqual({
      issues: [{ path: "tin", message: "An SSN must be 9 digits, written NNN-NN-NNNN" }],
    });
    expect(JSON.stringify(r.body)).not.toContain("98765");
  });

  it("a failed write reaches neither the response nor the server log with the TIN", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await h.db.execute(sql`alter table payees add constraint test_refuse check (name <> 'Refused')`);
    try {
      const r = await call<ErrorBody>(h, "POST", w("/payees"), {
        name: "Refused",
        is1099: true,
        tinType: "ssn",
        tin: SSN,
        aliasKeys: [],
      });
      expect([r.status, r.body.error.code]).toEqual([500, "INTERNAL_ERROR"]);
      expect(JSON.stringify(r.body)).not.toContain("4321");
      expect(logged).toHaveBeenCalled();
      const log = logged.mock.calls.map((args) =>
        args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : String(a))),
      );
      expect(JSON.stringify(log)).not.toContain("4321");
    } finally {
      await h.db.execute(sql`alter table payees drop constraint test_refuse`);
    }
  });

  it("tax ids are never included on request (TAX_IDS_NOT_ALLOWED)", async () => {
    for (const path of ["/payees?includeTaxIds=true", "/contractors?year=2026&includeTaxIds=1"]) {
      const r = await call<ErrorBody>(h, "GET", w(path));
      expect([r.status, r.body.error.code]).toEqual([400, "TAX_IDS_NOT_ALLOWED"]);
    }
  });

  it("GET /contractors?year=2026 returns the threshold and dueDate 2027-01-31, cents as strings", async () => {
    const r = await call<{
      dueDate: string;
      thresholdCents: string;
      rows: { name: string; reportableCents: string }[];
    }>(h, "GET", w("/contractors?year=2026"));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ taxYear: 2026, dueDate: "2027-01-31", thresholdCents: "200000" });
    expect(r.body.rows.every((row) => typeof row.reportableCents === "string")).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain(SSN);
    const bad = await call<ErrorBody>(h, "GET", w("/contractors?year=26"));
    expect([bad.status, bad.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("GET /payees/candidates?year lists keys with totals as strings", async () => {
    const r = await call<{ aliasKey: string; payments: number; totalCents: string }[]>(
      h,
      "GET",
      w("/payees/candidates?year=2025"),
    );
    expect(r.status).toBe(200);
    for (const c of r.body) {
      expect(typeof c.totalCents).toBe("string");
      expect(c.aliasKey).not.toBe("ADA CONTRACTING");
    }
  });

  it("PUT is1099 false takes a payee off /contractors but keeps it in /payees; true brings it back", async () => {
    const made = await call<Payee>(h, "POST", w("/payees"), {
      name: "Bob Hauling",
      is1099: true,
      aliasKeys: ["BOB HAULING"],
    });
    const names = async () =>
      (await call<{ rows: { name: string }[] }>(h, "GET", w("/contractors?year=2026"))).body.rows.map((r) => r.name);
    expect(await names()).toContain("Bob Hauling");
    const body = { name: "Bob Hauling", is1099: false, aliasKeys: ["BOB HAULING"] };
    expect((await call(h, "PUT", w(`/payees/${made.body.id}`), body)).status).toBe(200);
    expect(await names()).not.toContain("Bob Hauling");
    const listed = (await call<(Payee & { is1099: boolean })[]>(h, "GET", w("/payees"))).body;
    expect(listed.find((p) => p.id === made.body.id)).toMatchObject({ is1099: false, aliasKeys: ["BOB HAULING"] });
    expect((await call(h, "PUT", w(`/payees/${made.body.id}`), { ...body, is1099: true })).status).toBe(200);
    expect(await names()).toContain("Bob Hauling");
  });

  it("the mirror is read-only", async () => {
    const r = await call<ErrorBody>(h, "POST", m("/payees"), { name: "X", is1099: true, aliasKeys: [] });
    expect([r.status, r.body.error.code]).toEqual([409, "READ_ONLY_COMPANY"]);
  });
});
