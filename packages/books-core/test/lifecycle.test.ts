import { fileURLToPath } from "node:url";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, journalLines, ledgers } from "../src/db/schema.ts";
import {
  type ChecklistItem,
  CloseBlockedError,
  closeBooks,
  closeChecklist,
  createCompany,
  detectCleanupTasks,
  getCloseDate,
  importMercuryExport,
  listSourceAccounts,
  listTasks,
  postEntry,
  postPriorPeriodCorrection,
  recategorizeEntry,
  reconciliationPeriods,
  reopenBooks,
  setCloseDate,
  setReviewStatus,
  setTaskStatus,
  setTypedStatementBalance,
  type TaskView,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));
const ASOF = { asOf: "2026-03-31" };
/** The clock the checklist and close detect with. */
const TODAY = { today: "2026-03-31" };

describe("task lifecycle and month close", () => {
  let db: BooksDb;
  let mirrorId: string;
  let n = 0;
  async function make(kind: "working" | "mirror" = "working"): Promise<string> {
    const { id } = await createCompany(db, { name: `Life ${kind} ${++n}`, booksStartDate: "2025-01-01", kind });
    await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode: kind, actor: "test" });
    return id;
  }
  beforeAll(async () => {
    db = await newTestDb();
    mirrorId = await make("mirror");
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  const ledgerId = async (cid: string, name: string): Promise<string> => {
    const [row] = await db
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, cid), eq(ledgers.name, name)));
    if (!row) throw new Error(`no ledger ${name}`);
    return row.id;
  };
  const entryId = async (cid: string, prefix: string): Promise<string> => {
    const r = await db.execute<{ id: string }>(
      sql`select id from journal_entries where company_id = ${cid} and description like ${`${prefix} %`}`,
    );
    const id = r.rows[0]?.id;
    if (!id) throw new Error(`no entry ${prefix}`);
    return id;
  };
  const task = async (cid: string, kind: string): Promise<TaskView> => {
    const t = (await listTasks(db, cid)).find((x) => x.kind === kind);
    if (!t) throw new Error(`no task ${kind}`);
    return t;
  };
  const detailOf = (t: TaskView): Record<string, unknown> => t.detail as Record<string, unknown>;
  const recat = async (cid: string, e: string, to: string, cents: bigint, method?: string): Promise<void> => {
    await recategorizeEntry(
      db,
      cid,
      await entryId(cid, e),
      [{ ledgerId: await ledgerId(cid, to), amountCents: cents }],
      "t",
      method ? { method } : {},
    );
  };
  /** E9 (2026-03-01 owner deposit, categorized by the AI) is the fixture's entry-level task: its category is equity. */
  const clearE9 = (cid: string): Promise<void> => recat(cid, "E9", "Meals", -25000n);
  const raiseE9 = (cid: string): Promise<void> => recat(cid, "E9", "Owner Contributions", -25000n, "matched");
  const item = (items: ChecklistItem[], key: ChecklistItem["key"]): ChecklistItem => {
    const i = items.find((x) => x.key === key);
    if (!i) throw new Error(key);
    return i;
  };

  it("auto-resolves a task whose condition cleared, and reopens it when it comes back", async () => {
    const cid = await make();
    const first = await detectCleanupTasks(db, cid, ASOF);
    expect(first).toMatchObject({ created: 4, updated: 0, autoResolved: 0, reopened: 0 });

    await clearE9(cid);
    const second = await detectCleanupTasks(db, cid, ASOF);
    expect(second).toMatchObject({ created: 0, autoResolved: 1, reopened: 0 });
    expect(second.open).toHaveLength(3);
    const resolved = await task(cid, "automatedEquityCategorization");
    expect(resolved.status).toBe("resolved");
    expect(resolved.resolvedAt).not.toBeNull();
    expect(detailOf(resolved)).toMatchObject({ autoResolved: true });
    expect(resolved.entryDescription).toMatch(/^E9/);

    await raiseE9(cid);
    const third = await detectCleanupTasks(db, cid, ASOF);
    expect(third).toMatchObject({ created: 0, reopened: 1, autoResolved: 0, updated: 3 });
    const back = await task(cid, "automatedEquityCategorization");
    expect(back.status).toBe("open");
    expect(back.resolvedAt).toBeNull();
    expect(detailOf(back).autoResolved).toBeUndefined();
  });

  it("leaves tasks dated after asOf untouched when detecting at an earlier date", async () => {
    const cid = await make();
    await detectCleanupTasks(db, cid, ASOF);
    const before = await listTasks(db, cid);
    const early = await detectCleanupTasks(db, cid, { asOf: "2026-01-31" });
    expect(early.autoResolved).toBe(0);
    expect(early.reopened).toBe(0);
    const after = await listTasks(db, cid);
    expect(after.map((t) => [t.id, t.status, t.periodDate, t.detail])).toEqual(
      before.map((t) => [t.id, t.status, t.periodDate, t.detail]),
    );
    expect((await task(cid, "automatedEquityCategorization")).status).toBe("open");
    expect((await task(cid, "automatedEquityCategorization")).periodDate).toBe("2026-03-01");
    expect((await task(cid, "clearingBalanceNonZero")).periodDate).toBe("2026-03-31");
    const again = await detectCleanupTasks(db, cid, ASOF);
    expect(again).toMatchObject({ autoResolved: 0, reopened: 0, created: 0 });
    expect(again.open).toHaveLength(4);
  });

  it("refreshes an entry task whose entry moved to an earlier date", async () => {
    const cid = await make();
    const { id } = await postEntry(
      db,
      cid,
      {
        date: "2026-03-20",
        description: "Extra owner deposit",
        creationSource: "transaction",
        categorizationMethod: "ai",
        lines: [
          { ledgerId: await ledgerId(cid, "Checking"), amountCents: 400n },
          { ledgerId: await ledgerId(cid, "Owner Contributions"), amountCents: -400n },
        ],
      },
      "t",
    );
    await detectCleanupTasks(db, cid, ASOF);
    const mine = async (): Promise<TaskView> => {
      const t = (await listTasks(db, cid)).find((x) => x.journalEntryId === id);
      if (!t) throw new Error("no task for the extra entry");
      return t;
    };
    expect((await mine()).periodDate).toBe("2026-03-20");
    await db.execute(sql`update journal_entries set entry_date = '2026-02-15' where id = ${id}`);
    const run = await detectCleanupTasks(db, cid, ASOF);
    expect(run.autoResolved).toBe(0);
    expect(await mine()).toMatchObject({ status: "open", periodDate: "2026-02-15" });
  });

  it("never reopens what the user dismissed or resolved", async () => {
    const cid = await make();
    await detectCleanupTasks(db, cid, ASOF);
    const clearing = await task(cid, "clearingBalanceNonZero");
    await setTaskStatus(db, cid, clearing.id, "dismissed", "me");
    const debt = await task(cid, "debtWithoutOrigination");
    await setTaskStatus(db, cid, debt.id, "resolved", "me");
    const again = await detectCleanupTasks(db, cid, ASOF);
    expect(again).toMatchObject({ created: 0, autoResolved: 0, reopened: 0 });
    expect((await task(cid, "clearingBalanceNonZero")).status).toBe("dismissed");
    expect((await task(cid, "debtWithoutOrigination")).status).toBe("resolved");
    expect(detailOf(await task(cid, "clearingBalanceNonZero")).userSet).toBe(true);
    expect((await listTasks(db, cid, { status: "dismissed" })).map((t) => t.id)).toEqual([clearing.id]);
    const audit = await db.execute<{ action: string }>(
      sql`select action from audit_log where company_id = ${cid} and entity_id = ${clearing.id}`,
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["task.status"]);
  });

  it("keeps a user-reopened task open and refreshed, even after its condition clears", async () => {
    const cid = await make();
    await detectCleanupTasks(db, cid, ASOF);
    const t = await task(cid, "automatedEquityCategorization");
    await setTaskStatus(db, cid, t.id, "dismissed", "me");
    await setTaskStatus(db, cid, t.id, "open", "me");
    expect(await detectCleanupTasks(db, cid, ASOF)).toMatchObject({ autoResolved: 0, reopened: 0 });
    // The user's reopen wins: detection never resolves what the user set, even once the problem is gone.
    await clearE9(cid);
    expect(await detectCleanupTasks(db, cid, ASOF)).toMatchObject({ autoResolved: 0 });
    expect(await task(cid, "automatedEquityCategorization")).toMatchObject({ status: "open", resolvedAt: null });
    expect(detailOf(await task(cid, "automatedEquityCategorization")).userSet).toBe(true);
  });

  it("flags balance tasks priorPeriod by their balance at the close date", async () => {
    const cid = await make();
    await detectCleanupTasks(db, cid, ASOF);
    expect(detailOf(await task(cid, "debtWithoutOrigination")).priorPeriod).toBe(true);
    expect(detailOf(await task(cid, "clearingBalanceNonZero")).priorPeriod).toBe(false);
    expect(detailOf(await task(cid, "cardPaymentToCardPayable")).priorPeriod).toBe(true);
  });

  it("an unreviewed entry a correction points at is not left to review, an uncorrected one still is", async () => {
    const cid = await make();
    const original = await entryId(cid, "E6");
    const jan = () => closeChecklist(db, cid, "2026-01-31");
    expect(item((await jan()).items, "unreviewed")).toMatchObject({ count: 1, ok: false });
    const [entry] = (
      await db.execute<{ d: string }>(sql`select entry_date::text as d from journal_entries where id = ${original}`)
    ).rows;
    const lines = await db.select().from(journalLines).where(eq(journalLines.journalEntryId, original));
    await postEntry(
      db,
      cid,
      {
        date: entry?.d ?? "2026-01-31",
        description: "Reversal: E6",
        creationSource: "correction",
        correctsEntryId: original,
        lines: lines.map((l) => ({ ledgerId: l.ledgerId, amountCents: -l.amountCents })),
      },
      "mercury-sync",
    );
    expect(item((await jan()).items, "unreviewed")).toMatchObject({ count: 0, ok: true });
    expect(item((await closeChecklist(db, cid, "2026-02-28")).items, "unreviewed").count).toBe(2);
  });

  it("setTaskStatus: NOT_FOUND and READ_ONLY_COMPANY", async () => {
    const cid = await make();
    await expect(setTaskStatus(db, cid, "nope", "open", "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
    // detection refuses the mirror, so seed its task while it is briefly a working company
    await db.execute(sql`update companies set kind = 'working' where id = ${mirrorId}`);
    await detectCleanupTasks(db, mirrorId, ASOF);
    await db.execute(sql`update companies set kind = 'mirror' where id = ${mirrorId}`);
    const [m] = await listTasks(db, mirrorId);
    await expect(setTaskStatus(db, mirrorId, m?.id ?? "", "dismissed", "t")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
    // another company's task is not found
    await detectCleanupTasks(db, cid, ASOF);
    const [mine] = await listTasks(db, cid);
    await expect(setTaskStatus(db, mirrorId, mine?.id ?? "", "open", "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("detectCleanupTasks refuses the read-only mirror and writes nothing", async () => {
    const before = (await listTasks(db, mirrorId)).length;
    await expect(detectCleanupTasks(db, mirrorId, ASOF)).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    expect((await listTasks(db, mirrorId)).length).toBe(before);
  });

  it("walks the month-close checklist", async () => {
    const cid = await make();
    const jan = await closeChecklist(db, cid, "2026-01-31");
    expect(jan).toMatchObject({ date: "2026-01-31", currentCloseDate: "2025-12-31", canClose: false });
    expect(jan.items.map((i) => i.label)).toEqual([
      "Transactions to review",
      "Things to fix",
      "Uncategorized balance",
      "Transfers that don't match up",
      "Bank statements match",
      "Months with no statement",
    ]);
    expect(item(jan.items, "unreviewed")).toMatchObject({ count: 1, ok: false });
    await expect(closeBooks(db, cid, "2026-01-31", "me")).rejects.toBeInstanceOf(CloseBlockedError);
    await expect(closeBooks(db, cid, "2026-01-31", "me")).rejects.toMatchObject({
      code: "CLOSE_BLOCKED",
      message: "Can't lock yet: 1 transaction to review",
    });
    expect(await getCloseDate(db, cid)).toBe("2025-12-31");

    await setReviewStatus(db, cid, [await entryId(cid, "E6")], "reviewed", "me");
    expect((await closeChecklist(db, cid, "2026-01-31")).canClose).toBe(true);
    await closeBooks(db, cid, "2026-01-31", "me");
    expect(await getCloseDate(db, cid)).toBe("2026-01-31");

    const feb = await closeChecklist(db, cid, "2026-02-28");
    expect(item(feb.items, "unreviewed").count).toBe(2);
    expect(item(feb.items, "uncategorized")).toMatchObject({ amountCents: 750n, count: 1, ok: false });
    expect(item(feb.items, "clearing")).toMatchObject({ amountCents: 15000n, count: 1, ok: false });
    expect(feb.canClose).toBe(false);

    await expect(closeBooks(db, cid, "2025-06-30", "me")).rejects.toMatchObject({ code: "CLOSE_NOT_FORWARD" });
    await expect(closeBooks(db, cid, "2026-01-31", "me")).rejects.toMatchObject({ code: "CLOSE_NOT_FORWARD" });

    await reopenBooks(db, cid, "2025-12-31", "me");
    expect(await getCloseDate(db, cid)).toBe("2025-12-31");
    const actions = await db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.companyId, cid));
    expect(actions.map((a) => a.action)).toContain("close.reopen");
  });

  it("counts open, current-period tasks in the checklist; prior-period ones do not block", async () => {
    const cid = await make();
    await detectCleanupTasks(db, cid, ASOF);
    // E9's equity task (2026-03-01, current period) is in the window through Mar 1; the 2025 card task is prior-period
    const mar = await closeChecklist(db, cid, "2026-03-01");
    expect(item(mar.items, "openTasks").count).toBe(1);
    const jan = await closeChecklist(db, cid, "2026-01-31");
    expect(item(jan.items, "openTasks")).toMatchObject({ count: 0, ok: true });
  });

  it("re-detects before counting: a task fixed by recategorizing no longer blocks the close", async () => {
    const cid = await make();
    await detectCleanupTasks(db, cid, ASOF);
    expect(item((await closeChecklist(db, cid, "2026-03-01", TODAY)).items, "openTasks").count).toBe(1);
    await clearE9(cid);
    const mar = await closeChecklist(db, cid, "2026-03-01", TODAY);
    expect(item(mar.items, "openTasks")).toMatchObject({ count: 0, ok: true });
    const e9 = await task(cid, "automatedEquityCategorization");
    expect(e9.status).toBe("resolved");
    expect(detailOf(e9)).toMatchObject({ autoResolved: true });
  });

  /** Types a statement ending for the account at each `ends` date, `gap` cents below what the books show. */
  async function statementsOffBy(cid: string, name: string, ends: string[], gap: bigint): Promise<string> {
    const account = (await listSourceAccounts(db, cid)).find((a) => a.name === name);
    if (!account) throw new Error(`no source account ${name}`);
    const periods = await reconciliationPeriods(db, cid, account.id, 2026, TODAY.today);
    for (const endDate of ends) {
      const books = periods.find((p) => p.endDate === endDate)?.ledgerCents ?? 0n;
      await setTypedStatementBalance(db, cid, { sourceAccountId: account.id, endDate, endingCents: books - gap }, "me");
    }
    return account.id;
  }
  const reviewed = async (cid: string): Promise<void> => {
    await setReviewStatus(db, cid, [await entryId(cid, "E6")], "reviewed", "me");
  };

  it("a month with a statement that doesn't match blocks the close", async () => {
    const cid = await make();
    await reviewed(cid);
    await statementsOffBy(cid, "Mercury Checking", ["2026-01-31"], 5000n);
    const jan = await closeChecklist(db, cid, "2026-01-31", TODAY);
    expect(item(jan.items, "bankMatch")).toMatchObject({
      label: "Bank statements match",
      count: 1,
      amountCents: null,
      ok: false,
      blocks: true,
    });
    expect(jan.canClose).toBe(false);
    const refusal = await closeBooks(db, cid, "2026-01-31", "me", TODAY).catch((e: unknown) => e);
    expect(refusal).toMatchObject({ code: "CLOSE_BLOCKED" });
    // The refusal says what is wrong, never the item's label ("Can't lock yet: Bank statements match" reads backwards).
    expect((refusal as Error).message).toBe("Can't lock yet: 1 month doesn't match your bank");
    expect(await getCloseDate(db, cid)).toBe("2025-12-31");
  });

  it("a month with no statement doesn't block closing", async () => {
    const cid = await make();
    await reviewed(cid);
    await statementsOffBy(cid, "Mercury Credit", ["2026-01-31"], 0n); // matches, so only Checking has no statement
    const jan = await closeChecklist(db, cid, "2026-01-31", TODAY);
    expect(item(jan.items, "bankMatch")).toMatchObject({ count: 0, ok: true, blocks: true });
    expect(item(jan.items, "noStatement")).toMatchObject({
      label: "Months with no statement",
      count: 1,
      ok: false,
      blocks: false,
    });
    expect(jan.canClose).toBe(true);
    await closeBooks(db, cid, "2026-01-31", "me", TODAY);
    expect(await getCloseDate(db, cid)).toBe("2026-01-31");
  });

  it("a mismatch on or before the current close date doesn't block", async () => {
    const cid = await make();
    await statementsOffBy(cid, "Mercury Checking", ["2025-12-31"], 5000n);
    await reviewed(cid);
    const jan = await closeChecklist(db, cid, "2026-01-31", TODAY);
    expect(item(jan.items, "bankMatch")).toMatchObject({ count: 0, ok: true });
    expect(jan.canClose).toBe(true);
  });

  it("the checklist offers the starting-balance fix for an account off by the same amount every month", async () => {
    const cid = await make();
    await reviewed(cid);
    const id = await statementsOffBy(cid, "Mercury Checking", ["2026-01-31", "2026-02-28"], 5000n);
    const feb = await closeChecklist(db, cid, "2026-02-28", TODAY);
    expect(item(feb.items, "bankMatch")).toMatchObject({ count: 2, ok: false });
    expect(feb.startingBalanceFixes.map((f) => f.sourceAccountId)).toEqual([id]);
    expect(feb.startingBalanceFixes[0]).toMatchObject({ accountName: "Mercury Checking", differenceCents: 5000n });
  });

  it("a one-month mismatch offers no fix", async () => {
    const cid = await make();
    await statementsOffBy(cid, "Mercury Checking", ["2026-01-31"], 5000n);
    const jan = await closeChecklist(db, cid, "2026-01-31", TODAY);
    expect(item(jan.items, "bankMatch").count).toBe(1);
    expect(jan.startingBalanceFixes).toEqual([]);
  });

  it("judges prior period from the current close date: after a reopen, a 2025 task blocks the 2025 close", async () => {
    const cid = await make();
    await detectCleanupTasks(db, cid, ASOF);
    await reopenBooks(db, cid, "2025-06-30", "me");
    const dec = await closeChecklist(db, cid, "2025-12-31", TODAY);
    // E4's card-payment task (2025-08-01) is in the reopened window now.
    expect(item(dec.items, "openTasks")).toMatchObject({ count: 1, ok: false });
    const e4 = await task(cid, "cardPaymentToCardPayable");
    expect(e4.priorPeriod).toBe(false);
    await expect(closeBooks(db, cid, "2025-12-31", "me", TODAY)).rejects.toMatchObject({ code: "CLOSE_BLOCKED" });
  });

  it("lists a task's prior-period flag from the current close date", async () => {
    const cid = await make();
    await detectCleanupTasks(db, cid, ASOF);
    expect((await task(cid, "cardPaymentToCardPayable")).priorPeriod).toBe(true);
    expect((await task(cid, "automatedEquityCategorization")).priorPeriod).toBe(false);
    // A reopen moves the close date without any detection run: the list still reads it live.
    await db.execute(sql`update companies set close_date = '2025-06-30' where id = ${cid}`);
    expect((await task(cid, "cardPaymentToCardPayable")).priorPeriod).toBe(false);
  });

  it("the mirror's checklist reads stored state and writes nothing", async () => {
    const before = await db.execute(sql`select count(*)::int as n from tasks where company_id = ${mirrorId}`);
    const audit = await db.execute(sql`select count(*)::int as n from audit_log where company_id = ${mirrorId}`);
    const list = await closeChecklist(db, mirrorId, "2026-02-28", TODAY);
    expect(list.items).toHaveLength(6);
    expect((await db.execute(sql`select count(*)::int as n from tasks where company_id = ${mirrorId}`)).rows).toEqual(
      before.rows,
    );
    expect(
      (await db.execute(sql`select count(*)::int as n from audit_log where company_id = ${mirrorId}`)).rows,
    ).toEqual(audit.rows);
  });

  /** A 2025 entry left in Uncategorized, then 2025 closed again past the gate: a carry-over from a closed year. */
  async function withUncategorizedCarryOver(cid: string): Promise<string> {
    await reopenBooks(db, cid, "2025-06-30", "me");
    const { id } = await postEntry(
      db,
      cid,
      {
        date: "2025-11-15",
        description: "Old mystery spend",
        creationSource: "manual",
        lines: [
          { ledgerId: await ledgerId(cid, "Uncategorized Cash Outflow"), amountCents: 500n },
          { ledgerId: await ledgerId(cid, "Checking"), amountCents: -500n },
        ],
      },
      "me",
    );
    await setCloseDate(db, cid, "2025-12-31", "me");
    return id;
  }

  it("blocks only on uncategorized activity in the open window; a closed-year balance is a non-blocking carry-over", async () => {
    const cid = await make();
    await withUncategorizedCarryOver(cid);
    const before = item((await closeChecklist(db, cid, "2026-02-28", TODAY)).items, "uncategorized");
    expect(before).toMatchObject({ count: 1, amountCents: 750n, carryOverCents: 500n, ok: false });
    // One ledger with activity: its id, so a link can open the General ledger on it.
    expect(before.ledgerId).toBe(await ledgerId(cid, "Uncategorized Cash Outflow"));
    await recat(cid, "E8", "Meals", 750n);
    const after = item((await closeChecklist(db, cid, "2026-02-28", TODAY)).items, "uncategorized");
    expect(after).toMatchObject({ count: 0, amountCents: 0n, carryOverCents: 500n, ledgerId: null, ok: true });
    expect(item((await closeChecklist(db, cid, "2026-01-31", TODAY)).items, "uncategorized")).toMatchObject({
      ok: true,
      carryOverCents: 500n,
    });
  });

  it("a correction that clears the carry-over neither blocks the window nor leaves a carry-over", async () => {
    const cid = await make();
    const old = await withUncategorizedCarryOver(cid);
    await recat(cid, "E8", "Meals", 750n);
    await postPriorPeriodCorrection(
      db,
      cid,
      {
        correctsEntryId: old,
        note: "was a meal",
        lines: [
          { ledgerId: await ledgerId(cid, "Uncategorized Cash Outflow"), amountCents: -500n },
          { ledgerId: await ledgerId(cid, "Meals"), amountCents: 500n },
        ],
      },
      "me",
    );
    const feb = item((await closeChecklist(db, cid, "2026-02-28", TODAY)).items, "uncategorized");
    expect(feb).toMatchObject({ count: 0, amountCents: 0n, carryOverCents: 0n, ok: true });
  });

  it("only balance items carry a carry-over amount", async () => {
    const cid = await make();
    const { items } = await closeChecklist(db, cid, "2026-02-28", TODAY);
    expect(items.map((i) => [i.key, i.carryOverCents])).toEqual([
      ["unreviewed", null],
      ["openTasks", null],
      ["uncategorized", 0n],
      ["clearing", 0n],
      ["bankMatch", null],
      ["noStatement", null],
    ]);
  });

  it("guards close and reopen: mirror, order and bad dates", async () => {
    const cid = await make();
    await expect(closeBooks(db, mirrorId, "2026-12-31", "me")).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    await expect(reopenBooks(db, mirrorId, "2024-01-01", "me")).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    await expect(reopenBooks(db, cid, "2025-12-31", "me")).rejects.toMatchObject({ code: "CLOSE_NOT_BACKWARD" });
    await expect(reopenBooks(db, cid, "2026-06-30", "me")).rejects.toMatchObject({ code: "CLOSE_NOT_BACKWARD" });
    await expect(closeBooks(db, cid, "nonsense", "me")).rejects.toMatchObject({ code: "INVALID_DATE" });
  });
});

describe("CloseBlockedError", () => {
  const failing = (key: ChecklistItem["key"], count: number, blocks = true): ChecklistItem => ({
    key,
    label: `label of ${key}`,
    count,
    amountCents: null,
    carryOverCents: null,
    ledgerId: null,
    ok: false,
    blocks,
  });

  // Balance items count ledgers with activity in the window; their balance at the date may still be zero (window
  // activity offsetting a carry-over), so the words say what to clear, never "isn't zero".
  it("says what each blocking item counts in plain words, never its label, and leaves out what doesn't block", () => {
    const items = [
      failing("unreviewed", 2),
      failing("openTasks", 1),
      failing("uncategorized", 1),
      failing("clearing", 2),
      failing("bankMatch", 2),
      failing("noStatement", 3, false),
      { ...failing("openTasks", 0), ok: true },
    ];
    expect(new CloseBlockedError(items).message).toBe(
      "Can't lock yet: 2 transactions to review, 1 thing to fix, 1 uncategorized account to clear, " +
        "2 sets of transfers that don't match up, 2 months don't match your bank",
    );
  });
});
