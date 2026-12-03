import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog } from "../src/db/schema.ts";
import {
  createCompany,
  createLedger,
  LedgerEditError,
  ledgerTree,
  postEntry,
  setCloseDate,
  updateLedger,
} from "../src/index.ts";
import { newTestDb, seedBasicCompany } from "./helpers.ts";

const expense = {
  sortCode: "56000",
  name: "Travel",
  type: "expense" as const,
  subType: "operating",
  normalSide: "debit" as const,
};

describe("createLedger / updateLedger", () => {
  let db: BooksDb;
  beforeAll(async () => {
    db = await newTestDb();
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  const find = async (companyId: string, code: string) => {
    const walk = (nodes: Awaited<ReturnType<typeof ledgerTree>>): Awaited<ReturnType<typeof ledgerTree>> =>
      nodes.flatMap((n) => [n, ...walk(n.children)]);
    return walk(await ledgerTree(db, companyId)).find((l) => l.sortCode === code);
  };

  it("creates a ledger under a parent", async () => {
    const s = await seedBasicCompany(db);
    const { id } = await createLedger(
      db,
      s.companyId,
      { ...expense, parentKey: "54000", openingBalanceCents: 0n },
      "t",
    );
    const row = await find(s.companyId, "56000");
    expect(row?.id).toBe(id);
    expect(row?.parentId).toBe(s.expense);
  });

  it("a parent the business doesn't have is UNKNOWN_LEDGER, and one that would make a loop LEDGER_PARENT_LOOP", async () => {
    const s = await seedBasicCompany(db);
    const { id: other } = await createCompany(db, { name: "Other", booksStartDate: "2025-01-01" });
    await createLedger(db, other, { ...expense, sortCode: "99123" }, "t");
    const unknown = { name: "EntryValidationError", code: "UNKNOWN_LEDGER" };
    for (const parentKey of ["99123", "nope"]) {
      await expect(createLedger(db, s.companyId, { ...expense, parentKey }, "t")).rejects.toMatchObject(unknown);
      await expect(updateLedger(db, s.companyId, s.expense, { parentKey }, "t")).rejects.toMatchObject(unknown);
    }
    expect(await find(s.companyId, "56000")).toBeUndefined();
    await createLedger(db, s.companyId, { ...expense, parentKey: "54000" }, "t");
    for (const parentKey of ["56000", "54000"]) {
      await expect(updateLedger(db, s.companyId, s.expense, { parentKey }, "t")).rejects.toMatchObject({
        name: "EntryValidationError",
        code: "LEDGER_PARENT_LOOP",
        message: "Ledger 54000: that parent would create a parent cycle",
      });
    }
    expect((await find(s.companyId, "54000"))?.parentId).toBeNull();
  });

  it("LEDGER_EXISTS on a duplicate sort code", async () => {
    const s = await seedBasicCompany(db);
    await createLedger(db, s.companyId, expense, "t");
    const err = await createLedger(db, s.companyId, { ...expense, name: "Again" }, "t").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LedgerEditError);
    expect((err as LedgerEditError).code).toBe("LEDGER_EXISTS");
    expect((await find(s.companyId, "56000"))?.name).toBe("Travel");
  });

  it("READ_ONLY_COMPANY on the mirror, for create and update", async () => {
    const { id } = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    await expect(createLedger(db, id, expense, "t")).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    const seeded = await find(id, "80200");
    await expect(updateLedger(db, id, seeded?.id ?? "", { name: "x" }, "t")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
    expect((await find(id, "80200"))?.name).toBe("Retained Earnings");
  });

  it("updates supplied fields only; NOT_FOUND for an unknown or foreign ledger", async () => {
    const s = await seedBasicCompany(db);
    await updateLedger(db, s.companyId, s.expense, { name: "Office", reportCashFlow: true }, "t");
    const row = await find(s.companyId, "54000");
    expect(row).toMatchObject({
      name: "Office",
      sortCode: "54000",
      type: "expense",
      subType: "operating",
      reportCashFlow: true,
    });
    await expect(updateLedger(db, s.companyId, "nope", { name: "x" }, "t")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const other = await seedBasicCompany(db, { name: "Other" });
    await expect(updateLedger(db, other.companyId, s.expense, { name: "x" }, "t")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("LEDGER_LOCKED when the structure lock refuses the change", async () => {
    const s = await seedBasicCompany(db);
    await postEntry(
      db,
      s.companyId,
      {
        date: "2025-02-01",
        description: "sale",
        creationSource: "manual",
        lines: [
          { ledgerId: s.cash, amountCents: 500n },
          { ledgerId: s.revenue, amountCents: -500n },
        ],
      },
      "t",
    );
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    await expect(
      updateLedger(db, s.companyId, s.revenue, { type: "expense", normalSide: "debit" }, "t"),
    ).rejects.toMatchObject({ code: "LEDGER_LOCKED" });
  });

  it("a rename keeps a null subType and every other field, even with closed-period lines", async () => {
    const s = await seedBasicCompany(db);
    const { id } = await createLedger(
      db,
      s.companyId,
      { sortCode: "57000", name: "Misc", type: "expense", normalSide: "debit" },
      "t",
    );
    await postEntry(
      db,
      s.companyId,
      {
        date: "2025-02-01",
        description: "spend",
        creationSource: "manual",
        lines: [
          { ledgerId: id, amountCents: 700n },
          { ledgerId: s.cash, amountCents: -700n },
        ],
      },
      "t",
    );
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    const before = await find(s.companyId, "57000");
    expect(before?.subType).toBeNull();

    await updateLedger(db, s.companyId, id, { name: "Miscellaneous" }, "t");

    const after = await find(s.companyId, "57000");
    expect(after).toEqual({ ...before, name: "Miscellaneous" });
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, id));
    const renames = audits.filter((a) => a.action === "ledger.update" && a.actor === "t");
    const last = renames.at(-1);
    expect(last?.before).toEqual({ name: "Misc" });
    expect(last?.after).toEqual({ name: "Miscellaneous" });
  });
});
