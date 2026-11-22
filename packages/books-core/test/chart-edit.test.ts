import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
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
    await db.$client.close();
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
});
