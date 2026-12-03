import { and, asc, eq, lte } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { describeDbError } from "../src/db/postgres.ts";
import { bankTransactions, customers, invoiceLines, invoices, journalEntries, journalLines } from "../src/db/schema.ts";
import {
  categorizeWaiting,
  matchInvoicePayment,
  postBatch,
  postEntry,
  recategorizeEntry,
  setCloseDate,
  updateManualEntry,
} from "../src/index.ts";
import { loadWritableCompany } from "../src/ledger/company-state.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";
import { race } from "./races.ts";

const realPostgres = Boolean(process.env.BOOKS_TEST_DATABASE_URL && process.env.BOOKS_TEST_DATABASE_URL_DIRECT);
if (process.env.BOOKS_REQUIRE_REAL_PG === "1" && !realPostgres) {
  throw new Error("races.test.ts needs a real Postgres: BOOKS_TEST_DATABASE_URL and BOOKS_TEST_DATABASE_URL_DIRECT");
}

/** Why a writer failed (`CLOSED_PERIOD`, `40P01: deadlock detected`), or null. */
const failure = (r: PromiseSettledResult<unknown>): string | null =>
  r.status === "rejected" ? describeDbError(r.reason) : null;

describe.skipIf(!realPostgres)("two writers in one business", () => {
  let db: BooksDb;
  let books: Books;
  let companyId: string;
  let checking: { id: string; ledgerId: string };
  let software: string;
  let travel: string;

  beforeEach(async () => {
    db = await newTestDb({ max: 4 });
    books = await starterBooks(db);
    companyId = books.companyId;
    checking = await books.account("Checking", "checking");
    software = await books.ledger("54020");
    travel = await books.ledger("55400");
  });
  afterEach(() => books.close());

  /** The bank transactions of `description` and their entries, posted from one statement, in date order. */
  async function posted(description: string, rows: [date: string, cents: bigint][]) {
    const batchId = await books.stage(
      checking.id,
      rows.map(([date, cents]) => row(date, description, cents)),
    );
    await postBatch(db, companyId, batchId, "test");
    const found = await db
      .select({ bankTransactionId: bankTransactions.id, entryId: journalEntries.id })
      .from(journalLines)
      .innerJoin(bankTransactions, eq(bankTransactions.id, journalLines.bankTransactionId))
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
      .where(and(eq(journalEntries.companyId, companyId), eq(bankTransactions.description, description)))
      .orderBy(asc(journalEntries.entryDate));
    expect(found).toHaveLength(rows.length);
    return found;
  }

  const linesOf = (entryId: string) =>
    db
      .select({ ledgerId: journalLines.ledgerId, amountCents: journalLines.amountCents })
      .from(journalLines)
      .where(eq(journalLines.journalEntryId, entryId))
      .orderBy(asc(journalLines.sortOrder));

  it("post twice: the statement lands once", async () => {
    const batchId = await books.stage(checking.id, [
      row("2026-03-02", "CLIENT DEPOSIT", 100000n),
      row("2026-03-03", "CORNER BISTRO", -4500n),
    ]);
    const { first, second, waited } = await race(
      db,
      (tx) => postBatch(tx, companyId, batchId, "first"),
      () => postBatch(db, companyId, batchId, "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, "BATCH_NOT_STAGED"]);
    expect(first).toMatchObject({ value: { posted: 2 } });
    expect(await db.$count(bankTransactions, eq(bankTransactions.companyId, companyId))).toBe(2);
    expect(waited).toBe(true);
  });

  it("edit one manual entry twice: it has exactly the second edit's lines", async () => {
    const entry = (cents: bigint) => ({
      date: "2026-03-02",
      description: "Software",
      creationSource: "manual",
      lines: [
        { ledgerId: software, amountCents: cents },
        { ledgerId: checking.ledgerId, amountCents: -cents },
      ],
    });
    const { id } = await postEntry(db, companyId, entry(1000n), "test");
    const { first, second, waited } = await race(
      db,
      (tx) => updateManualEntry(tx, companyId, id, entry(2000n), "first"),
      () => updateManualEntry(db, companyId, id, entry(3000n), "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    expect(await linesOf(id)).toEqual(entry(3000n).lines);
    expect(waited).toBe(true);
  });

  it("post against close: nothing lands in the month being locked", async () => {
    const closeDate = "2026-03-31";
    const input = {
      date: "2026-03-15",
      description: "Late",
      creationSource: "manual",
      lines: [
        { ledgerId: software, amountCents: 1000n },
        { ledgerId: checking.ledgerId, amountCents: -1000n },
      ],
    };
    const { first, second, waited } = await race(
      db,
      (tx) => setCloseDate(tx, companyId, closeDate, "first"),
      () => postEntry(db, companyId, input, "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, "CLOSED_PERIOD"]);
    const locked = and(eq(journalEntries.companyId, companyId), lte(journalEntries.entryDate, closeDate));
    expect(await db.$count(journalEntries, locked)).toBe(0);
    expect(waited).toBe(true);
  });

  it("two deposits to one invoice: it owes the total less both", async () => {
    const [a, b] = await posted("BRIGHT CO", [
      ["2026-03-02", 30000n],
      ["2026-03-03", 20000n],
    ]);
    const [customerId, invoiceId] = [crypto.randomUUID(), crypto.randomUUID()];
    await db.insert(customers).values({ id: customerId, companyId, name: "Bright Co" });
    await db.insert(invoices).values({
      id: invoiceId,
      companyId,
      referenceNumber: "INV-1",
      customerId,
      effectiveDate: "2026-02-01",
      dueDate: "2026-03-01",
      status: "open",
      grossCents: 100000n,
      remainingCents: 100000n,
    });
    const ledgerId = await books.ledger("41000");
    await db.insert(invoiceLines).values({ companyId, invoiceId, description: "Work", ledgerId, amountCents: 100000n });
    const pay = (d: typeof a) => ({ invoiceId, bankTransactionId: d?.bankTransactionId ?? "" });
    const { first, second, waited } = await race(
      db,
      (tx) => matchInvoicePayment(tx, companyId, pay(a), "first"),
      () => matchInvoicePayment(db, companyId, pay(b), "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    const [invoice] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
    expect(invoice?.remainingCents).toBe(50000n);
    expect(waited).toBe(true);
  });

  it("the list's category against the sync's: no deadlock, and the owner's is stored", async () => {
    const [earlier, waiting] = await posted("GOOGLE WORKSPACE", [
      ["2026-02-02", -1200n],
      ["2026-03-02", -1200n],
    ]);
    const entryId = waiting?.entryId ?? "";
    const pick = (ledgerId: string) => [{ ledgerId, amountCents: 1200n }];
    await recategorizeEntry(db, companyId, earlier?.entryId ?? "", pick(software), "owner", { reviewed: true });
    const { first, second, waited } = await race(
      db,
      async (tx, startSecond) => {
        await loadWritableCompany(tx, companyId);
        await startSecond();
        await recategorizeEntry(tx, companyId, entryId, pick(travel), "owner");
      },
      () => categorizeWaiting(db, null, companyId, { today: "2026-03-10" }, "sync"),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    expect((await linesOf(entryId)).map((l) => l.ledgerId)).toEqual([checking.ledgerId, travel]);
    expect(waited).toBe(true);
  });
});
