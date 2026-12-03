import { fileURLToPath } from "node:url";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import {
  auditLog,
  bankTransactions,
  invoices,
  journalEntries,
  journalLines,
  ledgers,
  lineTags,
  mercuryAccounts,
  mercuryStatements,
  paymentApplications,
  sourceAccounts,
  tags,
  tasks,
} from "../src/db/schema.ts";
import {
  CardPaymentError,
  type CardPaymentRow,
  cardPaymentsCsv,
  createCompany,
  createSourceAccount,
  detectCleanupTasks,
  importMercuryExport,
  listCardAccounts,
  listCardPayments,
  postEntry,
  previewCardPaid,
  recordCardPaid,
  upsertLedgers,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));
const ASOF = "2026-03-31";

describe("card-payment worksheet", () => {
  let db: BooksDb;
  beforeAll(async () => {
    db = await newTestDb();
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  let n = 0;
  /** The mini import (closed through 2025-12-31) with 19300 added, and its tasks detected. */
  async function fresh(): Promise<string> {
    const { id } = await createCompany(db, { name: `Cards ${++n}`, booksStartDate: "2025-01-01", kind: "working" });
    await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode: "working", actor: "test" });
    await upsertLedgers(db, id, [
      {
        sortCode: "19300",
        name: "Credit Card Payments in Transit",
        type: "asset",
        subType: "transfersBetweenAccounts",
        normalSide: "debit",
        requiredPurpose: "cardPaymentsInTransit",
      },
    ]);
    // The mini import makes the card Mercury-origin, which the statement guard treats as linked to Mercury. These
    // tests are about the worksheet, so the card starts as a file-imported one; the guard's tests set the origin.
    await db
      .update(sourceAccounts)
      .set({ origin: "csv" })
      .where(and(eq(sourceAccounts.companyId, id), eq(sourceAccounts.ledgerId, await ledgerId(id, "2101"))));
    return id;
  }
  async function ledgerId(companyId: string, sortCode: string): Promise<string> {
    const [row] = await db
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, sortCode)));
    if (!row) throw new Error(`no ledger ${sortCode}`);
    return row.id;
  }
  async function accountOf(companyId: string, sortCode: string): Promise<string> {
    const [sa] = await db
      .select({ id: sourceAccounts.id })
      .from(sourceAccounts)
      .where(
        and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.ledgerId, await ledgerId(companyId, sortCode))),
      );
    if (!sa) throw new Error(`no source account for ${sortCode}`);
    return sa.id;
  }
  /** Runs `fn` with the period lock lifted (to add history inside 2025), then restores it. */
  async function unlocked(companyId: string, fn: () => Promise<void>): Promise<void> {
    await db.execute(sql`update companies set close_date = null where id = ${companyId}`);
    try {
      await fn();
    } finally {
      await db.execute(sql`update companies set close_date = '2025-12-31' where id = ${companyId}`);
    }
  }
  /**
   * A bank-feed entry: the bank line (`bankCents`, books' terms) on the account whose ledger is `bank`, the other side
   * on `other`. `rawCents` overrides the stored `amount_cents` (an export's card sign). Returns the bank row's id.
   */
  async function bankEntry(
    companyId: string,
    o: { date: string; bank: string; other: string; bankCents: bigint; rawCents?: bigint; text?: string },
  ): Promise<{ btId: string; entryId: string }> {
    const [bt] = await db
      .insert(bankTransactions)
      .values({
        companyId,
        sourceAccountId: await accountOf(companyId, o.bank),
        amountCents: o.rawCents ?? o.bankCents,
        description: o.text ?? "Card payment",
      })
      .returning({ id: bankTransactions.id });
    if (!bt) throw new Error("insert failed");
    const { id } = await postEntry(
      db,
      companyId,
      {
        date: o.date,
        description: o.text ?? "Card payment",
        creationSource: "transaction",
        lines: [
          { ledgerId: await ledgerId(companyId, o.bank), amountCents: o.bankCents, bankTransactionId: bt.id },
          { ledgerId: await ledgerId(companyId, o.other), amountCents: -o.bankCents },
        ],
      },
      "test",
    );
    return { btId: bt.id, entryId: id };
  }
  /** The card's own "payment received" row: +cents on the Mercury Credit card (2101). */
  const cardRow = (companyId: string, date: string, cents: bigint, rawCents?: bigint) =>
    bankEntry(companyId, { date, bank: "2101", other: "19300", bankCents: cents, rawCents, text: "Payment received" });
  /** A 2026 (open-period) checking payment booked straight to `liability`. */
  const openPayment = (companyId: string, liability = "21000") =>
    bankEntry(companyId, { date: "2026-02-16", bank: "1101", other: liability, bankCents: -12000n, text: "Card pay" });

  async function detect(companyId: string) {
    return detectCleanupTasks(db, companyId, { asOf: ASOF });
  }
  async function taskFor(companyId: string, entryId: string) {
    const [t] = await db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.companyId, companyId),
          eq(tasks.journalEntryId, entryId),
          eq(tasks.kind, "cardPaymentToCardPayable"),
        ),
      );
    if (!t) throw new Error(`no card-payment task for ${entryId}`);
    return t;
  }
  async function e4(companyId: string): Promise<CardPaymentRow> {
    const row = (await listCardPayments(db, companyId, { status: "all" })).find((r) => r.date === "2025-08-01");
    if (!row) throw new Error("no E4 row");
    return row;
  }
  /** The correction posted for `entryId`, its lines keyed `sortCode: cents`. */
  async function correctionOf(companyId: string, entryId: string) {
    const rows = await db
      .select({ date: journalEntries.entryDate, code: ledgers.sortCode, cents: journalLines.amountCents })
      .from(journalEntries)
      .innerJoin(journalLines, eq(journalLines.journalEntryId, journalEntries.id))
      .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
      .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.correctsEntryId, entryId)));
    return {
      dates: [...new Set(rows.map((r) => r.date))],
      lines: Object.fromEntries(rows.map((r) => [r.code, r.cents])),
    };
  }
  async function linesOf(entryId: string) {
    const rows = await db
      .select({ code: ledgers.sortCode, cents: journalLines.amountCents })
      .from(journalLines)
      .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
      .where(eq(journalLines.journalEntryId, entryId));
    return Object.fromEntries(rows.map((r) => [r.code, r.cents]));
  }
  async function newCard(companyId: string, name = "Brand New Card") {
    return createSourceAccount(db, companyId, { name, kind: "creditCard", last4: "4242" }, "test");
  }

  it("listCardPayments lists E4 with its Mercury fields and locked true", async () => {
    const companyId = await fresh();
    await detect(companyId);
    const rows = await listCardPayments(db, companyId, { status: "open" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "open",
      date: "2025-08-01",
      amountCents: -30000n,
      description: "Mercury Credit",
      sourceAccountName: "Mercury Checking",
      counterparty: "Mercury Credit",
      methodKind: "creditCardPayment",
      mercuryCategory: null,
      cardLast4: null,
      liabilityLedgerName: "Credit Cards Payable",
      locked: true,
      payeeGroup: "MERCURY CREDIT",
      paidCard: null,
      movedTo: null,
      counterparts: [],
    });
    expect(rows[0]?.taskId).toBe((await taskFor(companyId, rows[0]?.entryId ?? "")).id);
  });

  it("lists by date, and 'all' keeps resolved rows that 'open' drops", async () => {
    const companyId = await fresh();
    const later = await openPayment(companyId);
    await detect(companyId);
    const all = await listCardPayments(db, companyId, { status: "all" });
    expect(all.map((r) => r.date)).toEqual(["2025-08-01", "2026-02-16"]);
    expect(all[1]).toMatchObject({ entryId: later.entryId, locked: false, amountCents: -12000n });
    await recordCardPaid(
      db,
      companyId,
      { taskIds: [all[0]?.taskId ?? ""], cardSourceAccountId: (await newCard(companyId)).id },
      "me",
    );
    expect((await listCardPayments(db, companyId, { status: "open" })).map((r) => r.date)).toEqual(["2026-02-16"]);
    expect((await listCardPayments(db, companyId, { status: "all" })).map((r) => r.status)).toEqual([
      "resolved",
      "open",
    ]);
  });

  it("the CSV has the header and neutralizes a leading =", async () => {
    const companyId = await fresh();
    await detect(companyId);
    const [row] = await listCardPayments(db, companyId, { status: "open" });
    if (!row) throw new Error("no row");
    const csv = cardPaymentsCsv([
      row,
      {
        ...row,
        description: '=HYPERLINK("x")',
        counterparty: "+1 Corp, Inc",
        paidCard: { sourceAccountId: "c", name: "@Card" },
      },
    ]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(
      "Date,Paid,Description,From account,Counterparty,Mercury kind,Mercury category,Card last 4,Booked to,Status,Paid card",
    );
    expect(lines[1]).toBe(
      "2025-08-01,300.00,Mercury Credit,Mercury Checking,Mercury Credit,creditCardPayment,,,Credit Cards Payable,open,",
    );
    expect(lines[2]).toBe(
      `2025-08-01,300.00,"'=HYPERLINK(""x"")",Mercury Checking,"'+1 Corp, Inc",creditCardPayment,,,Credit Cards Payable,open,'@Card`,
    );
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(lines).toHaveLength(4);
  });

  it("the CSV neutralizes a leading TAB, CR or - in text, never in the amount or date", () => {
    const row: CardPaymentRow = {
      taskId: "t",
      status: "open",
      entryId: "e",
      date: "2026-02-16",
      amountCents: -1234n,
      description: "\tcmd",
      sourceAccountName: "-Ops",
      counterparty: "\rX",
      methodKind: null,
      mercuryCategory: null,
      cardLast4: null,
      liabilityLedgerName: "Credit Cards Payable",
      locked: false,
      payeeGroup: "CMD",
      paidCard: null,
      movedTo: null,
      counterparts: [],
    };
    const [, body] = cardPaymentsCsv([row]).split(/\r\n(?=2026)/);
    // A leading CR also forces quoting: the `'` goes inside the quotes.
    // The amount is what was paid, positive, as the worksheet's rows, totals and dialog show it (T13-M3).
    expect(body).toBe(`2026-02-16,12.34,'\tcmd,'-Ops,"'\rX",,,,Credit Cards Payable,open,\r\n`);
  });

  it("listCardPayments finds a card's opposite equal row within 5 business days as a counterpart", async () => {
    const companyId = await fresh();
    const card = await accountOf(companyId, "2101");
    const near: string[] = [];
    await unlocked(companyId, async () => {
      // E4 is Fri 2025-08-01.
      await cardRow(companyId, "2025-07-24", 30000n); // Thu: 6 business days before (8 calendar days)
      near.push((await cardRow(companyId, "2025-07-25", 30000n)).btId); // Fri: 5 business days before
      near.push((await cardRow(companyId, "2025-08-07", 30000n)).btId); // Thu: 4 business days after
      await cardRow(companyId, "2025-08-11", 30000n); // Mon: 6 business days after
      await cardRow(companyId, "2025-08-04", 29999n); // not the same amount
      await cardRow(companyId, "2025-08-05", -30000n); // a charge, not a payment received
    });
    await detect(companyId);
    const bookedTo = { ledgerId: await ledgerId(companyId, "19300"), name: "Credit Card Payments in Transit" };
    expect((await e4(companyId)).counterparts).toEqual([
      { sourceAccountId: card, bankTransactionId: near[0], date: "2025-07-25", bookedTo, pairing: "clearing" },
      { sourceAccountId: card, bankTransactionId: near[1], date: "2025-08-07", bookedTo, pairing: "clearing" },
    ]);
  });

  it("a counterpart is judged by the books' amount, never the stored amount_cents", async () => {
    const companyId = await fresh();
    let exported = "";
    await unlocked(companyId, async () => {
      // The export's card sign: stored −A, but its card line books +A (money into the card).
      exported = (await cardRow(companyId, "2025-08-04", 30000n, -30000n)).btId;
      // Stored +A, but its card line books −A: a charge, not a payment received.
      await cardRow(companyId, "2025-08-05", -30000n, 30000n);
    });
    await detect(companyId);
    expect((await e4(companyId)).counterparts.map((c) => c.bankTransactionId)).toEqual([exported]);
  });

  it("listCardAccounts lists card source accounts with their rows in the books", async () => {
    const companyId = await fresh();
    const added = await newCard(companyId);
    const cards = await listCardAccounts(db, companyId);
    expect(cards).toEqual([
      { sourceAccountId: added.id, name: "Brand New Card", last4: "4242", rowsInBooks: 0 },
      { sourceAccountId: await accountOf(companyId, "2101"), name: "Mercury Credit", last4: null, rowsInBooks: 2 },
    ]);
  });

  it("a closed task whose card has a counterpart gets a 2026-01-01 correction to 19300 and is resolved with its card", async () => {
    const companyId = await fresh();
    const card = await accountOf(companyId, "2101");
    await unlocked(companyId, async () => {
      await cardRow(companyId, "2025-08-04", 30000n);
    });
    await detect(companyId);
    const row = await e4(companyId);
    const out = await recordCardPaid(db, companyId, { taskIds: [row.taskId], cardSourceAccountId: card }, "me");
    expect(out).toEqual({ corrected: 1, recategorized: 0, unchanged: 0 });
    expect(await correctionOf(companyId, row.entryId)).toEqual({
      dates: ["2026-01-01"],
      lines: { "21000": -30000n, "19300": 30000n },
    });
    const task = await taskFor(companyId, row.entryId);
    expect(task.status).toBe("resolved");
    expect(task.detail).toMatchObject({
      userSet: true,
      paidCard: { sourceAccountId: card, name: "Mercury Credit" },
      movedTo: { ledgerId: await ledgerId(companyId, "19300"), name: "Credit Card Payments in Transit" },
    });
    expect(await e4(companyId)).toMatchObject({
      status: "resolved",
      paidCard: { sourceAccountId: card, name: "Mercury Credit" },
      movedTo: { name: "Credit Card Payments in Transit" },
    });
  });

  it("a closed task on a card with rows but no counterpart is corrected to the card's own ledger", async () => {
    const companyId = await fresh();
    await detect(companyId);
    const row = await e4(companyId);
    const card = await accountOf(companyId, "2101");
    const out = await recordCardPaid(
      db,
      companyId,
      { taskIds: [row.taskId], cardSourceAccountId: card, correctionDate: "2026-01-05" },
      "me",
    );
    expect(out).toEqual({ corrected: 1, recategorized: 0, unchanged: 0 });
    expect(await correctionOf(companyId, row.entryId)).toEqual({
      dates: ["2026-01-05"],
      lines: { "21000": -30000n, "2101": 30000n },
    });
    expect((await taskFor(companyId, row.entryId)).detail).toMatchObject({
      movedTo: { ledgerId: await ledgerId(companyId, "2101"), name: "Card" },
    });
  });

  it("a card with no rows in the books takes 19300", async () => {
    const companyId = await fresh();
    await detect(companyId);
    const row = await e4(companyId);
    const card = await newCard(companyId);
    await recordCardPaid(db, companyId, { taskIds: [row.taskId], cardSourceAccountId: card.id }, "me");
    expect((await correctionOf(companyId, row.entryId)).lines).toEqual({ "21000": -30000n, "19300": 30000n });
    expect((await taskFor(companyId, row.entryId)).detail).toMatchObject({
      paidCard: { sourceAccountId: card.id, name: "Brand New Card" },
    });
  });

  describe("a card's Mercury statements and the date a payment would post on", () => {
    /** A stored Mercury statement of the card (2101) ending `endDate`. */
    async function statementEnding(companyId: string, endDate: string) {
      await db.insert(mercuryStatements).values({
        companyId,
        mercuryAccountId: "m-card",
        endDate,
        ledgerId: await ledgerId(companyId, "2101"),
        endingCents: 0n,
        expectedCents: 0n,
      });
    }
    /** Links the card (2101) to a Mercury account, as a confirmed mapping does. */
    async function linkToMercury(companyId: string) {
      await db.insert(mercuryAccounts).values({
        companyId,
        mercuryAccountId: "m-card",
        source: "credit",
        name: "Mercury Credit",
        sourceAccountId: await accountOf(companyId, "2101"),
        mapping: "user",
      });
    }
    /** Sets how the card (a source account) came into the books. */
    const setOrigin = (companyId: string, id: string, origin: "mercury" | "csv") =>
      db
        .update(sourceAccounts)
        .set({ origin })
        .where(and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.id, id)));
    const counts = async (companyId: string) => ({
      audit: (await db.select().from(auditLog).where(eq(auditLog.companyId, companyId))).length,
      entries: (await db.select().from(journalEntries).where(eq(journalEntries.companyId, companyId))).length,
    });
    const plan = async (companyId: string, taskId: string, card: string) =>
      (await previewCardPaid(db, companyId, { taskIds: [taskId], cardSourceAccountId: card }))[0];

    it("a closed-period payment dated before the card's first statement is refused, because its correction would land in a statement period", async () => {
      const companyId = await fresh();
      await detect(companyId);
      const row = await e4(companyId);
      const card = await accountOf(companyId, "2101");
      // E4 is dated 2025-08-01, before this first statement; its correction posts on 2026-01-01, inside the period.
      await statementEnding(companyId, "2026-01-31");
      const before = await counts(companyId);
      const input = { taskIds: [row.taskId], cardSourceAccountId: card };
      await expect(previewCardPaid(db, companyId, input)).rejects.toMatchObject({
        code: "CARD_STATEMENTS_ALREADY_BALANCE",
      });
      await expect(recordCardPaid(db, companyId, input, "me")).rejects.toMatchObject({
        code: "CARD_STATEMENTS_ALREADY_BALANCE",
      });
      expect(await counts(companyId)).toEqual(before);
      expect((await taskFor(companyId, row.entryId)).status).toBe("open");
    });

    it("an open payment after the card's last statement still goes to the card's own ledger", async () => {
      const companyId = await fresh();
      const pay = await openPayment(companyId);
      await detect(companyId);
      const card = await accountOf(companyId, "2101");
      await statementEnding(companyId, "2026-01-31");
      const open = await taskFor(companyId, pay.entryId);
      expect((await plan(companyId, open.id, card))?.targetLedger.name).toBe("Card");
    });

    it("a Mercury-linked card with no stored statements refuses with CARD_STATEMENTS_NOT_LOADED", async () => {
      const companyId = await fresh();
      await detect(companyId);
      const row = await e4(companyId);
      const card = await accountOf(companyId, "2101");
      await linkToMercury(companyId);
      const before = await counts(companyId);
      const input = { taskIds: [row.taskId], cardSourceAccountId: card };
      await expect(previewCardPaid(db, companyId, input)).rejects.toMatchObject({
        code: "CARD_STATEMENTS_NOT_LOADED",
        // It points at what exists: Sync brings statements in (no Refresh accounts or statement-load button).
        message:
          "Sync brings in this card's statements from Mercury. Sync first, so the app can check whether this payment belongs to it",
      });
      await expect(recordCardPaid(db, companyId, input, "me")).rejects.toMatchObject({
        code: "CARD_STATEMENTS_NOT_LOADED",
      });
      expect(await counts(companyId)).toEqual(before);
    });

    it("a Mercury-origin card with no Mercury mapping and no statements refuses with CARD_STATEMENTS_NOT_LOADED", async () => {
      const companyId = await fresh();
      await detect(companyId);
      const row = await e4(companyId);
      const card = await accountOf(companyId, "2101");
      await setOrigin(companyId, card, "mercury");
      const input = { taskIds: [row.taskId], cardSourceAccountId: card };
      await expect(previewCardPaid(db, companyId, input)).rejects.toMatchObject({ code: "CARD_STATEMENTS_NOT_LOADED" });
      await expect(recordCardPaid(db, companyId, input, "me")).rejects.toMatchObject({
        code: "CARD_STATEMENTS_NOT_LOADED",
      });
    });

    it("a card that is neither Mercury-origin nor mapped, with no statements, still goes to its own ledger", async () => {
      const companyId = await fresh();
      await detect(companyId);
      const row = await e4(companyId);
      const card = await accountOf(companyId, "2101");
      await setOrigin(companyId, card, "csv");
      expect((await plan(companyId, row.taskId, card))?.targetLedger.name).toBe("Card");
    });

    it("a statement ending exactly on the posting date refuses", async () => {
      const companyId = await fresh();
      await detect(companyId);
      const row = await e4(companyId);
      const card = await accountOf(companyId, "2101");
      await statementEnding(companyId, "2026-01-01");
      await expect(
        previewCardPaid(db, companyId, { taskIds: [row.taskId], cardSourceAccountId: card }),
      ).rejects.toMatchObject({ code: "CARD_STATEMENTS_ALREADY_BALANCE" });
    });

    it("an explicit correctionDate after the card's last statement goes to the card's own ledger", async () => {
      const companyId = await fresh();
      await detect(companyId);
      const row = await e4(companyId);
      const card = await accountOf(companyId, "2101");
      await statementEnding(companyId, "2026-01-31");
      const input = { taskIds: [row.taskId], cardSourceAccountId: card, correctionDate: "2026-02-01" };
      const [p] = await previewCardPaid(db, companyId, input);
      expect(p?.targetLedger.name).toBe("Card");
      expect(p?.date).toBe("2026-02-01");
    });

    it("a card with no rows still takes the payment to 19300", async () => {
      const companyId = await fresh();
      await detect(companyId);
      const row = await e4(companyId);
      await statementEnding(companyId, "2026-01-31");
      const card = await newCard(companyId);
      expect((await plan(companyId, row.taskId, card.id))?.targetLedger.name).toBe("Credit Card Payments in Transit");
    });

    it("Mark all with one refused row refuses the batch and writes nothing", async () => {
      const companyId = await fresh();
      const pay = await openPayment(companyId);
      await detect(companyId);
      const row = await e4(companyId);
      const open = await taskFor(companyId, pay.entryId);
      const card = await accountOf(companyId, "2101");
      await statementEnding(companyId, "2026-01-31");
      const before = await counts(companyId);
      const all = { taskIds: [open.id, row.taskId], cardSourceAccountId: card };
      await expect(previewCardPaid(db, companyId, all)).rejects.toMatchObject({
        code: "CARD_STATEMENTS_ALREADY_BALANCE",
      });
      await expect(recordCardPaid(db, companyId, all, "me")).rejects.toMatchObject({
        code: "CARD_STATEMENTS_ALREADY_BALANCE",
      });
      expect(await counts(companyId)).toEqual(before);
      expect((await taskFor(companyId, pay.entryId)).status).toBe("open");
      // The open row alone previews as before.
      expect((await plan(companyId, open.id, card))?.targetLedger.name).toBe("Card");
    });
  });

  it("an open-period task is recategorized to 19300, not corrected", async () => {
    const companyId = await fresh();
    const card = await accountOf(companyId, "2101");
    const pay = await openPayment(companyId);
    await cardRow(companyId, "2026-02-18", 12000n);
    await detect(companyId);
    const task = await taskFor(companyId, pay.entryId);
    const out = await recordCardPaid(db, companyId, { taskIds: [task.id], cardSourceAccountId: card }, "me");
    expect(out).toEqual({ corrected: 0, recategorized: 1, unchanged: 0 });
    expect(await linesOf(pay.entryId)).toEqual({ "1101": -12000n, "19300": 12000n });
    const corrections = await db.select().from(journalEntries).where(eq(journalEntries.correctsEntryId, pay.entryId));
    expect(corrections).toEqual([]);
    expect(await taskFor(companyId, pay.entryId)).toMatchObject({
      status: "resolved",
      detail: { userSet: true, paidCard: { sourceAccountId: card, name: "Mercury Credit" } },
    });
  });

  it("an open-period task on a card with rows but no counterpart is recategorized to the card's own ledger", async () => {
    const companyId = await fresh();
    const card = await accountOf(companyId, "2101");
    const pay = await openPayment(companyId);
    await detect(companyId);
    const task = await taskFor(companyId, pay.entryId);
    await recordCardPaid(db, companyId, { taskIds: [task.id], cardSourceAccountId: card }, "me");
    expect(await linesOf(pay.entryId)).toEqual({ "1101": -12000n, "2101": 12000n });
    expect((await taskFor(companyId, pay.entryId)).detail).toMatchObject({ movedTo: { name: "Card" } });
  });

  it("a recategorized payment keeps the tags of the line it moved", async () => {
    const companyId = await fresh();
    const pay = await openPayment(companyId);
    const [tag] = await db.insert(tags).values({ companyId, name: "Q1 close" }).returning({ id: tags.id });
    const [moved] = await db
      .select({ id: journalLines.id })
      .from(journalLines)
      .where(
        and(
          eq(journalLines.journalEntryId, pay.entryId),
          eq(journalLines.ledgerId, await ledgerId(companyId, "21000")),
        ),
      );
    await db.insert(lineTags).values({ companyId, journalLineId: moved?.id ?? "", tagId: tag?.id ?? "" });
    await detect(companyId);
    const task = await taskFor(companyId, pay.entryId);
    await recordCardPaid(
      db,
      companyId,
      { taskIds: [task.id], cardSourceAccountId: await accountOf(companyId, "2101") },
      "me",
    );
    const tagged = await db
      .select({ code: ledgers.sortCode })
      .from(lineTags)
      .innerJoin(journalLines, eq(journalLines.id, lineTags.journalLineId))
      .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
      .where(eq(journalLines.journalEntryId, pay.entryId));
    expect(tagged.map((t) => t.code)).toEqual(["2101"]);
  });

  it("a payment already on the target is resolved with its card, with nothing posted", async () => {
    const companyId = await fresh();
    const card = await accountOf(companyId, "2101");
    const pay = await openPayment(companyId, "2101");
    await detect(companyId);
    const task = await taskFor(companyId, pay.entryId);
    const out = await recordCardPaid(db, companyId, { taskIds: [task.id], cardSourceAccountId: card }, "me");
    expect(out).toEqual({ corrected: 0, recategorized: 0, unchanged: 1 });
    expect(await linesOf(pay.entryId)).toEqual({ "1101": -12000n, "2101": 12000n });
    const entryAudit = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, pay.entryId), inArray(auditLog.action, ["entry.recategorize"])));
    expect(entryAudit).toEqual([]);
    expect(await taskFor(companyId, pay.entryId)).toMatchObject({
      status: "resolved",
      detail: { paidCard: { name: "Mercury Credit" }, movedTo: { name: "Card" } },
    });
  });

  it("a resolved task can't be recorded again", async () => {
    const companyId = await fresh();
    await detect(companyId);
    const row = await e4(companyId);
    const card = await accountOf(companyId, "2101");
    await recordCardPaid(db, companyId, { taskIds: [row.taskId], cardSourceAccountId: card }, "me");
    const again = recordCardPaid(db, companyId, { taskIds: [row.taskId], cardSourceAccountId: card }, "me");
    await expect(again).rejects.toBeInstanceOf(CardPaymentError);
    await expect(again).rejects.toMatchObject({ code: "TASK_NOT_OPEN" });
    expect((await correctionOf(companyId, row.entryId)).dates).toHaveLength(1);
  });

  it("a checking account is not a card", async () => {
    const companyId = await fresh();
    await detect(companyId);
    const row = await e4(companyId);
    const checking = await accountOf(companyId, "1101");
    await expect(
      recordCardPaid(db, companyId, { taskIds: [row.taskId], cardSourceAccountId: checking }, "me"),
    ).rejects.toMatchObject({ code: "NOT_A_CARD" });
  });

  it("a task of another kind is refused", async () => {
    const companyId = await fresh();
    const { open } = await detect(companyId);
    const other = open.find((t) => t.kind === "clearingBalanceNonZero");
    const card = await accountOf(companyId, "2101");
    await expect(
      recordCardPaid(db, companyId, { taskIds: [other?.id ?? ""], cardSourceAccountId: card }, "me"),
    ).rejects.toMatchObject({ code: "WRONG_TASK_KIND" });
  });

  it("one bad task id records nothing", async () => {
    const companyId = await fresh();
    const pay = await openPayment(companyId);
    await detect(companyId);
    const row = await e4(companyId);
    const open = await taskFor(companyId, pay.entryId);
    const card = await accountOf(companyId, "2101");
    const bad = recordCardPaid(
      db,
      companyId,
      { taskIds: [row.taskId, open.id, "no-such-task"], cardSourceAccountId: card },
      "me",
    );
    await expect(bad).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await correctionOf(companyId, row.entryId)).dates).toEqual([]);
    expect(await linesOf(pay.entryId)).toEqual({ "1101": -12000n, "21000": 12000n });
    expect((await taskFor(companyId, row.entryId)).status).toBe("open");
    expect((await taskFor(companyId, pay.entryId)).status).toBe("open");
  });

  /** The batch's own audit rows (the tests post their setup as `test`). */
  const batchAudit = (companyId: string) =>
    db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.actor, "me")));
  async function bankLineOf(entryId: string): Promise<string> {
    const [line] = await db
      .select({ id: journalLines.id })
      .from(journalLines)
      .where(and(eq(journalLines.journalEntryId, entryId), isNotNull(journalLines.bankTransactionId)));
    if (!line) throw new Error(`no bank line on ${entryId}`);
    return line.id;
  }

  it("a closed payment already on the target is resolved with its card, with no correction", async () => {
    const companyId = await fresh();
    const card = await accountOf(companyId, "2101");
    let pay = { btId: "", entryId: "" };
    await unlocked(companyId, async () => {
      pay = await bankEntry(companyId, { date: "2025-09-15", bank: "1101", other: "2101", bankCents: -8000n });
    });
    await detect(companyId);
    const task = await taskFor(companyId, pay.entryId);
    const out = await recordCardPaid(db, companyId, { taskIds: [task.id], cardSourceAccountId: card }, "me");
    expect(out).toEqual({ corrected: 0, recategorized: 0, unchanged: 1 });
    expect((await correctionOf(companyId, pay.entryId)).dates).toEqual([]);
    expect(await linesOf(pay.entryId)).toEqual({ "1101": -8000n, "2101": 8000n });
    expect(await taskFor(companyId, pay.entryId)).toMatchObject({
      status: "resolved",
      detail: { userSet: true, paidCard: { name: "Mercury Credit" }, movedTo: { name: "Card" } },
    });
  });

  it("a task whose payment line is gone refuses the batch, recording nothing", async () => {
    const companyId = await fresh();
    const pay = await openPayment(companyId);
    await detect(companyId);
    const row = await e4(companyId);
    const open = await taskFor(companyId, pay.entryId);
    // After detection, the payment's bank row is unlinked from its entry: the task has no payment line left.
    await db
      .update(journalLines)
      .set({ bankTransactionId: null })
      .where(eq(journalLines.id, await bankLineOf(pay.entryId)));
    const card = await accountOf(companyId, "2101");
    const bad = recordCardPaid(db, companyId, { taskIds: [row.taskId, open.id], cardSourceAccountId: card }, "me");
    await expect(bad).rejects.toMatchObject({ code: "NO_PAYMENT_LINE" });
    expect((await correctionOf(companyId, row.entryId)).dates).toEqual([]);
    expect((await taskFor(companyId, row.entryId)).status).toBe("open");
    expect((await taskFor(companyId, pay.entryId)).status).toBe("open");
    expect(await batchAudit(companyId)).toEqual([]);
  });

  it("a refusal after the first posting rolls the whole batch back", async () => {
    const companyId = await fresh();
    const other = await fresh();
    const pay = await openPayment(companyId);
    // The 2026 payment's liability line carries another company's tag. Nothing in the schema stops it, and the plan
    // doesn't look at tags, so only the recategorize itself refuses it (UNKNOWN_TAG): after E4's correction is posted.
    const [foreign] = await db.insert(tags).values({ companyId: other, name: "Elsewhere" }).returning({ id: tags.id });
    const [moved] = await db
      .select({ id: journalLines.id })
      .from(journalLines)
      .where(and(eq(journalLines.journalEntryId, pay.entryId), isNull(journalLines.bankTransactionId)));
    await db.insert(lineTags).values({ companyId, journalLineId: moved?.id ?? "", tagId: foreign?.id ?? "" });
    await detect(companyId);
    const row = await e4(companyId);
    const open = await taskFor(companyId, pay.entryId);
    const card = await accountOf(companyId, "2101");
    const input = { taskIds: [open.id, row.taskId], cardSourceAccountId: card };
    // The plan accepts the batch and orders E4 (Aug 1, 2025, a correction) before the 2026 recategorize.
    expect((await previewCardPaid(db, companyId, input)).map((p) => p.action)).toEqual(["correct", "recategorize"]);
    const entriesBefore = await db.select().from(journalEntries).where(eq(journalEntries.companyId, companyId));
    await expect(recordCardPaid(db, companyId, input, "me")).rejects.toMatchObject({ code: "UNKNOWN_TAG" });
    expect(await db.select().from(journalEntries).where(eq(journalEntries.companyId, companyId))).toHaveLength(
      entriesBefore.length,
    );
    expect((await correctionOf(companyId, row.entryId)).dates).toEqual([]);
    expect(await linesOf(pay.entryId)).toEqual({ "1101": -12000n, "21000": 12000n });
    for (const t of [row.taskId, open.id]) {
      const [task] = await db.select().from(tasks).where(eq(tasks.id, t));
      expect(task?.status).toBe("open");
      expect(task?.detail).not.toHaveProperty("paidCard");
    }
    expect(await batchAudit(companyId)).toEqual([]);
  });

  it("an invoice-paying deposit refuses the batch before anything is recorded", async () => {
    const companyId = await fresh();
    const pay = await openPayment(companyId);
    // The 2026 payment's bank line pays an invoice, so recategorizing it is refused (MATCHED_TO_INVOICE).
    const [invoice] = await db
      .insert(invoices)
      .values({ companyId, status: "open", grossCents: 12000n, remainingCents: 0n })
      .returning({ id: invoices.id });
    await db.insert(paymentApplications).values({
      companyId,
      invoiceId: invoice?.id ?? "",
      journalLineId: await bankLineOf(pay.entryId),
      matchedCents: 12000n,
    });
    await detect(companyId);
    const row = await e4(companyId);
    const open = await taskFor(companyId, pay.entryId);
    const card = await accountOf(companyId, "2101");
    // E4 (2025-08-01) sorts first, but the plan checks every task before posting any: nothing is written.
    const batch = recordCardPaid(db, companyId, { taskIds: [open.id, row.taskId], cardSourceAccountId: card }, "me");
    await expect(batch).rejects.toMatchObject({ code: "MATCHED_TO_INVOICE" });
    expect((await correctionOf(companyId, row.entryId)).dates).toEqual([]);
    expect(await linesOf(pay.entryId)).toEqual({ "1101": -12000n, "21000": 12000n });
    expect((await taskFor(companyId, row.entryId)).status).toBe("open");
    expect((await taskFor(companyId, pay.entryId)).status).toBe("open");
    expect(await batchAudit(companyId)).toEqual([]);
  });

  it("after recording, detection doesn't reopen the task", async () => {
    const companyId = await fresh();
    const card = await accountOf(companyId, "2101");
    const pay = await openPayment(companyId);
    await detect(companyId);
    const row = await e4(companyId);
    const open = await taskFor(companyId, pay.entryId);
    // E4 is corrected; the 2026 payment moves to the card's own ledger, which detection still sees as a card liability.
    await recordCardPaid(db, companyId, { taskIds: [row.taskId, open.id], cardSourceAccountId: card }, "me");
    const rerun = await detect(companyId);
    expect(rerun.open.filter((t) => t.kind === "cardPaymentToCardPayable")).toEqual([]);
    expect(rerun.reopened).toBe(0);
    expect((await listCardPayments(db, companyId, { status: "all" })).map((r) => r.status)).toEqual([
      "resolved",
      "resolved",
    ]);
  });

  it("the mirror refuses", async () => {
    const { id } = await createCompany(db, { name: `Mirror ${++n}`, booksStartDate: "2025-01-01", kind: "mirror" });
    await expect(recordCardPaid(db, id, { taskIds: ["t"], cardSourceAccountId: "c" }, "me")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
  });

  it("every posting and task change is audited", async () => {
    const companyId = await fresh();
    const card = await accountOf(companyId, "2101");
    const pay = await openPayment(companyId);
    await detect(companyId);
    const row = await e4(companyId);
    const open = await taskFor(companyId, pay.entryId);
    await recordCardPaid(db, companyId, { taskIds: [row.taskId, open.id], cardSourceAccountId: card }, "me");
    const rows = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.actor, "me")));
    const of = (entityId: string) =>
      rows
        .filter((r) => r.entityId === entityId)
        .map((r) => r.action)
        .sort();
    const [correction] = await db
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(eq(journalEntries.correctsEntryId, row.entryId));
    expect(of(correction?.id ?? "")).toEqual(["entry.post"]);
    expect(of(row.taskId)).toEqual(["task.paidCard", "task.status"]);
    expect(of(pay.entryId)).toEqual(["entry.recategorize"]);
    expect(of(open.id)).toEqual(["task.paidCard", "task.status"]);
    const recat = rows.find((r) => r.action === "entry.recategorize");
    expect(recat?.after).toMatchObject({ reason: "cardPaymentWorksheet" });
    const paid = rows.find((r) => r.action === "task.paidCard" && r.entityId === open.id);
    expect(paid?.after).toMatchObject({
      paidCard: { sourceAccountId: card, name: "Mercury Credit" },
      movedTo: { name: "Card" },
    });
  });
  describe("previewCardPaid", () => {
    /** An entry's non-bank lines keyed by ledger name: what the preview's names are compared with. */
    async function linesByName(entryId: string) {
      const rows = await db
        .select({ name: ledgers.name, cents: journalLines.amountCents, bank: journalLines.bankTransactionId })
        .from(journalLines)
        .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
        .where(eq(journalLines.journalEntryId, entryId));
      return Object.fromEntries(rows.filter((r) => r.bank === null).map((r) => [r.name, r.cents]));
    }
    async function correctionEntry(entryId: string) {
      const [c] = await db
        .select({ id: journalEntries.id, date: journalEntries.entryDate })
        .from(journalEntries)
        .where(eq(journalEntries.correctsEntryId, entryId));
      return c;
    }
    const counts = async (companyId: string) => ({
      audit: (await db.select().from(auditLog).where(eq(auditLog.companyId, companyId))).length,
      entries: (await db.select().from(journalEntries).where(eq(journalEntries.companyId, companyId))).length,
    });

    it("a closed task's correction posts exactly what the preview said", async () => {
      const companyId = await fresh();
      const card = await accountOf(companyId, "2101");
      await unlocked(companyId, async () => {
        await cardRow(companyId, "2025-08-04", 30000n);
      });
      await detect(companyId);
      const row = await e4(companyId);
      const input = { taskIds: [row.taskId], cardSourceAccountId: card };
      const before = await counts(companyId);
      const [plan] = await previewCardPaid(db, companyId, input);
      expect(await counts(companyId)).toEqual(before);
      expect((await taskFor(companyId, row.entryId)).status).toBe("open");
      expect(plan).toEqual({
        taskId: row.taskId,
        action: "correct",
        date: "2026-01-01",
        targetLedger: { id: await ledgerId(companyId, "19300"), name: "Credit Card Payments in Transit" },
        liabilityLines: [{ ledgerName: "Credit Cards Payable", amountCents: 30000n }],
      });
      await recordCardPaid(db, companyId, input, "me");
      const posted = await correctionEntry(row.entryId);
      expect(posted?.date).toBe(plan?.date);
      const sum = (plan?.liabilityLines ?? []).reduce((a, l) => a + l.amountCents, 0n);
      expect(await linesByName(posted?.id ?? "")).toEqual({
        ...Object.fromEntries((plan?.liabilityLines ?? []).map((l) => [l.ledgerName, -l.amountCents])),
        [plan?.targetLedger.name ?? ""]: sum,
      });
    });

    it("a chosen correction date is the preview's and the posting's", async () => {
      const companyId = await fresh();
      await detect(companyId);
      const row = await e4(companyId);
      const card = await accountOf(companyId, "2101");
      const input = { taskIds: [row.taskId], cardSourceAccountId: card, correctionDate: "2026-02-03" };
      const [plan] = await previewCardPaid(db, companyId, input);
      expect(plan).toMatchObject({ action: "correct", date: "2026-02-03", targetLedger: { name: "Card" } });
      await recordCardPaid(db, companyId, input, "me");
      expect((await correctionEntry(row.entryId))?.date).toBe("2026-02-03");
    });

    it("an open task's recategorize moves exactly what the preview said", async () => {
      const companyId = await fresh();
      const card = await accountOf(companyId, "2101");
      const pay = await openPayment(companyId);
      await cardRow(companyId, "2026-02-18", 12000n);
      await detect(companyId);
      const task = await taskFor(companyId, pay.entryId);
      const input = { taskIds: [task.id], cardSourceAccountId: card };
      const before = await counts(companyId);
      const [plan] = await previewCardPaid(db, companyId, input);
      expect(await counts(companyId)).toEqual(before);
      expect(plan).toEqual({
        taskId: task.id,
        action: "recategorize",
        date: "2026-02-16",
        targetLedger: { id: await ledgerId(companyId, "19300"), name: "Credit Card Payments in Transit" },
        liabilityLines: [{ ledgerName: "Credit Cards Payable", amountCents: 12000n }],
      });
      await recordCardPaid(db, companyId, input, "me");
      expect(await linesByName(pay.entryId)).toEqual({ [plan?.targetLedger.name ?? ""]: 12000n });
      expect(await correctionEntry(pay.entryId)).toBeUndefined();
    });

    it("a payment already on the target previews resolve-only and posts nothing", async () => {
      const companyId = await fresh();
      const card = await accountOf(companyId, "2101");
      let pay = { btId: "", entryId: "" };
      await unlocked(companyId, async () => {
        pay = await bankEntry(companyId, { date: "2025-09-15", bank: "1101", other: "2101", bankCents: -8000n });
      });
      await detect(companyId);
      const task = await taskFor(companyId, pay.entryId);
      const input = { taskIds: [task.id], cardSourceAccountId: card };
      const [plan] = await previewCardPaid(db, companyId, input);
      expect(plan).toEqual({
        taskId: task.id,
        action: "resolveOnly",
        date: "2025-09-15",
        targetLedger: { id: await ledgerId(companyId, "2101"), name: "Card" },
        liabilityLines: [],
      });
      const before = await counts(companyId);
      expect(await recordCardPaid(db, companyId, input, "me")).toEqual({
        corrected: 0,
        recategorized: 0,
        unchanged: 1,
      });
      expect((await counts(companyId)).entries).toBe(before.entries);
      expect(await linesByName(pay.entryId)).toEqual({ Card: 8000n });
    });

    it("refuses as recording does: a non-card, a closed correction date, a settled task, the mirror", async () => {
      const companyId = await fresh();
      await detect(companyId);
      const row = await e4(companyId);
      const card = await accountOf(companyId, "2101");
      const checking = await accountOf(companyId, "1101");
      const ids = [row.taskId];
      await expect(
        previewCardPaid(db, companyId, { taskIds: ids, cardSourceAccountId: checking }),
      ).rejects.toMatchObject({ code: "NOT_A_CARD" });
      const early = { taskIds: ids, cardSourceAccountId: card, correctionDate: "2025-12-31" };
      await expect(previewCardPaid(db, companyId, early)).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
      await expect(recordCardPaid(db, companyId, early, "me")).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
      await recordCardPaid(db, companyId, { taskIds: ids, cardSourceAccountId: card }, "me");
      await expect(previewCardPaid(db, companyId, { taskIds: ids, cardSourceAccountId: card })).rejects.toMatchObject({
        code: "TASK_NOT_OPEN",
      });
      const { id } = await createCompany(db, { name: `Mirror ${++n}`, booksStartDate: "2025-01-01", kind: "mirror" });
      await expect(previewCardPaid(db, id, { taskIds: ["t"], cardSourceAccountId: "c" })).rejects.toMatchObject({
        code: "READ_ONLY_COMPANY",
      });
    });

    it("refuses a payment whose deposit pays an invoice, as recording does", async () => {
      const companyId = await fresh();
      const pay = await openPayment(companyId);
      const [invoice] = await db
        .insert(invoices)
        .values({ companyId, status: "open", grossCents: 12000n, remainingCents: 0n })
        .returning({ id: invoices.id });
      await db.insert(paymentApplications).values({
        companyId,
        invoiceId: invoice?.id ?? "",
        journalLineId: await bankLineOf(pay.entryId),
        matchedCents: 12000n,
      });
      await detect(companyId);
      const task = await taskFor(companyId, pay.entryId);
      const card = await accountOf(companyId, "2101");
      await expect(
        previewCardPaid(db, companyId, { taskIds: [task.id], cardSourceAccountId: card }),
      ).rejects.toMatchObject({ code: "MATCHED_TO_INVOICE" });
    });
  });

  describe("allowPriorPeriod: false (a bookkeeper)", () => {
    const NO = { allowPriorPeriod: false };
    const refused = { name: "RoleError", code: "PRIOR_PERIOD_NOT_ALLOWED" };

    it("refuses a closed payment, and a batch with one, before anything is written; the preview refuses the same", async () => {
      const companyId = await fresh();
      const card = await accountOf(companyId, "2101");
      const pay = await openPayment(companyId);
      await cardRow(companyId, "2026-02-18", 12000n);
      await detect(companyId);
      const closed = (await e4(companyId)).taskId;
      const open = (await taskFor(companyId, pay.entryId)).id;
      const audited = () => db.$count(auditLog, eq(auditLog.companyId, companyId));
      const before = await audited();
      for (const taskIds of [[closed], [open, closed]]) {
        const input = { taskIds, cardSourceAccountId: card };
        await expect(previewCardPaid(db, companyId, input, NO)).rejects.toMatchObject(refused);
        await expect(recordCardPaid(db, companyId, input, "me", NO)).rejects.toMatchObject(refused);
      }
      expect(await audited()).toBe(before);
      expect((await taskFor(companyId, pay.entryId)).status).toBe("open");
      expect((await e4(companyId)).status).toBe("open");
      expect(await linesOf(pay.entryId)).toEqual({ "1101": -12000n, "21000": 12000n });
      const both = { taskIds: [open, closed], cardSourceAccountId: card };
      expect(await recordCardPaid(db, companyId, both, "me", { allowPriorPeriod: true })).toMatchObject({
        corrected: 1,
        recategorized: 1,
      });
    });

    it("still records an open payment, and resolves a closed one that posts nothing", async () => {
      const companyId = await fresh();
      const card = await accountOf(companyId, "2101");
      const pay = await openPayment(companyId);
      await cardRow(companyId, "2026-02-18", 12000n);
      let settled = { btId: "", entryId: "" };
      await unlocked(companyId, async () => {
        settled = await bankEntry(companyId, { date: "2025-09-15", bank: "1101", other: "2101", bankCents: -8000n });
      });
      await detect(companyId);
      const ids = [(await taskFor(companyId, pay.entryId)).id, (await taskFor(companyId, settled.entryId)).id];
      const input = { taskIds: ids, cardSourceAccountId: card };
      const plan = await previewCardPaid(db, companyId, input, NO);
      expect(plan.map((p) => p.action).sort()).toEqual(["recategorize", "resolveOnly"]);
      const done = { corrected: 0, recategorized: 1, unchanged: 1 };
      expect(await recordCardPaid(db, companyId, input, "me", NO)).toEqual(done);
    });
  });

  describe("counterpart classification (final fix wave C-I2)", () => {
    /** The card's "payment received" row with its other side on `other`. */
    const cardRowOn = (companyId: string, date: string, cents: bigint, other: string) =>
      bankEntry(companyId, { date, bank: "2101", other, bankCents: cents, text: "Payment received" });
    /**
     * The pair's books, sort code → cents, summed over `entryIds` and every entry correcting one of them (zero sums
     * left out): what the payment and its counterpart leave on each ledger once recorded.
     */
    async function netOf(entryIds: string[]): Promise<Record<string, bigint>> {
      const rows = await db
        .select({ code: ledgers.sortCode, cents: journalLines.amountCents })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
        .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
        .where(sql`${journalEntries.id} in ${entryIds} or ${journalEntries.correctsEntryId} in ${entryIds}`);
      const net: Record<string, bigint> = {};
      for (const r of rows) net[r.code ?? ""] = (net[r.code ?? ""] ?? 0n) + r.cents;
      return Object.fromEntries(Object.entries(net).filter(([, c]) => c !== 0n));
    }
    const counts = async (companyId: string) => ({
      audit: (await db.select().from(auditLog).where(eq(auditLog.companyId, companyId))).length,
      entries: (await db.select().from(journalEntries).where(eq(journalEntries.companyId, companyId))).length,
    });

    it("each counterpart says where its other side is booked and how it pairs with the payment", async () => {
      const companyId = await fresh();
      const ids: string[] = [];
      await unlocked(companyId, async () => {
        ids.push((await cardRowOn(companyId, "2025-08-04", 30000n, "19300")).btId);
        ids.push((await cardRowOn(companyId, "2025-08-05", 30000n, "21000")).btId);
        ids.push((await cardRowOn(companyId, "2025-08-06", 30000n, "32200")).btId);
        // A reversed card row nets to nothing: it is booked nowhere, so it can't be paired.
        const reversed = await cardRowOn(companyId, "2025-08-07", 30000n, "19300");
        ids.push(reversed.btId);
        const negated = [
          { ledgerId: await ledgerId(companyId, "2101"), amountCents: -30000n },
          { ledgerId: await ledgerId(companyId, "19300"), amountCents: 30000n },
        ];
        const reversal = { date: "2025-08-08", description: "Reversal", creationSource: "correction", lines: negated };
        await postEntry(db, companyId, { ...reversal, correctsEntryId: reversed.entryId }, "test");
      });
      await detect(companyId);
      const byId = new Map((await e4(companyId)).counterparts.map((c) => [c.bankTransactionId, c]));
      expect(byId.get(ids[0] ?? "")).toMatchObject({
        bookedTo: { ledgerId: await ledgerId(companyId, "19300"), name: "Credit Card Payments in Transit" },
        pairing: "clearing",
      });
      expect(byId.get(ids[1] ?? "")).toMatchObject({
        bookedTo: { ledgerId: await ledgerId(companyId, "21000"), name: "Credit Cards Payable" },
        pairing: "sameLedger",
      });
      expect(byId.get(ids[2] ?? "")).toMatchObject({
        bookedTo: { ledgerId: await ledgerId(companyId, "32200") },
        pairing: "elsewhere",
      });
      expect(byId.get(ids[3] ?? "")).toMatchObject({ bookedTo: null, pairing: "elsewhere" });
    });

    it("a counterpart booked to the payment's own liability already nets: resolve only, nothing posted", async () => {
      const companyId = await fresh();
      const card = await accountOf(companyId, "2101");
      let counterpart = { btId: "", entryId: "" };
      await unlocked(companyId, async () => {
        counterpart = await cardRowOn(companyId, "2025-08-04", 30000n, "21000");
      });
      await detect(companyId);
      const row = await e4(companyId);
      const input = { taskIds: [row.taskId], cardSourceAccountId: card };
      const [plan] = await previewCardPaid(db, companyId, input);
      expect(plan).toMatchObject({
        action: "resolveOnly",
        targetLedger: { id: await ledgerId(companyId, "21000"), name: "Credit Cards Payable" },
        liabilityLines: [],
      });
      const before = await counts(companyId);
      expect(await recordCardPaid(db, companyId, input, "me")).toEqual({
        corrected: 0,
        recategorized: 0,
        unchanged: 1,
      });
      expect((await counts(companyId)).entries).toBe(before.entries);
      expect((await correctionOf(companyId, row.entryId)).dates).toEqual([]);
      expect(await netOf([row.entryId, counterpart.entryId])).toEqual({ "1101": -30000n, "2101": 30000n });
      expect(await taskFor(companyId, row.entryId)).toMatchObject({
        status: "resolved",
        detail: { paidCard: { sourceAccountId: card }, movedTo: { name: "Credit Cards Payable" } },
      });
      expect((await batchAudit(companyId)).map((a) => a.action).sort()).toEqual(["task.paidCard", "task.status"]);
    });

    it("a counterpart booked anywhere else is refused by the preview and the record, writing nothing", async () => {
      const companyId = await fresh();
      const card = await accountOf(companyId, "2101");
      await unlocked(companyId, async () => {
        await cardRowOn(companyId, "2025-08-04", 30000n, "32200");
      });
      const pay = await openPayment(companyId);
      await cardRowOn(companyId, "2026-02-18", 12000n, "32200");
      await detect(companyId);
      const row = await e4(companyId);
      const open = await taskFor(companyId, pay.entryId);
      const before = await counts(companyId);
      for (const taskIds of [[row.taskId], [open.id]]) {
        const input = { taskIds, cardSourceAccountId: card };
        await expect(previewCardPaid(db, companyId, input)).rejects.toMatchObject({
          code: "COUNTERPART_BOOKED_ELSEWHERE",
        });
        await expect(recordCardPaid(db, companyId, input, "me")).rejects.toMatchObject({
          code: "COUNTERPART_BOOKED_ELSEWHERE",
        });
      }
      expect(await counts(companyId)).toEqual(before);
      expect(await linesOf(pay.entryId)).toEqual({ "1101": -12000n, "21000": 12000n });
      expect((await taskFor(companyId, row.entryId)).status).toBe("open");
      expect(open.status).toBe("open");
    });

    it("counterparts on the chosen card that disagree are refused; one on another card doesn't count", async () => {
      const companyId = await fresh();
      const card = await accountOf(companyId, "2101");
      await unlocked(companyId, async () => {
        await cardRowOn(companyId, "2025-08-04", 30000n, "19300");
        await cardRowOn(companyId, "2025-08-05", 30000n, "21000");
      });
      await detect(companyId);
      const row = await e4(companyId);
      await expect(
        previewCardPaid(db, companyId, { taskIds: [row.taskId], cardSourceAccountId: card }),
      ).rejects.toMatchObject({ code: "COUNTERPART_BOOKED_ELSEWHERE" });
      // A brand-new card has no rows: the other card's counterparts don't decide its target (19300, as before).
      const other = await newCard(companyId);
      const [plan] = await previewCardPaid(db, companyId, { taskIds: [row.taskId], cardSourceAccountId: other.id });
      expect(plan?.targetLedger.name).toBe("Credit Card Payments in Transit");
    });

    it("invariant: after recording, no ledger keeps a stray amount from a payment and its counterpart", async () => {
      // Closed and open payments, counterpart on 19300 or on the payment's own liability; record == preview each time.
      for (const [other, closed] of [
        ["19300", true],
        ["19300", false],
        ["21000", true],
        ["21000", false],
      ] as const) {
        const companyId = await fresh();
        const card = await accountOf(companyId, "2101");
        let pair: string[];
        let cents: bigint;
        if (closed) {
          let c = { btId: "", entryId: "" };
          await unlocked(companyId, async () => {
            c = await cardRowOn(companyId, "2025-08-04", 30000n, other);
          });
          await detect(companyId);
          const row = await e4(companyId);
          pair = [row.entryId, c.entryId, row.taskId];
          cents = 30000n;
        } else {
          const pay = await openPayment(companyId);
          const c = await cardRowOn(companyId, "2026-02-18", 12000n, other);
          await detect(companyId);
          pair = [pay.entryId, c.entryId, (await taskFor(companyId, pay.entryId)).id];
          cents = 12000n;
        }
        const [paymentEntry = "", counterpartEntry = "", taskId = ""] = pair;
        const input = { taskIds: [taskId], cardSourceAccountId: card };
        const [plan] = await previewCardPaid(db, companyId, input);
        const result = await recordCardPaid(db, companyId, input, "me");
        const expected =
          plan?.action === "correct" ? "corrected" : plan?.action === "recategorize" ? "recategorized" : "unchanged";
        expect(result[expected]).toBe(1);
        // Money left Checking and paid the card; nothing is left on 19300, 21000 or any other ledger.
        expect(await netOf([paymentEntry, counterpartEntry])).toEqual({ "1101": -cents, "2101": cents });
      }
    });
  });
});
