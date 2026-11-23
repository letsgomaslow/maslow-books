import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { importRows, ledgers, sourceAccounts, transferMatches } from "../src/db/schema.ts";
import {
  createCompany,
  editRow,
  getBatchReview,
  importMercuryExport,
  postBatch,
  setCloseDate,
  setTaxesFiledThrough,
  upsertLedgers,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";
import { type Books, booksFor, row, starterBooks } from "./import-helpers.ts";

let db: BooksDb;
let books: Books | undefined;
afterEach(async () => {
  await books?.close();
  books = undefined;
});
const b = (): Books => {
  if (!books) throw new Error("no books");
  return books;
};

/** The working import of the mini fixture: a Mercury chart with Uncategorized Cash Outflow but no Inflow. */
async function mercuryBooks(): Promise<{ checking: string }> {
  db = await newTestDb();
  const { id } = await createCompany(db, { name: "Working books", booksStartDate: "2025-01-01" });
  await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId: id, mode: "working", actor: "test" });
  books = await booksFor(db, id);
  const [account] = await db
    .select({ id: sourceAccounts.id })
    .from(sourceAccounts)
    .where(and(eq(sourceAccounts.companyId, id), eq(sourceAccounts.name, "Mercury Checking")));
  return { checking: account?.id ?? "" };
}

const inflowLedgers = () =>
  db
    .select()
    .from(ledgers)
    .where(and(eq(ledgers.companyId, b().companyId), eq(ledgers.requiredPurpose, "uncatInflow")));

describe("uncategorized ledgers are created when a post needs them", () => {
  it("a Mercury company without Uncategorized Cash Inflow posts an uncategorized deposit", async () => {
    const { checking } = await mercuryBooks();
    expect(await inflowLedgers()).toEqual([]);
    const batchId = await b().stage(checking, [row("2026-03-05", "NEW CLIENT", 25000n)]);
    const review = await getBatchReview(db, b().companyId, batchId);
    expect(review.canPost).toBe(true);
    expect(await postBatch(db, b().companyId, batchId, "test")).toMatchObject({ posted: 1 });
    const [inflow] = await inflowLedgers();
    expect(inflow).toMatchObject({
      sortCode: "43600",
      name: "Uncategorized Cash Inflow",
      type: "revenue",
      isRequired: true,
    });
    expect(await b().auditCount("ledger.create")).toBe(1);
    const again = await b().stage(checking, [row("2026-03-06", "ANOTHER CLIENT", 1000n)]);
    await postBatch(db, b().companyId, again, "test");
    expect(await inflowLedgers()).toHaveLength(1);
    expect(await b().auditCount("ledger.create")).toBe(1);
  });

  it("uses the next free code when the starter code is taken", async () => {
    const { checking } = await mercuryBooks();
    await upsertLedgers(db, b().companyId, [
      { sortCode: "43600", name: "Misc income", type: "revenue", subType: "otherIncome", normalSide: "credit" },
    ]);
    const batchId = await b().stage(checking, [row("2026-03-05", "NEW CLIENT", 25000n)]);
    await postBatch(db, b().companyId, batchId, "test");
    const [inflow] = await inflowLedgers();
    expect(inflow?.sortCode).toBe("43601");
  });
});

describe("the close date can move after staging", () => {
  it("rows newly locked since staging are held (with a warning), and the rest post", async () => {
    db = await newTestDb();
    books = await starterBooks(db);
    const checking = await b().account("Checking", "checking");
    const batchId = await b().stage(checking.id, [
      row("2026-02-03", "FEBRUARY SALE", 45000n),
      row("2026-03-10", "MARCH FEE", -1500n),
    ]);
    await setCloseDate(db, b().companyId, "2026-02-28", "test");
    await setTaxesFiledThrough(db, b().companyId, "2026-02-28", "test");
    const review = await getBatchReview(db, b().companyId, batchId);
    expect(review.counts).toMatchObject({ held: 1, toPost: 1 });
    expect(review.canPost).toBe(true);
    expect(review.warnings).toEqual(["1 row is now in a closed period and will be held, not posted"]);
    const result = await postBatch(db, b().companyId, batchId, "test");
    expect(result).toMatchObject({ posted: 1, held: 1 });
    expect(result.warnings).toEqual(review.warnings);
    const [feb] = await db.select().from(importRows).where(eq(importRows.description, "FEBRUARY SALE"));
    expect(feb?.status).toBe("held");
  });
});

describe("a transfer counterpart someone else already matched", () => {
  it("blocks the review, so post never fails halfway", async () => {
    db = await newTestDb();
    books = await starterBooks(db);
    const checking = await b().account("Checking", "checking");
    const savings = await b().account("Savings", "savings");
    const card = await b().account("Card", "creditCard");
    const out = await b().stage(checking.id, [row("2026-03-03", "PAYMENT TO CARD", -50000n)]);
    const [payment] = (await getBatchReview(db, b().companyId, out)).rows;
    await editRow(db, b().companyId, out, payment?.id ?? "", { ledgerId: await b().ledger("19300") }, "test");
    await postBatch(db, b().companyId, out, "test");
    const into = await b().stage(card.id, [row("2026-03-04", "PAYMENT THANK YOU", 50000n)], { kind: "card" });
    expect((await getBatchReview(db, b().companyId, into)).rows[0]?.transfer?.confirmed).toBe(true);
    // Another import claims the same checking payment behind this batch's back.
    const other = await b().stage(savings.id, [row("2026-03-20", "UNRELATED", 50000n)]);
    await postBatch(db, b().companyId, other, "test");
    const [paymentRow] = await db.select().from(importRows).where(eq(importRows.batchId, out));
    const [otherRow] = await db.select().from(importRows).where(eq(importRows.batchId, other));
    await db.insert(transferMatches).values({
      companyId: b().companyId,
      kind: "ownTransfer",
      fromBankTransactionId: paymentRow?.postedBankTransactionId ?? "",
      toBankTransactionId: otherRow?.postedBankTransactionId ?? "",
      method: "user",
    });
    const review = await getBatchReview(db, b().companyId, into);
    expect(review.canPost).toBe(false);
    expect(review.blockers).toEqual(["TRANSFER_TAKEN"]);
    await expect(postBatch(db, b().companyId, into, "test")).rejects.toMatchObject({ code: "TRANSFER_TAKEN" });
  });
});
