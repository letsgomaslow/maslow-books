import { createMemorySecretStore, postEntry, schema } from "@maslow/books-core";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type MercuryWorld, serveWorld } from "../../../../packages/books-core/test/support/mercury-world.ts";
import {
  answer,
  type MercuryMock,
  startMercuryMock,
} from "../../../../packages/books-core/test/support/mock-server.ts";
import { call, type ErrorBody, type Harness, startHarness, transactionEntryId } from "./helpers.ts";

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
        message: "Mercury didn't share invoices with this token. Invoices added Nov 21 still work.",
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

describe("invoice matching routes", () => {
  let hm: Harness;
  const wm = (path: string) => `/api/companies/${hm.workingId}${path}`;
  const { bankTransactions, customers, invoiceLines, invoices, journalLines, ledgers, paymentApplications } = schema;
  let checking: { id: string; ledgerId: string };
  let sales: string;

  beforeAll(async () => {
    hm = await startHarness();
    const { sourceAccounts } = schema;
    const [a] = await hm.db
      .select({ id: sourceAccounts.id, ledgerId: sourceAccounts.ledgerId })
      .from(sourceAccounts)
      .where(and(eq(sourceAccounts.companyId, hm.workingId), eq(sourceAccounts.name, "Mercury Checking")));
    if (!a?.ledgerId) throw new Error("fixture changed: no Mercury Checking");
    checking = { id: a.id, ledgerId: a.ledgerId };
    const [l] = await hm.db
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, hm.workingId), eq(ledgers.sortCode, "41000")));
    if (!l) throw new Error("fixture changed: no 41000");
    sales = l.id;
  });
  afterAll(async () => {
    await hm.close();
  });

  /** An open invoice issued 2026-02-01, due 2026-03-01, with one line on 41000. */
  async function addInvoice(number: string, cents: bigint): Promise<string> {
    const customerId = crypto.randomUUID();
    await hm.db.insert(customers).values({ id: customerId, companyId: hm.workingId, name: "Bright Co" });
    const id = crypto.randomUUID();
    await hm.db.insert(invoices).values({
      id,
      companyId: hm.workingId,
      referenceNumber: number,
      customerId,
      effectiveDate: "2026-02-01",
      dueDate: "2026-03-01",
      status: "open",
      grossCents: cents,
      remainingCents: cents,
    });
    await hm.db.insert(invoiceLines).values({
      companyId: hm.workingId,
      invoiceId: id,
      sortOrder: 0,
      description: "Design",
      ledgerId: sales,
      amountCents: cents,
    });
    return id;
  }

  /** A bank-feed deposit on Checking, booked to 41000. */
  async function addDeposit(date: string, cents: bigint): Promise<{ bankTransactionId: string; entryId: string }> {
    const bankTransactionId = crypto.randomUUID();
    await hm.db.insert(bankTransactions).values({
      id: bankTransactionId,
      companyId: hm.workingId,
      sourceAccountId: checking.id,
      amountCents: cents,
      postedAt: new Date(`${date}T12:00:00Z`),
      description: "Bright Co",
      counterparty: "Bright Co",
    });
    const lines = [
      { ledgerId: checking.ledgerId, amountCents: cents, bankTransactionId },
      { ledgerId: sales, amountCents: -cents },
    ];
    const input = { date, description: "Bright Co", creationSource: "transaction", lines };
    const { id: entryId } = await postEntry(hm.db, hm.workingId, input, "test");
    return { bankTransactionId, entryId };
  }

  interface DetailJson {
    invoice: { number: string; status: string; balanceCents: string; mercuryStatus: string | null };
    payments: { applicationId: string; method: string; amountCents: string; unmatchable: { reason: string } | null }[];
  }
  const firstInvoiceId = async () => {
    const r = await call<{ id: string; number: string }[]>(hm, "GET", wm("/invoices"));
    const inv = r.body.find((i) => i.number === "INV-0001");
    if (!inv) throw new Error("fixture changed: no INV-0001");
    return inv.id;
  };

  it("GET /invoices?open=true lists only invoices open for a payment, with Mercury's status", async () => {
    const id = await addInvoice("INV-0101", 40000n);
    const r = await call<{ id: string; mercuryStatus: string | null }[]>(hm, "GET", wm("/invoices?open=true"));
    expect(r.status).toBe(200);
    expect(r.body.map((i) => i.id)).toEqual([id]);
    expect(r.body[0]?.mercuryStatus).toBeNull();
    expect((await call<ErrorBody>(hm, "GET", wm("/invoices?open=yes"))).status).toBe(400);
  });

  it("GET /invoices/:id is the detail; an imported closed-period payment is unmatchable (closedPeriod)", async () => {
    const r = await call<DetailJson>(hm, "GET", wm(`/invoices/${await firstInvoiceId()}`));
    expect(r.status).toBe(200);
    expect(r.body.invoice).toEqual(expect.objectContaining({ number: "INV-0001", status: "paid" }));
    expect(r.body.payments).toEqual([
      expect.objectContaining({ method: "import", amountCents: "50000", unmatchable: { reason: "closedPeriod" } }),
    ]);
    expect((await call<ErrorBody>(hm, "GET", wm("/invoices/nope"))).status).toBe(404);
  });

  it("DELETE of a closed-period payment is 409 CLOSED_PERIOD", async () => {
    const id = await firstInvoiceId();
    const detail = await call<DetailJson>(hm, "GET", wm(`/invoices/${id}`));
    const appId = detail.body.payments[0]?.applicationId ?? "";
    const r = await call<ErrorBody>(hm, "DELETE", wm(`/invoices/${id}/payments/${appId}`));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("CLOSED_PERIOD");
  });

  it("a closed deposit is 409 CLOSED_PERIOD", async () => {
    const id = await addInvoice("INV-0102", 50000n);
    // INV-0001's 2025 deposit (closed through 2025-12-31).
    const [old] = await hm.db
      .select({ bankTransactionId: journalLines.bankTransactionId })
      .from(paymentApplications)
      .innerJoin(journalLines, eq(journalLines.id, paymentApplications.journalLineId))
      .where(eq(paymentApplications.invoiceId, await firstInvoiceId()));
    const r = await call<ErrorBody>(hm, "POST", wm(`/invoices/${id}/payments`), {
      bankTransactionId: old?.bankTransactionId,
    });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("CLOSED_PERIOD");
  });

  it("GET suggestions lists the deposit with its reasons; unmatched-deposits isn't taken for an invoice id", async () => {
    const id = await addInvoice("INV-0103", 120000n);
    const { bankTransactionId } = await addDeposit("2026-02-20", 120000n);
    type Candidate = { bankTransactionId: string; reasons: string[]; amountCents: string };
    const s = await call<Candidate[]>(hm, "GET", wm(`/invoices/${id}/suggestions`));
    expect(s.status).toBe(200);
    expect(s.body[0]).toEqual(
      expect.objectContaining({
        bankTransactionId,
        amountCents: "120000",
        reasons: expect.arrayContaining(["amountEqualsRemaining"]),
      }),
    );
    type Unmatched = { bankTransactionId: string; bestInvoice: { invoiceId: string } | null };
    const u = await call<Unmatched[]>(hm, "GET", wm("/invoices/unmatched-deposits?from=2026-02-01&to=2026-02-28"));
    expect(u.status).toBe(200);
    expect(u.body.find((d) => d.bankTransactionId === bankTransactionId)?.bestInvoice?.invoiceId).toBe(id);
    expect((await call<ErrorBody>(hm, "GET", wm("/invoices/unmatched-deposits?from=2026-13-01"))).status).toBe(400);
  });

  it("POST payments then GET detail shows the payment; the entry links the invoice and can't be recategorized", async () => {
    const id = await addInvoice("INV-0104", 75000n);
    const { bankTransactionId, entryId } = await addDeposit("2026-02-21", 75000n);
    const r = await call<{ applicationId: string }>(hm, "POST", wm(`/invoices/${id}/payments`), { bankTransactionId });
    expect(r.status).toBe(200);
    expect(r.body.applicationId).toEqual(expect.any(String));
    const d = await call<DetailJson>(hm, "GET", wm(`/invoices/${id}`));
    expect(d.body.invoice).toEqual(expect.objectContaining({ status: "paid", balanceCents: "0" }));
    expect(d.body.payments).toEqual([
      expect.objectContaining({ applicationId: r.body.applicationId, method: "user", unmatchable: null }),
    ]);
    const e = await call<{ invoicePayments: unknown }>(hm, "GET", wm(`/entries/${entryId}`));
    expect(e.body.invoicePayments).toEqual([{ invoiceId: id, number: "INV-0104" }]);
    const re = await call<ErrorBody>(hm, "PUT", wm(`/entries/${entryId}/categorization`), {
      splits: [{ ledgerId: sales, amountCents: "-75000" }],
    });
    expect(re.status).toBe(409);
    expect(re.body.error.code).toBe("MATCHED_TO_INVOICE");
    const again = await call<ErrorBody>(hm, "POST", wm(`/invoices/${id}/payments`), { bankTransactionId });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("INVOICE_NOT_OPEN");
  });

  it("a ledger picked from another business is 422 UNKNOWN_LEDGER, even when no line needs one", async () => {
    const id = await addInvoice("INV-0109", 30000n);
    const { bankTransactionId } = await addDeposit("2026-02-24", 30000n);
    const [theirs] = await hm.db.select({ id: ledgers.id }).from(ledgers).where(eq(ledgers.companyId, hm.mirrorId));
    const body = { bankTransactionId, ledgerForUnmapped: theirs?.id };
    const r = await call<ErrorBody>(hm, "POST", wm(`/invoices/${id}/payments`), body);
    expect([r.status, r.body.error.code]).toEqual([422, "UNKNOWN_LEDGER"]);
    expect((await call<DetailJson>(hm, "GET", wm(`/invoices/${id}`))).body.payments).toEqual([]);
  });

  it("GET match-preview lists exactly the lines the match then books", async () => {
    const id = await addInvoice("INV-0110", 90000n);
    await hm.db.update(invoices).set({ grossCents: 120000n, remainingCents: 120000n }).where(eq(invoices.id, id));
    await hm.db.insert(invoiceLines).values({
      companyId: hm.workingId,
      invoiceId: id,
      sortOrder: 1,
      description: "Sales tax",
      ledgerId: null,
      amountCents: 30000n,
    });
    const { bankTransactionId, entryId } = await addDeposit("2026-02-25", 50000n);
    type Preview = {
      lines: { description: string | null; ledgerId: string | null; amountCents: string }[];
      needsLedger: boolean;
      depositCents: string;
      remainingCents: string;
    };
    const p = await call<Preview>(
      hm,
      "GET",
      wm(`/invoices/${id}/match-preview?bankTransactionId=${bankTransactionId}`),
    );
    expect(p.status).toBe(200);
    expect(p.body).toEqual({
      lines: [
        { description: "Design", ledgerId: sales, ledgerName: "Sales Revenue", amountCents: "37500" },
        { description: "Sales tax", ledgerId: null, ledgerName: null, amountCents: "12500" },
      ],
      needsLedger: true,
      depositCents: "50000",
      remainingCents: "120000",
    });
    const r = await call(hm, "POST", wm(`/invoices/${id}/payments`), { bankTransactionId, ledgerForUnmapped: sales });
    expect(r.status).toBe(200);
    type Entry = {
      lines: { ledgerId: string; amountCents: string; memo: string | null; bankTransactionId: string | null }[];
    };
    const booked = (await call<Entry>(hm, "GET", wm(`/entries/${entryId}`))).body.lines
      .filter((l) => l.bankTransactionId === null)
      .map((l) => ({ ledgerId: l.ledgerId, amountCents: l.amountCents, memo: l.memo }));
    expect(booked).toEqual(
      p.body.lines.map((l) => ({
        ledgerId: l.ledgerId ?? sales,
        amountCents: (-BigInt(l.amountCents)).toString(),
        memo: l.description,
      })),
    );
    expect((await call<ErrorBody>(hm, "GET", wm(`/invoices/${id}/match-preview`))).status).toBe(400);
    const again = await call<ErrorBody>(
      hm,
      "GET",
      wm(`/invoices/${id}/match-preview?bankTransactionId=${bankTransactionId}`),
    );
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("ALREADY_MATCHED");
  });

  it("DELETE payment restores remaining; under another invoice it is 404", async () => {
    const id = await addInvoice("INV-0105", 60000n);
    const other = await addInvoice("INV-0106", 60000n);
    const { bankTransactionId, entryId } = await addDeposit("2026-02-22", 60000n);
    const { body } = await call<{ applicationId: string }>(hm, "POST", wm(`/invoices/${id}/payments`), {
      bankTransactionId,
    });
    const wrong = await call<ErrorBody>(hm, "DELETE", wm(`/invoices/${other}/payments/${body.applicationId}`));
    expect(wrong.status).toBe(404);
    const r = await call(hm, "DELETE", wm(`/invoices/${id}/payments/${body.applicationId}`));
    expect(r.status).toBe(204);
    const d = await call<DetailJson>(hm, "GET", wm(`/invoices/${id}`));
    expect(d.body.invoice).toEqual(expect.objectContaining({ status: "open", balanceCents: "60000" }));
    expect(d.body.payments).toEqual([]);
    const entry = await call<{ invoicePayments: unknown }>(hm, "GET", wm(`/entries/${entryId}`));
    expect(entry.body.invoicePayments).toEqual([]);
  });

  it("more than the invoice owes is 409; a missing bankTransactionId is 400", async () => {
    const id = await addInvoice("INV-0107", 10000n);
    const { bankTransactionId } = await addDeposit("2026-02-23", 20000n);
    const r = await call<ErrorBody>(hm, "POST", wm(`/invoices/${id}/payments`), { bankTransactionId });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("AMOUNT_EXCEEDS_REMAINING");
    expect((await call<ErrorBody>(hm, "POST", wm(`/invoices/${id}/payments`), {})).status).toBe(400);
  });

  it("a deposit Mercury reversed is 409 DEPOSIT_REVERSED in plain words, for the match and its preview", async () => {
    const id = await addInvoice("INV-0110", 30000n);
    const { bankTransactionId, entryId } = await addDeposit("2026-02-26", 30000n);
    const lines = [
      { ledgerId: checking.ledgerId, amountCents: -30000n },
      { ledgerId: sales, amountCents: 30000n },
    ];
    const reversal = { date: "2026-02-27", description: "Reversal", creationSource: "correction", lines };
    await postEntry(hm.db, hm.workingId, { ...reversal, correctsEntryId: entryId }, "test");
    const preview = await call<ErrorBody>(
      hm,
      "GET",
      wm(`/invoices/${id}/match-preview?bankTransactionId=${bankTransactionId}`),
    );
    const r = await call<ErrorBody>(hm, "POST", wm(`/invoices/${id}/payments`), { bankTransactionId });
    for (const res of [preview, r]) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("DEPOSIT_REVERSED");
      expect(res.body.error.message).toBe(
        "Mercury reversed this deposit, so the money came back and it can't pay an invoice",
      );
      expect(res.body.error.message).not.toContain(bankTransactionId);
      expect(res.body.error.message).not.toContain(id);
    }
  });

  it("a deposit Mercury applied to two invoices is unmatchable (sharedDeposit); DELETE is 409 SHARED_DEPOSIT", async () => {
    const a = await addInvoice("INV-0108", 50000n);
    const b = await addInvoice("INV-0109", 50000n);
    const { bankTransactionId } = await addDeposit("2026-02-24", 100000n);
    const [line] = await hm.db
      .select({ id: journalLines.id })
      .from(journalLines)
      .where(eq(journalLines.bankTransactionId, bankTransactionId));
    if (!line) throw new Error("no bank line");
    const rows = [a, b].map((invoiceId) => ({
      companyId: hm.workingId,
      invoiceId,
      journalLineId: line.id,
      matchedCents: 50000n,
    }));
    const apps = await hm.db.insert(paymentApplications).values(rows).returning({ id: paymentApplications.id });
    const d = await call<DetailJson>(hm, "GET", wm(`/invoices/${a}`));
    expect(d.body.payments).toEqual([expect.objectContaining({ unmatchable: { reason: "sharedDeposit" } })]);
    const r = await call<ErrorBody>(hm, "DELETE", wm(`/invoices/${a}/payments/${apps[0]?.id}`));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("SHARED_DEPOSIT");
  });

  it("the mirror is 409", async () => {
    const mirror = (path: string) => `/api/companies/${hm.mirrorId}${path}`;
    const r = await call<ErrorBody>(hm, "POST", mirror("/invoices/any/payments"), { bankTransactionId: "x" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
    const del = await call<ErrorBody>(hm, "DELETE", mirror("/invoices/any/payments/any"));
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe("READ_ONLY_COMPANY");
  });
});

describe("tag writes", () => {
  let ht: Harness;
  const wt = (path: string) => `/api/companies/${ht.workingId}${path}`;
  const mt = (path: string) => `/api/companies/${ht.mirrorId}${path}`;
  interface TagsJson {
    groups: { id: string; name: string; tags: { id: string; name: string; enabled: boolean; usageCount: number }[] }[];
  }
  interface RowsJson {
    rows: { entryId: string; description: string; tags: { id: string; name: string }[] }[];
    total: number;
  }
  const tagList = async () => (await call<TagsJson>(ht, "GET", wt("/tags"))).body.groups;
  const newTag = async (name: string, groupId: string | null = null) =>
    (await call<{ id: string }>(ht, "POST", wt("/tags"), { name, groupId })).body.id;
  beforeAll(async () => {
    ht = await startHarness();
  });
  afterAll(async () => {
    await ht.close();
  });

  it("CRUD round trip", async () => {
    const group = await call<{ id: string }>(ht, "POST", wt("/tag-groups"), { name: "Region" });
    expect(group.status).toBe(201);
    const groupId = group.body.id;
    expect((await call(ht, "PATCH", wt(`/tag-groups/${groupId}`), { name: "Regions" })).status).toBe(204);
    const tag = await call<{ id: string }>(ht, "POST", wt("/tags"), { name: "West", groupId });
    expect(tag.status).toBe(201);
    const loose = await newTag("Loose");
    const patched = await call(ht, "PATCH", wt(`/tags/${tag.body.id}`), { name: "West Coast", enabled: false });
    expect(patched.status).toBe(204);
    expect((await tagList()).find((g) => g.id === groupId)).toEqual({
      id: groupId,
      name: "Regions",
      tags: [{ id: tag.body.id, name: "West Coast", enabled: false, usageCount: 0 }],
    });
    expect((await tagList()).at(-1)).toEqual({
      id: "ungrouped",
      name: "Ungrouped",
      tags: [{ id: loose, name: "Loose", enabled: true, usageCount: 0 }],
    });
    const notEmpty = await call<ErrorBody>(ht, "DELETE", wt(`/tag-groups/${groupId}`));
    expect([notEmpty.status, notEmpty.body.error.code]).toEqual([409, "TAG_GROUP_NOT_EMPTY"]);
    expect((await call(ht, "DELETE", wt(`/tags/${tag.body.id}`))).status).toBe(204);
    expect((await call(ht, "DELETE", wt(`/tags/${loose}`))).status).toBe(204);
    expect((await call(ht, "DELETE", wt(`/tag-groups/${groupId}`))).status).toBe(204);
    expect((await tagList()).map((g) => g.name)).toEqual(["Department"]);
  });

  it("refusals are mapped to plain words, never the inputs", async () => {
    const dup = await call<ErrorBody>(ht, "POST", wt("/tag-groups"), { name: "department" });
    expect([dup.status, dup.body.error.code]).toEqual([409, "TAG_EXISTS"]);
    expect(dup.body.error.message).not.toContain("department");
    const blank = await call<ErrorBody>(ht, "POST", wt("/tags"), { name: "   ", groupId: null });
    expect([blank.status, blank.body.error.code]).toEqual([400, "INVALID_NAME"]);
    const id = await newTag("In use");
    const entryId = await transactionEntryId(ht.db, ht.workingId, "E6");
    await call(ht, "POST", wt("/entries/tags"), { entryIds: [entryId], add: [id] });
    const inUse = await call<ErrorBody>(ht, "DELETE", wt(`/tags/${id}`));
    expect([inUse.status, inUse.body.error.code]).toEqual([409, "TAG_IN_USE"]);
    expect((await tagList()).at(-1)?.tags).toEqual([{ id, name: "In use", enabled: true, usageCount: 1 }]);
    await call(ht, "PATCH", wt(`/tags/${id}`), { enabled: false });
    const disabled = await call<ErrorBody>(ht, "POST", wt("/entries/tags"), { entryIds: [entryId], add: [id] });
    expect([disabled.status, disabled.body.error.code]).toEqual([409, "TAG_DISABLED"]);
    const unknown = await call<ErrorBody>(ht, "POST", wt("/entries/tags"), { entryIds: [entryId], add: ["nope"] });
    expect([unknown.status, unknown.body.error.code]).toEqual([422, "UNKNOWN_TAG"]);
    for (const r of [dup, blank, inUse, disabled, unknown]) expect(r.body.error.message).not.toMatch(/[A-Z_]{6,}/);
  });

  it("GET transactions?tags= filters", async () => {
    const a = await newTag("Filter A");
    const b = await newTag("Filter B");
    const e9 = await transactionEntryId(ht.db, ht.workingId, "E9");
    const tagged = await call<{ updated: number }>(ht, "POST", wt("/entries/tags"), { entryIds: [e9], add: [a, b] });
    expect(tagged.body).toEqual({ updated: 1 });
    const r = await call<RowsJson>(ht, "GET", wt(`/transactions?tags=${a},nope`));
    expect(r.status).toBe(200);
    expect(r.body.rows.map((x) => x.entryId)).toEqual([e9]);
    expect(r.body.rows[0]?.tags).toEqual([
      { id: a, name: "Filter A" },
      { id: b, name: "Filter B" },
    ]);
    const entry = await call<{ tags: { id: string; name: string }[] }>(ht, "GET", wt(`/entries/${e9}`));
    expect(entry.body.tags).toEqual([
      { id: a, name: "Filter A" },
      { id: b, name: "Filter B" },
    ]);
    const all = await call<RowsJson>(ht, "GET", wt("/transactions"));
    expect(all.body.total).toBeGreaterThan(1);
    const removed = await call(ht, "POST", wt("/entries/tags"), { entryIds: [e9], remove: [a] });
    expect(removed.body).toEqual({ updated: 1 });
    expect((await call<RowsJson>(ht, "GET", wt(`/transactions?tags=${a}`))).body.total).toBe(0);
  });

  it("POST entries/tags on a closed entry succeeds", async () => {
    const id = await newTag("Closed ok");
    const e4 = await transactionEntryId(ht.db, ht.workingId, "E4 Mercury Credit payment");
    const detail = await call<{
      entry: { locked: boolean };
      lines: { ledgerId: string; amountCents: string; bankTransactionId: string | null }[];
    }>(ht, "GET", wt(`/entries/${e4}`));
    expect(detail.body.entry.locked).toBe(true);
    const r = await call<{ updated: number }>(ht, "POST", wt("/entries/tags"), { entryIds: [e4], add: [id] });
    expect([r.status, r.body]).toEqual([200, { updated: 1 }]);
    const category = detail.body.lines.find((l) => l.bankTransactionId === null);
    const put = await call<ErrorBody>(ht, "PUT", wt(`/entries/${e4}/categorization`), {
      splits: [{ ledgerId: category?.ledgerId, amountCents: category?.amountCents }],
    });
    expect([put.status, put.body.error.code]).toEqual([409, "CLOSED_PERIOD"]);
  });

  it("POST entries/tags with a ledgerId, splits or amountCents key is 400", async () => {
    const e9 = await transactionEntryId(ht.db, ht.workingId, "E9");
    for (const extra of [{ ledgerId: "x" }, { splits: [] }, { amountCents: "100" }]) {
      const r = await call<ErrorBody>(ht, "POST", wt("/entries/tags"), { entryIds: [e9], ...extra });
      expect([r.status, r.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    }
    for (const body of [{ entryIds: [] }, {}, { entryIds: [e9], add: "x" }]) {
      expect((await call(ht, "POST", wt("/entries/tags"), body)).status).toBe(400);
    }
  });

  it("more entries than the cap is 400 in plain words", async () => {
    const entryIds = Array.from({ length: 5001 }, (_, i) => `e${i}`);
    const r = await call<ErrorBody>(ht, "POST", wt("/entries/tags"), { entryIds, add: [] });
    expect([r.status, r.body.error.code]).toEqual([400, "TOO_MANY_ENTRIES"]);
    expect(r.body.error.message).toBe("Tag at most 5,000 transactions at a time.");
  });

  it("more than 10 tags to add or remove is 400; duplicate entry ids count once against the cap", async () => {
    const e9 = await transactionEntryId(ht.db, ht.workingId, "E9");
    const eleven = Array.from({ length: 11 }, (_, i) => `t${i}`);
    for (const key of ["add", "remove"]) {
      const r = await call<ErrorBody>(ht, "POST", wt("/entries/tags"), { entryIds: [e9], [key]: eleven });
      expect([r.status, r.body.error.code], key).toEqual([400, "VALIDATION_ERROR"]);
    }
    const same = await call(ht, "POST", wt("/entries/tags"), { entryIds: Array(5001).fill(e9), add: [] });
    expect([same.status, same.body]).toEqual([200, { updated: 0 }]);
  });

  it("a tagged transaction keeps its tags when its category changes", async () => {
    const id = await newTag("Kept");
    const e6 = await transactionEntryId(ht.db, ht.workingId, "E6");
    await call(ht, "POST", wt("/entries/tags"), { entryIds: [e6], add: [id] });
    const detail = await call<{ lines: { ledgerId: string; amountCents: string; bankTransactionId: string | null }[] }>(
      ht,
      "GET",
      wt(`/entries/${e6}`),
    );
    const category = detail.body.lines.find((l) => l.bankTransactionId === null);
    const [meals] = await ht.db
      .select({ id: schema.ledgers.id })
      .from(schema.ledgers)
      .where(and(eq(schema.ledgers.companyId, ht.workingId), eq(schema.ledgers.sortCode, "55500")));
    expect(meals?.id).not.toBe(category?.ledgerId);
    const put = await call(ht, "PUT", wt(`/entries/${e6}/categorization`), {
      splits: [{ ledgerId: meals?.id, amountCents: category?.amountCents }],
    });
    expect(put.status).toBe(200);
    const after = await call<{ tags: { id: string }[] }>(ht, "GET", wt(`/entries/${e6}`));
    expect(after.body.tags.map((t) => t.id)).toContain(id);
  });

  it("the mirror's tag writes are 409 READ_ONLY_COMPANY, without its id", async () => {
    const writes: [string, string, unknown][] = [
      ["POST", "/tag-groups", { name: "X" }],
      ["PATCH", "/tag-groups/g", { name: "X" }],
      ["DELETE", "/tag-groups/g", undefined],
      ["POST", "/tags", { name: "X", groupId: null }],
      ["PATCH", "/tags/t", { enabled: false }],
      ["DELETE", "/tags/t", undefined],
      ["POST", "/entries/tags", { entryIds: ["e"], add: [] }],
    ];
    for (const [method, path, body] of writes) {
      const r = await call<ErrorBody>(ht, method, mt(path), body);
      expect([r.status, r.body.error.code], `${method} ${path}`).toEqual([409, "READ_ONLY_COMPANY"]);
      expect(r.body.error.message).not.toContain(ht.mirrorId);
    }
  });
});
