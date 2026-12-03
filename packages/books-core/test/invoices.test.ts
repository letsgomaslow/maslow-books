import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { customers, invoices, tagGroups, tags } from "../src/db/schema.ts";
import { createCompany, importMercuryExport, listInvoices, listTags } from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));

describe("listInvoices and listTags", () => {
  let db: BooksDb;
  let companyId: string;
  let otherId: string;
  let acmeId: string;
  beforeAll(async () => {
    db = await newTestDb();
    const make = async (name: string): Promise<string> => {
      const { id } = await createCompany(db, { name, booksStartDate: "2025-01-01" });
      await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode: "working", actor: "test" });
      return id;
    };
    companyId = await make("Invoices A");
    otherId = await make("Invoices B");
    acmeId = crypto.randomUUID();
    await db.insert(customers).values({ id: acmeId, companyId, name: "Acme Corp" });
    await db.insert(invoices).values([
      {
        companyId,
        referenceNumber: "INV-0002",
        customerId: acmeId,
        effectiveDate: "2026-02-01",
        dueDate: "2026-03-01",
        status: "open",
        grossCents: 120050n,
        remainingCents: 20050n,
      },
      // No dates at all: sorts last.
      { companyId, referenceNumber: "INV-DRAFT", status: "draft", grossCents: 1000n, remainingCents: 1000n },
    ]);
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  it("returns the fixture's invoice with its customer and bigint cents (string-safe for JSON)", async () => {
    const rows = await listInvoices(db, otherId, {});
    expect(rows).toEqual([
      {
        id: expect.any(String),
        number: "INV-0001",
        customerId: expect.any(String),
        customerName: "Example Customer LLC",
        issueDate: "2025-06-01",
        dueDate: "2025-06-30",
        status: "paid",
        // The sync hasn't seen it: no Mercury Invoicing status.
        mercuryStatus: null,
        amountCents: 50000n,
        balanceCents: 0n,
        paidCents: 50000n,
      },
    ]);
    const json = JSON.stringify(rows, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
    expect(json).toContain('"amountCents":"50000"');
  });

  it("lists newest first (undated last), computing paid as gross minus remaining", async () => {
    const rows = await listInvoices(db, companyId, {});
    expect(rows.map((r) => r.number)).toEqual(["INV-0002", "INV-0001", "INV-DRAFT"]);
    expect(rows[0]).toMatchObject({ customerName: "Acme Corp", amountCents: 120050n, balanceCents: 20050n });
    expect(rows[0]?.paidCents).toBe(100000n);
    expect(rows[2]).toMatchObject({
      status: "draft",
      customerId: null,
      customerName: null,
      issueDate: null,
      dueDate: null,
    });
    expect(rows[0]?.status).toBe("open");
  });

  it("filters by status and customer, within the company only", async () => {
    expect((await listInvoices(db, companyId, { status: "paid" })).map((r) => r.number)).toEqual(["INV-0001"]);
    expect((await listInvoices(db, companyId, { customerId: acmeId })).map((r) => r.number)).toEqual(["INV-0002"]);
    expect(await listInvoices(db, otherId, { customerId: acmeId })).toEqual([]);
    expect(await listInvoices(db, companyId, { status: "void" })).toEqual([]);
  });

  it("lists tag groups with their tags, sorted by name", async () => {
    expect(await listTags(db, otherId)).toEqual({
      groups: [{ id: expect.any(String), name: "Department", tags: [] }],
    });
    const [dept] = (await listTags(db, companyId)).groups;
    if (!dept) throw new Error("no Department group");
    const regionId = crypto.randomUUID();
    await db.insert(tagGroups).values({ id: regionId, companyId, name: "Region" });
    await db.insert(tags).values([
      { companyId, tagGroupId: dept.id, name: "Sales" },
      { companyId, tagGroupId: dept.id, name: "Engineering", enabled: false },
      { companyId, tagGroupId: regionId, name: "West" },
    ]);
    const { groups } = await listTags(db, companyId);
    expect(groups.map((g) => [g.name, g.tags.map((t) => [t.name, t.enabled])])).toEqual([
      [
        "Department",
        [
          ["Engineering", false],
          ["Sales", true],
        ],
      ],
      ["Region", [["West", true]]],
    ]);
    expect((await listTags(db, otherId)).groups[0]?.tags).toEqual([]);
  });

  it("puts tags without a group under Ungrouped", async () => {
    await db.insert(tags).values({ companyId, name: "Loose" });
    const { groups } = await listTags(db, companyId);
    expect(groups.at(-1)).toEqual({
      id: "ungrouped",
      name: "Ungrouped",
      tags: [expect.objectContaining({ name: "Loose" })],
    });
  });
});
