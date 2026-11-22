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

interface InvoiceJson {
  number: string;
  customerId: string;
  customerName: string;
  status: string;
  amountCents: string;
  balanceCents: string;
  paidCents: string;
}

describe("GET /invoices", () => {
  it("lists invoices with string cents, on both companies", async () => {
    for (const path of [w("/invoices"), m("/invoices")]) {
      const r = await call<InvoiceJson[]>(h, "GET", path);
      expect(r.status).toBe(200);
      expect(r.body).toEqual([
        expect.objectContaining({
          number: "INV-0001",
          customerName: "Example Customer LLC",
          issueDate: "2025-06-01",
          dueDate: "2025-06-30",
          status: "paid",
          amountCents: "50000",
          balanceCents: "0",
          paidCents: "50000",
        }),
      ]);
    }
  });

  it("filters by status and customer", async () => {
    const all = await call<InvoiceJson[]>(h, "GET", w("/invoices"));
    const customerId = all.body[0]?.customerId ?? "";
    expect((await call<InvoiceJson[]>(h, "GET", w("/invoices?status=paid"))).body).toHaveLength(1);
    expect((await call<InvoiceJson[]>(h, "GET", w("/invoices?status=open"))).body).toEqual([]);
    expect((await call<InvoiceJson[]>(h, "GET", w(`/invoices?customerId=${customerId}`))).body).toHaveLength(1);
    expect((await call<InvoiceJson[]>(h, "GET", w("/invoices?customerId=nobody"))).body).toEqual([]);
  });

  it("rejects bad query params with 400", async () => {
    for (const qs of ["status=", "customerId=", "status=a&status=b"]) {
      const r = await call<ErrorBody>(h, "GET", w(`/invoices?${qs}`));
      expect(r.status, qs).toBe(400);
      expect(r.body.error.code).toBe("VALIDATION_ERROR");
    }
  });
});

describe("GET /tags", () => {
  it("lists tag groups with their tags", async () => {
    const r = await call<{ groups: { name: string; tags: unknown[] }[] }>(h, "GET", w("/tags"));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ groups: [{ id: expect.any(String), name: "Department", tags: [] }] });
  });

  it("unknown company is 404", async () => {
    expect((await call(h, "GET", "/api/companies/nope/tags")).status).toBe(404);
    expect((await call(h, "GET", "/api/companies/nope/invoices")).status).toBe(404);
  });
});
