import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, companies } from "../src/db/schema.ts";
import {
  booksStartDateStatus,
  CompanyEditError,
  createCompany,
  createSourceAccount,
  setBooksStartDate,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

let db: BooksDb;
beforeAll(async () => {
  db = await newTestDb();
});
afterAll(() => closeDatabase(db));

const startOf = async (id: string) =>
  (await db.select({ d: companies.booksStartDate }).from(companies).where(eq(companies.id, id)))[0]?.d;

describe("books start date", () => {
  it("changes while the business has no entries, audited", async () => {
    const { id } = await createCompany(db, { name: "Fresh", booksStartDate: "2026-01-01", chart: "starter" }, "test");
    expect(await booksStartDateStatus(db, id)).toEqual({
      booksStartDate: "2026-01-01",
      changeable: true,
      reason: null,
    });
    const after = await setBooksStartDate(db, id, "2025-07-01", "owner");
    expect(after).toEqual({ booksStartDate: "2025-07-01", changeable: true, reason: null });
    expect(await startOf(id)).toBe("2025-07-01");
    const audits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, id), eq(auditLog.action, "company.set_books_start_date")));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actor: "owner", before: { booksStartDate: "2026-01-01" } });
    expect(audits[0]?.after).toEqual({ booksStartDate: "2025-07-01" });
    await expect(setBooksStartDate(db, id, "2025-02-30", "owner")).rejects.toMatchObject({ code: "INVALID_DATE" });
  });

  it("is refused once entries exist (HAS_ENTRIES)", async () => {
    const { id } = await createCompany(db, { name: "Busy", booksStartDate: "2026-01-01", chart: "starter" }, "test");
    const opening = { date: "2025-12-31", amountCents: 50_000n };
    await createSourceAccount(db, id, { name: "Checking", kind: "checking", openingBalance: opening }, "test");
    const status = await booksStartDateStatus(db, id);
    expect(status.changeable).toBe(false);
    expect(status.reason).toBe("The start date can't change once transactions are in the books.");
    const refused = setBooksStartDate(db, id, "2025-01-01", "owner");
    await expect(refused).rejects.toBeInstanceOf(CompanyEditError);
    await expect(refused).rejects.toMatchObject({ code: "HAS_ENTRIES" });
    expect(await startOf(id)).toBe("2026-01-01");
  });

  it("is refused on the mirror (READ_ONLY_COMPANY) and on a demo", async () => {
    const mirror = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" }, "test");
    expect((await booksStartDateStatus(db, mirror.id)).changeable).toBe(false);
    await expect(setBooksStartDate(db, mirror.id, "2024-01-01", "owner")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
    const demo = await createCompany(db, { name: "Demo", booksStartDate: "2026-07-01", isDemo: true }, "test");
    expect((await booksStartDateStatus(db, demo.id)).changeable).toBe(false);
    await expect(setBooksStartDate(db, demo.id, "2026-01-01", "owner")).rejects.toMatchObject({ code: "DEMO_COMPANY" });
    expect(await startOf(demo.id)).toBe("2026-07-01");
  });
});
