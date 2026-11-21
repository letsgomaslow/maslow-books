import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, journalEntries } from "../src/db/schema.ts";
import {
  EntryValidationError,
  createCompany,
  ledgerTree,
  postEntry,
  postPriorPeriodCorrection,
  setCloseDate,
  upsertLedgers,
} from "../src/index.ts";
import { newTestDb, seedBasicCompany } from "./helpers.ts";

let db: BooksDb;
beforeEach(async () => {
  db = await newTestDb();
});
afterEach(async () => {
  await db.$client.close();
});

async function codeOf(run: Promise<unknown>): Promise<string | undefined> {
  const err = await run.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(EntryValidationError);
  return (err as EntryValidationError).code;
}

describe("postEntry", () => {
  it("posts a balanced entry and writes exactly one entry.post audit row", async () => {
    const s = await seedBasicCompany(db);
    const { id } = await postEntry(
      db,
      s.companyId,
      {
        date: "2026-02-01",
        description: "Sale",
        creationSource: "manual",
        lines: [
          { ledgerId: s.cash, amountCents: 1000n },
          { ledgerId: s.revenue, amountCents: -1000n },
        ],
      },
      "tester",
    );
    const audit = await db.select().from(auditLog).where(eq(auditLog.action, "entry.post"));
    expect(audit).toHaveLength(1);
    expect(audit[0]?.entityId).toBe(id);
    expect(audit[0]?.actor).toBe("tester");
  });

  it("throws structured validation errors before touching the database", async () => {
    const s = await seedBasicCompany(db);
    const other = await seedBasicCompany(db, { name: "Other" });
    const base = { date: "2026-02-01", description: "x", creationSource: "manual" };
    const two = (a: string, b: string, amt = 100n) => [
      { ledgerId: a, amountCents: amt },
      { ledgerId: b, amountCents: -amt },
    ];
    expect(await codeOf(postEntry(db, s.companyId, { ...base, lines: [{ ledgerId: s.cash, amountCents: 5n }] }, "t"))).toBe("TOO_FEW_LINES");
    expect(
      await codeOf(postEntry(db, s.companyId, { ...base, lines: [{ ledgerId: s.cash, amountCents: 100n }, { ledgerId: s.revenue, amountCents: -90n }] }, "t")),
    ).toBe("UNBALANCED");
    expect(await codeOf(postEntry(db, s.companyId, { ...base, lines: two(s.cash, other.revenue) }, "t"))).toBe("UNKNOWN_LEDGER");
    expect(await codeOf(postEntry(db, s.companyId, { ...base, lines: two(s.cash, "nope") }, "t"))).toBe("UNKNOWN_LEDGER");
    expect(
      await codeOf(postEntry(db, s.companyId, { ...base, lines: [...two(s.cash, s.revenue), { ledgerId: s.expense, amountCents: 0n }] }, "t")),
    ).toBe("ZERO_LINE");
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    expect(await codeOf(postEntry(db, s.companyId, { ...base, date: "2025-12-31", lines: two(s.cash, s.revenue) }, "t"))).toBe("CLOSED_PERIOD");

    expect(await db.select().from(journalEntries)).toHaveLength(0);
    expect(await db.select().from(auditLog).where(eq(auditLog.action, "entry.post"))).toHaveLength(0);
  });
});

describe("setCloseDate", () => {
  it("audits before/after and locks the period; null clears it", async () => {
    const s = await seedBasicCompany(db);
    await setCloseDate(db, s.companyId, "2025-12-31", "tester");
    const [row] = await db.select().from(auditLog).where(eq(auditLog.action, "company.set_close_date"));
    expect(row?.before).toEqual({ closeDate: null });
    expect(row?.after).toEqual({ closeDate: "2025-12-31" });

    const entry = {
      date: "2025-12-31",
      description: "x",
      creationSource: "manual",
      lines: [
        { ledgerId: s.cash, amountCents: 100n },
        { ledgerId: s.revenue, amountCents: -100n },
      ],
    };
    expect(await codeOf(postEntry(db, s.companyId, entry, "t"))).toBe("CLOSED_PERIOD");
    await setCloseDate(db, s.companyId, null, "tester");
    await expect(postEntry(db, s.companyId, entry, "t")).resolves.toHaveProperty("id");
  });
});

describe("postPriorPeriodCorrection", () => {
  const lines = (s: { cash: string; revenue: string }) => [
    { ledgerId: s.cash, amountCents: 50n },
    { ledgerId: s.revenue, amountCents: -50n },
  ];

  it("posts on the first open day, flagged, leaving the original untouched", async () => {
    const s = await seedBasicCompany(db);
    const orig = await postEntry(db, s.companyId, { date: "2025-08-01", description: "Old", creationSource: "manual", lines: lines(s) }, "t");
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    const before = await db.select().from(journalEntries).where(eq(journalEntries.id, orig.id));

    const fix = await postPriorPeriodCorrection(db, s.companyId, { correctsEntryId: orig.id, lines: lines(s), note: "typo" }, "t");
    const [row] = await db.select().from(journalEntries).where(eq(journalEntries.id, fix.id));
    expect(row?.entryDate).toBe("2026-01-01");
    expect(row?.priorPeriodCorrection).toBe(true);
    expect(row?.correctsEntryId).toBe(orig.id);
    expect(row?.creationSource).toBe("correction");
    expect(row?.description).toContain("typo");
    expect(await db.select().from(journalEntries).where(eq(journalEntries.id, orig.id))).toEqual(before);
  });

  it("rejects an explicit date inside the closed period", async () => {
    const s = await seedBasicCompany(db);
    const orig = await postEntry(db, s.companyId, { date: "2025-08-01", description: "Old", creationSource: "manual", lines: lines(s) }, "t");
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    expect(
      await codeOf(postPriorPeriodCorrection(db, s.companyId, { correctsEntryId: orig.id, date: "2025-12-15", lines: lines(s), note: "n" }, "t")),
    ).toBe("CLOSED_PERIOD");
  });
});

describe("chart", () => {
  it("nests 54020 under 54000 via parentKey, and upsert does not duplicate", async () => {
    const { id } = await createCompany(db, { name: "C", booksStartDate: "2025-01-01" });
    const input = [
      { sortCode: "54020", name: "Software", type: "expense" as const, subType: "opex", normalSide: "debit" as const, parentKey: "54000" },
      { sortCode: "54000", name: "Opex", type: "expense" as const, subType: "opex", normalSide: "debit" as const },
    ];
    const first = await upsertLedgers(db, id, input);
    const second = await upsertLedgers(db, id, input.map((l) => ({ ...l, name: `${l.name}!` })));
    expect(second).toEqual(first);
    const tree = await ledgerTree(db, id);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.sortCode).toBe("54000");
    expect(tree[0]?.name).toBe("Opex!");
    expect(tree[0]?.children.map((c) => c.sortCode)).toEqual(["54020"]);
  });

  it("keys by extBooksId when present", async () => {
    const { id } = await createCompany(db, { name: "C", booksStartDate: "2025-01-01" });
    const m = await upsertLedgers(db, id, [
      { extBooksId: "ext-1", sortCode: "1", name: "A", type: "asset", subType: "cash", normalSide: "debit" },
    ]);
    expect([...m.keys()]).toEqual(["ext-1"]);
  });
});
