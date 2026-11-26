import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { localToday } from "../src/dates.ts";
import { closeDatabase } from "../src/db/client.ts";
import { auditLog, companies, ledgers, mercuryStatements, sourceAccounts } from "../src/db/schema.ts";
import {
  countUnreconciled,
  createCompany,
  listReconciliationAccounts,
  markReconciled,
  postBatch,
  postEntry,
  type ReconciliationPeriod,
  reconciliationPeriods,
  setTypedStatementBalance,
  undoBatch,
  unmarkReconciled,
} from "../src/index.ts";
import { addDays } from "../src/reports/periods.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, booksFor, row } from "./import-helpers.ts";

interface Fixture {
  books: Books;
  companyId: string;
  checking: { id: string; ledgerId: string };
  card: { id: string; ledgerId: string };
  income: string;
  expense: string;
}

const open: Books[] = [];
afterEach(async () => {
  for (const books of open.splice(0)) {
    await books.close();
    await closeDatabase(books.db);
  }
});

/** A starter business from 2024 with a checking and a card source account, and nothing posted yet. */
async function setup(): Promise<Fixture> {
  const db = await newTestDb();
  const { id: companyId } = await createCompany(db, { name: "Acme", booksStartDate: "2024-01-01", chart: "starter" });
  const books = await booksFor(db, companyId);
  open.push(books);
  return {
    books,
    companyId,
    checking: await books.account("Checking", "checking"),
    card: await books.account("Card", "creditCard"),
    income: await books.ledger("41000"),
    expense: await books.ledger("54020"),
  };
}

/** Debits `debit` and credits `credit` by `cents` on `date`. */
async function post(f: Fixture, date: string, debit: string, credit: string, cents: bigint): Promise<void> {
  const lines = [
    { ledgerId: debit, amountCents: cents },
    { ledgerId: credit, amountCents: -cents },
  ];
  await postEntry(
    f.books.db,
    f.companyId,
    { date, description: `Entry ${date}`, creationSource: "manual", lines },
    "t",
  );
}

const deposit = (f: Fixture, date: string, cents: bigint) => post(f, date, f.checking.ledgerId, f.income, cents);
const charge = (f: Fixture, date: string, cents: bigint) => post(f, date, f.expense, f.card.ledgerId, cents);

/** A Mercury statement row as the sync stores it: `expectedCents` is debit-positive (a card owes a negative). */
async function mercury(f: Fixture, ledgerId: string, endDate: string, expectedCents: bigint): Promise<void> {
  await f.books.db.insert(mercuryStatements).values({
    companyId: f.companyId,
    mercuryAccountId: `m-${ledgerId}`,
    endDate,
    ledgerId,
    endingCents: 0n,
    expectedCents,
  });
}

async function periods(f: Fixture, accountId: string, year = 2026, today = "2026-11-24") {
  return reconciliationPeriods(f.books.db, f.companyId, accountId, year, today);
}

function period(list: ReconciliationPeriod[], endDate: string): ReconciliationPeriod {
  const hit = list.find((p) => p.endDate === endDate);
  if (!hit) throw new Error(`no period ending ${endDate}: ${list.map((p) => p.endDate).join(", ")}`);
  return hit;
}

/** Stages tied-out rows for `accountId` and posts them; returns the batch id. */
async function postedBatch(f: Fixture, rows: ReturnType<typeof row>[], format: "csv" | "mercuryApi" = "csv") {
  const batchId = await f.books.stage(f.checking.id, rows, { format });
  await postBatch(f.books.db, f.companyId, batchId, "t");
  return batchId;
}

describe("reconciliation periods", () => {
  it("a checking month with a Mercury statement that agrees is ready", async () => {
    const f = await setup();
    await deposit(f, "2026-03-05", 100_000n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 100_000n);
    const list = await periods(f, f.checking.id, 2026, "2026-04-15");
    expect(list.map((p) => p.month)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
    expect(period(list, "2026-03-31")).toMatchObject({
      month: "2026-03",
      startDate: "2026-03-01",
      statement: { endDate: "2026-03-31", endingCents: 100_000n, source: "mercury" },
      ledgerCents: 100_000n,
      differenceCents: 0n,
      status: "ready",
      reconciledAt: null,
      locked: false,
    });
    expect(period(list, "2026-02-28").status).toBe("nothingToReconcile");
    expect(period(list, "2026-04-30")).toMatchObject({ status: "noStatement", statement: null, differenceCents: null });
  });

  it("a card statement ending on the 14th compares the ledger on the 14th", async () => {
    const f = await setup();
    await mercury(f, f.card.ledgerId, "2025-12-14", 0n);
    await mercury(f, f.card.ledgerId, "2026-02-14", 0n);
    await charge(f, "2026-03-10", 5_000n);
    await charge(f, "2026-03-15", 2_000n);
    await mercury(f, f.card.ledgerId, "2026-03-14", -5_000n);
    const list = await periods(f, f.card.id, 2026, "2026-04-20");
    expect(list.map((p) => [p.month, p.startDate, p.endDate])).toEqual([
      ["2026-01", "2025-12-15", "2026-01-31"],
      ["2026-02", "2026-02-01", "2026-02-14"],
      ["2026-03", "2026-02-15", "2026-03-14"],
      ["2026-04", "2026-03-15", "2026-04-30"],
    ]);
    // The charge on the 15th is outside the statement: the ledger is read on the 14th, in amount owed.
    expect(period(list, "2026-03-14")).toMatchObject({
      month: "2026-03",
      statement: { endingCents: 5_000n, source: "mercury" },
      ledgerCents: 5_000n,
      differenceCents: 0n,
      status: "ready",
    });
    expect(period(list, "2026-04-30")).toMatchObject({ ledgerCents: 7_000n, status: "noStatement" });
  });

  it("two statements ending in one month are two periods", async () => {
    const f = await setup();
    await deposit(f, "2026-05-10", 1_000n);
    await deposit(f, "2026-05-20", 2_000n);
    await mercury(f, f.checking.ledgerId, "2026-05-15", 1_000n);
    await mercury(f, f.checking.ledgerId, "2026-05-31", 2_500n);
    const may = (await periods(f, f.checking.id)).filter((p) => p.month === "2026-05");
    expect(may.map((p) => [p.startDate, p.endDate, p.status, p.differenceCents])).toEqual([
      ["2026-05-01", "2026-05-15", "ready", 0n],
      ["2026-05-16", "2026-05-31", "different", 500n],
    ]);
  });

  it("a posted file batch supplies the statement when Mercury has none", async () => {
    const f = await setup();
    await postedBatch(f, [row("2026-06-03", "DEPOSIT", 20_000n), row("2026-06-20", "COFFEE", -5_000n)]);
    const june = (await periods(f, f.checking.id)).filter((p) => p.month === "2026-06");
    expect(june).toHaveLength(1);
    expect(june[0]).toMatchObject({
      endDate: "2026-06-20",
      statement: { endDate: "2026-06-20", endingCents: 15_000n, source: "file" },
      ledgerCents: 15_000n,
      status: "ready",
    });
  });

  it("a posted Mercury sync batch is never a statement", async () => {
    const f = await setup();
    await postedBatch(f, [row("2026-07-10", "WIRE IN", 10_000n)], "mercuryApi");
    const july = (await periods(f, f.checking.id)).filter((p) => p.month === "2026-07");
    expect(july).toMatchObject([
      { endDate: "2026-07-31", statement: null, ledgerCents: 10_000n, status: "noStatement" },
    ]);
  });

  it("Mercury wins over a file batch ending the same day", async () => {
    const f = await setup();
    await postedBatch(f, [row("2026-06-03", "DEPOSIT", 20_000n), row("2026-06-20", "COFFEE", -5_000n)]);
    await mercury(f, f.checking.ledgerId, "2026-06-20", 99_999n);
    const p = period(await periods(f, f.checking.id), "2026-06-20");
    expect(p).toMatchObject({ statement: { endingCents: 99_999n, source: "mercury" }, status: "different" });
    expect(p.differenceCents).toBe(15_000n - 99_999n);
  });

  it("an account with no activity and a zero balance has nothing to reconcile", async () => {
    const f = await setup();
    const list = await periods(f, f.card.id);
    expect(list).toHaveLength(11);
    expect(new Set(list.map((p) => p.status))).toEqual(new Set(["nothingToReconcile"]));
  });

  it("periods start at the books start, stop at today's month, and refuse an unknown account", async () => {
    const f = await setup();
    expect((await periods(f, f.checking.id, 2023)).length).toBe(0);
    expect((await periods(f, f.checking.id, 2027)).length).toBe(0);
    expect((await periods(f, f.checking.id, 2024)).length).toBe(12);
    const other = await createCompany(f.books.db, { name: "Other", booksStartDate: "2024-01-01", chart: "starter" });
    await expect(periods(f, "nope")).rejects.toMatchObject({ code: "UNKNOWN_ACCOUNT" });
    await expect(reconciliationPeriods(f.books.db, other.id, f.checking.id, 2026, "2026-11-24")).rejects.toMatchObject({
      code: "UNKNOWN_ACCOUNT",
    });
  });
});

describe("typed statement balances", () => {
  it("a typed balance is refused where a statement exists", async () => {
    const f = await setup();
    await mercury(f, f.checking.ledgerId, "2026-03-31", 0n);
    await postedBatch(f, [row("2026-06-03", "DEPOSIT", 20_000n), row("2026-06-20", "COFFEE", -5_000n)]);
    const db = f.books.db;
    for (const endDate of ["2026-03-31", "2026-06-20"]) {
      await expect(
        setTypedStatementBalance(db, f.companyId, { sourceAccountId: f.checking.id, endDate, endingCents: 1n }, "t"),
      ).rejects.toMatchObject({ code: "STATEMENT_FROM_SOURCE" });
    }
  });

  it("a typed balance can be cleared", async () => {
    const f = await setup();
    await deposit(f, "2026-08-05", 10_000n);
    const set = (endDate: string, endingCents: bigint | null) =>
      setTypedStatementBalance(f.books.db, f.companyId, { sourceAccountId: f.checking.id, endDate, endingCents }, "t");
    await set("2026-08-31", 10_000n);
    expect(period(await periods(f, f.checking.id), "2026-08-31")).toMatchObject({
      statement: { endingCents: 10_000n, source: "typed" },
      status: "ready",
    });
    await set("2026-08-31", null);
    expect(period(await periods(f, f.checking.id), "2026-08-31")).toMatchObject({
      statement: null,
      status: "noStatement",
    });
    // G23: a typed end date inside the month defines its own period, in place of the month-end one; clearing removes it.
    await set("2026-08-20", 10_000n);
    const august = () => periods(f, f.checking.id).then((l) => l.filter((p) => p.month === "2026-08"));
    expect((await august()).map((p) => [p.startDate, p.endDate, p.status])).toEqual([
      ["2026-08-01", "2026-08-20", "ready"],
    ]);
    expect(period(await periods(f, f.checking.id), "2026-09-30").startDate).toBe("2026-08-21");
    await set("2026-08-20", null);
    expect((await august()).map((p) => [p.endDate, p.status])).toEqual([["2026-08-31", "noStatement"]]);
  });

  it("a typed balance is refused for a future date, before the books start, or a bad date", async () => {
    const f = await setup();
    const set = (endDate: string) =>
      setTypedStatementBalance(
        f.books.db,
        f.companyId,
        { sourceAccountId: f.checking.id, endDate, endingCents: 1n },
        "t",
      );
    for (const bad of [addDays(localToday(), 1), "2999-01-31", "2023-12-31", "2026-02-30", "26-01-31"]) {
      await expect(set(bad)).rejects.toMatchObject({ code: "INVALID_DATE" });
    }
    await expect(
      setTypedStatementBalance(
        f.books.db,
        f.companyId,
        { sourceAccountId: "nope", endDate: "2026-01-31", endingCents: 1n },
        "t",
      ),
    ).rejects.toMatchObject({ code: "UNKNOWN_ACCOUNT" });
  });
});

describe("marking reconciled", () => {
  it("mark reconciled needs a zero difference", async () => {
    const f = await setup();
    await deposit(f, "2026-03-05", 100_000n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 99_000n);
    const input = { sourceAccountId: f.checking.id, endDate: "2026-03-31" };
    await expect(markReconciled(f.books.db, f.companyId, input, "t")).rejects.toMatchObject({ code: "NOT_BALANCED" });
    expect(period(await periods(f, f.checking.id), "2026-03-31").status).toBe("different");
  });

  it("mark reconciled needs a statement", async () => {
    const f = await setup();
    await deposit(f, "2026-03-05", 100_000n);
    const input = { sourceAccountId: f.checking.id, endDate: "2026-03-31" };
    await expect(markReconciled(f.books.db, f.companyId, input, "t")).rejects.toMatchObject({ code: "NO_STATEMENT" });
  });

  it("a 2024 period can be reconciled while 2024 is closed", async () => {
    const f = await setup();
    await deposit(f, "2024-03-05", 4_200n);
    await f.books.db.update(companies).set({ closeDate: "2024-12-31" }).where(eq(companies.id, f.companyId));
    const at = { sourceAccountId: f.checking.id, endDate: "2024-03-31" };
    await setTypedStatementBalance(f.books.db, f.companyId, { ...at, endingCents: 4_200n }, "t");
    await markReconciled(f.books.db, f.companyId, at, "t");
    const p = period(await periods(f, f.checking.id, 2024), "2024-03-31");
    expect(p).toMatchObject({ status: "reconciled", locked: true });
    expect(p.reconciledAt).toEqual(expect.any(String));
    await unmarkReconciled(f.books.db, f.companyId, at, "t");
    expect(period(await periods(f, f.checking.id, 2024), "2024-03-31")).toMatchObject({
      status: "ready",
      locked: true,
    });
  });

  it("the mirror refuses every write", async () => {
    const db = await newTestDb();
    try {
      const { id: mirrorId } = await createCompany(db, {
        name: "Mirror",
        booksStartDate: "2024-01-01",
        kind: "mirror",
      });
      const [ledger] = await db
        .insert(ledgers)
        .values({ companyId: mirrorId, sortCode: "1101", name: "Checking", type: "asset", normalSide: "debit" })
        .returning();
      const [account] = await db
        .insert(sourceAccounts)
        .values({ companyId: mirrorId, name: "Checking", ledgerId: ledger?.id, origin: "mercury" })
        .returning();
      const at = { sourceAccountId: account?.id ?? "", endDate: "2026-01-31" };
      const refused = { code: "READ_ONLY_COMPANY" };
      await expect(setTypedStatementBalance(db, mirrorId, { ...at, endingCents: 0n }, "t")).rejects.toMatchObject(
        refused,
      );
      await expect(markReconciled(db, mirrorId, at, "t")).rejects.toMatchObject(refused);
      await expect(unmarkReconciled(db, mirrorId, at, "t")).rejects.toMatchObject(refused);
      expect(await db.$count(auditLog, eq(auditLog.entityType, "reconciliation"))).toBe(0);
    } finally {
      await closeDatabase(db);
    }
  });

  it("a posting dated inside a reconciled period makes it stale", async () => {
    const f = await setup();
    await deposit(f, "2026-03-05", 100_000n);
    await mercury(f, f.checking.ledgerId, "2026-03-31", 100_000n);
    await markReconciled(f.books.db, f.companyId, { sourceAccountId: f.checking.id, endDate: "2026-03-31" }, "t");
    const window = { after: "2026-02-28", through: "2026-03-31" };
    expect(period(await periods(f, f.checking.id), "2026-03-31").status).toBe("reconciled");
    expect(await countUnreconciled(f.books.db, f.companyId, window)).toBe(0);
    await deposit(f, "2026-03-20", 1_000n);
    expect(period(await periods(f, f.checking.id), "2026-03-31")).toMatchObject({
      status: "stale",
      ledgerCents: 101_000n,
      differenceCents: 1_000n,
    });
    expect(await countUnreconciled(f.books.db, f.companyId, window)).toBe(1);
  });

  it("an undone file batch leaves its reconciled period stale, not gone", async () => {
    const f = await setup();
    const batchId = await postedBatch(f, [row("2026-06-03", "DEPOSIT", 20_000n), row("2026-06-20", "FEE", -5_000n)]);
    await markReconciled(f.books.db, f.companyId, { sourceAccountId: f.checking.id, endDate: "2026-06-20" }, "t");
    await undoBatch(f.books.db, f.companyId, batchId, "t");
    const june = (await periods(f, f.checking.id)).filter((p) => p.month === "2026-06");
    expect(june).toMatchObject([{ endDate: "2026-06-20", statement: null, ledgerCents: 0n, status: "stale" }]);
    expect(await countUnreconciled(f.books.db, f.companyId, { after: null, through: "2026-06-30" })).toBe(1);
  });

  it("a new typed balance after reconciling makes the period stale", async () => {
    const f = await setup();
    await deposit(f, "2026-08-05", 10_000n);
    const at = { sourceAccountId: f.checking.id, endDate: "2026-08-20" };
    await setTypedStatementBalance(f.books.db, f.companyId, { ...at, endingCents: 10_000n }, "t");
    await markReconciled(f.books.db, f.companyId, at, "t");
    await setTypedStatementBalance(f.books.db, f.companyId, { ...at, endingCents: 12_000n }, "t");
    expect(period(await periods(f, f.checking.id), "2026-08-20")).toMatchObject({
      status: "stale",
      differenceCents: -2_000n,
    });
    // G23: clearing removes the period, mark and all; the mark's removal is audited as an unmark.
    await setTypedStatementBalance(f.books.db, f.companyId, { ...at, endingCents: null }, "t");
    const august = (await periods(f, f.checking.id)).filter((p) => p.month === "2026-08");
    expect(august).toMatchObject([{ endDate: "2026-08-31", status: "noStatement", reconciledAt: null }]);
    const audits = await f.books.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, f.companyId), eq(auditLog.entityType, "reconciliation")))
      .orderBy(auditLog.id);
    const mark = { ledgerCents: "10000", statementCents: "10000", source: "typed" };
    expect(audits.slice(-2).map((r) => [r.action, r.before, r.after])).toEqual([
      ["reconcile.statement", { typedEndingCents: "12000" }, { typedEndingCents: null }],
      ["reconcile.unmark", mark, null],
    ]);
  });

  it("clearing a typed balance keeps a mark made on a later Mercury statement for that day", async () => {
    const f = await setup();
    await deposit(f, "2026-08-05", 10_000n);
    const at = { sourceAccountId: f.checking.id, endDate: "2026-08-31" };
    await setTypedStatementBalance(f.books.db, f.companyId, { ...at, endingCents: 9_000n }, "t");
    await mercury(f, f.checking.ledgerId, "2026-08-31", 10_000n);
    await markReconciled(f.books.db, f.companyId, at, "t");
    await setTypedStatementBalance(f.books.db, f.companyId, { ...at, endingCents: null }, "t");
    expect(period(await periods(f, f.checking.id), "2026-08-31")).toMatchObject({
      statement: { source: "mercury" },
      status: "reconciled",
    });
    expect(await f.books.auditCount("reconcile.unmark")).toBe(0);
  });

  it("each write is audited with cents as strings", async () => {
    const f = await setup();
    await deposit(f, "2026-08-05", 10_000n);
    const at = { sourceAccountId: f.checking.id, endDate: "2026-08-31" };
    await setTypedStatementBalance(f.books.db, f.companyId, { ...at, endingCents: 10_000n }, "owner");
    await markReconciled(f.books.db, f.companyId, at, "owner");
    await unmarkReconciled(f.books.db, f.companyId, at, "owner");
    const rows = await f.books.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, f.companyId), eq(auditLog.entityType, "reconciliation")))
      .orderBy(auditLog.id);
    const entityId = `${f.checking.id}:2026-08-31`;
    expect(rows.map((r) => [r.action, r.actor, r.entityId, r.before, r.after])).toEqual([
      ["reconcile.statement", "owner", entityId, { typedEndingCents: null }, { typedEndingCents: "10000" }],
      ["reconcile.mark", "owner", entityId, null, { ledgerCents: "10000", statementCents: "10000", source: "typed" }],
      ["reconcile.unmark", "owner", entityId, { ledgerCents: "10000", statementCents: "10000", source: "typed" }, null],
    ]);
  });
});

describe("unreconciled counts", () => {
  it("countUnreconciled counts only periods after the close date for non-archived accounts", async () => {
    const f = await setup();
    await deposit(f, "2025-11-05", 1_000n);
    await deposit(f, "2026-01-05", 1_000n);
    await charge(f, "2026-02-03", 500n);
    await mercury(f, f.card.ledgerId, "2026-02-14", -500n);
    const db = f.books.db;
    // Checking: Jan and Feb have no statement; the card's Feb statement agrees (ready, so still unreconciled).
    expect(await countUnreconciled(db, f.companyId, { after: "2025-12-31", through: "2026-02-28" })).toBe(3);
    // March adds checking's month and the card's Feb 15 to Mar 31 period (no activity, but it owes 5.00).
    expect(await countUnreconciled(db, f.companyId, { after: "2025-12-31", through: "2026-03-31" })).toBe(5);
    expect(await countUnreconciled(db, f.companyId, { after: null, through: "2026-02-28" })).toBe(5);
    await db.update(sourceAccounts).set({ archived: true }).where(eq(sourceAccounts.id, f.checking.id));
    expect(await countUnreconciled(db, f.companyId, { after: "2025-12-31", through: "2026-02-28" })).toBe(1);
  });

  it("the accounts list names each account's kind, Mercury statements and open bank-match counts", async () => {
    const f = await setup();
    await deposit(f, "2026-01-05", 1_000n);
    await mercury(f, f.card.ledgerId, "2026-02-14", 0n);
    await f.books.db.update(companies).set({ closeDate: "2025-12-31" }).where(eq(companies.id, f.companyId));
    const list = await listReconciliationAccounts(f.books.db, f.companyId, "2026-03-10");
    expect(list).toEqual([
      {
        sourceAccountId: f.checking.id,
        name: "Checking",
        kind: "bank",
        ledgerId: f.checking.ledgerId,
        archived: false,
        hasMercuryStatements: false,
        mismatchedOpen: 0,
        noStatementOpen: 2,
      },
      {
        sourceAccountId: f.card.id,
        name: "Card",
        kind: "card",
        ledgerId: f.card.ledgerId,
        archived: false,
        hasMercuryStatements: true,
        // The card's $0 statement on an idle, empty account is ready: neither.
        mismatchedOpen: 0,
        noStatementOpen: 0,
      },
    ]);
    expect(period(await periods(f, f.card.id, 2026, "2026-03-10"), "2026-02-14").status).toBe("ready");
  });

  it("archived accounts have no open bank-match counts in the accounts list", async () => {
    const f = await setup();
    await deposit(f, "2026-01-05", 1_000n);
    await f.books.db.update(sourceAccounts).set({ archived: true }).where(eq(sourceAccounts.id, f.checking.id));
    const list = await listReconciliationAccounts(f.books.db, f.companyId, "2026-03-10");
    expect(list.find((a) => a.sourceAccountId === f.checking.id)).toMatchObject({
      archived: true,
      mismatchedOpen: 0,
      noStatementOpen: 0,
    });
  });

  it("an idle card with a $0 statement is not counted as unreconciled", async () => {
    const f = await setup();
    await mercury(f, f.card.ledgerId, "2026-02-14", 0n);
    expect(period(await periods(f, f.card.id), "2026-02-14")).toMatchObject({ status: "ready", ledgerCents: 0n });
    expect(await countUnreconciled(f.books.db, f.companyId, { after: "2025-12-31", through: "2026-02-28" })).toBe(0);
  });

  it("an undone reconciled batch with a zero ledger and no activity still counts (stale)", async () => {
    const f = await setup();
    const batchId = await postedBatch(f, [row("2026-06-03", "DEPOSIT", 20_000n), row("2026-06-20", "FEE", -5_000n)]);
    await markReconciled(f.books.db, f.companyId, { sourceAccountId: f.checking.id, endDate: "2026-06-20" }, "t");
    await undoBatch(f.books.db, f.companyId, batchId, "t");
    expect(period(await periods(f, f.checking.id), "2026-06-20")).toMatchObject({ status: "stale", ledgerCents: 0n });
    expect(await countUnreconciled(f.books.db, f.companyId, { after: "2026-05-31", through: "2026-06-30" })).toBe(1);
  });

  it("a different period with a zero ledger still counts", async () => {
    const f = await setup();
    const at = { sourceAccountId: f.checking.id, endDate: "2026-01-31" };
    await setTypedStatementBalance(f.books.db, f.companyId, { ...at, endingCents: 5_000n }, "t");
    expect(period(await periods(f, f.checking.id), "2026-01-31")).toMatchObject({
      status: "different",
      ledgerCents: 0n,
    });
    expect(await countUnreconciled(f.books.db, f.companyId, { after: "2025-12-31", through: "2026-01-31" })).toBe(1);
  });
});
