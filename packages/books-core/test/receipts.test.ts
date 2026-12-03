import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeAiProvider, type FakeAnswers } from "../src/ai/fake.ts";
import { createAiRegistry } from "../src/ai/registry.ts";
import type { AiRequest } from "../src/ai/types.ts";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, entryAttachments, receipts } from "../src/db/schema.ts";
import {
  deleteManualEntry,
  getEntryDetail,
  postBatch,
  postEntry,
  setCloseDate,
  toStrictJsonSchema,
  undoBatch,
} from "../src/index.ts";
import { receiptJsonSchema } from "../src/receipts/extract.ts";
import { isClearWinner, matchReceipt } from "../src/receipts/match.ts";
import {
  applySuggestedCategory,
  attachReceipt,
  detachReceipt,
  dismissReceipt,
  extractReceipt,
  getReceipt,
  listReceipts,
  recoverInterruptedReceipts,
  updateReceipt,
  uploadReceipt,
} from "../src/receipts/receipts.ts";
import { updateAiSettings } from "../src/settings/app-settings.ts";
import { renderReceipt, type SynthReceipt } from "../src/synth/receipts.ts";
import { fakeAiResponses, receiptJson } from "../src/synth/variants.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";

const BISTRO: SynthReceipt = {
  merchant: "Corner Bistro",
  date: "2026-03-03",
  lineItems: [
    { label: "Lunch special", amountCents: 3600n },
    { label: "Iced tea", amountCents: 250n },
  ],
  taxCents: 368n,
  totalCents: 4218n,
};

let db: BooksDb;
let books: Books;
let card: { id: string; ledgerId: string };

beforeEach(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  card = await books.account("Summit card", "creditCard");
});
afterEach(async () => {
  await books.close();
});

/** Posts card charges (account terms: a charge is negative); returns the entry ids in order. */
async function postCharges(charges: [date: string, description: string, cents: bigint][]): Promise<string[]> {
  const rows = charges.map(([date, description, cents]) => row(date, description, cents));
  const batchId = await books.stage(card.id, rows, { kind: "card" });
  await postBatch(db, books.companyId, batchId, "test");
  const res = await db.execute<{ id: string }>(
    sql`select id from journal_entries where import_batch_id = ${batchId} order by entry_date, description`,
  );
  return res.rows.map((r) => r.id);
}

/** The fake turned on for receipts, answering with `answers`. */
async function aiOn(answers: FakeAnswers) {
  await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake" }, "test");
  return createAiRegistry([createFakeAiProvider({ answers })]);
}

async function receiptFile(r: SynthReceipt, as: "png" | "pdf" = "png") {
  const bytes = await renderReceipt(r, as);
  return {
    bytes,
    file: { fileName: `receipt.${as}`, mediaType: as === "png" ? "image/png" : "application/pdf", bytes },
  };
}

const upload = (registry: ReturnType<typeof createAiRegistry>, file: Awaited<ReturnType<typeof receiptFile>>["file"]) =>
  uploadReceipt(db, books.store, registry, books.companyId, file, "test");

const aiRunCount = async (): Promise<number> =>
  Number((await db.execute<{ n: string }>(sql`select count(*)::text as n from ai_runs`)).rows[0]?.n);

const attachmentsOf = (entryId: string) =>
  db.select().from(entryAttachments).where(eq(entryAttachments.entryId, entryId));

describe("receipts", () => {
  it("a receipt auto-attaches to its transaction", async () => {
    const [entryId] = await postCharges([["2026-03-04", "CORNER BISTRO", -4218n]]);
    if (!entryId) throw new Error("no entry");
    const before = await getEntryDetail(db, books.companyId, entryId);
    const { bytes, file } = await receiptFile(BISTRO);
    const view = await upload(await aiOn(fakeAiResponses([{ bytes, receipt: BISTRO }])), file);
    expect(view).toMatchObject({
      status: "matched",
      duplicate: false,
      merchant: "Corner Bistro",
      date: "2026-03-03",
      totalCents: 4218n,
      taxCents: 368n,
      extractedBy: "ai",
      providerLabel: "Test provider",
      matchedEntry: { id: entryId, date: "2026-03-04", description: "CORNER BISTRO", amountCents: -4218n },
      candidates: [],
    });
    expect(view.lineItems).toEqual([
      { description: "Lunch special", amountCents: 3600n },
      { description: "Iced tea", amountCents: 250n },
    ]);
    const [attachment] = await attachmentsOf(entryId);
    expect(attachment).toMatchObject({ fileId: view.fileId, receiptId: view.id });
    const after = await getEntryDetail(db, books.companyId, entryId);
    expect(after.lines).toEqual(before.lines);
    expect(after.attachments).toEqual([
      { fileId: view.fileId, fileName: "receipt.png", mediaType: "image/png", receiptId: view.id },
    ]);
    const audits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, books.companyId), eq(auditLog.entityType, "receipt")))
      .orderBy(auditLog.id);
    expect(audits.map((a) => a.action)).toEqual(["receipt.upload", "receipt.extract", "receipt.attach"]);
    // Ids, statuses and amounts only: never the merchant, the line items or the file.
    const text = JSON.stringify(audits.map((a) => [a.before, a.after]));
    expect(text).not.toMatch(/Bistro|Lunch|Iced/i);
  });

  it("tips still match: a larger charge from the same merchant is a candidate, never auto-attached", async () => {
    const tipped = {
      ...BISTRO,
      totalCents: 4000n,
      taxCents: 300n,
      lineItems: [{ label: "Dinner", amountCents: 3700n }],
    };
    const [entryId] = await postCharges([["2026-03-04", "CORNER BISTRO", -4800n]]);
    const { bytes, file } = await receiptFile(tipped);
    const view = await upload(await aiOn(fakeAiResponses([{ bytes, receipt: tipped }])), file);
    // 0.6 (tip) × 0.9 (a day later) × 1 (merchant) = 0.54: below the 0.75 an auto-attach needs.
    expect(view.status).toBe("needsReview");
    expect(view.candidates).toEqual([
      {
        entryId,
        date: "2026-03-04",
        description: "CORNER BISTRO",
        amountCents: -4800n,
        accountName: "Summit card",
        score: expect.closeTo(0.54, 5),
      },
    ]);
  });

  it("ambiguous receipts wait in the inbox", async () => {
    // Neither description names the merchant (similarity 0, floored to 0.3): 0.65 and 0.52, below 0.75.
    const ids = await postCharges([
      ["2026-03-03", "SQ CB DOWNTOWN", -4218n],
      ["2026-03-05", "SQ CB DOWNTOWN", -4218n],
    ]);
    const { bytes, file } = await receiptFile(BISTRO);
    const view = await upload(await aiOn(fakeAiResponses([{ bytes, receipt: BISTRO }])), file);
    expect(view.status).toBe("needsReview");
    expect(view.matchedEntry).toBeNull();
    expect(view.candidates.map((c) => c.entryId)).toEqual(ids);
    expect(view.candidates.map((c) => c.score)).toEqual([expect.closeTo(0.65, 5), expect.closeTo(0.52, 5)]);
    expect(await attachmentsOf(ids[0] ?? "")).toEqual([]);
  });

  it("two matching charges a day apart: the best (0.9) is not 0.15 ahead of the next (0.8), so it waits", async () => {
    const ids = await postCharges([
      ["2026-03-04", "CORNER BISTRO", -4218n],
      ["2026-03-05", "CORNER BISTRO", -4218n],
    ]);
    const { bytes, file } = await receiptFile(BISTRO);
    const view = await upload(await aiOn(fakeAiResponses([{ bytes, receipt: BISTRO }])), file);
    expect(view.status).toBe("needsReview");
    expect(view.matchedEntry).toBeNull();
    expect(view.candidates.map((c) => [c.entryId, c.score])).toEqual([
      [ids[0], expect.closeTo(0.9, 5)],
      [ids[1], expect.closeTo(0.8, 5)],
    ]);
    expect(await db.select().from(entryAttachments)).toEqual([]);
  });

  it("a clear winner, 0.15 or more ahead of the next, is attached", async () => {
    // Same day (1.0) against two days later (0.8): 0.2 ahead.
    const [sameDay, later] = await postCharges([
      ["2026-03-03", "CORNER BISTRO", -4218n],
      ["2026-03-05", "CORNER BISTRO", -4218n],
    ]);
    const { bytes, file } = await receiptFile(BISTRO);
    const view = await upload(await aiOn(fakeAiResponses([{ bytes, receipt: BISTRO }])), file);
    expect(view).toMatchObject({ status: "matched", matchedEntry: { id: sameDay } });
    expect(await attachmentsOf(sameDay ?? "")).toHaveLength(1);
    expect(await attachmentsOf(later ?? "")).toEqual([]);
  });

  it("isClearWinner: at least 0.75, and at least 0.15 ahead (exactly 0.15 counts)", () => {
    const m = (score: number) => ({
      entryId: "e",
      date: "2026-03-03",
      description: "",
      amountCents: -1n,
      accountName: "",
      score,
    });
    expect(isClearWinner([m(0.9), m(0.75)])).toBe(true);
    expect(isClearWinner([m(0.9), m(0.8)])).toBe(false);
    expect(isClearWinner([m(0.74)])).toBe(false);
    expect(isClearWinner([m(0.75)])).toBe(true);
    expect(isClearWinner([])).toBe(false);
  });

  it("only entries dated 0–5 days after the receipt are candidates (ruling P20)", async () => {
    await postCharges([
      ["2026-03-02", "CORNER BISTRO", -4218n],
      ["2026-03-09", "CORNER BISTRO", -4218n],
      ["2026-03-08", "CORNER BISTRO", -4218n],
      ["2026-03-06", "CORNER BISTRO", 4218n],
      ["2026-03-06", "CORNER BISTRO", -4400n],
    ]);
    const { bytes, file } = await receiptFile(BISTRO);
    const view = await upload(await aiOn(fakeAiResponses([{ bytes, receipt: BISTRO }])), file);
    // Out: the day before, six days after, and money in. In: Mar 8, exact and 5 days after (0.5), and the 44.00
    // charge on Mar 6 as a tip from the same merchant (0.6 × 0.7 = 0.42).
    expect(view.candidates.map((c) => [c.date, c.amountCents])).toEqual([
      ["2026-03-08", -4218n],
      ["2026-03-06", -4400n],
    ]);
  });

  it("within a dollar and 1% scores 0.8; more than that, without the merchant, is no match", async () => {
    const [near, far] = await postCharges([
      ["2026-03-03", "SQ CB DOWNTOWN", -4250n],
      ["2026-03-03", "SQ CB UPTOWN", -4400n],
    ]);
    const { bytes, file } = await receiptFile(BISTRO);
    const view = await upload(await aiOn(fakeAiResponses([{ bytes, receipt: BISTRO }])), file);
    expect(view.candidates).toEqual([expect.objectContaining({ entryId: near, score: expect.closeTo(0.52, 5) })]);
    expect(view.candidates.some((c) => c.entryId === far)).toBe(false);
  });

  it("AI off: no extract call; manual fields then match", async () => {
    const [entryId] = await postCharges([["2026-03-04", "CORNER BISTRO", -4218n]]);
    const answers = vi.fn((_req: AiRequest<unknown>) => receiptJson(BISTRO));
    // A provider is registered but not turned on: nothing may be sent to it.
    const registry = createAiRegistry([createFakeAiProvider({ answers })]);
    const { file } = await receiptFile(BISTRO);
    const view = await upload(registry, file);
    expect(answers).not.toHaveBeenCalled();
    expect(await aiRunCount()).toBe(0);
    expect(view).toMatchObject({
      status: "needsReview",
      merchant: null,
      date: null,
      totalCents: null,
      extractedBy: null,
      providerLabel: null,
      extractionMessage: "No AI provider is on for receipts. Enter the total and date yourself.",
      candidates: [],
    });
    const updated = await updateReceipt(
      db,
      books.companyId,
      view.id,
      { merchant: "Corner Bistro", date: "2026-03-03", totalCents: 4218n, taxCents: 368n },
      "test",
    );
    expect(updated).toMatchObject({ status: "matched", extractedBy: "user", matchedEntry: { id: entryId } });
    const [audit] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, books.companyId), eq(auditLog.action, "receipt.update")));
    // The owner's own edits keep their before and after (ruling F-2).
    expect(audit?.after).toMatchObject({ merchant: "Corner Bistro", date: "2026-03-03", totalCents: "4218" });
  });

  it("manual fields are checked: a real date, a total above zero, tax no more than the total", async () => {
    const { file } = await receiptFile(BISTRO);
    const view = await upload(createAiRegistry([]), file);
    const update = (fields: Parameters<typeof updateReceipt>[3]) =>
      updateReceipt(db, books.companyId, view.id, fields, "test");
    await expect(update({ date: "2026-02-30" })).rejects.toMatchObject({ code: "RECEIPT_INVALID" });
    await expect(update({ totalCents: 0n })).rejects.toMatchObject({ code: "RECEIPT_INVALID" });
    await expect(update({ totalCents: 100n, taxCents: 101n })).rejects.toMatchObject({ code: "RECEIPT_INVALID" });
  });

  it("the provider's values are checked before they are stored", async () => {
    const { file } = await receiptFile(BISTRO);
    for (const bad of [
      { date: "2026-13-01" },
      { total: "0.00" },
      { total: "10.00", tax: "12.00" },
      { total: "ten dollars" },
    ]) {
      const registry = await aiOn(() => ({ ...receiptJson(BISTRO), ...bad }));
      const view = await upload(registry, file);
      expect(view).toMatchObject({ status: "needsReview", totalCents: null, date: null, extractedBy: null });
      expect(view.extractionMessage).toMatch(/expected format/);
      await db.delete(receipts);
    }
  });

  it("the suggested category must be one of the expense ledgers offered", async () => {
    await postCharges([["2026-03-04", "CORNER BISTRO", -4218n]]);
    const prompts: string[] = [];
    const registry = await aiOn((req) => {
      prompts.push(req.prompt);
      return { ...receiptJson(BISTRO), suggestedCategory: "Bogus Ledger" };
    });
    const { file } = await receiptFile(BISTRO);
    const view = await upload(registry, file);
    expect(prompts[0]).toContain("- Meals");
    expect(prompts[0]).toContain("- Office Supplies");
    expect(prompts[0]).not.toContain("Uncategorized Cash Outflow");
    expect(view.suggestedLedger).toBeNull();
  });

  it("the same receipt twice is one receipt", async () => {
    const answers = vi.fn((_req: AiRequest<unknown>) => receiptJson(BISTRO));
    const registry = await aiOn(answers);
    const { file } = await receiptFile(BISTRO);
    const first = await upload(registry, file);
    const second = await upload(registry, { ...file, fileName: "copy.png" });
    expect(second).toMatchObject({ id: first.id, duplicate: true });
    expect(await listReceipts(db, books.companyId, {})).toHaveLength(1);
    expect(answers).toHaveBeenCalledTimes(1);
  });

  it("suggested category is applied only on request, and is refused for a locked entry", async () => {
    const [entryId] = await postCharges([["2026-03-04", "CORNER BISTRO", -4218n]]);
    if (!entryId) throw new Error("no entry");
    const meals = await books.ledger("55500");
    const registry = await aiOn(() => ({ ...receiptJson(BISTRO), suggestedCategory: "Meals" }));
    const { file } = await receiptFile(BISTRO);
    const view = await upload(registry, file);
    expect(view.suggestedLedger).toEqual({ id: meals, name: "Meals" });
    const untouched = await getEntryDetail(db, books.companyId, entryId);
    expect(untouched.lines.some((l) => l.ledgerId === meals)).toBe(false);
    await applySuggestedCategory(db, books.companyId, view.id, "test");
    const applied = await getEntryDetail(db, books.companyId, entryId);
    expect(applied.lines.filter((l) => l.bankTransactionId === null)).toEqual([
      expect.objectContaining({ ledgerId: meals, amountCents: 4218n }),
    ]);

    // Closed books: attaching still works (metadata only), the category may not change.
    await detachReceipt(db, books.companyId, view.id, "test");
    await setCloseDate(db, books.companyId, "2026-03-31", "test");
    const locked = await getEntryDetail(db, books.companyId, entryId);
    const reattached = await attachReceipt(db, books.companyId, view.id, entryId, "test");
    expect(reattached).toMatchObject({ status: "matched", matchedEntry: { id: entryId } });
    expect((await getEntryDetail(db, books.companyId, entryId)).lines).toEqual(locked.lines);
    await expect(applySuggestedCategory(db, books.companyId, view.id, "test")).rejects.toMatchObject({
      code: "CLOSED_PERIOD",
    });
  });

  it("detach and dismiss: a detached receipt waits again; a dismissed one leaves the inbox", async () => {
    const [entryId] = await postCharges([["2026-03-04", "CORNER BISTRO", -4218n]]);
    const { bytes, file } = await receiptFile(BISTRO);
    const view = await upload(await aiOn(fakeAiResponses([{ bytes, receipt: BISTRO }])), file);
    const detached = await detachReceipt(db, books.companyId, view.id, "test");
    expect(detached).toMatchObject({ status: "needsReview", matchedEntry: null });
    expect(detached.candidates.map((c) => c.entryId)).toEqual([entryId]);
    expect(await attachmentsOf(entryId ?? "")).toEqual([]);
    await dismissReceipt(db, books.companyId, view.id, "test");
    expect(await listReceipts(db, books.companyId, { status: "needsReview" })).toEqual([]);
    expect((await getReceipt(db, books.companyId, view.id)).status).toBe("dismissed");
  });

  it("undoing the import that posted a matched entry sends its receipt back to the inbox", async () => {
    const rows = [row("2026-03-04", "CORNER BISTRO", -4218n)];
    const batchId = await books.stage(card.id, rows, { kind: "card" });
    await postBatch(db, books.companyId, batchId, "test");
    const { bytes, file } = await receiptFile(BISTRO);
    const view = await upload(await aiOn(fakeAiResponses([{ bytes, receipt: BISTRO }])), file);
    expect(view.status).toBe("matched");
    await undoBatch(db, books.companyId, batchId, "test");
    expect(await getReceipt(db, books.companyId, view.id)).toMatchObject({
      status: "needsReview",
      matchedEntry: null,
    });
    expect(await db.select().from(entryAttachments)).toEqual([]);
  });

  it("matchReceipt leaves out entries that already hold a receipt", async () => {
    const [entryId] = await postCharges([["2026-03-04", "CORNER BISTRO", -4218n]]);
    const { file } = await receiptFile(BISTRO);
    const registry = await aiOn(() => receiptJson(BISTRO));
    const first = await upload(registry, file);
    expect(first.matchedEntry?.id).toBe(entryId);
    const twin = await upload(registry, (await receiptFile(BISTRO, "pdf")).file);
    expect(twin.status).toBe("needsReview");
    expect(await matchReceipt(db, books.companyId, twin.id)).toEqual([]);
  });

  it("a card charge a Mercury export stored charge-positive still matches, shown in the books' terms (Task 7b)", async () => {
    const [entryId] = await postCharges([["2026-03-04", "CORNER BISTRO", -4218n]]);
    // What a Mercury export stores for a card row: the opposite sign of its card line.
    await db.execute(
      sql`update bank_transactions set amount_cents = -amount_cents where source_account_id = ${card.id}`,
    );
    const view = await upload(await aiOn(() => receiptJson(BISTRO)), (await receiptFile(BISTRO)).file);
    expect(view.matchedEntry).toMatchObject({ id: entryId, amountCents: -4218n });
  });

  it("the receipt schema is strict, as the CLI and API providers require", () => {
    expect(() => toStrictJsonSchema(receiptJsonSchema)).not.toThrow();
  });

  it("deleting a manual entry with a receipt attached sends the receipt back to the inbox", async () => {
    const meals = await books.ledger("55500");
    const { id: entryId } = await postEntry(
      db,
      books.companyId,
      {
        date: "2026-03-04",
        description: "Lunch, paid in cash",
        creationSource: "manual",
        lines: [
          { ledgerId: meals, amountCents: 4218n },
          { ledgerId: card.ledgerId, amountCents: -4218n },
        ],
      },
      "test",
    );
    const { file } = await receiptFile(BISTRO);
    const view = await upload(createAiRegistry([]), file);
    await attachReceipt(db, books.companyId, view.id, entryId, "test");
    await deleteManualEntry(db, books.companyId, entryId, "test");
    expect(await getReceipt(db, books.companyId, view.id)).toMatchObject({ status: "needsReview", matchedEntry: null });
    expect(await db.select().from(entryAttachments)).toEqual([]);
  });
});

describe("a receipt never stays stuck reading (final review A F2-2)", () => {
  const STUCK = "Reading this receipt was interrupted. Choose Read again, or enter the total and date yourself.";

  it("a read that throws leaves the receipt in the inbox with a fixed message, never the error's text", async () => {
    const registry = await aiOn(() => receiptJson(BISTRO));
    const broken = {
      ...books.store,
      pathFor: async () => {
        throw new Error("ENOENT /Users/owner/private/receipt.png");
      },
    };
    const { file } = await receiptFile(BISTRO);
    const view = await uploadReceipt(db, broken, registry, books.companyId, file, "test");
    expect(view).toMatchObject({ status: "needsReview", extractionMessage: STUCK, duplicate: false });
    const audits = await db.select({ before: auditLog.before, after: auditLog.after }).from(auditLog);
    expect(JSON.stringify(audits)).not.toContain("/Users/owner");
  });

  it("at start, every receipt still reading is sent to the inbox, audited", async () => {
    const { file } = await receiptFile(BISTRO);
    const stored = await books.store.put(books.companyId, file.bytes, { fileName: "r.png", mediaType: "image/png" });
    await db
      .insert(receipts)
      .values({ id: "r-stuck", companyId: books.companyId, fileId: stored.id, status: "extracting" });
    expect(await recoverInterruptedReceipts(db)).toBe(1);
    expect(await getReceipt(db, books.companyId, "r-stuck")).toMatchObject({
      status: "needsReview",
      extractionMessage: STUCK,
    });
    expect(await books.auditCount("receipt.read_interrupted")).toBe(1);
    const inbox = await listReceipts(db, books.companyId, { status: "needsReview" });
    expect(inbox.map((r) => r.id)).toContain("r-stuck");
    expect(await recoverInterruptedReceipts(db)).toBe(0);
  });

  it("uploading the same bytes again recovers a receipt stuck reading for over five minutes", async () => {
    const { file } = await receiptFile(BISTRO);
    const stored = await books.store.put(books.companyId, file.bytes, { fileName: "r.png", mediaType: "image/png" });
    const old = new Date(Date.now() - 6 * 60_000);
    await db
      .insert(receipts)
      .values({ id: "r-old", companyId: books.companyId, fileId: stored.id, status: "extracting", createdAt: old });
    const again = await upload(createAiRegistry([]), file);
    expect(again).toMatchObject({ id: "r-old", status: "needsReview", extractionMessage: STUCK, duplicate: true });
  });
});

describe("a receipt changed while the provider was reading it", () => {
  /** Uploads the receipt unread, then reads it again; `meanwhile` runs while the provider is answering. */
  async function readAgain(answer: unknown, meanwhile: (id: string) => Promise<unknown>) {
    const { file } = await receiptFile(BISTRO);
    const { id } = await upload(createAiRegistry([]), file);
    const registry = await aiOn(async () => {
      await meanwhile(id);
      return answer;
    });
    return { id, read: () => extractReceipt(db, books.store, registry, books.companyId, id, "test") };
  }
  const unusable = { ...receiptJson(BISTRO), total: "-1" };

  it.each([
    ["a good reading", receiptJson(BISTRO)],
    ["an unusable one", unusable],
  ])("attached meanwhile: %s changes nothing", async (_name, reading) => {
    const [entryId = ""] = await postCharges([["2026-06-01", "SOMETHING ELSE", -999n]]);
    const { read } = await readAgain(reading, (id) => attachReceipt(db, books.companyId, id, entryId, "owner"));
    expect(await read()).toMatchObject({ status: "matched", matchedEntry: { id: entryId }, merchant: null });
  });

  it.each([
    ["a good reading", receiptJson(BISTRO)],
    ["an unusable one", unusable],
  ])("dismissed meanwhile: it stays dismissed after %s", async (_name, reading) => {
    const { read } = await readAgain(reading, (id) => dismissReceipt(db, books.companyId, id, "owner"));
    expect(await read()).toMatchObject({ status: "dismissed", merchant: null });
  });

  it("the owner's own figures, typed meanwhile, are kept", async () => {
    const typed = { merchant: "My own words", date: "2026-03-05", totalCents: 5000n };
    const { read } = await readAgain(receiptJson(BISTRO), (id) =>
      updateReceipt(db, books.companyId, id, typed, "owner"),
    );
    expect(await read()).toMatchObject({ ...typed, extractedBy: "user" });
  });

  it("Read again on a dismissed receipt still stores the reading", async () => {
    const { id, read } = await readAgain(receiptJson(BISTRO), async () => {});
    await dismissReceipt(db, books.companyId, id, "owner");
    expect(await read()).toMatchObject({ status: "dismissed", merchant: BISTRO.merchant, extractedBy: "ai" });
  });

  it("a slow reading is still good after recovery sent its receipt to the inbox", async () => {
    const { file } = await receiptFile(BISTRO);
    const registry = await aiOn(async () => {
      expect(await recoverInterruptedReceipts(db)).toBe(1);
      return receiptJson(BISTRO);
    });
    expect(await upload(registry, file)).toMatchObject({
      status: "needsReview",
      merchant: BISTRO.merchant,
      extractionMessage: null,
    });
  });
});
