import { fileURLToPath } from "node:url";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, bankTransactions, ledgers, sourceAccounts, tasks } from "../src/db/schema.ts";
import {
  createCompany,
  detectCleanupTasks,
  importMercuryExport,
  postEntry,
  postPriorPeriodCorrection,
  setTaskStatus,
  type TaskRow,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));

interface Detail {
  amountCents: string;
  priorPeriod: boolean;
  ledgerName?: string;
}

const detail = (t: TaskRow): Detail => t.detail as Detail;

describe("detectCleanupTasks", () => {
  let db: BooksDb;
  beforeAll(async () => {
    db = await newTestDb();
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  let n = 0;
  async function fresh(): Promise<string> {
    const { id } = await createCompany(db, {
      name: `Mini working ${++n}`,
      booksStartDate: "2025-01-01",
      kind: "working",
    });
    await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode: "working", actor: "test" });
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
  /** A bank transaction on the source account whose ledger is `sortCode`. */
  async function bankTx(companyId: string, sortCode: string): Promise<string> {
    const [sa] = await db
      .select({ id: sourceAccounts.id })
      .from(sourceAccounts)
      .where(
        and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.ledgerId, await ledgerId(companyId, sortCode))),
      );
    if (!sa) throw new Error(`no source account for ${sortCode}`);
    const [bt] = await db
      .insert(bankTransactions)
      .values({ companyId, sourceAccountId: sa.id, amountCents: 1000n })
      .returning({ id: bankTransactions.id });
    if (!bt) throw new Error("insert failed");
    return bt.id;
  }
  async function post(
    companyId: string,
    o: {
      debit: string;
      credit: string;
      cents: bigint;
      method?: string;
      opening?: boolean;
      txSource?: string;
      date?: string;
    },
  ): Promise<void> {
    const btId = o.txSource ? await bankTx(companyId, o.txSource) : undefined;
    await postEntry(
      db,
      companyId,
      {
        date: o.date ?? "2026-03-10",
        description: "extra",
        creationSource: "transaction",
        isOpeningBalance: o.opening ?? false,
        categorizationMethod: o.method,
        lines: [
          { ledgerId: await ledgerId(companyId, o.debit), amountCents: o.cents, bankTransactionId: btId },
          { ledgerId: await ledgerId(companyId, o.credit), amountCents: -o.cents },
        ],
      },
      "test",
    );
  }
  const kindsOf = (rows: TaskRow[]): string[] => rows.map((t) => t.kind).sort();

  it("raises exactly the four expected tasks, then nothing on a re-run", async () => {
    const companyId = await fresh();
    const first = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect(first.created).toBe(4);
    expect(kindsOf(first.open)).toEqual([
      "automatedEquityCategorization",
      "cardPaymentToCardPayable",
      "clearingBalanceNonZero",
      "debtWithoutOrigination",
    ]);
    const byKind = new Map(first.open.map((t) => [t.kind, t]));
    const get = (k: string): TaskRow => {
      const t = byKind.get(k);
      if (!t) throw new Error(`missing ${k}`);
      return t;
    };

    expect(detail(get("cardPaymentToCardPayable"))).toMatchObject({ amountCents: "30000", priorPeriod: true });
    expect(get("cardPaymentToCardPayable").periodDate).toBe("2025-08-01");
    expect(detail(get("clearingBalanceNonZero"))).toMatchObject({
      amountCents: "15000",
      ledgerName: "Transfers Between Accounts",
      priorPeriod: false,
    });
    // The titles lead with the To fix headings' words (taskCopy.ts); the CLI swaps the old lead back in (R31).
    expect(get("debtWithoutOrigination").title).toBe("Debt with no recorded borrowing: Short Term Debt");
    expect(get("automatedEquityCategorization").title).toMatch(/^Owner money categorized automatically: /);
    expect(detail(get("debtWithoutOrigination"))).toMatchObject({
      amountCents: "-10000",
      ledgerName: "Short Term Debt",
    });
    expect(get("automatedEquityCategorization").periodDate).toBe("2026-03-01");
    expect(detail(get("automatedEquityCategorization"))).toMatchObject({ amountCents: "25000", priorPeriod: false });
    // the card payable (21000) carries a debit balance but is never a debtWithoutOrigination
    const ccp = await ledgerId(companyId, "21000");
    expect(first.open.filter((t) => t.ledgerId === ccp)).toHaveLength(0);

    const second = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect(second.created).toBe(0);
    expect(second.open).toHaveLength(4);
  });

  /** An uncategorizedBalance task as an older version created it, for the entry described "<entry> ...". */
  async function legacyTask(
    companyId: string,
    status: "open" | "resolved" | "dismissed",
    entry: string,
    userSet = false,
  ) {
    const [row] = await db
      .insert(tasks)
      .values({
        companyId,
        kind: "uncategorizedBalance",
        status,
        periodDate: "2026-02-10",
        title: "Uncategorized activity: E8",
        detail: userSet ? { amountCents: "750", userSet: true } : { amountCents: "750" },
        journalEntryId: (
          await db.execute<{ id: string }>(
            sql`select id from journal_entries where company_id = ${companyId} and description like ${`${entry} %`}`,
          )
        ).rows[0]?.id,
      })
      .returning();
    if (!row) throw new Error("insert failed");
    return row;
  }
  const taskOf = async (id: string): Promise<TaskRow> => {
    const [row] = await db.select().from(tasks).where(eq(tasks.id, id));
    if (!row) throw new Error("no task");
    return row;
  };

  it("an uncategorized entry creates no cleanup task", async () => {
    const companyId = await fresh();
    const { open } = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect(open.filter((t) => t.kind === "uncategorizedBalance")).toHaveLength(0);
    const rows = await db.select().from(tasks).where(eq(tasks.companyId, companyId));
    expect(rows.filter((t) => t.kind === "uncategorizedBalance")).toHaveLength(0);
  });

  it("open uncategorizedBalance tasks are resolved on the next detection, audited", async () => {
    const companyId = await fresh();
    const legacy = await legacyTask(companyId, "open", "E8");
    const result = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect(result.open.some((t) => t.id === legacy.id)).toBe(false);
    const after = await taskOf(legacy.id);
    expect(after.status).toBe("resolved");
    expect(after.resolvedAt).not.toBeNull();
    const audits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.entityId, legacy.id)));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: "cleanup",
      action: "task.status",
      entityType: "task",
      before: { status: "open" },
      after: { status: "resolved", reason: "kindRetired" },
    });
    await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    const again = await db.select().from(auditLog).where(eq(auditLog.entityId, legacy.id));
    expect(again).toHaveLength(1);
  });

  it("a dismissed, resolved or user-set task of a retired kind is left as it is", async () => {
    const companyId = await fresh();
    const dismissed = await legacyTask(companyId, "dismissed", "E1", true);
    const reopened = await legacyTask(companyId, "open", "E2", true);
    const resolved = await legacyTask(companyId, "resolved", "E3");
    await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect((await taskOf(dismissed.id)).status).toBe("dismissed");
    expect((await taskOf(reopened.id)).status).toBe("open");
    expect((await taskOf(resolved.id)).status).toBe("resolved");
    const audits = await db.select().from(auditLog).where(eq(auditLog.companyId, companyId));
    expect(audits.filter((a) => a.action === "task.status")).toHaveLength(0);
  });

  it("does not over-fire on card-sourced, user-categorized, opening-balance or correction entries", async () => {
    const companyId = await fresh();
    await post(companyId, { debit: "21000", credit: "55500", cents: 1000n, method: "user", txSource: "2101" }); // card refund/charge touching 21000
    await post(companyId, { debit: "1101", credit: "32200", cents: 500n, method: "user" });
    await post(companyId, { debit: "1101", credit: "32200", cents: 600n, method: "ai", opening: true });
    const e2 = (
      await db.execute<{ id: string }>(
        sql`select id from journal_entries where company_id = ${companyId} and description like 'E2%'`,
      )
    ).rows[0];
    await postPriorPeriodCorrection(
      db,
      companyId,
      {
        correctsEntryId: e2?.id ?? "",
        note: "fix",
        lines: [
          { ledgerId: await ledgerId(companyId, "1101"), amountCents: 700n },
          { ledgerId: await ledgerId(companyId, "32200"), amountCents: -700n },
        ],
      },
      "test",
    );
    const { created } = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect(created).toBe(4);
  });

  it("scopes by company", async () => {
    const a = await fresh();
    const b = await fresh();
    expect((await detectCleanupTasks(db, a, { asOf: "2026-03-31" })).created).toBe(4);
    const rowsB = await db.select().from(tasks).where(eq(tasks.companyId, b));
    expect(rowsB).toHaveLength(0);
    const resB = await detectCleanupTasks(db, b, { asOf: "2026-03-31" });
    expect(resB.created).toBe(4);
    expect(resB.open.every((t) => t.companyId === b)).toBe(true);
    expect((await detectCleanupTasks(db, a, { asOf: "2026-03-31" })).open).toHaveLength(4);
  });

  it("respects asOf: later entries are not raised", async () => {
    const companyId = await fresh();
    const { open } = await detectCleanupTasks(db, companyId, { asOf: "2026-01-31" });
    expect(kindsOf(open)).toEqual(["cardPaymentToCardPayable", "debtWithoutOrigination"]);
  });

  async function entryId(companyId: string, prefix: string): Promise<string> {
    const [row] = (
      await db.execute<{ id: string }>(
        sql`select id from journal_entries where company_id = ${companyId} and description like ${`${prefix} %`}`,
      )
    ).rows;
    if (!row) throw new Error(`no entry ${prefix}`);
    return row.id;
  }
  /** E4 (Dr Credit Cards Payable 300 / Cr Checking, closed) recategorized to Transfers Between Accounts. */
  async function correctE4(companyId: string, transfersCode = "19000") {
    return postPriorPeriodCorrection(
      db,
      companyId,
      {
        correctsEntryId: await entryId(companyId, "E4"),
        note: "was a transfer",
        lines: [
          { ledgerId: await ledgerId(companyId, "21000"), amountCents: -30000n },
          { ledgerId: await ledgerId(companyId, transfersCode), amountCents: 30000n },
        ],
      },
      "test",
    );
  }
  const tasksOf = (companyId: string, e: string) =>
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.journalEntryId, e)));

  it("posting a correction resolves the corrected entry's open tasks in the same transaction", async () => {
    const companyId = await fresh();
    await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    const e4 = await entryId(companyId, "E4");
    const [before] = await tasksOf(companyId, e4);
    expect(before?.status).toBe("open");

    const fix = await correctE4(companyId);
    const [after] = await tasksOf(companyId, e4);
    expect(after?.status).toBe("resolved");
    expect(after?.resolvedAt).not.toBeNull();
    expect(after?.detail).toMatchObject({ userSet: true, resolvedByCorrection: fix.id });
    const audit = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, before?.id ?? ""), eq(auditLog.action, "task.status")));
    expect(audit.map((a) => a.after)).toEqual([{ status: "resolved", resolvedByCorrection: fix.id }]);

    // A re-check neither reopens it nor raises a new task for the corrected entry.
    const rerun = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect(rerun).toMatchObject({ created: 0, reopened: 0 });
    expect(rerun.open.filter((t) => t.journalEntryId === e4)).toEqual([]);
    expect((await tasksOf(companyId, e4)).map((t) => t.status)).toEqual(["resolved"]);
  });

  it("a task the user reopens after a correction resolved it stays open across a re-check", async () => {
    const companyId = await fresh();
    await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    const e4 = await entryId(companyId, "E4");
    await correctE4(companyId);
    const [resolved] = await tasksOf(companyId, e4);
    expect(resolved?.status).toBe("resolved");

    await setTaskStatus(db, companyId, resolved?.id ?? "", "open", "me");
    const rerun = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect(rerun.autoResolved).toBe(0);
    expect(rerun.open.map((t) => t.id)).toContain(resolved?.id);
    const [kept] = await tasksOf(companyId, e4);
    expect(kept).toMatchObject({ status: "open", resolvedAt: null });
    expect(kept?.detail).toMatchObject({ userSet: true });
  });

  it("a correction that fails leaves the entry's tasks open", async () => {
    const companyId = await fresh();
    await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    const e4 = await entryId(companyId, "E4");
    // Unbalanced: rejected before anything is written.
    const unbalanced = postPriorPeriodCorrection(
      db,
      companyId,
      {
        correctsEntryId: e4,
        note: "n",
        lines: [
          { ledgerId: await ledgerId(companyId, "21000"), amountCents: -30000n },
          { ledgerId: await ledgerId(companyId, "19000"), amountCents: 29000n },
        ],
      },
      "test",
    );
    await expect(unbalanced).rejects.toThrow();
    expect((await tasksOf(companyId, e4)).map((t) => t.status)).toEqual(["open"]);
  });

  it("never raises a task for an entry that already has a correction", async () => {
    const companyId = await fresh();
    await correctE4(companyId);
    const { created, open } = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    const e4 = await entryId(companyId, "E4");
    expect(created).toBe(3);
    expect(open.filter((t) => t.journalEntryId === e4)).toEqual([]);
  });

  it("marks balance tasks priorPeriod when asOf is on or before the close date", async () => {
    const companyId = await fresh();
    const { open } = await detectCleanupTasks(db, companyId, { asOf: "2025-12-31" });
    const debt = open.find((t) => t.kind === "debtWithoutOrigination");
    expect(debt && detail(debt)).toMatchObject({ amountCents: "-10000", priorPeriod: true });
  });
});
