import { and, asc, eq, lte, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { describeDbError } from "../src/db/postgres.ts";
import {
  auditLog,
  bankTransactions,
  companies,
  customers,
  importRows,
  invoiceLines,
  invoices,
  journalEntries,
  journalLines,
  mercuryConnections,
  mercuryTransactions,
  receipts,
  reconciliations,
  rules,
  tasks,
} from "../src/db/schema.ts";
import {
  activeMember,
  applyRuleToExisting,
  applySuggestedCategory,
  attachReceipt,
  autoMarkReady,
  bindInvites,
  booksStartDateStatus,
  categorizeWaiting,
  changeRole,
  closeChecklist,
  confirmMapping,
  createCompany,
  createFileStore,
  createMemorySecretStore,
  deleteManualEntry,
  detachReceipt,
  detectCleanupTasks,
  getAiSettings,
  inviteMember,
  listMembers,
  listSourceAccounts,
  loadNewStatements,
  markReconciled,
  matchInvoicePayment,
  needsYou,
  postBatch,
  postEntry,
  type Role,
  recategorizeEntry,
  recordCardPaid,
  refreshMercuryAccounts,
  resetDemo,
  revokeMember,
  saveMercuryToken,
  saveRule,
  seedStartingBalances,
  setBooksStartDate,
  setCloseDate,
  setTaskStatus,
  setTypedStatementBalance,
  syncMercury,
  syncMercuryInvoices,
  undoBatch,
  updateAiSettings,
  updateManualEntry,
  updateSourceAccount,
} from "../src/index.ts";
import type { Tx } from "../src/ledger/audit.ts";
import { loadWritableCompany } from "../src/ledger/company-state.ts";
import { reconcile } from "../src/mercury/sync-store.ts";
import { settleMatch } from "../src/receipts/attach.ts";
import { dismissReceipt } from "../src/receipts/receipts.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";
import { race } from "./races.ts";
import { CHECKING, type SyncScene, syncScene } from "./support/mercury-sync-fixture.ts";
import { answer, type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

const realPostgres = Boolean(process.env.BOOKS_TEST_DATABASE_URL && process.env.BOOKS_TEST_DATABASE_URL_DIRECT);
if (process.env.BOOKS_REQUIRE_REAL_PG === "1" && !realPostgres) {
  throw new Error("races.test.ts needs a real Postgres: BOOKS_TEST_DATABASE_URL and BOOKS_TEST_DATABASE_URL_DIRECT");
}

/** Why a writer failed (`CLOSED_PERIOD`, `40P01: deadlock detected`, or an error's own words), or null. */
function failure(r: PromiseSettledResult<unknown>): string | null {
  if (r.status === "fulfilled") return null;
  const text = describeDbError(r.reason);
  return text === "unknown database error" && r.reason instanceof Error ? r.reason.message : text;
}

/** A promise (`given`) and what resolves it. */
function signal(): { given: Promise<void>; give: () => void } {
  let give = () => {};
  const given = new Promise<void>((resolve) => {
    give = resolve;
  });
  return { given, give };
}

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

  /** A manual entry of `cents` from Checking to Software. */
  const entry = (cents: bigint) => ({
    date: "2026-03-02",
    description: "Software",
    creationSource: "manual",
    lines: [
      { ledgerId: software, amountCents: cents },
      { ledgerId: checking.ledgerId, amountCents: -cents },
    ],
  });

  const auditOf = (action: string) =>
    db
      .select({ actor: auditLog.actor, after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, action)));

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

  it("undo twice: the second is refused, and the books are as after one undo", async () => {
    const match = { descriptionContains: ["CLOUDHOST"], direction: "out" as const };
    const rule = await saveRule(db, companyId, { name: "Cloud", match, ledgerId: software }, "test");
    await posted("CLOUDHOST", [["2026-02-02", -1200n]]);
    const before = { entries: await db.$count(journalEntries), lines: await db.$count(journalLines) };
    const batchId = await books.stage(checking.id, [row("2026-03-02", "CLOUDHOST", -1200n)]);
    await postBatch(db, companyId, batchId, "test");
    const { first, second, waited } = await race(
      db,
      (tx) => undoBatch(tx, companyId, batchId, "first"),
      () => undoBatch(db, companyId, batchId, "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, "BATCH_NOT_POSTED"]);
    expect({ entries: await db.$count(journalEntries), lines: await db.$count(journalLines) }).toEqual(before);
    const [hits] = await db.select({ n: rules.hitCount }).from(rules).where(eq(rules.id, rule.id));
    expect(hits?.n).toBe(1);
    expect(await auditOf("import.undo")).toMatchObject([{ actor: "first" }]);
    expect(waited).toBe(true);
  });

  it("delete then edit one entry: the edit finds nothing", async () => {
    const { id } = await postEntry(db, companyId, entry(1000n), "test");
    const { first, second, waited } = await race(
      db,
      (tx) => deleteManualEntry(tx, companyId, id, "first"),
      () => updateManualEntry(db, companyId, id, entry(3000n), "second"),
    );
    expect(failure(first)).toBeNull();
    expect(second).toMatchObject({ reason: { name: "NotFoundError" } });
    expect(await linesOf(id)).toEqual([]);
    expect(waited).toBe(true);
  });

  it("the start date against a first post: it can't move any more", async () => {
    const { first, second, waited } = await race(
      db,
      (tx) => postEntry(tx, companyId, entry(1000n), "first"),
      () => setBooksStartDate(db, companyId, "2026-06-01", "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, "HAS_ENTRIES"]);
    expect((await booksStartDateStatus(db, companyId)).booksStartDate).toBe("2025-01-01");
    expect(waited).toBe(true);
  });

  it("a rule against a category chosen without approving it: the chosen one stays", async () => {
    const [waiting] = await posted("CLOUDHOST", [["2026-03-02", -1200n]]);
    const entryId = waiting?.entryId ?? "";
    const match = { descriptionContains: ["CLOUDHOST"], direction: "out" as const };
    const rule = await saveRule(db, companyId, { name: "Cloud", match, ledgerId: software }, "test");
    const { first, second, waited } = await race(
      db,
      (tx) => recategorizeEntry(tx, companyId, entryId, [{ ledgerId: travel, amountCents: 1200n }], "owner"),
      () => applyRuleToExisting(db, companyId, rule.id, "second"),
    );
    expect(failure(first)).toBeNull();
    expect(second).toEqual({ status: "fulfilled", value: { updated: 0 } });
    expect((await linesOf(entryId)).map((l) => l.ledgerId)).toEqual([checking.ledgerId, travel]);
    expect(waited).toBe(true);
  });

  it("a task's status against recording its card payment: the task keeps which card was paid", async () => {
    const card = await books.account("Summit card", "creditCard");
    const [paid] = await posted("CARD PAYMENT", [["2026-03-02", -30000n]]);
    const toCard = [{ ledgerId: card.ledgerId, amountCents: 30000n }];
    await recategorizeEntry(db, companyId, paid?.entryId ?? "", toCard, "test");
    const { open } = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    const taskId = open.find((t) => t.kind === "cardPaymentToCardPayable")?.id ?? "";
    const { first, second, waited } = await race(
      db,
      (tx) => recordCardPaid(tx, companyId, { cardSourceAccountId: card.id, taskIds: [taskId] }, "first"),
      () => setTaskStatus(db, companyId, taskId, "dismissed", "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    expect(task).toMatchObject({
      status: "dismissed",
      detail: { paidCard: { sourceAccountId: card.id }, userSet: true },
    });
    expect(waited).toBe(true);
  });

  it.each([
    ["Home", (today: string): Promise<unknown> => needsYou(db, companyId, today), { kind: "toFix", taskId: "task-1" }],
    [
      "the close checklist",
      (today: string): Promise<unknown> => closeChecklist(db, companyId, "2026-02-28", { today }),
      { key: "openTasks", count: 1 },
    ],
  ])("%s answers while a post is running", async (_name, read, item) => {
    await posted("CLIENT DEPOSIT", [["2026-02-02", 100000n]]);
    // Nothing in the books calls for it, so a detection that ran would settle it: it is shown as last detected.
    const task = { kind: "clearingBalanceNonZero", title: "Transfers that don't match up", periodDate: "2026-02-10" };
    await db.insert(tasks).values({ id: "task-1", companyId, ledgerId: software, ...task });
    const batchId = await books.stage(checking.id, [row("2026-03-03", "CORNER BISTRO", -4500n)]);
    const { first, second, waited } = await race(
      db,
      (tx) => postBatch(tx, companyId, batchId, "first"),
      () => read("2026-04-10"),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    expect(second).toMatchObject({ value: { items: expect.arrayContaining([expect.objectContaining(item)]) } });
    expect(waited).toBe(false);
  });

  it("the owner's mark against the sync's: it stays the owner's", async () => {
    await posted("CLIENT DEPOSIT", [["2026-03-02", 100000n]]);
    const at = { sourceAccountId: checking.id, endDate: "2026-03-31" };
    await setTypedStatementBalance(db, companyId, { ...at, endingCents: 100000n }, "owner");
    const { first, second, waited } = await race(
      db,
      (tx) => markReconciled(tx, companyId, at, "owner"),
      () => autoMarkReady(db, companyId, { today: "2026-04-10" }),
    );
    expect(failure(first)).toBeNull();
    // The statement's own last day (March 2) is ready too, and the owner hasn't marked it: the sync does.
    expect(second).toEqual({ status: "fulfilled", value: { marked: 1 } });
    const marks = await db
      .select({ by: reconciliations.reconciledBy })
      .from(reconciliations)
      .where(and(eq(reconciliations.companyId, companyId), eq(reconciliations.endDate, at.endDate)));
    expect(marks).toEqual([{ by: "owner" }]);
    expect(waited).toBe(true);
  });

  it("a receipt dismissed while it is being matched stays dismissed", async () => {
    await posted("CORNER BISTRO", [["2026-03-03", -4218n]]);
    const file = await books.store.put(companyId, new TextEncoder().encode("receipt"), {
      fileName: "receipt.png",
      mediaType: "image/png",
    });
    const id = crypto.randomUUID();
    const facts = { merchant: "Corner Bistro", receiptDate: "2026-03-03", totalCents: 4218n };
    await db.insert(receipts).values({ id, companyId, fileId: file.id, status: "needsReview", ...facts });
    const { first, second, waited } = await race(
      db,
      (tx) => dismissReceipt(tx, companyId, id, "first"),
      () => settleMatch(db, companyId, id, "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    const [receipt] = await db.select().from(receipts).where(eq(receipts.id, id));
    expect(receipt).toMatchObject({ status: "dismissed", matchedEntryId: null });
    expect(waited).toBe(true);
  });

  it("a receipt moved to another entry against its suggested category: the entry it is on now gets it", async () => {
    const [from, to] = await posted("CORNER BISTRO", [
      ["2026-03-03", -4218n],
      ["2026-03-04", -4218n],
    ]);
    const [fromId, toId] = [from?.entryId ?? "", to?.entryId ?? ""];
    const file = await books.store.put(companyId, new TextEncoder().encode("receipt"), {
      fileName: "receipt.png",
      mediaType: "image/png",
    });
    const id = crypto.randomUUID();
    await db
      .insert(receipts)
      .values({ id, companyId, fileId: file.id, status: "needsReview", suggestedLedgerId: travel });
    await attachReceipt(db, companyId, id, fromId, "test");
    const before = await linesOf(fromId);
    const { first, second, waited } = await race(
      db,
      async (tx) => {
        await detachReceipt(tx, companyId, id, "first");
        await attachReceipt(tx, companyId, id, toId, "first");
      },
      () => applySuggestedCategory(db, companyId, id, "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    expect(await linesOf(fromId)).toEqual(before);
    expect((await linesOf(toId)).map((l) => l.ledgerId)).toEqual([checking.ledgerId, travel]);
    expect(waited).toBe(true);
  });

  it("two changes to the AI settings: both are kept", async () => {
    const { first, second, waited } = await race(
      db,
      (tx) => updateAiSettings(tx, { autoCategorize: false }, "first"),
      () => updateAiSettings(db, { enabled: ["fake"] }, "second"),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    expect(await getAiSettings(db)).toMatchObject({ autoCategorize: false, enabled: ["fake"] });
    expect(waited).toBe(true);
  });

  it("the sync's outcomes against an undo: the transaction goes back to the sync", async () => {
    const batchId = await books.stage(checking.id, [row("2026-03-02", "PAYEE", -1200n, { bankRef: "mx-1" })], {
      format: "mercuryApi",
    });
    const [staged] = await db.select().from(importRows).where(eq(importRows.batchId, batchId));
    const txn = { mercuryId: "mx-1", mercuryAccountId: "mx-checking", amountCents: -1200n, contentHash: "h" };
    await db.insert(mercuryTransactions).values({ companyId, ...txn, state: "staged", importRowId: staged?.id });
    await postBatch(db, companyId, batchId, "test");
    const { first, second, waited } = await race(
      db,
      (tx) => undoBatch(tx, companyId, batchId, "first"),
      () => reconcile(db, companyId),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    const [after] = await db.select().from(mercuryTransactions).where(eq(mercuryTransactions.companyId, companyId));
    expect(after?.state).toBe("pending");
    expect(waited).toBe(true);
  });

  it("resetting a demo against an edit in it: no deadlock, and the demo is gone", async () => {
    const { id } = await postEntry(db, companyId, entry(1000n), "test");
    await db.update(companies).set({ isDemo: true }).where(eq(companies.id, companyId));
    const { first, second, waited } = await race(
      db,
      async (tx, startSecond) => {
        await loadWritableCompany(tx, companyId);
        await startSecond();
        await updateManualEntry(tx, companyId, id, entry(2000n), "first");
      },
      () => resetDemo(db, companyId),
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    expect(await db.$count(companies)).toBe(0);
    expect(waited).toBe(true);
  });
});

describe.skipIf(!realPostgres)("two changes to the people in one business", () => {
  let db: BooksDb;
  let companyId: string;
  const ann = { userId: "user_ann", email: "ann@example.com", displayName: "Ann" };
  const pat = { userId: "user_pat", verifiedEmails: ["pat@example.com", "pat@work.example"], displayName: "Pat" };

  beforeEach(async () => {
    db = await newTestDb({ max: 4 });
    companyId = (await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01", owner: ann })).id;
  });

  const invite = (email: string, role: Role) => inviteMember(db, companyId, { email, role }, ann.userId);
  const memberOf = async (userId: string) => (await activeMember(db, companyId, userId))?.id ?? "";

  it("two owners demote each other: the second is refused, and one owner is left", async () => {
    await invite("pat@example.com", "owner");
    await bindInvites(db, pat);
    const [annId, patId] = [await memberOf(ann.userId), await memberOf(pat.userId)];
    const { first, second, waited } = await race(
      db,
      (tx) => changeRole(tx, companyId, patId, "viewer", ann.userId),
      () => changeRole(db, companyId, annId, "viewer", pat.userId),
    );
    expect([failure(first), failure(second)]).toEqual([null, "LAST_OWNER"]);
    const owners = (await listMembers(db, companyId)).filter((m) => m.role === "owner");
    expect(owners).toMatchObject([{ userId: ann.userId, status: "active" }]);
    expect(waited).toBe(true);
  });

  it("an invite withdrawn while it is being accepted stays withdrawn and unbound", async () => {
    const { id } = await invite("pat@example.com", "accountant");
    const { first, second, waited } = await race(
      db,
      (tx) => revokeMember(tx, companyId, id, ann.userId),
      () => bindInvites(db, pat),
    );
    expect(failure(first)).toBeNull();
    expect(second).toEqual({ status: "fulfilled", value: 0 });
    const row = (await listMembers(db, companyId)).find((m) => m.id === id);
    expect(row).toMatchObject({ status: "revoked", userId: null, joinedAt: null });
    expect(await activeMember(db, companyId, pat.userId)).toBeNull();
    expect(waited).toBe(true);
  });

  it("one address invited twice at once: the second is ALREADY_MEMBER", async () => {
    const input = { email: "pat@example.com", role: "viewer" as const };
    const { first, second, waited } = await race(
      db,
      (tx) => inviteMember(tx, companyId, input, ann.userId),
      () => inviteMember(db, companyId, { ...input, role: "owner" }, ann.userId),
    );
    expect([failure(first), failure(second)]).toEqual([null, "ALREADY_MEMBER"]);
    expect((await listMembers(db, companyId)).map((m) => m.role)).toEqual(["owner", "viewer"]);
    expect(waited).toBe(true);
  });

  it("one person's two requests accept their invites together: one row binds, once", async () => {
    await invite("pat@example.com", "viewer");
    await invite("pat@work.example", "bookkeeper");
    const { first, second, waited } = await race(
      db,
      (tx) => bindInvites(tx, pat),
      () => bindInvites(db, pat),
    );
    expect([first, second]).toEqual([
      { status: "fulfilled", value: 1 },
      { status: "fulfilled", value: 0 },
    ]);
    expect(await activeMember(db, companyId, pat.userId)).toMatchObject({ role: "bookkeeper" });
    expect(waited).toBe(true);
  });

  it("a removal that began before an invite but landed after it still shuts that invite out", async () => {
    await invite("pat@example.com", "bookkeeper");
    await bindInvites(db, pat);
    const patId = await memberOf(pat.userId);
    await db.transaction(async (tx) => {
      await tx.execute(sql`select now()`); // the removal's transaction has its time now
      await invite("pat@work.example", "owner");
      await revokeMember(tx, companyId, patId, ann.userId);
    });
    expect(await bindInvites(db, pat)).toBe(0);
    expect(await activeMember(db, companyId, pat.userId)).toBeNull();
  });
});

describe.skipIf(!realPostgres)("the Mercury sync and another writer", () => {
  const TODAY = "2026-04-10";
  let mock: MercuryMock;
  let s: SyncScene;

  beforeAll(async () => {
    mock = await startMercuryMock();
  });
  afterAll(() => mock.close());
  beforeEach(async () => {
    mock.reset();
    s = await syncScene(mock, { max: 4 });
  });

  it("the end of a sync against a new token: no deadlock", async () => {
    mock.on("GET", "/ar/customers", answer(403));
    // Stops the run at its last call to Mercury, so what it does next is `finish`.
    const reached = signal();
    const go = signal();
    const real = s.client();
    const client = {
      ...real,
      getAllCursor: async <T>(path: string, query: Parameters<typeof real.getAllCursor>[1], key: string) => {
        if (path === "/ar/customers") {
          reached.give();
          await go.given;
        }
        return real.getAllCursor<T>(path, query, key);
      },
    };
    const store = createFileStore("/nonexistent-books-files", s.db);
    const run = syncMercury(s.db, { client, store }, s.companyId, { today: TODAY });
    await reached.given;
    const { first, second, waited } = await race(
      s.db,
      async (tx: Tx, startSecond) => {
        await loadWritableCompany(tx, s.companyId);
        await startSecond();
        await saveMercuryToken(tx, createMemorySecretStore(), s.companyId, "secret-token:TEST-second1234", "first");
      },
      () => {
        go.give();
        return run;
      },
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    expect(second).toMatchObject({ value: { ok: true } });
    const [conn] = await s.db.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, s.companyId));
    expect(conn?.tokenLast4).toBe("1234");
    expect(waited).toBe(true);
  });

  it("a payment matched during an invoice sync still counts", async () => {
    const invoice = {
      id: "i-1",
      invoiceNumber: "INV-1",
      invoiceDate: "2026-03-01",
      dueDate: "2026-03-31",
      amount: 1000,
      currencyCode: "USD",
      status: "Unpaid",
      customerId: "c-1",
      createdAt: "2026-03-01T10:00:00Z",
      updatedAt: "2026-03-01T10:00:00Z",
      canceledAt: null,
      lineItems: [{ name: "Work", unitPrice: 1000, quantity: 1, salesTaxRate: null }],
      payments: [],
    };
    const customer = { id: "c-1", name: "Bright Co", email: "pay@example.com", address: null, deletedAt: null };
    s.world.ar = { customers: [customer], invoices: [invoice] };
    const sync = () => syncMercuryInvoices(s.db, s.client(), s.companyId, "sync");
    await sync();
    const stored = async () => (await s.db.select().from(invoices).where(eq(invoices.extArId, "i-1")))[0];
    const bankTransactionId = await deposit(40000n);
    s.world.ar.invoices = [{ ...invoice, dueDate: "2026-04-30", updatedAt: "2026-03-05T10:00:00Z" }];
    const invoiceId = (await stored())?.id ?? "";
    const { first, second, waited } = await race(
      s.db,
      (tx) => matchInvoicePayment(tx, s.companyId, { invoiceId, bankTransactionId }, "first"),
      sync,
    );
    expect([failure(first), failure(second)]).toEqual([null, null]);
    expect(await stored()).toMatchObject({ dueDate: "2026-04-30", remainingCents: 60000n });
    expect(waited).toBe(true);
  });

  /** A deposit on Mercury Checking, on Uncategorized Cash Inflow; its bank transaction's id. */
  async function deposit(cents: bigint): Promise<string> {
    const id = crypto.randomUUID();
    const account = (await listSourceAccounts(s.db, s.companyId)).find((a) => a.name === "Mercury Checking");
    const sourceAccountId = account?.id ?? "";
    await s.db
      .insert(bankTransactions)
      .values({ id, companyId: s.companyId, sourceAccountId, amountCents: cents, description: "BRIGHT CO" });
    const lines = [
      { ledgerId: account?.ledgerId ?? "", amountCents: cents, bankTransactionId: id },
      { ledgerId: await s.ledgerId("43600"), amountCents: -cents },
    ];
    const entry = { date: "2026-03-03", description: "BRIGHT CO", creationSource: "transaction", lines };
    await postEntry(s.db, s.companyId, entry, "test");
    return id;
  }

  it("a starting balance typed while the sync seeds one is kept", async () => {
    s.world.depository = [
      { id: CHECKING, name: "Mercury Checking", kind: "checking" },
      { id: "mx-savings", name: "Mercury Savings", kind: "savings" },
    ];
    await refreshMercuryAccounts(s.db, s.client(), s.companyId);
    const create = { name: "Mercury Savings", kind: "savings" as const };
    await confirmMapping(s.db, s.companyId, "mx-savings", { create }, "test");
    await s.setSign("mx-savings", "asIs");
    const [startDate, endDate] = ["2026-02-01T00:00:00Z", "2026-02-28T00:00:00Z"];
    s.world.statements["mx-savings"] = [{ id: "st-feb", startDate, endDate, endingBalance: 1000 }];
    await loadNewStatements(s.db, s.client(), s.companyId, { today: TODAY }, "test");
    const id = await s.sourceId("Mercury Savings");
    const openingBalance = { date: "2026-02-15", amountCents: 77700n };
    const { first, second, waited } = await race(
      s.db,
      (tx) => updateSourceAccount(tx, s.companyId, id, { openingBalance }, "owner"),
      () => seedStartingBalances(s.db, s.companyId, { syncStart: "2026-03-02" }, "sync"),
    );
    expect(failure(first)).toBeNull();
    expect(second).toEqual({ status: "fulfilled", value: [] });
    const view = (await listSourceAccounts(s.db, s.companyId)).find((a) => a.id === id);
    expect(view?.startingBalance).toMatchObject(openingBalance);
    expect(waited).toBe(true);
  });
});
