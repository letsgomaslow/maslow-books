import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { balanceSheet, postEntry, trialBalance } from "../src/index.ts";
import { newTestDb, seedMiniCompany } from "./helpers.ts";

const Q1 = { startDate: "2026-01-01", endDate: "2026-03-31", period: "monthly" } as const;

describe("reports of one company ignore another company's books", () => {
  let db: BooksDb;
  beforeAll(async () => {
    db = await newTestDb();
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  it("trial balance and balance sheet of A are unchanged by B's entries", async () => {
    const a = await seedMiniCompany(db);
    const tbBefore = await trialBalance(db, a.companyId, { asOf: "2026-03-31" });
    const bsBefore = await balanceSheet(db, a.companyId, Q1);

    const b = await seedMiniCompany(db);
    await postEntry(
      db,
      b.companyId,
      {
        date: "2026-02-15",
        description: "B only",
        creationSource: "manual",
        lines: [
          { ledgerId: b.ledger("1101"), amountCents: 987_65n },
          { ledgerId: b.ledger("41000"), amountCents: -987_65n },
        ],
      },
      "test",
    );

    expect(await trialBalance(db, a.companyId, { asOf: "2026-03-31" })).toEqual(tbBefore);
    expect(await balanceSheet(db, a.companyId, Q1)).toEqual(bsBefore);
    const tbB = await trialBalance(db, b.companyId, { asOf: "2026-03-31" });
    expect(tbB.totalDebits).toBe(tbBefore.totalDebits + 987_65n);
    expect(tbB.totalDebits).toBe(tbB.totalCredits);
  });
});
