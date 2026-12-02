import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog } from "../src/db/schema.ts";
import {
  createCompany,
  getCloseDate,
  listCompanies,
  reopenBooks,
  setCloseDate,
  setTaxesFiledThrough,
} from "../src/index.ts";
import { newTestDb, seedBasicCompany } from "./helpers.ts";

const ACTION = "company.set_taxes_filed_through";

describe("taxes filed through", () => {
  let db: BooksDb;
  beforeAll(async () => {
    db = await newTestDb();
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  /** A fresh working company closed through `closeDate`. */
  async function closedCompany(closeDate = "2026-03-31"): Promise<string> {
    const { companyId } = await seedBasicCompany(db);
    await setCloseDate(db, companyId, closeDate, "t");
    return companyId;
  }
  const taxesOf = async (cid: string): Promise<string | null | undefined> =>
    (await listCompanies(db)).find((c) => c.id === cid)?.taxesFiledThrough;
  const audits = (cid: string) =>
    db
      .select({ before: auditLog.before, after: auditLog.after, actor: auditLog.actor })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, cid), eq(auditLog.action, ACTION)))
      .orderBy(auditLog.id);

  it("is not set on a new company: nothing is backfilled", async () => {
    const { companyId } = await seedBasicCompany(db);
    expect(await taxesOf(companyId)).toBeNull();
  });

  it("sets the date on or before the close date, lists it and audits the change", async () => {
    const cid = await closedCompany();
    await setTaxesFiledThrough(db, cid, "2025-12-31", "me");
    expect(await taxesOf(cid)).toBe("2025-12-31");
    await setTaxesFiledThrough(db, cid, "2026-03-31", "me");
    expect(await taxesOf(cid)).toBe("2026-03-31");
    expect(await audits(cid)).toEqual([
      { actor: "me", before: { taxesFiledThrough: null }, after: { taxesFiledThrough: "2025-12-31" } },
      { actor: "me", before: { taxesFiledThrough: "2025-12-31" }, after: { taxesFiledThrough: "2026-03-31" } },
    ]);
  });

  it("refuses a date after the close date, or any date when nothing is closed, writing nothing", async () => {
    const cid = await closedCompany("2025-12-31");
    const late = setTaxesFiledThrough(db, cid, "2026-01-01", "me");
    await expect(late).rejects.toMatchObject({ code: "TAXES_FILED_AFTER_CLOSE" });
    await expect(setTaxesFiledThrough(db, cid, "2026-01-01", "me")).rejects.toThrow(
      "Your return can only be marked filed through a locked month: Jan 1, 2026 is after the lock date Dec 31, 2025",
    );
    const { companyId: open } = await seedBasicCompany(db);
    const none = setTaxesFiledThrough(db, open, "2024-12-31", "me");
    await expect(none).rejects.toMatchObject({ code: "TAXES_FILED_AFTER_CLOSE" });
    expect(await taxesOf(cid)).toBeNull();
    expect(await taxesOf(open)).toBeNull();
    expect(await audits(cid)).toEqual([]);
  });

  it("refuses the read-only mirror and a malformed date", async () => {
    const { id: mirror } = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    await expect(setTaxesFiledThrough(db, mirror, null, "me")).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    const cid = await closedCompany();
    for (const bad of ["2025-02-30", "2025-12-31T00:00:00Z", ""]) {
      await expect(setTaxesFiledThrough(db, cid, bad, "me"), bad).rejects.toMatchObject({ code: "INVALID_DATE" });
    }
    expect(await audits(mirror)).toEqual([]);
  });

  it("refuses reopening before it, with a plain-English message, and leaves the close date alone", async () => {
    const cid = await closedCompany();
    await setTaxesFiledThrough(db, cid, "2025-12-31", "me");
    const before = reopenBooks(db, cid, "2025-12-30", "me");
    await expect(before).rejects.toMatchObject({ code: "TAXES_FILED" });
    await expect(reopenBooks(db, cid, "2025-06-30", "me")).rejects.toThrow(
      'Your return is filed for 2025, so those years stay locked. To unlock them, change "Return filed for" in Settings → Taxes first.',
    );
    expect(await getCloseDate(db, cid)).toBe("2026-03-31");
  });

  it("allows reopening to exactly the date, which keeps every filed year locked", async () => {
    const cid = await closedCompany();
    await setTaxesFiledThrough(db, cid, "2025-12-31", "me");
    await reopenBooks(db, cid, "2025-12-31", "me");
    expect(await getCloseDate(db, cid)).toBe("2025-12-31");
  });

  it("reopens as before when it is not set", async () => {
    const cid = await closedCompany();
    await reopenBooks(db, cid, "2025-06-30", "me");
    expect(await getCloseDate(db, cid)).toBe("2025-06-30");
  });

  it("clearing it (audited) allows reopening into those years again", async () => {
    const cid = await closedCompany();
    await setTaxesFiledThrough(db, cid, "2025-12-31", "me");
    await expect(reopenBooks(db, cid, "2025-06-30", "me")).rejects.toMatchObject({ code: "TAXES_FILED" });
    await setTaxesFiledThrough(db, cid, null, "me");
    expect(await taxesOf(cid)).toBeNull();
    await reopenBooks(db, cid, "2025-06-30", "me");
    expect(await getCloseDate(db, cid)).toBe("2025-06-30");
    expect((await audits(cid)).at(-1)).toEqual({
      actor: "me",
      before: { taxesFiledThrough: "2025-12-31" },
      after: { taxesFiledThrough: null },
    });
  });

  it("also stops setCloseDate from moving the close date below it or clearing it", async () => {
    const cid = await closedCompany();
    await setTaxesFiledThrough(db, cid, "2025-12-31", "me");
    await expect(setCloseDate(db, cid, "2025-06-30", "me")).rejects.toMatchObject({ code: "TAXES_FILED" });
    await expect(setCloseDate(db, cid, null, "me")).rejects.toMatchObject({ code: "TAXES_FILED" });
    expect(await getCloseDate(db, cid)).toBe("2026-03-31");
    await setCloseDate(db, cid, "2025-12-31", "me");
    expect(await getCloseDate(db, cid)).toBe("2025-12-31");
  });
});
