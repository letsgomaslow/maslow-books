import { and, eq, ne, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, customers, invoiceLines, invoices, mercurySyncRuns, paymentApplications } from "../src/db/schema.ts";
import {
  createCompany,
  createFileStore,
  getSyncStatus,
  type InvoiceSyncResult,
  listInvoices,
  syncMercury,
  syncMercuryInvoices,
  upsertLedgers,
} from "../src/index.ts";
import {
  type MockArCustomer,
  type MockArInvoice,
  type MockArPayment,
  type SyncScene,
  syncScene,
} from "./support/mercury-sync-fixture.ts";
import { answer, type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

let mock: MercuryMock;
let s: SyncScene;

beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.reset();
  s = await syncScene(mock);
  // A revenue ledger that sorts before Sales Revenue: the most used one by exported invoice lines must still win.
  await upsertLedgers(s.db, s.companyId, [
    { sortCode: "40500", name: "Consulting Revenue", type: "revenue", normalSide: "credit" },
  ]);
});

/** The mini export's INV-0001 (500.00, paid, one application) and its customer. */
const EXPORTED_INVOICE_BOOKS_ID = "d5cff19f-b95f-48bb-a9d0-5002fee1a28f";
const EXPORTED_CUSTOMER_BOOKS_ID = "7d429d57-b9a4-4c14-ae8f-30c0539fc4f8";

const customer = (id: string, name = `Customer ${id}`, email = `${id}@example.com`): MockArCustomer => ({
  id,
  name,
  email,
  address: null,
  deletedAt: null,
});

function invoice(id: string, more: Partial<MockArInvoice> = {}): MockArInvoice {
  return {
    id,
    invoiceNumber: `INV-${id}`,
    invoiceDate: "2026-11-22",
    dueDate: "2026-12-22",
    amount: 1000,
    currencyCode: "USD",
    status: "Unpaid",
    customerId: "c-1",
    createdAt: "2026-11-22T10:00:00Z",
    updatedAt: "2026-11-22T10:00:00Z",
    canceledAt: null,
    lineItems: [{ name: "Work", unitPrice: 1000, quantity: 1, salesTaxRate: null }],
    payments: [],
    ...more,
  };
}

/** Design 1.5 × 33.33 = 49.995 → 50.00; Hosting 1000.00; Discount 1.5 × −3.33 = −4.995 → −5.00; tax 76.00. */
const TAXED = invoice("i-taxed", {
  invoiceNumber: "INV-0100",
  amount: 1121,
  lineItems: [
    { name: "Design", unitPrice: 33.33, quantity: 1.5 },
    { name: "Hosting", unitPrice: 1000, quantity: 1, salesTaxRate: 8 },
    { name: "Discount", unitPrice: -3.33, quantity: 1.5 },
  ],
  payments: [
    {
      id: "p-1",
      amount: 500,
      currencyCode: "USD",
      appliedDate: "2026-11-23",
      createdAt: "2026-11-23T09:00:00Z",
      type: "transaction",
      transaction: {
        id: "mx-txn-1",
        kind: "externalTransfer",
        status: "sent",
        counterpartyName: "Customer c-1",
        matchedBy: "automatic",
      },
    },
    {
      id: "p-2",
      amount: 100,
      currencyCode: "USD",
      appliedDate: "2026-11-24",
      createdAt: "2026-11-24T09:00:00Z",
      type: "cardCharge",
      cardCharge: { brand: "visa", last4: "4242" },
    },
  ],
});

const sync = (companyId = s.companyId) => syncMercuryInvoices(s.db, s.client(), companyId, "test");

async function synced(extArId: string) {
  const [row] = await s.db
    .select()
    .from(invoices)
    .where(and(eq(invoices.companyId, s.companyId), eq(invoices.extArId, extArId)));
  if (!row) throw new Error(`no synced invoice ${extArId}`);
  return row;
}

async function linesOf(invoiceId: string) {
  return s.db
    .select({ description: invoiceLines.description, cents: invoiceLines.amountCents, ledger: invoiceLines.ledgerId })
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, invoiceId))
    .orderBy(invoiceLines.amountCents);
}

async function audits(action: string) {
  return s.db
    .select({ entityId: auditLog.entityId, before: auditLog.before, after: auditLog.after })
    .from(auditLog)
    .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, action)));
}

async function tableCounts() {
  return {
    invoices: await s.db.$count(invoices, eq(invoices.companyId, s.companyId)),
    customers: await s.db.$count(customers, eq(customers.companyId, s.companyId)),
    lines: await s.db.$count(invoiceLines, eq(invoiceLines.companyId, s.companyId)),
    audit: await s.db.$count(auditLog, eq(auditLog.companyId, s.companyId)),
  };
}

const ok = (r: InvoiceSyncResult) => {
  if (r.status !== "ok") throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return r;
};

describe("syncMercuryInvoices", () => {
  it("a first sync creates customers and invoices with lines, the tax line and Mercury's payments", async () => {
    s.world.ar = { customers: [customer("c-1", "Bright Co", "ap@bright.example")], invoices: [TAXED] };
    const r = ok(await sync());
    expect(r).toEqual({
      status: "ok",
      customers: { created: 1, updated: 0 },
      invoices: { created: 1, updated: 0, adopted: 0, unchanged: 0, skipped: [] },
    });
    const [cust] = await s.db.select().from(customers).where(eq(customers.extArId, "c-1"));
    expect(cust).toMatchObject({ name: "Bright Co", email: "ap@bright.example", extBooksId: null });
    const row = await synced("i-taxed");
    expect(row).toMatchObject({
      referenceNumber: "INV-0100",
      customerId: cust?.id,
      effectiveDate: "2026-11-22",
      dueDate: "2026-12-22",
      grossCents: 112100n,
      remainingCents: 112100n,
      status: "open",
      arStatus: "Unpaid",
      extBooksId: null,
    });
    expect(row.arUpdatedAt?.toISOString()).toBe("2026-11-22T10:00:00.000Z");
    expect(row.arPayments).toEqual([
      { id: "p-1", amountCents: "50000", appliedDate: "2026-11-23", type: "transaction", transactionId: "mx-txn-1" },
      { id: "p-2", amountCents: "10000", appliedDate: "2026-11-24", type: "cardCharge", transactionId: null },
    ]);
    const sales = await s.ledgerId("41000");
    expect(await linesOf(row.id)).toEqual([
      { description: "Discount", cents: -500n, ledger: sales },
      { description: "Design", cents: 5000n, ledger: sales },
      { description: "Sales tax", cents: 7600n, ledger: null },
      { description: "Hosting", cents: 100000n, ledger: sales },
    ]);
    const [invAudit] = await audits("invoice.sync");
    expect(invAudit).toMatchObject({ entityId: row.id, before: null });
    expect(invAudit?.after).toMatchObject({ grossCents: "112100", remainingCents: "112100", status: "open" });
    const [custAudit] = await audits("customer.sync");
    expect(custAudit).toMatchObject({ entityId: cust?.id, before: null, after: { name: "Bright Co" } });
  });

  it("with no exported invoice lines, lines book to the first revenue ledger by sort code", async () => {
    await s.db.delete(paymentApplications).where(eq(paymentApplications.companyId, s.companyId));
    await s.db.delete(invoiceLines).where(eq(invoiceLines.companyId, s.companyId));
    s.world.ar = { customers: [customer("c-1")], invoices: [invoice("i-1")] };
    await sync();
    expect(await linesOf((await synced("i-1")).id)).toEqual([
      { description: "Work", cents: 100000n, ledger: await s.ledgerId("40500") },
    ]);
  });

  it("a second sync changes nothing and writes no audit row", async () => {
    const paid = invoice("i-paid", { status: "Paid", updatedAt: "2026-11-23T10:00:00Z" });
    s.world.ar = { customers: [customer("c-1")], invoices: [TAXED, paid] };
    await sync();
    const before = await tableCounts();
    mock.requests.length = 0;
    const again = ok(await sync());
    expect(again.customers).toEqual({ created: 0, updated: 0 });
    expect(again.invoices).toEqual({ created: 0, updated: 0, adopted: 0, unchanged: 2, skipped: [] });
    expect(await tableCounts()).toEqual(before);
    const paths = mock.requests.map((q) => q.path);
    // A Paid invoice whose updatedAt hasn't moved isn't re-read; an unpaid one is (payments may have arrived).
    expect(paths).not.toContain("/ar/invoices/i-paid");
    expect(paths).not.toContain("/ar/invoices/i-paid/payments");
    expect(paths).toContain("/ar/invoices/i-taxed/payments");
  });

  it("a changed updatedAt updates the invoice, audited with before and after", async () => {
    const first = invoice("i-1", { status: "Paid" });
    s.world.ar = { customers: [customer("c-1")], invoices: [first] };
    await sync();
    const id = (await synced("i-1")).id;
    s.world.ar.invoices = [
      {
        ...first,
        amount: 1200,
        dueDate: "2027-01-15",
        updatedAt: "2026-11-25T08:00:00Z",
        lineItems: [{ name: "Work", unitPrice: 600, quantity: 2 }],
      },
    ];
    const r = ok(await sync());
    expect(r.invoices).toMatchObject({ created: 0, updated: 1, unchanged: 0 });
    expect(await synced("i-1")).toMatchObject({
      id,
      dueDate: "2027-01-15",
      grossCents: 120000n,
      remainingCents: 120000n,
      status: "open",
    });
    expect((await linesOf(id)).map((l) => [l.description, l.cents])).toEqual([["Work", 120000n]]);
    const rows = await audits("invoice.sync");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      entityId: id,
      before: { grossCents: "100000", dueDate: "2026-12-22", arUpdatedAt: "2026-11-22T10:00:00.000Z" },
      after: { grossCents: "120000", dueDate: "2027-01-15", arUpdatedAt: "2026-11-25T08:00:00.000Z" },
    });
  });

  it("a changed customer name is updated and audited", async () => {
    s.world.ar = { customers: [customer("c-1", "Old Name")], invoices: [] };
    await sync();
    s.world.ar.customers = [customer("c-1", "New Name")];
    const r = ok(await sync());
    expect(r.customers).toEqual({ created: 0, updated: 1 });
    const rows = await audits("customer.sync");
    expect(rows[1]).toMatchObject({ before: { name: "Old Name" }, after: { name: "New Name" } });
  });

  describe("adopting the Nov 21 export", () => {
    const exported = () =>
      invoice("ar-0001", {
        invoiceNumber: "INV-0001",
        amount: 500,
        status: "Paid",
        customerId: EXPORTED_CUSTOMER_BOOKS_ID,
        invoiceDate: "2025-06-01",
        lineItems: [{ name: "Design services", unitPrice: 500, quantity: 1 }],
      });

    it("an exported invoice with the same number is adopted, not duplicated", async () => {
      s.world.ar = {
        customers: [customer(EXPORTED_CUSTOMER_BOOKS_ID, "Example Customer LLC", "billing@example.com")],
        invoices: [exported()],
      };
      const before = await tableCounts();
      const [original] = await s.db
        .select()
        .from(invoices)
        .where(and(eq(invoices.companyId, s.companyId), eq(invoices.extBooksId, EXPORTED_INVOICE_BOOKS_ID)));
      const r = ok(await sync());
      expect(r.invoices).toMatchObject({ created: 0, adopted: 1 });
      expect(r.customers).toEqual({ created: 0, updated: 1 });
      const after = await tableCounts();
      expect({ invoices: after.invoices, customers: after.customers, lines: after.lines }).toEqual({
        invoices: before.invoices,
        customers: before.customers,
        lines: before.lines,
      });
      const row = await synced("ar-0001");
      expect(row).toMatchObject({ id: original?.id, extBooksId: EXPORTED_INVOICE_BOOKS_ID, arStatus: "Paid" });
      expect((await linesOf(row.id)).map((l) => [l.description, l.cents])).toEqual([["Design services", 50000n]]);
      expect(await s.db.$count(paymentApplications, eq(paymentApplications.invoiceId, row.id))).toBe(1);
      const [cust] = await s.db.select().from(customers).where(eq(customers.extArId, EXPORTED_CUSTOMER_BOOKS_ID));
      expect(cust).toMatchObject({ extBooksId: EXPORTED_CUSTOMER_BOOKS_ID, id: row.customerId });
      // Re-running doesn't adopt it twice.
      expect(ok(await sync()).invoices).toMatchObject({ adopted: 0, created: 0, unchanged: 1 });
    });

    it("adopting a paid exported invoice keeps remaining 0", async () => {
      s.world.ar = { customers: [], invoices: [exported()] };
      await sync();
      expect(await synced("ar-0001")).toMatchObject({ status: "paid", remainingCents: 0n, grossCents: 50000n });
      // A later change at Mercury still leaves the books' own figures alone.
      s.world.ar.invoices = [{ ...exported(), updatedAt: "2026-11-26T00:00:00Z" }];
      expect(ok(await sync()).invoices).toMatchObject({ updated: 1 });
      expect(await synced("ar-0001")).toMatchObject({ status: "paid", remainingCents: 0n });
    });

    it("a customer without a matching id is adopted by equal name and email", async () => {
      s.world.ar = {
        customers: [customer("other-id", "Example Customer LLC", "billing@example.com")],
        invoices: [],
      };
      const before = await tableCounts();
      expect(ok(await sync()).customers).toEqual({ created: 0, updated: 1 });
      expect((await tableCounts()).customers).toBe(before.customers);
      const [cust] = await s.db.select().from(customers).where(eq(customers.extArId, "other-id"));
      expect(cust?.extBooksId).toBe(EXPORTED_CUSTOMER_BOOKS_ID);
    });

    it("an exported number with a different amount is skipped as a conflict, nothing written", async () => {
      s.world.ar = { customers: [], invoices: [{ ...exported(), amount: 600 }, invoice("i-new")] };
      const before = await tableCounts();
      const r = ok(await sync());
      expect(r.invoices).toEqual({
        created: 1,
        updated: 0,
        adopted: 0,
        unchanged: 0,
        skipped: [{ invoiceNumber: "INV-0001", reason: "numberConflict" }],
      });
      expect(await s.db.$count(invoices, eq(invoices.extArId, "ar-0001"))).toBe(0);
      const after = await tableCounts();
      // Only the other invoice (one row, one line, one audit row) was written.
      expect(after).toEqual({
        ...before,
        invoices: before.invoices + 1,
        lines: before.lines + 1,
        audit: before.audit + 1,
      });
      const [original] = await s.db
        .select()
        .from(invoices)
        .where(and(eq(invoices.companyId, s.companyId), eq(invoices.extBooksId, EXPORTED_INVOICE_BOOKS_ID)));
      expect(original).toMatchObject({ extArId: null, arStatus: null, grossCents: 50000n, remainingCents: 0n });
    });
  });

  it("paging follows page.nextPage", async () => {
    const list = ["a", "b", "c", "d", "e"].map((id) => invoice(`i-${id}`));
    s.world.ar = { customers: [customer("c-1"), customer("c-2"), customer("c-3")], invoices: list, pageSize: 2 };
    const r = ok(await sync());
    expect(r.invoices.created).toBe(5);
    expect(r.customers.created).toBe(3);
    const pages = mock.requests.filter((q) => q.path === "/ar/invoices").map((q) => q.query.get("start_after"));
    expect(pages).toEqual([null, "i-b", "i-d"]);
  });

  it("a cancelled invoice is not open for matching, and owes nothing", async () => {
    s.world.ar = {
      customers: [customer("c-1")],
      invoices: [invoice("i-x", { status: "Cancelled", canceledAt: "2026-11-23T00:00:00Z" })],
    };
    await sync();
    expect(await synced("i-x")).toMatchObject({
      status: "cancelled",
      arStatus: "Cancelled",
      grossCents: 100000n,
      remainingCents: 0n,
    });
    expect((await listInvoices(s.db, s.companyId, { open: true })).map((i) => i.number)).not.toContain("INV-i-x");
  });

  it("an unpaid invoice Mercury cancels later owes nothing from then on", async () => {
    const first = invoice("i-x");
    s.world.ar = { customers: [customer("c-1")], invoices: [first] };
    await sync();
    expect(await synced("i-x")).toMatchObject({ status: "open", remainingCents: 100000n });
    s.world.ar.invoices = [{ ...first, status: "Cancelled", updatedAt: "2026-11-25T00:00:00Z" }];
    await sync();
    expect(await synced("i-x")).toMatchObject({ status: "cancelled", remainingCents: 0n });
  });

  it("a Mercury edit updates the lines in place: ids, the owner's Sales tax ledger and the payments stay", async () => {
    s.world.ar = { customers: [customer("c-1")], invoices: [TAXED] };
    await sync();
    const row = await synced("i-taxed");
    const before = await s.db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, row.id));
    // The owner picked a revenue ledger for the tax line when matching (Task 10), and a payment is applied.
    const picked = await s.ledgerId("40500");
    await s.db
      .update(invoiceLines)
      .set({ ledgerId: picked })
      .where(and(eq(invoiceLines.invoiceId, row.id), eq(invoiceLines.description, "Sales tax")));
    const [bankLine] = await s.db
      .execute<{ id: string }>(
        sql`select id from journal_lines where company_id = ${s.companyId} and bank_transaction_id is not null limit 1`,
      )
      .then((r) => r.rows);
    await s.db.insert(paymentApplications).values({
      companyId: s.companyId,
      invoiceId: row.id,
      journalLineId: bankLine?.id ?? "",
      matchedCents: 10000n,
      status: "applied",
      method: "user",
    });
    // Mercury: Hosting goes up to 1,100.00 (the tax with it), Discount is dropped, Setup is new.
    s.world.ar.invoices = [
      {
        ...TAXED,
        amount: 1232,
        updatedAt: "2026-11-26T00:00:00Z",
        lineItems: [
          { name: "Design", unitPrice: 33.33, quantity: 1.5 },
          { name: "Setup", unitPrice: 10, quantity: 1 },
          { name: "Hosting", unitPrice: 1100, quantity: 1, salesTaxRate: 8 },
        ],
      },
    ];
    expect(ok(await sync()).invoices).toMatchObject({ updated: 1 });
    const after = await s.db
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, row.id))
      .orderBy(invoiceLines.sortOrder);
    expect(after.map((l) => l.sortOrder)).toEqual([0, 1, 2, 3]);
    const idOf = (rows: typeof before, d: string) => rows.find((l) => l.description === d)?.id;
    expect(after.map((l) => [l.description, l.amountCents, l.sortOrder])).toEqual([
      // The one invoice line order (amount descending), as the export importer and migration 0030 use.
      ["Hosting", 110000n, 0],
      ["Sales tax", 7200n, 1],
      ["Design", 5000n, 2],
      ["Setup", 1000n, 3],
    ]);
    for (const d of ["Design", "Hosting", "Sales tax"]) expect(idOf(after, d)).toBe(idOf(before, d));
    expect(after.find((l) => l.description === "Sales tax")?.ledgerId).toBe(picked);
    expect(await s.db.$count(paymentApplications, eq(paymentApplications.invoiceId, row.id))).toBe(1);
    expect(await synced("i-taxed")).toMatchObject({ grossCents: 123200n, remainingCents: 113200n });
  });

  it("a non-USD invoice is skipped", async () => {
    s.world.ar = {
      customers: [customer("c-1")],
      invoices: [invoice("i-eur", { invoiceNumber: "INV-EUR", currencyCode: "EUR" }), invoice("i-usd")],
    };
    const r = ok(await sync());
    expect(r.invoices).toMatchObject({ created: 1, skipped: [{ invoiceNumber: "INV-EUR", reason: "currency" }] });
    expect(await s.db.$count(invoices, eq(invoices.extArId, "i-eur"))).toBe(0);
    expect(mock.requests.map((q) => q.path)).not.toContain("/ar/invoices/i-eur");
  });

  it("a Mercury payment never lowers remaining_cents", async () => {
    s.world.ar = { customers: [customer("c-1")], invoices: [TAXED] };
    await sync();
    const paidInFull: MockArPayment = {
      id: "p-3",
      amount: 521,
      currencyCode: "USD",
      appliedDate: "2026-11-25",
      createdAt: "2026-11-25T00:00:00Z",
      type: "manual",
      manual: { method: "check" },
    };
    s.world.ar.invoices = [
      { ...TAXED, status: "Paid", updatedAt: "2026-11-25T00:00:00Z", payments: [...TAXED.payments, paidInFull] },
    ];
    await sync();
    const row = await synced("i-taxed");
    expect(row).toMatchObject({ arStatus: "Paid", remainingCents: 112100n, status: "open" });
    expect(row.arPayments?.map((p) => [p.id, p.amountCents, p.transactionId])).toEqual([
      ["p-1", "50000", "mx-txn-1"],
      ["p-2", "10000", null],
      ["p-3", "52100", null],
    ]);
  });

  it("403 on /ar/invoices returns unavailable/forbidden, writes nothing, and the message holds no token", async () => {
    s.world.ar = { customers: [customer("c-1")], invoices: [] };
    mock.on("GET", "/ar/invoices", answer(403, { errors: { message: "token secret-token:TEST-abcdef123456" } }));
    const before = await tableCounts();
    const r = await sync();
    expect(r).toEqual({
      status: "unavailable",
      reason: "forbidden",
      message: "Mercury didn't share invoices with this token. Invoices from the Nov 21 export still work.",
    });
    const after = await tableCounts();
    expect(after).toEqual({ ...before, audit: before.audit + 1 });
    const [row] = await audits("invoice.sync_unavailable");
    expect(row?.after).toEqual({ reason: "forbidden" });
    expect(JSON.stringify(r)).not.toContain("abcdef");
    expect(JSON.stringify(row)).not.toContain("abcdef");
  });

  it("401, or a 403 on a detail read after the lists, also writes nothing", async () => {
    s.world.ar = { customers: [customer("c-1")], invoices: [invoice("i-1")] };
    mock.on("GET", "/ar/invoices/:id/payments", answer(403));
    const before = await tableCounts();
    expect(await sync()).toMatchObject({ status: "unavailable", reason: "forbidden" });
    mock.on("GET", "/ar/customers", answer(401));
    expect(await sync()).toMatchObject({ status: "unavailable", reason: "forbidden" });
    expect(await tableCounts()).toEqual({ ...before, audit: before.audit + 2 });
  });

  describe("a 404 or a refusal on one invoice's reads", () => {
    it("a 404 on one invoice's detail or payments skips only that invoice and leaves its row untouched", async () => {
      s.world.ar = { customers: [customer("c-1")], invoices: [invoice("i-1"), invoice("i-2")] };
      await sync();
      const kept = await synced("i-1");
      s.world.ar.invoices = [
        { ...invoice("i-1"), amount: 2000, updatedAt: "2026-11-25T00:00:00Z" },
        invoice("i-2"),
        invoice("i-3"),
      ];
      mock.on("GET", "/ar/invoices/i-1/payments", answer(404));
      mock.on("GET", "/ar/invoices/i-3", answer(404));
      const before = await tableCounts();
      const r = ok(await sync());
      expect(r.invoices).toEqual({
        created: 0,
        updated: 0,
        adopted: 0,
        unchanged: 1,
        skipped: [
          { invoiceNumber: "INV-i-1", reason: "notFound" },
          { invoiceNumber: "INV-i-3", reason: "notFound" },
        ],
      });
      expect(await synced("i-1")).toEqual(kept);
      expect(await tableCounts()).toEqual(before);
    });

    it("a 404 on the invoice list stays a whole-run unavailable/notFound", async () => {
      s.world.ar = { customers: [customer("c-1")], invoices: [] };
      mock.on("GET", "/ar/invoices", answer(404));
      const before = await tableCounts();
      expect(await sync()).toMatchObject({ status: "unavailable", reason: "notFound" });
      // The customer list was read first, but nothing is written (only the outcome's audit row).
      expect(await tableCounts()).toEqual({ ...before, audit: before.audit + 1 });
    });

    it("a 401 on one invoice's detail stays a whole-run unavailable/forbidden", async () => {
      s.world.ar = { customers: [customer("c-1")], invoices: [invoice("i-1"), invoice("i-2")] };
      mock.on("GET", "/ar/invoices/i-2", answer(401));
      const before = await tableCounts();
      expect(await sync()).toMatchObject({ status: "unavailable", reason: "forbidden" });
      expect(await tableCounts()).toEqual({ ...before, audit: before.audit + 1 });
    });
  });

  it("an invoice with no invoice date, no due date or no line items is skipped as malformed; the run goes on", async () => {
    const { lineItems: _dropped, ...noLines } = invoice("i-nolines");
    s.world.ar = {
      customers: [customer("c-1")],
      invoices: [
        invoice("i-nodate", { invoiceDate: null }),
        invoice("i-nodue", { dueDate: null }),
        noLines,
        invoice("i-ok"),
      ],
    };
    const r = ok(await sync());
    expect(r.invoices).toMatchObject({
      created: 1,
      skipped: [
        { invoiceNumber: "INV-i-nodate", reason: "malformed" },
        { invoiceNumber: "INV-i-nodue", reason: "malformed" },
        { invoiceNumber: "INV-i-nolines", reason: "malformed" },
      ],
    });
    expect(await s.db.$count(invoices, eq(invoices.companyId, s.companyId))).toBe(2);
    expect((await synced("i-ok")).effectiveDate).toBe("2026-11-22");
    // A dateless invoice is never detail-read.
    expect(mock.requests.map((q) => q.path)).not.toContain("/ar/invoices/i-nodate");
  });

  it("404 returns unavailable/notFound", async () => {
    mock.on("GET", "/ar/customers", answer(404));
    expect(await sync()).toEqual({
      status: "unavailable",
      reason: "notFound",
      message: "Mercury Invoicing isn't available for this business.",
    });
  });

  it("the mirror and the demo are refused", async () => {
    const { id: mirror } = await createCompany(s.db, {
      name: "Mirror",
      booksStartDate: "2025-01-01",
      kind: "mirror",
      mercuryRole: "mirror",
    });
    const { id: demo } = await createCompany(s.db, { name: "Demo", booksStartDate: "2025-01-01", isDemo: true });
    await expect(sync(mirror)).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    await expect(sync(demo)).rejects.toMatchObject({ code: "NOT_A_WORKING_COMPANY" });
    expect(mock.requests.filter((q) => q.path.startsWith("/ar/"))).toEqual([]);
  });
});

describe("the daily sync", () => {
  const daily = () =>
    syncMercury(s.db, { client: s.client(), store: createFileStore("/nonexistent-books-files", s.db) }, s.companyId, {
      today: "2026-03-10",
    });
  const lastRunCounts = async () => {
    const [run] = await s.db
      .select({ counts: mercurySyncRuns.counts })
      .from(mercurySyncRuns)
      .orderBy(sql`${mercurySyncRuns.startedAt} desc`);
    return run?.counts as { accounts: unknown[]; invoices: unknown } | undefined;
  };
  /** The run's last audit row before its categorize step (Wave 1), which comes after the run is recorded. */
  const lastAudit = async () => {
    const [row] = await s.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), ne(auditLog.action, "mercury.categorize")))
      .orderBy(sql`${auditLog.id} desc`)
      .limit(1);
    return row?.action;
  };

  it("syncs invoices after posting and records the outcome in the run's counts", async () => {
    s.world.ar = { customers: [customer("c-1")], invoices: [invoice("i-1")] };
    const r = await daily();
    expect(r.ok).toBe(true);
    expect((await lastRunCounts())?.invoices).toMatchObject({ status: "ok", invoices: { created: 1 } });
    expect(await s.db.$count(invoices, eq(invoices.extArId, "i-1"))).toBe(1);
    // The sync status serves it, so Invoices can show what the daily run did (and skipped).
    const { lastInvoiceSync } = await getSyncStatus(s.db, s.companyId);
    expect(lastInvoiceSync).toEqual({
      at: expect.any(Date),
      outcome: expect.objectContaining({
        status: "ok",
        invoices: expect.objectContaining({ created: 1, skipped: [] }),
      }),
    });
    expect(await lastAudit()).toBe("mercury.sync");
  });

  it("a failing invoice sync doesn't fail the daily transaction sync", async () => {
    mock.on("GET", "/ar/invoices", answer(500, { errors: { message: "secret-token:TEST-abcdef123456" } }));
    const r = await daily();
    expect(r).toMatchObject({ ok: true, errorCode: null });
    const counts = await lastRunCounts();
    expect(counts?.invoices).toMatchObject({ status: "error" });
    expect(JSON.stringify(counts)).not.toContain("abcdef");
    // Served without the run's diagnostic.
    expect((await getSyncStatus(s.db, s.companyId)).lastInvoiceSync?.outcome).toEqual({ status: "error" });
    expect(await lastAudit()).toBe("mercury.sync");
  });

  it("an unavailable invoice sync is recorded only in the run's counts, never audited", async () => {
    mock.on("GET", "/ar/customers", answer(403));
    const r = await daily();
    expect(r.ok).toBe(true);
    expect((await lastRunCounts())?.invoices).toMatchObject({ status: "unavailable", reason: "forbidden" });
    expect(await audits("invoice.sync_unavailable")).toEqual([]);
    expect(await lastAudit()).toBe("mercury.sync");
  });
});
