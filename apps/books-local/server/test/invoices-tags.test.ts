import { createMemorySecretStore, schema } from "@maslow/books-core";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type MercuryWorld, serveWorld } from "../../../../packages/books-core/test/support/mercury-world.ts";
import {
  answer,
  type MercuryMock,
  startMercuryMock,
} from "../../../../packages/books-core/test/support/mock-server.ts";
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

describe("POST /invoices/sync", () => {
  const TOKEN = "secret-token:TEST-abcdef123456";
  let hs: Harness;
  let mock: MercuryMock;
  const world: MercuryWorld = { txns: [], statements: {}, ignoreAccountFilter: false, ignoreDates: false };
  const ws = (path: string) => `/api/companies/${hs.workingId}${path}`;
  beforeAll(async () => {
    mock = await startMercuryMock();
    serveWorld(mock, world);
    hs = await startHarness({ secrets: createMemorySecretStore(), mercury: { baseUrl: mock.baseUrl } });
  });
  afterAll(async () => {
    await hs.close();
    await mock.close();
  });

  it("is notConnected without a token, and calls nothing", async () => {
    const r = await call(hs, "POST", ws("/invoices/sync"));
    expect(r).toEqual({ status: 200, body: { status: "notConnected" } });
    expect(mock.requests).toHaveLength(0);
  });

  it("still reaches the sync: invoiceRoutes is mounted first, so it may hold no POST /invoices/:id", async () => {
    expect(await call(hs, "POST", ws("/invoices/sync"))).toEqual({ status: 200, body: { status: "notConnected" } });
    expect((await call(hs, "POST", ws("/invoices/some-invoice-id"))).status).toBe(404);
  });

  it("returns the result shape", async () => {
    await call(hs, "PUT", ws("/mercury/token"), { token: TOKEN });
    world.ar = {
      customers: [{ id: "c-1", name: "Bright Co", email: "ap@bright.example" }],
      invoices: [
        {
          id: "i-1",
          invoiceNumber: "INV-0100",
          invoiceDate: "2026-11-22",
          dueDate: "2026-12-22",
          amount: 250,
          currencyCode: "USD",
          status: "Unpaid",
          customerId: "c-1",
          createdAt: "2026-11-22T10:00:00Z",
          updatedAt: "2026-11-22T10:00:00Z",
          lineItems: [{ name: "Work", unitPrice: 250, quantity: 1 }],
          payments: [],
        },
      ],
    };
    const r = await call(hs, "POST", ws("/invoices/sync"));
    expect(r).toEqual({
      status: 200,
      body: {
        status: "ok",
        customers: { created: 1, updated: 0 },
        invoices: { created: 1, updated: 0, adopted: 0, unchanged: 0, skipped: [] },
      },
    });
    const list = await call<InvoiceJson[]>(hs, "GET", ws("/invoices?status=open"));
    expect(list.body).toEqual([expect.objectContaining({ number: "INV-0100", amountCents: "25000" })]);
  });

  it("a refusal is unavailable with the fixed message, audited, and never holds the token", async () => {
    mock.on("GET", "/ar/customers", answer(403, { errors: { message: `bad ${TOKEN}` } }));
    const r = await call(hs, "POST", ws("/invoices/sync"));
    expect(r).toEqual({
      status: 200,
      body: {
        status: "unavailable",
        reason: "forbidden",
        message: "Mercury didn't share invoices with this token. Invoices from the Nov 21 export still work.",
      },
    });
    expect(JSON.stringify(r.body)).not.toContain("abcdef");
    const { auditLog } = schema;
    const rows = await hs.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, hs.workingId), eq(auditLog.action, "invoice.sync_unavailable")));
    expect(rows).toEqual([{ after: { reason: "forbidden" } }]);
  });

  it("the mirror is refused", async () => {
    const r = await call<ErrorBody>(hs, "POST", `/api/companies/${hs.mirrorId}/invoices/sync`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
  });
});
