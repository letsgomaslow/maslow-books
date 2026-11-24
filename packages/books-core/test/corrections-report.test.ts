import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import {
  listPriorPeriodCorrections,
  postEntry,
  postHeldRowAsCorrection,
  postPriorPeriodCorrection,
  priorPeriodCorrectionsCsv,
  setCloseDate,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";

let db: BooksDb;
let books: Books;
let checking: { id: string; ledgerId: string };

beforeEach(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  checking = await books.account("Checking", "checking");
});
afterEach(async () => {
  await books.close();
});

/** A January meal through checking, then the books closed through Jan 31 and a correction moving it to travel. */
async function plan2Correction(): Promise<{ originalId: string; correctionId: string }> {
  const meals = await books.ledger("55500");
  const travel = await books.ledger("55400");
  const { id: originalId } = await postEntry(
    db,
    books.companyId,
    {
      date: "2026-01-12",
      description: 'Dinner, "client"',
      creationSource: "manual",
      lines: [
        { ledgerId: meals, amountCents: 4_000n },
        { ledgerId: checking.ledgerId, amountCents: -4_000n },
      ],
    },
    "test",
  );
  await setCloseDate(db, books.companyId, "2026-01-31", "test");
  const { id: correctionId } = await postPriorPeriodCorrection(
    db,
    books.companyId,
    {
      correctsEntryId: originalId,
      note: "It was travel: the flight home",
      lines: [
        { ledgerId: travel, amountCents: 4_000n },
        { ledgerId: meals, amountCents: -4_000n },
      ],
    },
    "test",
  );
  return { originalId, correctionId };
}

/** A statement straddling the close: its January rent is held, then booked in February as a correction. */
async function heldRowCorrection(): Promise<string> {
  const batchId = await books.stage(
    checking.id,
    [row("2026-01-20", "JANUARY RENT", -150_000n), row("2026-02-10", "FEBRUARY FEE", -1_500n)],
    { beginningCents: 500_000n },
  );
  const rows = await db.execute<{ id: string }>(
    sql`select id from import_rows where batch_id = ${batchId} and date = '2026-01-20'`,
  );
  const rentId = rows.rows[0]?.id;
  if (!rentId) throw new Error("no held row");
  const input = { ledgerId: await books.ledger("53910"), note: "January rent, missed" };
  const { entryId } = await postHeldRowAsCorrection(db, books.companyId, batchId, rentId, input, "test");
  return entryId;
}

describe("prior-period corrections report", () => {
  it("corrections report lists corrections with their originals", async () => {
    const { originalId, correctionId } = await plan2Correction();
    const heldId = await heldRowCorrection();
    const list = await listPriorPeriodCorrections(db, books.companyId);
    expect(list).toHaveLength(2);
    const plan2 = list.find((c) => c.entryId === correctionId);
    expect(plan2).toMatchObject({
      date: "2026-02-01",
      originalEntryId: originalId,
      originalDate: "2026-01-12",
      originalDescription: 'Dinner, "client"',
      note: "It was travel: the flight home",
      heldImportRow: false,
    });
    expect(plan2?.lines.map((l) => [l.ledgerName, l.amountCents])).toEqual([
      ["Travel", 4_000n],
      ["Meals", -4_000n],
    ]);
    const held = list.find((c) => c.entryId === heldId);
    expect(held).toMatchObject({
      date: "2026-02-01",
      originalEntryId: null,
      originalDate: "2026-01-20",
      originalDescription: "JANUARY RENT",
      note: "January rent, missed",
      heldImportRow: true,
    });
    expect(held?.lines).toHaveLength(2);
  });

  it("filters by date, and an entry with no known prefix keeps its whole description as the note", async () => {
    const { originalId } = await plan2Correction();
    // A reversal as the Mercury sync posts one: it corrects an entry but its description has no correction prefix.
    await postEntry(
      db,
      books.companyId,
      {
        date: "2026-03-05",
        description: "Reversal: Dinner (Mercury says cancelled)",
        creationSource: "correction",
        priorPeriodCorrection: true,
        correctsEntryId: originalId,
        lines: [
          { ledgerId: checking.ledgerId, amountCents: 4_000n },
          { ledgerId: await books.ledger("55500"), amountCents: -4_000n },
        ],
      },
      "test",
    );
    const march = await listPriorPeriodCorrections(db, books.companyId, { from: "2026-03-01", to: "2026-03-31" });
    expect(march.map((c) => c.note)).toEqual(["Reversal: Dinner (Mercury says cancelled)"]);
    expect(await listPriorPeriodCorrections(db, books.companyId, { to: "2026-01-31" })).toEqual([]);
    await expect(listPriorPeriodCorrections(db, books.companyId, { from: "2026-13-01" })).rejects.toMatchObject({
      code: "INVALID_DATE",
    });
  });

  it("exports as CSV with both entries and the note", async () => {
    const { originalId, correctionId } = await plan2Correction();
    const csv = priorPeriodCorrectionsCsv(await listPriorPeriodCorrections(db, books.companyId));
    const [header, first] = csv.split("\r\n");
    expect(header).toBe(
      "Date,Entry ID,Original date,Original entry ID,Original description,Note,Lines,Held statement row",
    );
    expect(first).toBe(
      `2026-02-01,${correctionId},2026-01-12,${originalId},"Dinner, ""client""",It was travel: the flight home,Travel: 40.00; Meals: -40.00,No`,
    );
  });
});
