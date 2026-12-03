import { and, asc, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { closeDatabase } from "../src/db/client.ts";
import { auditLog, companies, mercuryStatements, sourceAccounts } from "../src/db/schema.ts";
import {
  AUTO_MARK_ACTOR,
  autoMarkReady,
  createCompany,
  markReconciled,
  postEntry,
  type ReconciliationPeriod,
  reconciliationPeriods,
  setTypedStatementBalance,
  unmarkReconciled,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, booksFor } from "./import-helpers.ts";

interface Fixture {
  books: Books;
  companyId: string;
  checking: { id: string; ledgerId: string };
  card: { id: string; ledgerId: string };
  savings: { id: string; ledgerId: string };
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

const today = "2026-03-10";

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

/**
 * Books from 2026-01-01. Checking: January ready on a typed balance, February different, a March statement ready but
 * in this month. Card: January has no statement, February ready on Mercury's. Savings: January ready on Mercury's.
 */
async function setup(): Promise<Fixture> {
  const db = await newTestDb();
  const { id: companyId } = await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01", chart: "starter" });
  const books = await booksFor(db, companyId);
  open.push(books);
  const f: Fixture = {
    books,
    companyId,
    checking: await books.account("Checking", "checking"),
    card: await books.account("Card", "creditCard"),
    savings: await books.account("Savings", "savings"),
    income: await books.ledger("41000"),
    expense: await books.ledger("54020"),
  };
  await post(f, "2026-01-05", f.checking.ledgerId, f.income, 100_000n);
  await setTypedStatementBalance(
    db,
    companyId,
    { sourceAccountId: f.checking.id, endDate: "2026-01-31", endingCents: 100_000n },
    "owner",
  );
  await post(f, "2026-02-10", f.checking.ledgerId, f.income, 5_000n);
  await mercury(f, f.checking.ledgerId, "2026-02-28", 999n);
  await mercury(f, f.checking.ledgerId, "2026-03-05", 105_000n);
  await post(f, "2026-01-10", f.expense, f.card.ledgerId, 5_000n);
  await mercury(f, f.card.ledgerId, "2026-02-28", -5_000n);
  await post(f, "2026-01-05", f.savings.ledgerId, f.income, 7_000n);
  await mercury(f, f.savings.ledgerId, "2026-01-31", 7_000n);
  return f;
}

async function periods(f: Fixture, accountId: string): Promise<ReconciliationPeriod[]> {
  return reconciliationPeriods(f.books.db, f.companyId, accountId, 2026, today);
}

function period(list: ReconciliationPeriod[], endDate: string): ReconciliationPeriod {
  const hit = list.find((p) => p.endDate === endDate);
  if (!hit) throw new Error(`no period ending ${endDate}: ${list.map((p) => p.endDate).join(", ")}`);
  return hit;
}

async function marks(f: Fixture) {
  return f.books.db
    .select({ actor: auditLog.actor, entityId: auditLog.entityId })
    .from(auditLog)
    .where(and(eq(auditLog.companyId, f.companyId), eq(auditLog.action, "reconcile.mark")))
    .orderBy(asc(auditLog.id));
}

describe("autoMarkReady", () => {
  it("marks every ready period reconciled by 'sync' and leaves different and no-statement periods alone", async () => {
    const f = await setup();
    await f.books.db.update(sourceAccounts).set({ archived: true }).where(eq(sourceAccounts.id, f.savings.id));
    const { db } = f.books;
    expect(await autoMarkReady(db, f.companyId, { today })).toEqual({ marked: 2 });
    expect((await reconciliationPeriods(db, f.companyId, f.checking.id, 2026, today))[0]).toMatchObject({
      status: "reconciled",
      reconciledBy: "sync",
    });
    const checking = await periods(f, f.checking.id);
    expect(period(checking, "2026-02-28")).toMatchObject({ status: "different", reconciledBy: null });
    // A statement in this month waits for the month to end.
    expect(period(checking, "2026-03-05")).toMatchObject({ status: "ready", reconciledBy: null });
    const card = await periods(f, f.card.id);
    expect(period(card, "2026-01-31")).toMatchObject({ status: "noStatement", reconciledBy: null });
    expect(period(card, "2026-02-28")).toMatchObject({ status: "reconciled", reconciledBy: "sync" });
    // The archived account's ready month is left alone.
    expect(period(await periods(f, f.savings.id), "2026-01-31")).toMatchObject({ status: "ready", reconciledBy: null });
    expect(await marks(f)).toEqual([
      { actor: AUTO_MARK_ACTOR, entityId: `${f.checking.id}:2026-01-31` },
      { actor: AUTO_MARK_ACTOR, entityId: `${f.card.id}:2026-02-28` },
    ]);
    // Nothing left to mark: a second run marks nothing.
    expect(await autoMarkReady(db, f.companyId, { today })).toEqual({ marked: 0 });
  });

  it("marks ready periods in closed months too", async () => {
    const f = await setup();
    const { db } = f.books;
    await db.update(companies).set({ closeDate: "2026-01-31" }).where(eq(companies.id, f.companyId));
    expect(await autoMarkReady(db, f.companyId, { today })).toEqual({ marked: 3 });
    expect(period(await periods(f, f.checking.id), "2026-01-31")).toMatchObject({
      locked: true,
      status: "reconciled",
      reconciledBy: "sync",
    });
    expect(period(await periods(f, f.savings.id), "2026-01-31")).toMatchObject({ locked: true, reconciledBy: "sync" });
  });

  it("an owner's mark keeps the owner as its marker", async () => {
    const f = await setup();
    const { db } = f.books;
    expect(await autoMarkReady(db, f.companyId, { today })).toEqual({ marked: 3 });
    await unmarkReconciled(db, f.companyId, { sourceAccountId: f.card.id, endDate: "2026-02-28" }, "owner");
    await markReconciled(db, f.companyId, { sourceAccountId: f.card.id, endDate: "2026-02-28" }, "owner");
    expect(period(await periods(f, f.card.id), "2026-02-28")).toMatchObject({
      status: "reconciled",
      reconciledBy: "owner",
    });
  });

  it("an owner-unmarked period stays unmarked until its books change", async () => {
    const f = await setup();
    const { db } = f.books;
    const jan = { sourceAccountId: f.checking.id, endDate: "2026-01-31" };
    expect(await autoMarkReady(db, f.companyId, { today })).toEqual({ marked: 3 });
    await unmarkReconciled(db, f.companyId, jan, "owner");
    expect((await autoMarkReady(db, f.companyId, { today })).marked).toBe(0);
    expect(period(await periods(f, f.checking.id), "2026-01-31")).toMatchObject({
      status: "ready",
      reconciledAt: null,
    });

    // The books change: a January deposit, then a typed balance that agrees with the new ledger.
    await post(f, "2026-01-20", f.checking.ledgerId, f.income, 1_000n);
    expect((await autoMarkReady(db, f.companyId, { today })).marked).toBe(0);
    await setTypedStatementBalance(db, f.companyId, { ...jan, endingCents: 101_000n }, "owner");
    expect(await autoMarkReady(db, f.companyId, { today })).toEqual({ marked: 1 });
    expect(period(await periods(f, f.checking.id), "2026-01-31")).toMatchObject({
      status: "reconciled",
      ledgerCents: 101_000n,
      reconciledBy: "sync",
    });
  });

  it("the app's own mark checks again: a period the owner has marked or unmarked since is left alone", async () => {
    const f = await setup();
    const { db } = f.books;
    const jan = { sourceAccountId: f.checking.id, endDate: "2026-01-31" };
    const auto = () => markReconciled(db, f.companyId, jan, AUTO_MARK_ACTOR, { auto: true });
    expect(await markReconciled(db, f.companyId, jan, "owner")).toBe(true);
    expect(await auto()).toBe(false);
    expect(period(await periods(f, f.checking.id), "2026-01-31").reconciledBy).toBe("owner");
    await unmarkReconciled(db, f.companyId, jan, "owner");
    expect(await auto()).toBe(false);
    expect(period(await periods(f, f.checking.id), "2026-01-31").status).toBe("ready");
  });

  it("an owner unmark of a stale mark is kept: the balance at the unmark is what counts", async () => {
    const f = await setup();
    const { db } = f.books;
    const jan = { sourceAccountId: f.checking.id, endDate: "2026-01-31" };
    expect(await autoMarkReady(db, f.companyId, { today })).toEqual({ marked: 3 });
    // The books move after the mark (stale), the owner retypes the balance to agree (the mark stays), then unmarks.
    await post(f, "2026-01-20", f.checking.ledgerId, f.income, 1_000n);
    await setTypedStatementBalance(db, f.companyId, { ...jan, endingCents: 101_000n }, "owner");
    expect(period(await periods(f, f.checking.id), "2026-01-31").status).toBe("stale");
    await unmarkReconciled(db, f.companyId, jan, "owner");
    expect(period(await periods(f, f.checking.id), "2026-01-31").status).toBe("ready");
    expect(await autoMarkReady(db, f.companyId, { today })).toEqual({ marked: 0 });
  });

  it("does nothing for books that start this month", async () => {
    const f = await setup();
    expect(await autoMarkReady(f.books.db, f.companyId, { today: "2026-01-20" })).toEqual({ marked: 0 });
  });
});
