import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, ledgers } from "../src/db/schema.ts";
import {
  balanceSheet,
  completeOnboarding,
  createCompany,
  EntryValidationError,
  importMercuryExport,
  incomeStatement,
  listCompanies,
  postEntry,
  renameCompany,
  STARTER_CHART,
  TAX_CATEGORIES,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";

const PURPOSES = [
  "openingBalances",
  "retainedEarnings",
  "currentYearEarnings",
  "uncatInflow",
  "uncatOutflow",
  "accountTransfers",
  "cardPaymentsInTransit",
];

async function chart(db: BooksDb, companyId: string) {
  return db.select().from(ledgers).where(eq(ledgers.companyId, companyId));
}

async function purposeCounts(db: BooksDb, companyId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const l of await chart(db, companyId)) {
    if (l.requiredPurpose) counts[l.requiredPurpose] = (counts[l.requiredPurpose] ?? 0) + 1;
  }
  return counts;
}

const onePerPurpose = Object.fromEntries(PURPOSES.map((p) => [p, 1]));

describe("starter chart", () => {
  it("has 61 ledgers, unique codes, each with a known tax category and report section", () => {
    expect(STARTER_CHART).toHaveLength(61);
    expect(new Set(STARTER_CHART.map((l) => l.sortCode)).size).toBe(61);
    const sections = new Set([
      "currentAssets",
      "nonCurrentAssets",
      "transfersBetweenAccounts",
      "currentLiabilities",
      "nonCurrentLiabilities",
      "equity",
      "retainedEarnings",
      "operatingRevenues",
      "otherIncome",
      "costOfGoodsSold",
      "operatingExpenses",
      "otherExpenses",
    ]);
    for (const l of STARTER_CHART) {
      expect(TAX_CATEGORIES).toContain(l.taxCategory);
      expect(sections.has(l.subType), `${l.sortCode} ${l.subType}`).toBe(true);
    }
    const side = (code: string) => STARTER_CHART.find((l) => l.sortCode === code)?.normalSide;
    expect([side("16645"), side("32300"), side("37000"), side("41250")]).toEqual(["credit", "debit", "debit", "debit"]);
  });

  it("starter chart seeds every system purpose once", async () => {
    const db = await newTestDb();
    const { id } = await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01", chart: "starter" }, "test");
    expect(await purposeCounts(db, id)).toEqual(onePerPurpose);
    const rows = await chart(db, id);
    expect(rows).toHaveLength(61);
    const parent = rows.find((l) => l.sortCode === "10000");
    expect(parent?.reportCashFlow).toBe(true);
    const audit = await db.select().from(auditLog).where(eq(auditLog.companyId, id));
    expect(audit.map((a) => a.action)).toEqual(["company.create"]);
    expect(audit[0]?.actor).toBe("test");
  });

  it("every starter ledger has a tax category, and the reports run on a fresh starter company", async () => {
    const db = await newTestDb();
    const { id } = await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01", chart: "starter" }, "test");
    const rows = await chart(db, id);
    expect(rows.every((l) => l.taxCategory !== null)).toBe(true);
    expect(rows.find((l) => l.sortCode === "55500")?.taxCategory).toBe("meals");
    const code = (c: string) => rows.find((l) => l.sortCode === c)?.id ?? "";
    await postEntry(
      db,
      id,
      {
        date: "2026-02-01",
        description: "Lunch",
        creationSource: "manual",
        lines: [
          { ledgerId: code("55500"), amountCents: 2500n },
          { ledgerId: code("10000"), amountCents: -2500n },
        ],
      },
      "test",
    );
    const range = { startDate: "2026-01-01", endDate: "2026-03-31", period: "monthly" } as const;
    await expect(balanceSheet(db, id, range)).resolves.toBeDefined();
    const pl = await incomeStatement(db, id, range);
    expect(JSON.stringify(pl.rows, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v))).toContain("Meals");
  });

  it("a Mercury import into a starter company adds no duplicate purposes", async () => {
    const db = await newTestDb();
    const { id } = await createCompany(
      db,
      { name: "Acme", booksStartDate: "2025-01-01", kind: "working", chart: "starter" },
      "test",
    );
    await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId: id, mode: "working", actor: "test" });
    expect(await purposeCounts(db, id)).toEqual(onePerPurpose);
  });

  it("default createCompany is unchanged", async () => {
    const db = await newTestDb();
    const { id } = await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01" });
    const rows = await chart(db, id);
    expect(rows.map((l) => l.sortCode).sort()).toEqual(["80200", "80300"]);
  });
});

describe("companies", () => {
  it("lists non-demo working, then demo, then mirror, then by name, with isDemo and onboardedAt", async () => {
    const db = await newTestDb();
    await createCompany(db, { name: "Mirror", booksStartDate: "2026-01-01", kind: "mirror" });
    await createCompany(db, { name: "A Demo", booksStartDate: "2026-01-01", chart: "starter", isDemo: true });
    await createCompany(db, { name: "Zeta", booksStartDate: "2026-01-01" });
    await createCompany(db, { name: "Beta", booksStartDate: "2026-01-01" });
    const list = await listCompanies(db);
    expect(list.map((c) => c.name)).toEqual(["Beta", "Zeta", "A Demo", "Mirror"]);
    expect(list[2]).toMatchObject({ isDemo: true, onboardedAt: null });
    expect(list[0]).toMatchObject({ isDemo: false, onboardedAt: null });
  });

  it("completeOnboarding sets onboarded_at once, audited", async () => {
    const db = await newTestDb();
    const { id } = await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01", chart: "starter" });
    await completeOnboarding(db, id, "test");
    const first = (await listCompanies(db))[0]?.onboardedAt;
    expect(first).toBeInstanceOf(Date);
    await completeOnboarding(db, id, "test");
    expect((await listCompanies(db))[0]?.onboardedAt).toEqual(first);
    const audit = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, id), eq(auditLog.action, "company.onboarded")));
    expect(audit).toHaveLength(1);
  });

  it("renameCompany trims, validates, audits, and refuses the mirror", async () => {
    const db = await newTestDb();
    const { id } = await createCompany(db, { name: "Working books", booksStartDate: "2026-01-01" });
    const renamed = await renameCompany(db, id, "  Fictional Studio LLC ", "test");
    expect(renamed.name).toBe("Fictional Studio LLC");
    const [audit] = await db.select().from(auditLog).where(eq(auditLog.action, "company.rename"));
    expect(audit).toMatchObject({ before: { name: "Working books" }, after: { name: "Fictional Studio LLC" } });
    await expect(renameCompany(db, id, "   ", "test")).rejects.toThrow(/1–120/);
    await expect(renameCompany(db, id, "x".repeat(121), "test")).rejects.toThrow(/1–120/);
    const mirror = await createCompany(db, { name: "Mercury mirror", booksStartDate: "2026-01-01", kind: "mirror" });
    await expect(renameCompany(db, mirror.id, "Other", "test")).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    await expect(renameCompany(db, mirror.id, "Other", "test")).rejects.toBeInstanceOf(EntryValidationError);
  });
});
