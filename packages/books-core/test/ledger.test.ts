import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, journalEntries, ledgers } from "../src/db/schema.ts";
import {
  balanceSheet,
  createCompany,
  EntryValidationError,
  LedgerEditError,
  ledgerTree,
  listCompanies,
  NotFoundError,
  postEntry,
  postPriorPeriodCorrection,
  setCloseDate,
  upsertLedgers,
} from "../src/index.ts";
import { loadCompany } from "../src/ledger/company-state.ts";
import { newTestDb, seedBasicCompany } from "./helpers.ts";

let db: BooksDb;
beforeEach(async () => {
  db = await newTestDb();
});
afterEach(async () => {
  await closeDatabase(db);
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
    expect(
      await codeOf(postEntry(db, s.companyId, { ...base, lines: [{ ledgerId: s.cash, amountCents: 5n }] }, "t")),
    ).toBe("TOO_FEW_LINES");
    expect(
      await codeOf(
        postEntry(
          db,
          s.companyId,
          {
            ...base,
            lines: [
              { ledgerId: s.cash, amountCents: 100n },
              { ledgerId: s.revenue, amountCents: -90n },
            ],
          },
          "t",
        ),
      ),
    ).toBe("UNBALANCED");
    expect(await codeOf(postEntry(db, s.companyId, { ...base, lines: two(s.cash, other.revenue) }, "t"))).toBe(
      "UNKNOWN_LEDGER",
    );
    expect(await codeOf(postEntry(db, s.companyId, { ...base, lines: two(s.cash, "nope") }, "t"))).toBe(
      "UNKNOWN_LEDGER",
    );
    expect(
      await codeOf(
        postEntry(
          db,
          s.companyId,
          { ...base, lines: [...two(s.cash, s.revenue), { ledgerId: s.expense, amountCents: 0n }] },
          "t",
        ),
      ),
    ).toBe("ZERO_LINE");
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    expect(
      await codeOf(postEntry(db, s.companyId, { ...base, date: "2025-12-31", lines: two(s.cash, s.revenue) }, "t")),
    ).toBe("CLOSED_PERIOD");

    expect(await db.select().from(journalEntries)).toHaveLength(0);
    expect(await db.select().from(auditLog).where(eq(auditLog.action, "entry.post"))).toHaveLength(0);
  });
});

describe("an unknown business", () => {
  it("is NOT_FOUND for a read and for a write that locks it", async () => {
    const db = await newTestDb();
    const lines = [
      { ledgerId: "a", amountCents: 100n },
      { ledgerId: "b", amountCents: -100n },
    ];
    const input = { date: "2026-01-05", description: "x", creationSource: "manual", lines };
    await expect(loadCompany(db, "nobody")).rejects.toBeInstanceOf(NotFoundError);
    await expect(postEntry(db, "nobody", input, "test")).rejects.toBeInstanceOf(NotFoundError);
    await closeDatabase(db);
  });
});

describe("postEntry dates", () => {
  it("rejects a date that is not a real YYYY-MM-DD calendar date with INVALID_DATE", async () => {
    const s = await seedBasicCompany(db);
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    const lines = [
      { ledgerId: s.cash, amountCents: 100n },
      { ledgerId: s.revenue, amountCents: -100n },
    ];
    for (const date of ["2025-6-1", "2026-02-30", "2026-13-01", "20260201", "2026-02-01T00:00:00Z", ""]) {
      const run = postEntry(db, s.companyId, { date, description: "x", creationSource: "manual", lines }, "t");
      expect(await codeOf(run), date).toBe("INVALID_DATE");
    }
    expect(await db.select().from(journalEntries)).toHaveLength(0);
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
    const orig = await postEntry(
      db,
      s.companyId,
      { date: "2025-08-01", description: "Old", creationSource: "manual", lines: lines(s) },
      "t",
    );
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    const before = await db.select().from(journalEntries).where(eq(journalEntries.id, orig.id));

    const fix = await postPriorPeriodCorrection(
      db,
      s.companyId,
      { correctsEntryId: orig.id, lines: lines(s), note: "typo" },
      "t",
    );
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
    const orig = await postEntry(
      db,
      s.companyId,
      { date: "2025-08-01", description: "Old", creationSource: "manual", lines: lines(s) },
      "t",
    );
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    expect(
      await codeOf(
        postPriorPeriodCorrection(
          db,
          s.companyId,
          { correctsEntryId: orig.id, date: "2025-12-15", lines: lines(s), note: "n" },
          "t",
        ),
      ),
    ).toBe("CLOSED_PERIOD");
  });
});

describe("chart", () => {
  it("nests 54020 under 54000 via parentKey, and upsert does not duplicate", async () => {
    const { id } = await createCompany(db, { name: "C", booksStartDate: "2025-01-01" });
    const input = [
      {
        sortCode: "54020",
        name: "Software",
        type: "expense" as const,
        subType: "opex",
        normalSide: "debit" as const,
        parentKey: "54000",
      },
      { sortCode: "54000", name: "Opex", type: "expense" as const, subType: "opex", normalSide: "debit" as const },
    ];
    const first = await upsertLedgers(db, id, input);
    const second = await upsertLedgers(
      db,
      id,
      input.map((l) => ({ ...l, name: `${l.name}!` })),
    );
    expect(second).toEqual(first);
    const tree = (await ledgerTree(db, id)).filter((n) => n.requiredPurpose === null);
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

describe("upsertLedgers partial updates and mixed keys", () => {
  const base = { type: "asset" as const, subType: "cash", normalSide: "debit" as const };

  it("keeps stored fields the re-run omits", async () => {
    const { id } = await createCompany(db, { name: "C", booksStartDate: "2025-01-01" });
    const m = await upsertLedgers(db, id, [
      {
        ...base,
        sortCode: "1",
        name: "A",
        openingBalanceCents: 500n,
        isRequired: true,
        reportCashFlow: true,
        requiredPurpose: "uncatInflow",
        financialAccountType: "checking",
        extBooksId: "e1",
      },
    ]);
    await upsertLedgers(db, id, [{ ...base, sortCode: "1", name: "A2", extBooksId: "e1" }]);
    const [row] = await db
      .select()
      .from(ledgers)
      .where(eq(ledgers.id, m.get("e1") ?? ""));
    expect(row).toMatchObject({
      name: "A2",
      openingBalanceCents: 500n,
      isRequired: true,
      reportCashFlow: true,
      requiredPurpose: "uncatInflow",
      financialAccountType: "checking",
      extBooksId: "e1",
    });
  });

  it("matches an extBooksId ledger by sortCode alone and resolves parentKey by either key", async () => {
    const { id } = await createCompany(db, { name: "C", booksStartDate: "2025-01-01" });
    const first = await upsertLedgers(db, id, [
      { ...base, sortCode: "54000", name: "Opex", extBooksId: "ext-opex" },
      { ...base, sortCode: "54020", name: "Sw" },
    ]);
    const second = await upsertLedgers(db, id, [
      { ...base, sortCode: "54000", name: "Opex2" },
      { ...base, sortCode: "54020", name: "Sw", parentKey: "ext-opex" },
    ]);
    // Two upserted ledgers plus the two seeded earnings ledgers.
    expect(await db.select().from(ledgers)).toHaveLength(4);
    expect(second.get("54000")).toBe(first.get("ext-opex"));
    const third = await upsertLedgers(db, id, [{ ...base, sortCode: "54020", name: "Sw", parentKey: "54000" }]);
    expect(third.get("54020")).toBe(first.get("54020"));
    const tree = (await ledgerTree(db, id)).filter((n) => n.requiredPurpose === null);
    expect(tree[0]?.children.map((c) => c.sortCode)).toEqual(["54020"]);
  });
});

describe("creationSource and correction guards", () => {
  it("rejects an unknown creationSource without writing", async () => {
    const s = await seedBasicCompany(db);
    const run = postEntry(
      db,
      s.companyId,
      {
        date: "2026-02-01",
        description: "x",
        creationSource: "bogus",
        lines: [
          { ledgerId: s.cash, amountCents: 1n },
          { ledgerId: s.revenue, amountCents: -1n },
        ],
      },
      "t",
    );
    expect(await codeOf(run)).toBe("INVALID_SOURCE");
    expect(await db.select().from(journalEntries)).toHaveLength(0);
  });

  it("rejects corrections with no close date or for an entry after the close date", async () => {
    const s = await seedBasicCompany(db);
    const lines = [
      { ledgerId: s.cash, amountCents: 5n },
      { ledgerId: s.revenue, amountCents: -5n },
    ];
    const orig = await postEntry(
      db,
      s.companyId,
      { date: "2026-03-01", description: "o", creationSource: "manual", lines },
      "t",
    );
    expect(
      await codeOf(postPriorPeriodCorrection(db, s.companyId, { correctsEntryId: orig.id, lines, note: "n" }, "t")),
    ).toBe("NO_CLOSED_PERIOD");
    await setCloseDate(db, s.companyId, "2025-12-31", "t");
    expect(
      await codeOf(postPriorPeriodCorrection(db, s.companyId, { correctsEntryId: orig.id, lines, note: "n" }, "t")),
    ).toBe("NO_CLOSED_PERIOD");
  });
});

describe("upsertLedgers audit trail", () => {
  const base = { type: "expense" as const, subType: "operatingExpenses", normalSide: "debit" as const };
  const ledgerAudit = () => db.select().from(auditLog).where(eq(auditLog.action, "ledger.update"));

  it("audits each changed ledger with before/after of the changed fields only", async () => {
    const { id } = await createCompany(db, { name: "C", booksStartDate: "2025-01-01" });
    const first = await upsertLedgers(db, id, [
      { ...base, sortCode: "54000", name: "Opex" },
      { ...base, sortCode: "54020", name: "Sw", openingBalanceCents: 5n },
    ]);
    await upsertLedgers(db, id, [
      { ...base, sortCode: "54000", name: "Opex" },
      { ...base, sortCode: "54020", name: "Software", openingBalanceCents: 7n, parentKey: "54000" },
    ]);
    const rows = await ledgerAudit();
    expect(rows.map((r) => [r.entityId, r.actor, r.before, r.after])).toEqual([
      [
        first.get("54020"),
        "system",
        { name: "Sw", openingBalanceCents: "5" },
        { name: "Software", openingBalanceCents: "7" },
      ],
      [first.get("54020"), "system", { parentId: null }, { parentId: first.get("54000") }],
    ]);
  });

  it("writes nothing for an identical re-run and records the given actor", async () => {
    const { id } = await createCompany(db, { name: "C", booksStartDate: "2025-01-01" });
    const input = [{ ...base, sortCode: "54000", name: "Opex" }];
    await upsertLedgers(db, id, input, "alice");
    await upsertLedgers(db, id, input, "alice");
    expect(await ledgerAudit()).toHaveLength(0);
    await upsertLedgers(db, id, [{ ...base, sortCode: "54000", name: "Opex 2" }], "alice");
    expect((await ledgerAudit()).map((r) => r.actor)).toEqual(["alice"]);
  });
});

describe("upsertLedgers parent cycles", () => {
  const base = { type: "expense" as const, subType: "operatingExpenses", normalSide: "debit" as const };

  it("rejects a parent assignment that would create a cycle, leaving the chart unchanged", async () => {
    const { id } = await createCompany(db, { name: "C", booksStartDate: "2025-01-01" });
    await upsertLedgers(db, id, [
      { ...base, sortCode: "1", name: "A" },
      { ...base, sortCode: "2", name: "B", parentKey: "1" },
      { ...base, sortCode: "3", name: "C", parentKey: "2" },
    ]);
    const before = await db.select().from(ledgers).where(eq(ledgers.companyId, id));
    await expect(upsertLedgers(db, id, [{ ...base, sortCode: "1", name: "A", parentKey: "3" }])).rejects.toThrow(
      /cycle/,
    );
    await expect(upsertLedgers(db, id, [{ ...base, sortCode: "2", name: "B", parentKey: "2" }])).rejects.toThrow(
      /cycle/,
    );
    expect(await db.select().from(ledgers).where(eq(ledgers.companyId, id))).toEqual(before);
    expect((await ledgerTree(db, id)).map((n) => n.sortCode)).toEqual(["1", "80200", "80300"]);
  });
});

describe("seeded earnings ledgers", () => {
  it("createCompany seeds earnings ledgers", async () => {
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
    const rows = await db.select().from(ledgers).where(eq(ledgers.companyId, s.companyId));
    const byPurpose = new Map(rows.map((r) => [r.requiredPurpose, r]));
    expect(byPurpose.get("retainedEarnings")).toMatchObject({
      sortCode: "80200",
      name: "Retained Earnings",
      type: "equity",
      subType: "retainedEarnings",
      normalSide: "credit",
      isRequired: true,
    });
    expect(byPurpose.get("currentYearEarnings")).toMatchObject({ sortCode: "80300", isRequired: true });
    await expect(
      balanceSheet(db, s.companyId, { startDate: "2025-01-01", endDate: "2025-03-31", period: "monthly" }),
    ).resolves.toBeDefined();
  });
});

describe("listCompanies", () => {
  it("orders working before mirror and reports close dates", async () => {
    const mirror = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    const working = await createCompany(db, { name: "Working", booksStartDate: "2025-01-01" });
    await setCloseDate(db, working.id, "2025-12-31", "t");
    expect(await listCompanies(db)).toEqual([
      {
        id: working.id,
        name: "Working",
        kind: "working",
        closeDate: "2025-12-31",
        taxesFiledThrough: null,
        booksStartDate: "2025-01-01",
        isDemo: false,
        onboardedAt: null,
      },
      {
        id: mirror.id,
        name: "Mirror",
        kind: "mirror",
        closeDate: null,
        taxesFiledThrough: null,
        booksStartDate: "2025-01-01",
        isDemo: false,
        onboardedAt: null,
      },
    ]);
  });
});

describe("structure lock", () => {
  it("structure lock surfaces LEDGER_LOCKED", async () => {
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
    const err = await upsertLedgers(db, s.companyId, [
      { sortCode: "40000", name: "Revenue", type: "expense", subType: "sales", normalSide: "debit" },
    ]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LedgerEditError);
    expect((err as LedgerEditError).code).toBe("LEDGER_LOCKED");
    expect((err as Error).message).toMatch(/closed period/);
  });
});
