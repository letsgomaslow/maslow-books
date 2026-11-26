import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, importBatches, journalEntries, ledgers } from "../src/db/schema.ts";
import {
  accountClass,
  balanceSheet,
  createCompany,
  createSourceAccount,
  importMercuryExport,
  listSourceAccounts,
  localToday,
  postBatch,
  postEntry,
  type ReportRow,
  setCloseDate,
  undoBatch,
  updateSourceAccount,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";
import { booksFor, row } from "./import-helpers.ts";

let db: BooksDb;
let companyId: string;

beforeEach(async () => {
  db = await newTestDb();
  ({ id: companyId } = await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01", chart: "starter" }));
});

async function ledger(id: string | null) {
  const [row] = await db
    .select()
    .from(ledgers)
    .where(eq(ledgers.id, id ?? ""));
  if (!row) throw new Error("no ledger");
  return row;
}

function findRow(rows: ReportRow[], name: string): ReportRow | undefined {
  for (const r of rows) {
    if (r.name === name) return r;
    const hit = findRow(r.children, name);
    if (hit) return hit;
  }
  return undefined;
}

describe("accountClass", () => {
  it("maps kinds to bank, card or loan", () => {
    expect(["checking", "savings", "cash", "other"].map((k) => accountClass(k as "checking"))).toEqual([
      "bank",
      "bank",
      "bank",
      "bank",
    ]);
    expect(accountClass("creditCard")).toBe("card");
    expect(accountClass("loan")).toBe("loan");
  });
});

describe("createSourceAccount", () => {
  it("a checking account gets a cash ledger under 10000", async () => {
    const view = await createSourceAccount(db, companyId, { name: "Chase Checking", kind: "checking" }, "test");
    expect(view).toMatchObject({
      name: "Chase Checking",
      kind: "checking",
      accountClass: "bank",
      origin: "manual",
      ledgerCode: "1101",
      balanceCents: 0n,
      lastImport: null,
      archived: false,
    });
    const l = await ledger(view.ledgerId);
    const parent = await ledger(l.parentId);
    expect(parent.sortCode).toBe("10000");
    expect(l).toMatchObject({
      type: "asset",
      subType: "currentAssets",
      normalSide: "debit",
      financialAccountType: "bankAccount",
      reportCashFlow: true,
      taxCategory: "balanceSheet",
    });
    const audit = await db.select().from(auditLog).where(eq(auditLog.action, "source_account.create"));
    expect(audit).toHaveLength(1);
  });

  it("a card account gets a liability under 21000; a second card gets the next code", async () => {
    const first = await createSourceAccount(
      db,
      companyId,
      { name: "Amex", kind: "creditCard", institution: "American Express", last4: "4242" },
      "test",
    );
    const second = await createSourceAccount(db, companyId, { name: "Visa", kind: "creditCard" }, "test");
    expect([first.ledgerCode, second.ledgerCode]).toEqual(["2101", "2102"]);
    expect(first).toMatchObject({ accountClass: "card", institution: "American Express", last4: "4242" });
    const l = await ledger(first.ledgerId);
    expect(l).toMatchObject({
      type: "liability",
      subType: "currentLiabilities",
      normalSide: "credit",
      financialAccountType: "creditCard",
    });
    expect((await ledger(l.parentId)).sortCode).toBe("21000");
  });

  it("a loan account sits under 27050 when the chart has it, and without a parent when it does not", async () => {
    const loan = await createSourceAccount(db, companyId, { name: "SBA loan", kind: "loan" }, "test");
    expect(loan.ledgerCode).toBe("2701");
    const l = await ledger(loan.ledgerId);
    expect(l).toMatchObject({ subType: "nonCurrentLiabilities", financialAccountType: "loan", normalSide: "credit" });
    expect((await ledger(l.parentId)).sortCode).toBe("27050");

    const { id: mercury } = await createCompany(db, { name: "M", booksStartDate: "2025-01-01" });
    await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId: mercury, mode: "working", actor: "test" });
    const other = await createSourceAccount(db, mercury, { name: "SBA loan", kind: "loan" }, "test");
    expect((await ledger(other.ledgerId)).parentId).toBeNull();
  });

  it("opening balance posts against 80100", async () => {
    const checking = await createSourceAccount(
      db,
      companyId,
      { name: "Checking", kind: "checking", openingBalance: { date: "2026-01-01", amountCents: 250000n } },
      "test",
    );
    const card = await createSourceAccount(
      db,
      companyId,
      { name: "Card", kind: "creditCard", openingBalance: { date: "2026-01-01", amountCents: 80000n } },
      "test",
    );
    expect(checking.balanceCents).toBe(250000n);
    expect(card.balanceCents).toBe(80000n);
    const bs = await balanceSheet(db, companyId, { startDate: "2026-01-01", endDate: "2026-01-31", period: "monthly" });
    expect(findRow(bs.rows, "Checking")?.amounts).toEqual([250000n]);
    expect(findRow(bs.rows, "Card")?.amounts).toEqual([80000n]);
    expect(findRow(bs.rows, "Credit Cards Payable")?.totalAmounts).toEqual([80000n]);
    expect(findRow(bs.rows, "Opening Balance Retained Earnings")?.amounts).toEqual([170000n]);
    const openings = await db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.isOpeningBalance, true)));
    expect(openings).toHaveLength(2);
  });

  it("opening balance in a closed period is refused, and nothing is written", async () => {
    await setCloseDate(db, companyId, "2026-01-31", "test");
    await expect(
      createSourceAccount(
        db,
        companyId,
        { name: "Checking", kind: "checking", openingBalance: { date: "2026-01-01", amountCents: 100n } },
        "test",
      ),
    ).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
    expect(await listSourceAccounts(db, companyId)).toEqual([]);
  });

  it("a company without an opening-balances ledger refuses an opening balance", async () => {
    const { id } = await createCompany(db, { name: "Bare", booksStartDate: "2026-01-01" });
    await expect(
      createSourceAccount(
        db,
        id,
        { name: "Checking", kind: "checking", openingBalance: { date: "2026-01-01", amountCents: 100n } },
        "test",
      ),
    ).rejects.toMatchObject({ code: "MISSING_OPENING_LEDGER" });
  });

  it("mirror refuses new accounts", async () => {
    const { id } = await createCompany(db, { name: "Mirror", booksStartDate: "2026-01-01", kind: "mirror" });
    await expect(createSourceAccount(db, id, { name: "x", kind: "checking" }, "test")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
  });

  it("rejects a blank name and a last 4 that is not 4 digits", async () => {
    await expect(createSourceAccount(db, companyId, { name: " ", kind: "checking" }, "test")).rejects.toMatchObject({
      field: "name",
    });
    await expect(
      createSourceAccount(db, companyId, { name: "x", kind: "checking", last4: "12a4" }, "test"),
    ).rejects.toMatchObject({ field: "last4" });
  });
});

describe("updateSourceAccount", () => {
  it("renames the ledger with the account and replaces the opening entry", async () => {
    const a = await createSourceAccount(
      db,
      companyId,
      { name: "Checking", kind: "checking", openingBalance: { date: "2026-01-01", amountCents: 1000n } },
      "test",
    );
    const b = await updateSourceAccount(
      db,
      companyId,
      a.id,
      { name: "Main checking", last4: "9876", openingBalance: { date: "2026-01-02", amountCents: 5000n } },
      "test",
    );
    expect(b).toMatchObject({ name: "Main checking", last4: "9876", balanceCents: 5000n });
    expect((await ledger(a.ledgerId)).name).toBe("Main checking");
    const openings = await db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.isOpeningBalance, true)));
    expect(openings.map((e) => e.entryDate)).toEqual(["2026-01-02"]);
    const cleared = await updateSourceAccount(db, companyId, a.id, { openingBalance: null, archived: true }, "test");
    expect(cleared).toMatchObject({ balanceCents: 0n, archived: true });
  });

  it("creating and updating an account with a starting balance writes both audit rows", async () => {
    const opening = { date: "2026-01-01", amountCents: 100000n };
    const a = await createSourceAccount(
      db,
      companyId,
      { name: "Checking", kind: "checking", openingBalance: opening },
      "t",
    );
    await updateSourceAccount(db, companyId, a.id, { openingBalance: { ...opening, amountCents: 120000n } }, "t");
    const rows = await db.select().from(auditLog).where(eq(auditLog.entityId, a.id));
    const byAction = Object.fromEntries(rows.map((r) => [r.action, r]));
    expect(byAction["source_account.create"]?.after).toMatchObject({
      startingBalance: { date: "2026-01-01", amountCents: "100000", shared: false },
    });
    expect(byAction["source_account.update"]).toMatchObject({
      before: { startingBalance: { amountCents: "100000" } },
      after: { startingBalance: { amountCents: "120000" } },
    });
  });

  it("a locked opening entry is not replaced", async () => {
    const a = await createSourceAccount(
      db,
      companyId,
      { name: "Checking", kind: "checking", openingBalance: { date: "2026-01-01", amountCents: 1000n } },
      "test",
    );
    await setCloseDate(db, companyId, "2026-01-31", "test");
    await expect(
      updateSourceAccount(db, companyId, a.id, { openingBalance: { date: "2026-02-01", amountCents: 1n } }, "test"),
    ).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
    expect((await listSourceAccounts(db, companyId))[0]?.balanceCents).toBe(1000n);
  });

  it("replacing an opening balance never deletes a multi-account opening entry", async () => {
    const checking = await createSourceAccount(
      db,
      companyId,
      { name: "Checking", kind: "checking", openingBalance: { date: "2026-01-01", amountCents: 1000n } },
      "test",
    );
    const card = await createSourceAccount(db, companyId, { name: "Card", kind: "creditCard" }, "test");
    const [opening] = await db.select().from(ledgers).where(eq(ledgers.sortCode, "80100"));
    const combined = await postEntry(
      db,
      companyId,
      {
        date: "2026-01-01",
        description: "Opening balances (several accounts)",
        creationSource: "manual",
        isOpeningBalance: true,
        lines: [
          { ledgerId: checking.ledgerId ?? "", amountCents: 500n },
          { ledgerId: card.ledgerId ?? "", amountCents: -200n },
          { ledgerId: opening?.id ?? "", amountCents: -300n },
        ],
      },
      "test",
    );
    await updateSourceAccount(
      db,
      companyId,
      checking.id,
      { openingBalance: { date: "2026-01-02", amountCents: 7000n } },
      "test",
    );
    const openings = await db
      .select()
      .from(journalEntries)
      .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.isOpeningBalance, true)));
    expect(openings.map((e) => e.id)).toContain(combined.id);
    expect(openings.map((e) => e.entryDate).sort()).toEqual(["2026-01-01", "2026-01-02"]);
    expect((await listSourceAccounts(db, companyId)).find((a) => a.id === checking.id)?.balanceCents).toBe(7500n);
  });
});

describe("listSourceAccounts", () => {
  it("Mercury-imported accounts list with their class", async () => {
    const { id } = await createCompany(db, { name: "M", booksStartDate: "2025-01-01" });
    await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId: id, mode: "working", actor: "test" });
    const list = await listSourceAccounts(db, id);
    const byName = Object.fromEntries(list.map((a) => [a.name, a]));
    expect(byName["Mercury Credit"]).toMatchObject({ accountClass: "card", kind: null, origin: "mercury" });
    expect(byName["Mercury Checking"]).toMatchObject({ accountClass: "bank", ledgerCode: "1101" });
    expect(byName["Mercury Checking"]?.balanceCents).toBeGreaterThan(0n);
  });

  it("lastImport is the latest posted batch: its id, the local day it posted and its period end (final A I4)", async () => {
    const books = await booksFor(db, companyId);
    const checking = await books.account("Checking", "checking");
    await books.account("Savings", "savings");
    const first = await books.stage(checking.id, [row("2026-02-03", "FEB", -100n)]);
    await postBatch(db, companyId, first, "test");
    const second = await books.stage(checking.id, [row("2026-03-03", "MAR", -100n)]);
    await postBatch(db, companyId, second, "test");
    await books.stage(checking.id, [row("2026-04-03", "STAGED ONLY", -100n)]);
    const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, second));
    const byName = Object.fromEntries((await listSourceAccounts(db, companyId)).map((a) => [a.name, a]));
    expect(byName.Checking?.lastImport).toEqual({
      batchId: second,
      date: localToday(batch?.postedAt ?? new Date(0)),
      periodEnd: "2026-03-03",
    });
    expect(byName.Savings?.lastImport).toBeNull();
    await undoBatch(db, companyId, second, "test");
    const after = (await listSourceAccounts(db, companyId)).find((a) => a.id === checking.id);
    expect(after?.lastImport?.batchId).toBe(first);
    await books.close();
  });
});
