import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, ledgers } from "../src/db/schema.ts";
import {
  balanceSheet,
  createCompany,
  getCloseDate,
  importMercuryExport,
  type ReportRow,
  reportMercuryChanges,
  upsertLedgers,
} from "../src/index.ts";
import {
  addExportEntry,
  booksSnapshot,
  editLedger,
  MINI_EXPORT,
  MINI_LEDGERS,
  newTestDb,
  recategorizeExportEntry,
  withFixtureCopy,
} from "./helpers.ts";

async function importInto(db: BooksDb, mode: "mirror" | "working", exportDir = MINI_EXPORT): Promise<string> {
  const { id: companyId } = await createCompany(db, { name: `Mini ${mode}`, booksStartDate: "2025-01-01", kind: mode });
  await importMercuryExport(db, { exportDir, companyId, mode, actor: "test" });
  return companyId;
}

async function ledgerByCode(db: BooksDb, companyId: string, sortCode: string) {
  const [row] = await db
    .select()
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, sortCode)));
  if (!row) throw new Error(`No ledger ${sortCode}`);
  return row;
}

async function ledgerUpdates(db: BooksDb, companyId: string) {
  return db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, "ledger.update")));
}

/** Mercury's nulls on Dec 28: 54020 loses its parent, 19000 its purpose and required flag, 1101 its account type. */
async function nullLedgerFields(dir: string): Promise<void> {
  await editLedger(dir, "54020", { parentId: null });
  await editLedger(dir, "19000", { requiredLedgerPurpose: null, isRequired: null });
  await editLedger(dir, "1101", { financialAccountType: null });
}

describe("a mirror refresh clears the ledger fields Mercury nulls", () => {
  let db: BooksDb;
  beforeEach(async () => {
    db = await newTestDb();
  });
  afterEach(async () => {
    await closeDatabase(db);
  });

  it("mirror refresh clears nulled fields", async () => {
    const mirror = await importInto(db, "mirror");
    const software = await ledgerByCode(db, mirror, "54020");
    const transfers = await ledgerByCode(db, mirror, "19000");
    const checking = await ledgerByCode(db, mirror, "1101");
    expect(await ledgerUpdates(db, mirror)).toHaveLength(0);
    await withFixtureCopy(nullLedgerFields, async (dir) => {
      await importMercuryExport(db, { exportDir: dir, companyId: mirror, mode: "mirror", actor: "test" });
    });
    expect((await ledgerByCode(db, mirror, "54020")).parentId).toBeNull();
    expect(await ledgerByCode(db, mirror, "19000")).toMatchObject({ requiredPurpose: null, isRequired: false });
    expect((await ledgerByCode(db, mirror, "1101")).financialAccountType).toBeNull();

    const updates = await ledgerUpdates(db, mirror);
    const byLedger = new Map(updates.map((u) => [u.entityId, u]));
    expect(updates).toHaveLength(3);
    expect(byLedger.get(software.id)?.before).toEqual({ parentId: software.parentId });
    expect(byLedger.get(transfers.id)?.before).toEqual({ requiredPurpose: "accountTransfers", isRequired: true });
    expect(byLedger.get(checking.id)?.before).toMatchObject({ financialAccountType: "bankAccount" });
  });

  it("mirror refresh clears a structure-locked ledger's parent", async () => {
    const mirror = await importInto(db, "mirror");
    expect(await getCloseDate(db, mirror)).toBe("2026-03-31");
    const software = await ledgerByCode(db, mirror, "54020");
    expect(software.parentId).not.toBeNull();
    const locked = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id
      where jl.ledger_id = ${software.id} and je.entry_date <= '2026-03-31'`);
    expect(locked.rows[0]?.n).toBeGreaterThan(0);
    await withFixtureCopy(nullLedgerFields, async (dir) => {
      const refreshed = await importMercuryExport(db, {
        exportDir: dir,
        companyId: mirror,
        mode: "mirror",
        actor: "t",
      });
      expect(refreshed.replacedExisting).toBe(true);
    });
    const after = await ledgerByCode(db, mirror, "54020");
    expect(after.id).toBe(software.id);
    expect(after.parentId).toBeNull();
  });

  it("working re-run ignores fields Mercury nulled", async () => {
    const working = await importInto(db, "working");
    const software = await ledgerByCode(db, working, "54020");
    expect(software.parentId).not.toBeNull();
    await withFixtureCopy(nullLedgerFields, async (dir) => {
      const again = await importMercuryExport(db, { exportDir: dir, companyId: working, mode: "working", actor: "t" });
      expect(again).toMatchObject({ entries: 0, ledgers: 0, skippedExisting: 9 });
    });
    expect((await ledgerByCode(db, working, "54020")).parentId).toBe(software.parentId);
    expect((await ledgerByCode(db, working, "19000")).requiredPurpose).toBe("accountTransfers");
    expect((await ledgerByCode(db, working, "1101")).financialAccountType).toBe("bankAccount");
  });

  it("upsertLedgers with parentKey null clears the parent", async () => {
    const { id: companyId } = await createCompany(db, { name: "Open", booksStartDate: "2025-01-01" });
    await upsertLedgers(db, companyId, MINI_LEDGERS);
    const software = await ledgerByCode(db, companyId, "54020");
    const technology = await ledgerByCode(db, companyId, "54000");
    expect(software.parentId).toBe(technology.id);
    const input = MINI_LEDGERS.find((l) => l.sortCode === "54020");
    if (!input) throw new Error("MINI_LEDGERS changed");
    await upsertLedgers(db, companyId, [{ ...input, parentKey: null }], "test");
    expect((await ledgerByCode(db, companyId, "54020")).parentId).toBeNull();
    const updates = await ledgerUpdates(db, companyId);
    expect(updates.map((u) => [u.entityId, u.before, u.after])).toEqual([
      [software.id, { parentId: technology.id }, { parentId: null }],
    ]);
  });
});

/** The Dec 28 export, rehearsed: Mercury's nulls, E8 recategorized, and one new 2026-03-20 entry. */
async function v2Export(dir: string): Promise<void> {
  await nullLedgerFields(dir);
  await recategorizeExportEntry(dir, "E8", "59900", "55500");
  await addExportEntry(dir, {
    label: "E13",
    date: "2026-03-20",
    lines: [
      ["55500", "debit", 9.99],
      ["1101", "credit", 9.99],
    ],
  });
}

function topTotal(rows: ReportRow[], name: string): bigint {
  const row = rows.find((r) => r.name === name);
  if (!row) throw new Error(`No balance sheet row ${name}`);
  return row.totalAmounts[0] ?? 0n;
}

describe("Dec 28 refresh rehearsal", () => {
  let db: BooksDb;
  let mirror: string;
  let working: string;
  beforeEach(async () => {
    db = await newTestDb();
    mirror = await importInto(db, "mirror");
    working = await importInto(db, "working");
  });
  afterEach(async () => {
    await closeDatabase(db);
  });

  it("public upsertLedgers refuses the mirror", async () => {
    const before = await ledgerByCode(db, mirror, "55500");
    const input = { sortCode: "55500", name: "Team meals", type: "expense", normalSide: "debit" } as const;
    await expect(upsertLedgers(db, mirror, [input], "test")).rejects.toMatchObject({
      name: "EntryValidationError",
      code: "READ_ONLY_COMPANY",
    });
    expect(await ledgerByCode(db, mirror, "55500")).toEqual(before);
  });

  it("rehearsal: v2 export refreshes the mirror and leaves the working books alone", async () => {
    const workingBefore = await booksSnapshot(db, working);
    await withFixtureCopy(v2Export, async (dir) => {
      const report = await reportMercuryChanges(db, working, dir);
      expect(report.changes.map((c) => [c.description, c.kind])).toEqual([["E8 Unknown Merchant", "recategorized"]]);
      expect(report.newInExport).toEqual({ count: 1, firstDate: "2026-03-20", lastDate: "2026-03-20" });

      const refreshed = await importMercuryExport(db, {
        exportDir: dir,
        companyId: mirror,
        mode: "mirror",
        actor: "t",
      });
      expect(refreshed).toMatchObject({ replacedExisting: true, closeDate: "2026-03-31", entries: 10 });
    });
    expect(await getCloseDate(db, mirror)).toBe("2026-03-31");
    expect((await ledgerByCode(db, mirror, "54020")).parentId).toBeNull();
    expect(await ledgerByCode(db, mirror, "19000")).toMatchObject({ requiredPurpose: null, isRequired: false });
    expect((await ledgerByCode(db, mirror, "1101")).financialAccountType).toBeNull();

    const march = await balanceSheet(db, mirror, { startDate: "2026-03-01", endDate: "2026-03-31", period: "monthly" });
    const assets = topTotal(march.rows, "Asset");
    expect(assets).not.toBe(0n);
    expect(assets).toBe(topTotal(march.rows, "Liability") + topTotal(march.rows, "Equity"));

    expect(await booksSnapshot(db, working)).toBe(workingBefore);
  });

  it("report is the same before and after the mirror refresh", async () => {
    await withFixtureCopy(v2Export, async (dir) => {
      const before = await reportMercuryChanges(db, working, dir);
      await importMercuryExport(db, { exportDir: dir, companyId: mirror, mode: "mirror", actor: "t" });
      expect(await reportMercuryChanges(db, working, dir)).toEqual(before);
    });
  });
});
