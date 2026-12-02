import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { journalEntries, ledgers } from "../src/db/schema.ts";
import {
  createCompany,
  ImportError,
  importMercuryExport,
  recategorizeEntry,
  reportMercuryChanges,
} from "../src/index.ts";
import { addExportEntry, MINI_EXPORT, newTestDb, recategorizeExportEntry, withFixtureCopy } from "./helpers.ts";

async function importInto(db: BooksDb, mode: "mirror" | "working"): Promise<string> {
  const { id: companyId } = await createCompany(db, { name: `Mini ${mode}`, booksStartDate: "2025-01-01", kind: mode });
  await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId, mode, actor: "test" });
  return companyId;
}

async function count(db: BooksDb, table: string, companyId: string): Promise<number> {
  const result = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)} where company_id = ${companyId}`,
  );
  return result.rows[0]?.n ?? -1;
}

async function entryByLabel(db: BooksDb, companyId: string, label: string) {
  const rows = await db.select().from(journalEntries).where(eq(journalEntries.companyId, companyId));
  const row = rows.find((r) => (r.description ?? "").split(" ")[0] === label);
  if (!row) throw new Error(`No entry ${label}`);
  return row;
}

async function ledgerId(db: BooksDb, companyId: string, sortCode: string): Promise<string> {
  const [row] = await db
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, sortCode)));
  if (!row) throw new Error(`No ledger ${sortCode}`);
  return row.id;
}

const moveE8 = (dir: string) => recategorizeExportEntry(dir, "E8", "59900", "55500");

/** Removes E7's record from February and its bank transaction from transactions/. */
async function removeE7(dir: string): Promise<void> {
  const feb = join(dir, "journal-entries/2026-02.jsonl");
  const records = (await readFile(feb, "utf8")).split("\n").filter((l) => l.trim() !== "");
  const e7 = records.find((r) => r.includes('"description":"E7'));
  if (!e7) throw new Error("fixture changed: no E7 in February");
  const txIds = (JSON.parse(e7) as { lineEntries: { transactionId: string | null }[] }).lineEntries
    .map((l) => l.transactionId)
    .filter((id) => id !== null);
  await writeFile(feb, `${records.filter((r) => r !== e7).join("\n")}\n`);
  const txRoot = join(dir, "transactions");
  for (const account of await readdir(txRoot)) {
    const file = join(txRoot, account, "2026.jsonl");
    const rows = (await readFile(file, "utf8")).split("\n").filter((l) => l.trim() !== "");
    const kept = rows.filter((r) => !txIds.includes((JSON.parse(r) as { id: string }).id));
    await writeFile(file, kept.length === 0 ? "" : `${kept.join("\n")}\n`);
  }
}

describe("reportMercuryChanges", () => {
  let db: BooksDb;
  let working: string;
  beforeEach(async () => {
    db = await newTestDb();
    working = await importInto(db, "working");
  });
  afterEach(async () => {
    await closeDatabase(db);
  });

  it("an unchanged export reports 0 changes", async () => {
    const report = await reportMercuryChanges(db, working, MINI_EXPORT);
    expect(report).toMatchObject({
      exportDir: MINI_EXPORT,
      exportEnd: "2026-03-31",
      workingCompanyId: working,
      since: "2026-01-01",
      changes: [],
      newInExport: { count: 0, firstDate: null, lastDate: null },
      unchanged: 4,
    });
  });

  it("a 2026 recategorization is reported", async () => {
    const e8 = await entryByLabel(db, working, "E8");
    await withFixtureCopy(moveE8, async (dir) => {
      const report = await reportMercuryChanges(db, working, dir);
      expect(report.changes).toHaveLength(1);
      expect(report.changes[0]).toMatchObject({
        extBooksId: e8.extBooksId,
        entryId: e8.id,
        date: "2026-02-10",
        description: "E8 Unknown Merchant",
        kind: "recategorized",
        ours: [{ ledgerCode: "59900", ledgerName: "Uncategorized Cash Outflow", amountCents: 750n }],
        theirs: [{ ledgerCode: "55500", ledgerName: "Meals", amountCents: 750n }],
        locked: false,
      });
      expect(report.unchanged).toBe(3);
    });
  });

  it("a swap between two expense ledgers is reported", async () => {
    await withFixtureCopy(
      (dir) => recategorizeExportEntry(dir, "E6", "54020", "55500"),
      async (dir) => {
        const { changes } = await reportMercuryChanges(db, working, dir);
        expect(changes.map((c) => [c.description, c.kind])).toEqual([["E6 Placeholder Software", "recategorized"]]);
        expect(changes[0]?.ours.map((l) => [l.ledgerCode, l.amountCents])).toEqual([["54020", 2000n]]);
        expect(changes[0]?.theirs.map((l) => [l.ledgerCode, l.amountCents])).toEqual([["55500", 2000n]]);
      },
    );
  });

  it("entries edited in the app are reported separately", async () => {
    const e9 = await entryByLabel(db, working, "E9");
    const debt = await ledgerId(db, working, "24500");
    await recategorizeEntry(db, working, e9.id, [{ ledgerId: debt, amountCents: -25000n }], "test");
    await withFixtureCopy(
      (dir) => recategorizeExportEntry(dir, "E9", "32200", "41000"),
      async (dir) => {
        const { changes } = await reportMercuryChanges(db, working, dir);
        expect(changes).toHaveLength(1);
        expect(changes[0]).toMatchObject({
          entryId: e9.id,
          kind: "editedInApp",
          ours: [{ ledgerCode: "24500", amountCents: -25000n }],
          theirs: [{ ledgerCode: "41000", amountCents: -25000n }],
        });
      },
    );
  });

  it("2025 entries are not compared", async () => {
    await withFixtureCopy(
      (dir) => recategorizeExportEntry(dir, "E4", "21000", "24500"),
      async (dir) => {
        const report = await reportMercuryChanges(db, working, dir);
        expect(report.changes).toEqual([]);
        expect(report.unchanged).toBe(4);
      },
    );
  });

  it("new export entries are counted, not imported", async () => {
    const before = await count(db, "journal_entries", working);
    const add = (dir: string) =>
      addExportEntry(dir, {
        label: "E12",
        date: "2026-03-15",
        lines: [
          ["55500", "debit", 12.5],
          ["1101", "credit", 12.5],
        ],
      });
    await withFixtureCopy(add, async (dir) => {
      const report = await reportMercuryChanges(db, working, dir);
      expect(report.newInExport).toEqual({ count: 1, firstDate: "2026-03-15", lastDate: "2026-03-15" });
      expect(report.changes).toEqual([]);
    });
    expect(await count(db, "journal_entries", working)).toBe(before);
  });

  it("missing entries are reported", async () => {
    const e7 = await entryByLabel(db, working, "E7");
    await withFixtureCopy(removeE7, async (dir) => {
      const { changes } = await reportMercuryChanges(db, working, dir);
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ entryId: e7.id, kind: "missingFromExport", theirs: [] });
      expect(changes[0]?.ours.map((l) => [l.ledgerCode, l.amountCents])).toEqual([["19000", 15000n]]);
    });
  });

  it("marks changes dated on or before the working close date as locked", async () => {
    await db.execute(sql`update companies set close_date = '2026-02-28' where id = ${working}`);
    await withFixtureCopy(moveE8, async (dir) => {
      const { changes } = await reportMercuryChanges(db, working, dir);
      expect(changes.map((c) => c.locked)).toEqual([true]);
    });
  });

  it("refuses the mirror", async () => {
    const mirror = await importInto(db, "mirror");
    await expect(reportMercuryChanges(db, mirror, MINI_EXPORT)).rejects.toMatchObject({
      name: "ImportError",
      code: "COMPANY_KIND_MISMATCH",
    });
  });

  it("a working re-run's refusal carries the report", async () => {
    const audits = await count(db, "audit_log", working);
    await withFixtureCopy(moveE8, async (dir) => {
      const rerun = importMercuryExport(db, { exportDir: dir, companyId: working, mode: "working", actor: "t" });
      const error = await rerun.then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ImportError);
      if (!(error instanceof ImportError)) return;
      expect(error.code).toBe("WORKING_REIMPORT_WOULD_CHANGE");
      expect(error.details?.report.changes).toHaveLength(1);
      expect(error.details?.report.changes[0]?.kind).toBe("recategorized");
    });
    expect(await count(db, "audit_log", working)).toBe(audits);
  });

  const rerun = (dir: string) =>
    importMercuryExport(db, { exportDir: dir, companyId: working, mode: "working", actor: "t" });

  it("an editedInApp-only difference does not refuse a working re-run", async () => {
    const e9 = await entryByLabel(db, working, "E9");
    const debt = await ledgerId(db, working, "24500");
    await recategorizeEntry(db, working, e9.id, [{ ledgerId: debt, amountCents: -25000n }], "test");
    await withFixtureCopy(
      (dir) => recategorizeExportEntry(dir, "E9", "32200", "41000"),
      async (dir) => {
        expect((await reportMercuryChanges(db, working, dir)).changes.map((c) => c.kind)).toEqual(["editedInApp"]);
        await expect(rerun(dir)).resolves.toMatchObject({ entries: 0, skippedExisting: 9 });
      },
    );
  });

  it("a missingFromExport entry refuses a working re-run", async () => {
    await withFixtureCopy(removeE7, async (dir) => {
      await expect(rerun(dir)).rejects.toMatchObject({
        code: "WORKING_REIMPORT_WOULD_CHANGE",
        details: { report: { changes: [{ kind: "missingFromExport" }] } },
      });
    });
  });
});

/** Marks E8's bank transaction as `user`-categorized in Mercury (Mercury emits that method too). */
async function markE8UserCategorized(dir: string): Promise<void> {
  const file = join(dir, "transactions/7cba519f-8082-4bf6-a875-e6a93117e599/2026.jsonl");
  const text = await readFile(file, "utf8");
  const e8 = '"description":"Unknown Merchant"';
  const lines = text
    .split("\n")
    .map((l) =>
      l.includes(e8) ? l.replace('"categorizationMethod":"uncategorized"', '"categorizationMethod":"user"') : l,
    );
  if (!lines.some((l) => l.includes(e8) && l.includes('"categorizationMethod":"user"'))) {
    throw new Error("fixture changed: E8's transaction not found");
  }
  await writeFile(file, lines.join("\n"));
}

describe("Mercury's own `user` categorization", () => {
  it("an entry imported as `user` that Mercury recategorizes is `recategorized` and refuses", async () => {
    const db = await newTestDb();
    try {
      await withFixtureCopy(markE8UserCategorized, async (base) => {
        const { id: working } = await createCompany(db, { name: "W", booksStartDate: "2025-01-01", kind: "working" });
        await importMercuryExport(db, { exportDir: base, companyId: working, mode: "working", actor: "test" });
        expect((await entryByLabel(db, working, "E8")).categorizationMethod).toBe("user");
        const v2 = async (dir: string) => {
          await markE8UserCategorized(dir);
          await moveE8(dir);
        };
        await withFixtureCopy(v2, async (dir) => {
          const { changes } = await reportMercuryChanges(db, working, dir);
          expect(changes.map((c) => [c.description, c.kind])).toEqual([["E8 Unknown Merchant", "recategorized"]]);
          await expect(
            importMercuryExport(db, { exportDir: dir, companyId: working, mode: "working", actor: "t" }),
          ).rejects.toMatchObject({ code: "WORKING_REIMPORT_WOULD_CHANGE" });
        });
      });
    } finally {
      await closeDatabase(db);
    }
  });
});
