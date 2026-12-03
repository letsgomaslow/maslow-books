import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  auditLog,
  bankTransactions,
  importBatches,
  journalEntries,
  mercuryAccounts,
  mercuryConnections,
  mercuryStatements,
  mercurySyncRuns,
  mercuryTransactions,
  tasks,
  transferMatches,
} from "../src/db/schema.ts";
import {
  type AiProvider,
  type AiRegistry,
  type AiRequest,
  aiFailure,
  applyMercuryChange,
  createAiRegistry,
  createCompany,
  createFakeAiProvider,
  createFileStore,
  createMercuryClient,
  discardBatch,
  editRow,
  getBatchReview,
  importMercuryExport,
  needsYou,
  postBatch,
  postEntry,
  postHeldRowAsCorrection,
  postPriorPeriodCorrection,
  reopenBooks,
  type SyncResult,
  saveRule,
  setCloseDate,
  setTaskStatus,
  syncMercury,
  syncPhase,
  UNAUTHORIZED_MESSAGE,
  undoBatch,
  updateAiSettings,
  updateSourceAccount,
} from "../src/index.ts";
import { diagnosticOf } from "../src/mercury/errors.ts";
import { addExportEntry, withFixtureCopy } from "./helpers.ts";
import {
  bankRowCount,
  CARD,
  CHECKING,
  exportRow,
  pending,
  type SyncScene,
  sent,
  syncScene,
  TOKEN,
} from "./support/mercury-sync-fixture.ts";
import { answer, type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

// The cleanup detectors as they are, except that a test can make `detectCleanupTasks` (the sync's step 9) throw.
const detectors = vi.hoisted(() => ({ broken: false }));
vi.mock("../src/cleanup/detectors.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/cleanup/detectors.ts")>();
  return {
    ...real,
    detectCleanupTasks: (...args: Parameters<typeof real.detectCleanupTasks>) => {
      if (detectors.broken) return Promise.reject(new Error("detectors broke"));
      return real.detectCleanupTasks(...args);
    },
  };
});

let mock: MercuryMock;
let s: SyncScene;

beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  detectors.broken = false;
  mock.reset();
  s = await syncScene(mock);
});

const TODAY = "2026-03-10";
const store = () => createFileStore("/nonexistent-books-files", s.db);
const run = (opts: { today?: string; onStep?: (step: string) => Promise<void> } = {}) =>
  syncMercury(s.db, { client: s.client(), store: store(), onStep: opts.onStep }, s.companyId, {
    today: opts.today ?? TODAY,
  });
const account = (r: SyncResult, id: string) => {
  const hit = r.accounts.find((a) => a.mercuryAccountId === id);
  if (!hit) throw new Error(`no account ${id} in the result`);
  return hit;
};
const bySyncedId = async (id: string) => {
  const [row] = await s.db
    .select()
    .from(bankTransactions)
    .where(and(eq(bankTransactions.companyId, s.companyId), eq(bankTransactions.extBankId, id)));
  return row;
};
const entryOf = async (bankTransactionId: string) => {
  const res = await s.db.execute<{ id: string; date: string; source: string; review: string; method: string | null }>(
    sql`select e.id, e.entry_date::text as date, e.creation_source as source, e.review_status as review,
      e.categorization_method as method
    from journal_entries e join journal_lines l on l.journal_entry_id = e.id
    where l.bank_transaction_id = ${bankTransactionId}`,
  );
  return res.rows[0];
};
const linesOf = async (entryId: string) => {
  const res = await s.db.execute<{ code: string; cents: string }>(
    sql`select lg.sort_code as code, l.amount_cents::text as cents from journal_lines l
    join ledgers lg on lg.id = l.ledger_id where l.journal_entry_id = ${entryId} order by l.sort_order`,
  );
  return res.rows.map((r) => ({ code: r.code, cents: BigInt(r.cents) }));
};
const stateOf = async (id: string) => {
  const [row] = await s.db
    .select()
    .from(mercuryTransactions)
    .where(and(eq(mercuryTransactions.companyId, s.companyId), eq(mercuryTransactions.mercuryId, id)));
  return row;
};
const openTasks = (kind: string) =>
  s.db
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, s.companyId), eq(tasks.kind, kind), eq(tasks.status, "open")));
const counts = async () => ({
  bank: await bankRowCount(s.db, s.companyId),
  entries: await s.db.$count(journalEntries, eq(journalEntries.companyId, s.companyId)),
  batches: await s.db.$count(importBatches, eq(importBatches.companyId, s.companyId)),
  audit: await s.db.$count(auditLog, eq(auditLog.companyId, s.companyId)),
  runs: await s.db.$count(mercurySyncRuns, eq(mercurySyncRuns.companyId, s.companyId)),
});

const threeChecking = () => [
  sent("m-1", CHECKING, "2026-03-03", -12),
  sent("m-2", CHECKING, "2026-03-04", -40.5),
  sent("m-3", CHECKING, "2026-03-05", 300),
];

describe("syncMercury", () => {
  it("first sync posts new posted transactions", async () => {
    s.world.txns.push(...threeChecking());
    const r = await run();
    expect(r).toMatchObject({ ok: true, errorCode: null });
    expect(account(r, CHECKING)).toMatchObject({ status: "synced", fetched: 3, posted: 3, pending: 0 });
    const bt = await bySyncedId("m-2");
    expect(bt?.amountCents).toBe(-4050n);
    const entry = await entryOf(bt?.id ?? "");
    expect(entry).toMatchObject({ date: "2026-03-04", source: "transaction", review: "unreviewed" });
    expect(await linesOf(entry?.id ?? "")).toEqual([
      { code: "1101", cents: -4050n },
      { code: "59900", cents: 4050n },
    ]);
    const inflow = await entryOf((await bySyncedId("m-3"))?.id ?? "");
    expect((await linesOf(inflow?.id ?? "")).map((l) => l.code)).toEqual(["1101", "43600"]);
    expect((await stateOf("m-1"))?.state).toBe("posted");
  });

  it("asks Mercury for the window from sync start − 14 days, and for every pending transaction", async () => {
    await run();
    const queries = mock.requests.filter((q) => q.path === "/transactions" && q.query.get("accountId[]") === CHECKING);
    expect(queries.map((q) => q.query.get("postedStart") ?? q.query.get("status[]"))).toEqual([
      "2026-02-16",
      "pending",
    ]);
    expect(queries[0]?.query.get("postedEnd")).toBe(TODAY);
  });

  it("asks for statements from the 1st of the month of the later of sync start and today − 89 days (G11)", async () => {
    const windows = () =>
      mock.requests
        .filter((q) => q.path === `/account/${CHECKING}/statements`)
        .map((q) => [q.query.get("start"), q.query.get("end")]);
    // The new-statements step (Wave 1) reads first, from the books start; the sign gate's own read comes last.
    await run();
    expect(windows().slice(-1)).toEqual([["2026-03-01", TODAY]]);
    mock.requests.length = 0;
    await run({ today: "2026-09-10" });
    expect(windows().slice(-2)).toEqual([
      ["2026-06-01", "2026-08-31"],
      ["2026-09-01", "2026-09-10"],
    ]);
  });

  it("re-running the same sync changes nothing", async () => {
    s.world.txns.push(...threeChecking());
    await run();
    const before = await counts();
    const again = await run();
    expect(account(again, CHECKING)).toMatchObject({ status: "synced", fetched: 3, posted: 0, duplicates: 0 });
    const after = await counts();
    expect(after).toEqual({ ...before, audit: before.audit + 3, runs: before.runs + 1 });
    const last = await s.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.companyId, s.companyId))
      .orderBy(sql`${auditLog.id} desc`)
      .limit(3);
    // The run's own rows: the statements step (nothing new), the run, and the categorize step.
    expect(last.map((a) => a.action)).toEqual(["mercury.categorize", "mercury.sync", "mercury.statements_load"]);
  });

  it("export transactions are never double-booked", async () => {
    const e8 = await exportRow(s.db, s.companyId, "E8");
    const e9 = await exportRow(s.db, s.companyId, "E9");
    // The overlap: Mercury returns the export's last banking ids again (E8 sits before the 14-day lookback).
    s.world.ignoreDates = true;
    s.world.txns.push(
      sent(e8.id, CHECKING, e8.date, Number(e8.cents) / 100),
      sent(e9.id, CHECKING, e9.date, Number(e9.cents) / 100),
    );
    const before = await counts();
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ duplicates: 2, posted: 0 });
    const after = await counts();
    expect(after.entries).toBe(before.entries);
    expect(after.bank).toBe(before.bank);
    expect((await stateOf(e8.id))?.state).toBe("duplicate");
  });

  it("a transaction before sync start posts only if its banking id is unknown", async () => {
    // 2026-02-20 is before sync start (2026-03-02) but inside the 14-day lookback; the export doesn't hold it.
    s.world.txns.push(sent("m-early", CHECKING, "2026-02-20", -9));
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ posted: 1 });
    expect(await bySyncedId("m-early")).toBeDefined();
  });

  it("pending waits, then posts once", async () => {
    s.world.txns.push(pending("m-p", CHECKING, "2026-03-06", -25));
    const first = await run();
    expect(account(first, CHECKING)).toMatchObject({ pending: 1, posted: 0 });
    expect(await bySyncedId("m-p")).toBeUndefined();
    s.world.txns = [sent("m-p", CHECKING, "2026-03-07", -25)];
    const second = await run();
    expect(account(second, CHECKING)).toMatchObject({ pending: 0, posted: 1 });
    await run();
    expect(await s.db.$count(bankTransactions, eq(bankTransactions.extBankId, "m-p"))).toBe(1);
    expect((await entryOf((await bySyncedId("m-p"))?.id ?? ""))?.date).toBe("2026-03-07");
  });

  it("a pending transaction Mercury drops from its lists is looked up by id", async () => {
    s.world.txns.push(pending("m-gone", CHECKING, "2026-03-06", -25));
    await run();
    s.world.txns = [];
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ pending: 0, posted: 0 });
    expect((await stateOf("m-gone"))?.state).toBe("cancelled");
    expect(mock.requests.some((q) => q.path === `/account/${CHECKING}/transaction/m-gone`)).toBe(true);
  });

  it("cancelled before posting is never posted", async () => {
    s.world.txns.push(pending("m-c", CHECKING, "2026-03-06", -25));
    await run();
    s.world.txns = [{ ...pending("m-c", CHECKING, "2026-03-06", -25), status: "cancelled" }];
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ posted: 0, pending: 0 });
    expect((await stateOf("m-c"))?.state).toBe("cancelled");
    expect(await bySyncedId("m-c")).toBeUndefined();
  });

  it("a change after posting asks, never edits", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    const bt = await bySyncedId("m-1");
    const entry = await entryOf(bt?.id ?? "");
    const lines = await linesOf(entry?.id ?? "");
    s.world.txns = [sent("m-1", CHECKING, "2026-03-03", -15)];
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ needsReview: 1, posted: 0 });
    expect((await stateOf("m-1"))?.state).toBe("reviewNeeded");
    expect(await linesOf(entry?.id ?? "")).toEqual(lines);
    expect((await bySyncedId("m-1"))?.amountCents).toBe(-1200n);
    const [task] = await openTasks("mercuryChangedAfterPost");
    expect(task?.journalEntryId).toBe(entry?.id);
    expect(task?.title).toBe("Mercury changed a transaction you already have: amount -$12.00 → -$15.00");
    // A later post (which re-runs the cleanup detectors) keeps the task open.
    s.world.txns.push(sent("m-9", CHECKING, "2026-03-08", -3));
    await run();
    expect(await openTasks("mercuryChangedAfterPost")).toHaveLength(1);
  });

  it("applying Mercury's change edits the bank line through an audited service", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    s.world.txns = [sent("m-1", CHECKING, "2026-03-04", -15)];
    await run();
    await applyMercuryChange(s.db, s.companyId, "m-1", "owner");
    const bt = await bySyncedId("m-1");
    expect(bt?.amountCents).toBe(-1500n);
    const entry = await entryOf(bt?.id ?? "");
    expect(entry?.date).toBe("2026-03-04");
    expect(await linesOf(entry?.id ?? "")).toEqual([
      { code: "1101", cents: -1500n },
      { code: "59900", cents: 1500n },
    ]);
    expect((await stateOf("m-1"))?.state).toBe("posted");
    const audits = await s.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "mercury.apply_change")));
    expect(audits).toHaveLength(1);
    expect(await openTasks("mercuryChangedAfterPost")).toHaveLength(0);
    // The next run sees Mercury and the books agree.
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ needsReview: 0 });
  });

  it("a change to a locked transaction can't be applied (post a correcting entry instead)", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    s.world.txns = [sent("m-1", CHECKING, "2026-03-03", -15)];
    await run();
    await setCloseDate(s.db, s.companyId, "2026-03-04", "test");
    await expect(applyMercuryChange(s.db, s.companyId, "m-1", "owner")).rejects.toMatchObject({
      code: "CLOSED_PERIOD",
    });
  });

  it("a lookback duplicate whose amount differs from the export asks, never edits (review I4)", async () => {
    const e9 = await exportRow(s.db, s.companyId, "E9");
    s.world.ignoreDates = true;
    s.world.txns.push(sent(e9.id, CHECKING, e9.date, Number(e9.cents + 200n) / 100));
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ duplicates: 1, posted: 0, needsReview: 1 });
    expect((await stateOf(e9.id))?.state).toBe("reviewNeeded");
    expect((await bySyncedId(e9.id))?.amountCents).toBe(e9.cents);
    const [task] = await openTasks("mercuryChangedAfterPost");
    expect(task?.title).toBe("Mercury changed a transaction you already have: amount $250.00 → $252.00");
  });

  it("a correction posted for a changed locked entry settles the review (review I3)", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    s.world.txns = [sent("m-1", CHECKING, "2026-03-03", -15)];
    await run();
    await setCloseDate(s.db, s.companyId, "2026-03-04", "test");
    const entry = await entryOf((await bySyncedId("m-1"))?.id ?? "");
    await postPriorPeriodCorrection(
      s.db,
      s.companyId,
      {
        correctsEntryId: entry?.id ?? "",
        lines: [
          { ledgerId: await s.ledgerId("1101"), amountCents: -300n },
          { ledgerId: await s.ledgerId("59900"), amountCents: 300n },
        ],
        note: "Mercury settled at 15.00",
      },
      "owner",
    );
    const r = await run();
    expect(account(r, CHECKING).needsReview).toBe(0);
    expect((await stateOf("m-1"))?.state).toBe("posted");
  });

  it("dismissing the change's task settles the review (review I3)", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    s.world.txns = [sent("m-1", CHECKING, "2026-03-03", -15)];
    await run();
    const [task] = await openTasks("mercuryChangedAfterPost");
    await setTaskStatus(s.db, s.companyId, task?.id ?? "", "dismissed", "owner");
    const r = await run();
    expect(account(r, CHECKING).needsReview).toBe(0);
    expect(r.message).toBeNull();
  });

  it("applying a reversal posts a reversing entry; the original stays (review I3)", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    const entry = await entryOf((await bySyncedId("m-1"))?.id ?? "");
    const original = await linesOf(entry?.id ?? "");
    s.world.txns = [{ ...sent("m-1", CHECKING, "2026-03-03", -12), status: "reversed" }];
    await run();
    await applyMercuryChange(s.db, s.companyId, "m-1", "owner");
    expect(await linesOf(entry?.id ?? "")).toEqual(original);
    const res = await s.db.execute<{ id: string; date: string; prior: boolean }>(sql`select id,
      entry_date::text as date, prior_period_correction as prior from journal_entries where corrects_entry_id = ${entry?.id ?? ""}`);
    const reversal = res.rows[0];
    expect(reversal).toMatchObject({ date: "2026-03-03", prior: false });
    expect(await linesOf(reversal?.id ?? "")).toEqual(original.map((l) => ({ ...l, cents: -l.cents })));
    expect((await stateOf("m-1"))?.state).toBe("cancelled");
    expect(await openTasks("mercuryChangedAfterPost")).toHaveLength(0);
    expect(account(await run(), CHECKING).needsReview).toBe(0);
  });

  it("applying a reversal of a locked entry posts a prior-period correction in the first open day", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    const entry = await entryOf((await bySyncedId("m-1"))?.id ?? "");
    s.world.txns = [{ ...sent("m-1", CHECKING, "2026-03-03", -12), status: "reversed" }];
    await run();
    await setCloseDate(s.db, s.companyId, "2026-03-04", "test");
    await applyMercuryChange(s.db, s.companyId, "m-1", "owner");
    const res = await s.db.execute<{ date: string; prior: boolean }>(sql`select entry_date::text as date,
      prior_period_correction as prior from journal_entries where corrects_entry_id = ${entry?.id ?? ""}`);
    expect(res.rows[0]).toMatchObject({ date: "2026-03-05", prior: true });
  });

  it("without allowPriorPeriod a locked entry's reversal is refused and nothing changes; an open one's isn't", async () => {
    const NO = { allowPriorPeriod: false };
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12), sent("m-2", CHECKING, "2026-03-06", -20));
    await run();
    s.world.txns = s.world.txns.map((t) => ({ ...t, status: "reversed" }));
    await run();
    await setCloseDate(s.db, s.companyId, "2026-03-04", "test");
    const counts = async () => [
      await s.db.$count(journalEntries, eq(journalEntries.companyId, s.companyId)),
      await s.db.$count(auditLog, eq(auditLog.companyId, s.companyId)),
    ];
    const before = await counts();
    await expect(applyMercuryChange(s.db, s.companyId, "m-1", "bookkeeper", NO)).rejects.toMatchObject({
      name: "RoleError",
      code: "PRIOR_PERIOD_NOT_ALLOWED",
    });
    expect(await counts()).toEqual(before);
    expect((await stateOf("m-1"))?.state).toBe("reviewNeeded");
    await applyMercuryChange(s.db, s.companyId, "m-2", "bookkeeper", NO);
    expect((await stateOf("m-2"))?.state).toBe("cancelled");
  });

  describe("an account whose sign is only the default (ruling C2-4)", () => {
    /** Mapped and ready with no sign evidence: Mercury's documented sign, by default (ruling C1-3). */
    const defaultSign = () =>
      s.db
        .update(mercuryAccounts)
        .set({ cardSign: "asIs", cardSignEvidence: [] })
        .where(and(eq(mercuryAccounts.companyId, s.companyId), eq(mercuryAccounts.mercuryAccountId, CHECKING)));
    /** The checking ledger's balance through 2026-03-05 plus `extra` cents, in dollars. */
    const balance = async (extra: bigint) => {
      const res = await s.db.execute<{ total: string }>(sql`select coalesce(sum(l.amount_cents), 0)::text as total
        from journal_lines l join journal_entries e on e.id = l.journal_entry_id
        where l.ledger_id = ${await s.ledgerId("1101")} and e.entry_date <= '2026-03-05'`);
      return Number(BigInt(res.rows[0]?.total ?? "0") + extra) / 100;
    };
    const statement = (endingBalance: number) => {
      s.world.statements[CHECKING] = [{ id: "st", startDate: "2026-03-01", endDate: "2026-03-05", endingBalance }];
    };

    it("stages for review until its first statement check passes, then auto-posts", async () => {
      await defaultSign();
      s.world.txns.push(...threeChecking());
      const waiting = await run();
      expect(account(waiting, CHECKING)).toMatchObject({ status: "awaitingStatement", posted: 0, needsReview: 3 });
      expect(await bySyncedId("m-1")).toBeUndefined();
      statement(await balance(24750n));
      const verified = await run();
      expect(account(verified, CHECKING)).toMatchObject({ status: "synced", posted: 3, needsReview: 0 });
      const [row] = await s.db.select().from(mercuryAccounts).where(eq(mercuryAccounts.mercuryAccountId, CHECKING));
      expect(row?.signVerifiedOn).toBe(TODAY);
      s.world.txns.push(sent("m-4", CHECKING, "2026-03-08", -3));
      expect(account(await run(), CHECKING)).toMatchObject({ status: "synced", posted: 1 });
    });

    it("keeps waiting while the statement doesn't tie out with the staged rows", async () => {
      await defaultSign();
      s.world.txns.push(...threeChecking());
      statement((await balance(24750n)) + 1);
      const r = await run();
      expect(account(r, CHECKING)).toMatchObject({ status: "awaitingStatement", posted: 0, needsReview: 3 });
    });

    it("a statement before any synced row can't test the sign: keeps waiting", async () => {
      await defaultSign();
      s.world.txns.push(...threeChecking());
      const res = await s.db.execute<{ total: string }>(sql`select coalesce(sum(l.amount_cents), 0)::text as total
        from journal_lines l join journal_entries e on e.id = l.journal_entry_id
        where l.ledger_id = ${await s.ledgerId("1101")} and e.entry_date <= '2026-03-02'`);
      const ledger = Number(res.rows[0]?.total ?? "0") / 100;
      s.world.statements[CHECKING] = [
        { id: "st", startDate: "2026-03-01", endDate: "2026-03-02", endingBalance: ledger },
      ];
      expect(account(await run(), CHECKING)).toMatchObject({ status: "awaitingStatement", posted: 0 });
    });

    it("synced rows that net to zero can't test the sign: keeps waiting", async () => {
      await defaultSign();
      s.world.txns.push(sent("z-1", CHECKING, "2026-03-03", -50), sent("z-2", CHECKING, "2026-03-04", 50));
      statement(await balance(0n));
      expect(account(await run(), CHECKING)).toMatchObject({ status: "awaitingStatement", posted: 0 });
    });

    it("a statement that ties only with the opposite sign never releases", async () => {
      await defaultSign();
      s.world.txns.push(...threeChecking());
      // The bank's real balance moved by -247.50: Mercury's amounts read as-is would be +247.50.
      statement(await balance(-24750n));
      expect(account(await run(), CHECKING)).toMatchObject({ status: "awaitingStatement", posted: 0 });
    });

    it("an account whose sign came from evidence auto-posts at once", async () => {
      s.world.txns.push(...threeChecking());
      expect(account(await run(), CHECKING)).toMatchObject({ status: "synced", posted: 3 });
    });
  });

  it("a correction answers only the change pending then: a later reversal asks again (re-review N1)", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    s.world.txns = [sent("m-1", CHECKING, "2026-03-03", -15)];
    await run();
    await setCloseDate(s.db, s.companyId, "2026-03-04", "test");
    const entry = await entryOf((await bySyncedId("m-1"))?.id ?? "");
    await postPriorPeriodCorrection(
      s.db,
      s.companyId,
      {
        correctsEntryId: entry?.id ?? "",
        lines: [
          { ledgerId: await s.ledgerId("1101"), amountCents: -300n },
          { ledgerId: await s.ledgerId("59900"), amountCents: 300n },
        ],
        note: "Mercury settled at 15.00",
      },
      "owner",
    );
    expect(account(await run(), CHECKING).needsReview).toBe(0);
    s.world.txns = [{ ...sent("m-1", CHECKING, "2026-03-03", -15), status: "reversed" }];
    const r = await run();
    expect(account(r, CHECKING).needsReview).toBe(1);
    expect((await stateOf("m-1"))?.state).toBe("reviewNeeded");
    const [task] = await openTasks("mercuryChangedAfterPost");
    expect(task?.journalEntryId).toBe(entry?.id);
    expect(task?.title).toContain("status sent → reversed");
    expect(account(await run(), CHECKING).needsReview).toBe(1);
  });

  it("held rows in a closed period", async () => {
    await setCloseDate(s.db, s.companyId, "2026-03-04", "test");
    s.world.txns.push(...threeChecking());
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ held: 2, posted: 1 });
    expect(await bySyncedId("m-1")).toBeUndefined();
    expect(await bySyncedId("m-2")).toBeUndefined();
    expect(await bySyncedId("m-3")).toBeDefined();
    expect((await stateOf("m-1"))?.state).toBe("held");
  });

  it("card rows use the confirmed sign; a paused card posts nothing", async () => {
    await s.setSign(CARD, "flipped");
    s.world.txns.push(sent("c-1", CARD, "2026-03-03", 30));
    const r = await run();
    expect(account(r, CARD)).toMatchObject({ status: "synced", posted: 1 });
    expect((await bySyncedId("c-1"))?.amountCents).toBe(-3000n);

    await s.setSign(CARD, null);
    s.world.txns.push(sent("c-2", CARD, "2026-03-04", 45));
    const paused = await run();
    expect(account(paused, CARD)).toMatchObject({ status: "paused", posted: 0 });
    expect(await bySyncedId("c-2")).toBeUndefined();
    expect(await stateOf("c-2")).toBeUndefined();
  });

  it("a paused account never posts, not even card rows Mercury lists under checking", async () => {
    await s.setSign(CARD, null);
    await s.setSign(CHECKING, null);
    // Paused for real, as every sync checks a paused sign again: Mercury shows one of the export's checking rows with
    // the opposite sign (a depository account with any flip stops), and nothing confirms the card's sign.
    const e8 = await exportRow(s.db, s.companyId, "E8");
    s.world.txns.push(
      sent(e8.id, CHECKING, e8.date, -Number(e8.cents) / 100),
      sent("m-1", CHECKING, "2026-03-03", -12),
      sent("cc-under-checking", CHECKING, "2026-03-04", -20, { kind: "creditCardTransaction" }),
    );
    const before = await counts();
    s.world.ignoreDates = true;
    const r = await run();
    s.world.ignoreDates = false;
    expect(r.ok).toBe(true);
    expect(account(r, CHECKING)).toMatchObject({ status: "paused", posted: 0 });
    expect(account(r, CARD)).toMatchObject({ status: "paused", posted: 0 });
    const after = await counts();
    expect(after.bank).toBe(before.bank);
    expect(after.batches).toBe(before.batches);

    // Checking resumes; the card row still never falls into checking while the card is paused.
    await s.setSign(CHECKING, "asIs");
    const resumed = await run();
    expect(account(resumed, CHECKING)).toMatchObject({ posted: 1 });
    expect(await bySyncedId("cc-under-checking")).toBeUndefined();
    await s.setSign(CARD, "asIs");
    const both = await run();
    expect(account(both, CARD)).toMatchObject({ posted: 1 });
    const card = await bySyncedId("cc-under-checking");
    expect(card?.sourceAccountId).toBe(await s.sourceId("Mercury Credit"));
  });

  it("Mercury transfer pairs are booked to clearing", async () => {
    s.world.txns.push(
      sent("t-out", CHECKING, "2026-03-03", -500, { relatedTransactions: [{ id: "t-in" }] }),
      sent("t-in", CARD, "2026-03-04", 500, { kind: "creditCardCredit" }),
      // A second card credit of the same amount: without Mercury's link the pair would be ambiguous.
      sent("t-decoy", CARD, "2026-03-04", 500, { kind: "creditCardCredit" }),
    );
    const r = await run();
    expect(r.ok).toBe(true);
    const out = await entryOf((await bySyncedId("t-out"))?.id ?? "");
    const inn = await entryOf((await bySyncedId("t-in"))?.id ?? "");
    expect((await linesOf(out?.id ?? "")).map((l) => l.code)).toEqual(["1101", "19000"]);
    expect((await linesOf(inn?.id ?? "")).map((l) => l.code)).toEqual(["2101", "19000"]);
    expect(await s.db.$count(transferMatches, eq(transferMatches.companyId, s.companyId))).toBe(1);
    const clearing = [...(await linesOf(out?.id ?? "")), ...(await linesOf(inn?.id ?? ""))]
      .filter((l) => l.code === "19000")
      .reduce((sum, l) => sum + l.cents, 0n);
    expect(clearing).toBe(0n);
  });

  it("rules apply to synced rows", async () => {
    await saveRule(
      s.db,
      s.companyId,
      { name: "Coffee", match: { descriptionContains: ["coffee"] }, ledgerId: await s.ledgerId("55500") },
      "test",
    );
    s.world.txns.push(sent("m-coffee", CHECKING, "2026-03-03", -4.5, { counterpartyName: "Blue Bottle Coffee" }));
    await run();
    const entry = await entryOf((await bySyncedId("m-coffee"))?.id ?? "");
    expect(entry?.method).toBe("rule");
    expect((await linesOf(entry?.id ?? "")).map((l) => l.code)).toEqual(["1101", "55500"]);
  });

  it("two genuine identical coffees on different runs are two transactions", async () => {
    s.world.txns.push(sent("m-c1", CHECKING, "2026-03-03", -4.5, { counterpartyName: "Coffee" }));
    await run();
    s.world.txns.push(sent("m-c2", CHECKING, "2026-03-03", -4.5, { counterpartyName: "Coffee" }));
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ posted: 1, duplicates: 0, needsReview: 0 });
  });

  it("statement mismatch raises a task", async () => {
    s.world.txns.push(...threeChecking());
    await run();
    const ledger = await s.ledgerId("1101");
    const res = await s.db.execute<{ total: string }>(sql`select coalesce(sum(l.amount_cents), 0)::text as total
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      where l.ledger_id = ${ledger} and e.entry_date <= '2026-03-05'`);
    const books = Number(res.rows[0]?.total ?? "0") / 100;
    s.world.statements[CHECKING] = [
      { id: "st-ok", startDate: "2026-03-01", endDate: "2026-03-05", endingBalance: books },
    ];
    await run();
    expect(await openTasks("mercuryStatementMismatch")).toHaveLength(0);
    s.world.statements[CHECKING] = [
      { id: "st-off", startDate: "2026-03-01", endDate: "2026-03-05", endingBalance: books + 1 },
    ];
    await run();
    const [task] = await openTasks("mercuryStatementMismatch");
    expect(task?.ledgerId).toBe(ledger);
    expect(task?.detail).toMatchObject({
      endDate: "2026-03-05",
      mercuryCents: String(Math.round(books * 100) + 100),
      booksCents: String(Math.round(books * 100)),
    });
  });

  it("a flipped card's statement balance is read as Mercury states it, not with the card's sign (Task 7b)", async () => {
    await s.setSign(CARD, "flipped");
    s.world.txns.push(sent("c-1", CARD, "2026-03-03", 30));
    await run();
    const ledger = await s.ledgerId("2101");
    const res = await s.db.execute<{ total: string }>(sql`select coalesce(sum(l.amount_cents), 0)::text as total
      from journal_lines l join journal_entries e on e.id = l.journal_entry_id
      where l.ledger_id = ${ledger} and e.entry_date <= '2026-03-05'`);
    const debit = Number(res.rows[0]?.total ?? "0") / 100;
    // Owed is negative (https://docs.mercury.com/reference/getcreditaccountstatements): the books' debit balance.
    s.world.statements[CARD] = [{ id: "cs-ok", startDate: "2026-03-01", endDate: "2026-03-05", endingBalance: debit }];
    await run();
    expect(await openTasks("mercuryStatementMismatch")).toHaveLength(0);
    s.world.statements[CARD] = [
      { id: "cs-off", startDate: "2026-03-01", endDate: "2026-03-05", endingBalance: debit + 1 },
    ];
    await run();
    expect((await openTasks("mercuryStatementMismatch"))[0]?.ledgerId).toBe(ledger);
  });

  it("401 stops the run with the token message; no rows written", async () => {
    s.world.txns.push(...threeChecking());
    mock.on("GET", "/accounts", answer(401, { errors: { message: "bad token secret-token:TEST-abcdef123456" } }));
    const before = await counts();
    const r = await run();
    expect(r).toMatchObject({ ok: false, errorCode: "UNAUTHORIZED", message: UNAUTHORIZED_MESSAGE });
    const after = await counts();
    expect(after).toEqual({ ...before, audit: before.audit + 1, runs: before.runs + 1 });
    expect(await s.db.$count(mercuryTransactions)).toBe(0);
    const [runRow] = await s.db.select().from(mercurySyncRuns);
    expect(runRow).toMatchObject({ ok: false, errorCode: "UNAUTHORIZED", errorMessage: UNAUTHORIZED_MESSAGE });
    const audit = await s.db.select({ before: auditLog.before, after: auditLog.after }).from(auditLog);
    expect(JSON.stringify(audit)).not.toContain("abcdef");
  });

  it("403 pauses the run and reports it", async () => {
    mock.on("GET", "/transactions", answer(403));
    const r = await run();
    expect(r).toMatchObject({ ok: false, errorCode: "FORBIDDEN" });
    const [conn] = await s.db.select().from(mercuryConnections);
    expect(conn?.status).toBe("forbidden");
  });

  it("an unreachable Mercury ends the run with NETWORK", async () => {
    const r = await syncMercury(
      s.db,
      {
        client: createMercuryClient({
          baseUrl: "http://127.0.0.1:9/api/v1",
          token: "secret-token:TEST-abcdef123456",
          maxRetries: 0,
        }),
        store: store(),
      },
      s.companyId,
      { today: TODAY },
    );
    expect(r).toMatchObject({ ok: false, errorCode: "NETWORK" });
  });

  it("two runs at once: one is refused, nothing posts twice", async () => {
    s.world.txns.push(...threeChecking());
    const [a, b] = await Promise.allSettled([run(), run()]);
    const results = [a, b];
    expect(results.filter((x) => x.status === "rejected").map((x) => (x as PromiseRejectedResult).reason.code)).toEqual(
      ["SYNC_RUNNING"],
    );
    expect(await s.db.$count(bankTransactions, sql`${bankTransactions.extBankId} like 'm-%'`)).toBe(3);
  });

  it("a run interrupted after staging is safely re-run", async () => {
    s.world.txns.push(...threeChecking());
    const broken = await run({
      onStep: async (step) => {
        if (step === "staged") throw new Error("power cut");
      },
    });
    expect(broken.ok).toBe(false);
    expect(await bySyncedId("m-1")).toBeUndefined();
    const again = await run();
    expect(again.ok).toBe(true);
    expect(account(again, CHECKING)).toMatchObject({ posted: 3 });
    await run();
    expect(await s.db.$count(bankTransactions, sql`${bankTransactions.extBankId} like 'm-%'`)).toBe(3);
    expect((await stateOf("m-1"))?.state).toBe("posted");
  });

  it("a batch that needs review stays staged and says so", async () => {
    // A transaction a CSV upload already booked (no banking id), worded differently: a probable duplicate.
    await s.db.insert(bankTransactions).values({
      companyId: s.companyId,
      sourceAccountId: await s.sourceId("Mercury Checking"),
      amountCents: -1200n,
      postedAt: new Date("2026-03-03T12:00:00Z"),
      description: "Payee m-1 store",
    });
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ posted: 0, needsReview: 1 });
    expect(r.message).toBe("1 transaction needs your review");
    const [batch] = await s.db
      .select()
      .from(importBatches)
      .where(and(eq(importBatches.companyId, s.companyId), eq(importBatches.format, "mercuryApi")));
    expect(batch?.status).toBe("staged");
    const review = await getBatchReview(s.db, s.companyId, batch?.id ?? "");
    expect(review.tieOut.status).toBe("notVerifiable");
    expect(review.blockers).toEqual(["UNDECIDED_ROWS"]);
  });

  it("an unexpected failure keeps a diagnostic on the run row (never in the message)", async () => {
    s.world.txns.push(...threeChecking());
    const r = await run({
      onStep: async (step) => {
        if (step === "staged") throw new TypeError("boom at secret-token:abc123");
      },
    });
    expect(r).toMatchObject({ ok: false, errorCode: "SYNC_FAILED" });
    expect(r.message).not.toContain("boom");
    const [runRow] = await s.db.select().from(mercurySyncRuns);
    expect(runRow?.counts).toMatchObject({ diagnostic: "TypeError: boom at secret-token:[redacted]" });
  });

  it("the diagnostic never holds the token, token-shaped text or a query's params (final review B M1)", async () => {
    const bare = TOKEN.slice("secret-token:".length);
    const r = await run({
      onStep: async (step) => {
        if (step === "staged") throw new TypeError(`boom ${bare} near AbCdEfGhIjKlMnOpQrStUvWx`);
      },
    });
    expect(r.ok).toBe(false);
    const [runRow] = await s.db.select().from(mercurySyncRuns);
    const diagnostic = (runRow?.counts as { diagnostic?: string } | null)?.diagnostic ?? "";
    expect(diagnostic).toMatch(/^TypeError: boom /);
    expect(diagnostic).not.toContain(bare);
    expect(diagnostic).not.toContain("AbCdEfGhIjKlMnOpQrStUvWx");
    const query = new Error("Failed query: insert into x values ($1, $2)\nparams: 55500,Meals,-1200");
    expect(diagnosticOf(query)).toBe("Error: Failed query: insert into x values ($1, $2)");
    expect(diagnosticOf(new Error(`at ${TOKEN} and ${bare}`), (t) => t.replaceAll(bare, "[token]"))).toBe(
      "Error: at secret-token:[redacted] and [token]",
    );
  });

  it("a working re-import of the export after a sync is refused whole: nothing is booked twice", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    const before = await counts();
    await withFixtureCopy(
      async (dir) => {
        await addExportEntry(dir, {
          label: "E11",
          date: "2026-03-03",
          lines: [
            ["55500", "debit", 12],
            ["1101", "credit", 12],
          ],
        });
      },
      async (dir) => {
        await expect(
          importMercuryExport(s.db, { exportDir: dir, companyId: s.companyId, mode: "working", actor: "test" }),
        ).rejects.toMatchObject({ code: "WORKING_REIMPORT_WOULD_CHANGE" });
      },
    );
    expect(await counts()).toEqual(before);
  });

  it("the mirror is read-only", async () => {
    const { id: mirror } = await createCompany(s.db, {
      name: "Mirror",
      booksStartDate: "2025-01-01",
      kind: "mirror",
      mercuryRole: "mirror",
    });
    await expect(
      syncMercury(s.db, { client: s.client(), store: store() }, mirror, { today: TODAY }),
    ).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
  });
});

describe("undo and discard of a synced batch (final review A I1, C2 m8, C2 observation 4)", () => {
  const syncBatches = (status: "posted" | "staged") =>
    s.db
      .select({ id: importBatches.id })
      .from(importBatches)
      .where(
        and(
          eq(importBatches.companyId, s.companyId),
          eq(importBatches.format, "mercuryApi"),
          eq(importBatches.status, status),
        ),
      );
  const syncedCount = (id: string) => s.db.$count(bankTransactions, eq(bankTransactions.extBankId, id));

  it("undoing a synced batch returns its transactions to the sync: the next run books them again", async () => {
    s.world.txns.push(...threeChecking());
    await run();
    const [batch] = await syncBatches("posted");
    await undoBatch(s.db, s.companyId, batch?.id ?? "", "owner");
    expect(await syncedCount("m-1")).toBe(0);
    expect(await stateOf("m-1")).toMatchObject({ state: "pending", importRowId: null, bankTransactionId: null });
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ posted: 3 });
    expect(await syncedCount("m-1")).toBe(1);
    expect((await stateOf("m-1"))?.state).toBe("posted");
    const [audit] = await s.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "import.undo")));
    expect(audit?.after).toMatchObject({ resyncedMercuryTransactions: 3, removedReversals: 0 });
  });

  it("an undone transaction outside the next run's window is looked up by id and comes back", async () => {
    s.world.txns.push(sent("m-old", CHECKING, "2026-02-20", -9));
    await run();
    const [old] = await syncBatches("posted");
    s.world.txns.push(sent("m-new", CHECKING, "2026-04-15", -3));
    await run({ today: "2026-04-20" });
    await undoBatch(s.db, s.companyId, old?.id ?? "", "owner");
    await run({ today: "2026-04-21" });
    expect(mock.requests.some((q) => q.path === `/account/${CHECKING}/transaction/m-old`)).toBe(true);
    expect(await syncedCount("m-old")).toBe(1);
    expect((await stateOf("m-old"))?.state).toBe("posted");
  });

  it("discarding a staged synced batch stages its transactions again on the next run", async () => {
    // A transaction a CSV upload already booked, worded differently: the synced batch waits for review.
    await s.db.insert(bankTransactions).values({
      companyId: s.companyId,
      sourceAccountId: await s.sourceId("Mercury Checking"),
      amountCents: -1200n,
      postedAt: new Date("2026-03-03T12:00:00Z"),
      description: "Payee m-1 store",
    });
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    const [staged] = await syncBatches("staged");
    await discardBatch(s.db, s.companyId, staged?.id ?? "", "owner");
    expect((await stateOf("m-1"))?.state).toBe("pending");
    const r = await run();
    expect(account(r, CHECKING)).toMatchObject({ needsReview: 1 });
    expect((await stateOf("m-1"))?.state).toBe("staged");
    expect(await syncBatches("staged")).toHaveLength(1);
  });

  /** A staged sync batch (m-5 looks like a CSV row already booked) holding m-1 in the closed period, corrected. */
  async function correctedHeldInStagedBatch() {
    await setCloseDate(s.db, s.companyId, "2026-03-04", "test");
    await s.db.insert(bankTransactions).values({
      companyId: s.companyId,
      sourceAccountId: await s.sourceId("Mercury Checking"),
      amountCents: -2000n,
      postedAt: new Date("2026-03-06T12:00:00Z"),
      description: "Payee m-5 store",
    });
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12), sent("m-5", CHECKING, "2026-03-06", -20));
    await run();
    const [staged] = await syncBatches("staged");
    const batchId = staged?.id ?? "";
    const held = (await getBatchReview(s.db, s.companyId, batchId)).rows.find((r) => r.status === "held");
    const input = { ledgerId: await ledgerIdOf("55500"), note: "March fee" };
    await postHeldRowAsCorrection(s.db, s.companyId, batchId, held?.id ?? "", input, "owner");
    return { batchId, heldRowId: held?.id ?? "" };
  }
  const corrections = () =>
    s.db.$count(
      journalEntries,
      and(eq(journalEntries.companyId, s.companyId), eq(journalEntries.creationSource, "correction")),
    );
  const ledgerIdOf = async (code: string) => {
    const res = await s.db.execute<{ id: string }>(
      sql`select id from ledgers where company_id = ${s.companyId} and sort_code = ${code}`,
    );
    return res.rows[0]?.id ?? "";
  };

  it("discarding a sync batch keeps a held row's posted correction out of the sync: never booked twice (N1)", async () => {
    const { batchId, heldRowId } = await correctedHeldInStagedBatch();
    expect(await corrections()).toBe(1);
    await discardBatch(s.db, s.companyId, batchId, "owner");
    expect((await stateOf("m-1"))?.state).not.toBe("pending");
    expect((await stateOf("m-5"))?.state).toBe("pending");
    await run();
    expect((await stateOf("m-1"))?.state).not.toMatch(/^(pending|staged|held)$/);
    const restaged = await s.db.execute<{ n: number }>(sql`select count(*)::int as n from import_rows r
      join import_batches b on b.id = r.batch_id where b.status = 'staged' and r.bank_ref = 'm-1'`);
    expect(restaged.rows[0]?.n).toBe(0);
    const again = { ledgerId: await ledgerIdOf("55500"), note: "again" };
    await expect(postHeldRowAsCorrection(s.db, s.companyId, batchId, heldRowId, again, "owner")).rejects.toMatchObject({
      code: "BATCH_NOT_STAGED",
    });
    expect(await corrections()).toBe(1);
  });

  it("undoing a sync batch takes a held row's correction out with it, so the row may come back once (N1)", async () => {
    const { batchId } = await correctedHeldInStagedBatch();
    const review = await getBatchReview(s.db, s.companyId, batchId);
    for (const r of review.rows.filter((x) => x.status === "probableDuplicate")) {
      await editRow(s.db, s.companyId, batchId, r.id, { decision: "skip" }, "owner");
    }
    await postBatch(s.db, s.companyId, batchId, "owner");
    await expect(
      undoBatch(s.db, s.companyId, batchId, "bookkeeper", { allowPriorPeriod: false }),
    ).rejects.toMatchObject({ code: "PRIOR_PERIOD_NOT_ALLOWED" });
    expect(await corrections()).toBe(1);
    await undoBatch(s.db, s.companyId, batchId, "owner");
    expect(await corrections()).toBe(0);
    expect((await stateOf("m-1"))?.state).toBe("pending");
    await run();
    expect((await stateOf("m-1"))?.state).toBe("staged");
    expect(await corrections()).toBe(0);
  });

  it("undoing a synced batch removes the Mercury reversal that pointed at it, and a reversed one stays out", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    const entry = await entryOf((await bySyncedId("m-1"))?.id ?? "");
    s.world.txns = [{ ...sent("m-1", CHECKING, "2026-03-03", -12), status: "reversed" }];
    await run();
    await applyMercuryChange(s.db, s.companyId, "m-1", "owner");
    const [batch] = await syncBatches("posted");
    await undoBatch(s.db, s.companyId, batch?.id ?? "", "owner");
    const left = await s.db.execute(sql`select id from journal_entries where corrects_entry_id = ${entry?.id ?? ""}`);
    expect(left.rows).toHaveLength(0);
    expect(await s.db.$count(journalEntries, eq(journalEntries.id, entry?.id ?? ""))).toBe(0);
    await run();
    expect((await stateOf("m-1"))?.state).toBe("cancelled");
    expect(await syncedCount("m-1")).toBe(0);
  });

  it("without allowPriorPeriod an undo that would take a later-month Mercury reversal with it is refused", async () => {
    s.world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await run();
    const entry = await entryOf((await bySyncedId("m-1"))?.id ?? "");
    s.world.txns = [{ ...sent("m-1", CHECKING, "2026-03-03", -12), status: "reversed" }];
    await run();
    await setCloseDate(s.db, s.companyId, "2026-03-04", "test");
    await applyMercuryChange(s.db, s.companyId, "m-1", "owner");
    await reopenBooks(s.db, s.companyId, "2026-02-28", "owner");
    const [batch] = await syncBatches("posted");
    const undo = (allowPriorPeriod: boolean) =>
      undoBatch(s.db, s.companyId, batch?.id ?? "", "someone", { allowPriorPeriod });
    await expect(undo(false)).rejects.toMatchObject({ code: "PRIOR_PERIOD_NOT_ALLOWED" });
    expect(await s.db.$count(journalEntries, eq(journalEntries.id, entry?.id ?? ""))).toBe(1);
    expect(await corrections()).toBe(1);
    expect(await undo(true)).toEqual({ removed: 1 });
    expect(await corrections()).toBe(0);
  });
});

describe("sync start (rulings P23, C1-2)", () => {
  const syncStart = async () =>
    (await s.db.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, s.companyId)))[0]?.syncStart;
  /** An entry the Mercury export brought in (it carries a Books id). */
  const exportEntry = async (date: string, ext: string) => {
    const { id } = await postEntry(
      s.db,
      s.companyId,
      {
        date,
        description: "Later export",
        creationSource: "legacy",
        lines: [
          { ledgerId: await s.ledgerId("1101"), amountCents: 100n },
          { ledgerId: await s.ledgerId("32200"), amountCents: -100n },
        ],
      },
      "test",
    );
    await s.db.update(journalEntries).set({ extBooksId: ext }).where(eq(journalEntries.id, id));
  };

  it("is recomputed on the first run from the latest export entry, then frozen", async () => {
    expect(await syncStart()).toBe("2026-03-02");
    // The Dec 28-style export refresh lands after the token was saved.
    await exportEntry("2026-03-06", "late-export-1");
    await run();
    expect(await syncStart()).toBe("2026-03-07");
    await exportEntry("2026-03-08", "late-export-2");
    await run();
    expect(await syncStart()).toBe("2026-03-07");
  });

  it("a run that failed doesn't freeze it", async () => {
    mock.on("GET", "/accounts", answer(401));
    await run();
    await exportEntry("2026-03-06", "late-export-1");
    serveAccountsAgain();
    await run();
    expect(await syncStart()).toBe("2026-03-07");
  });

  function serveAccountsAgain() {
    mock.on("GET", "/accounts", {
      accounts: [{ id: CHECKING, name: "Mercury Checking", type: "mercury", status: "active", kind: "checking" }],
    });
  }
});

describe("the gate for synced batches", () => {
  it("a file import without balances still needs them", async () => {
    const checking = await s.sourceId("Mercury Checking");
    const { stageRows } = await import("../src/index.ts");
    const { batchId } = await stageRows(
      s.db,
      s.companyId,
      {
        sourceAccountId: checking,
        statementKind: "bank",
        format: "csv",
        extractor: "csv",
        rows: [
          {
            index: 0,
            date: "2026-03-03",
            description: "X",
            amountCents: -100n,
            runningBalanceCents: null,
            bankRef: null,
            page: null,
          },
        ],
        balances: { periodStart: null, periodEnd: null, beginningCents: null, endingCents: null, source: null },
      },
      "test",
    );
    const review = await getBatchReview(s.db, s.companyId, batchId);
    expect(review.tieOut.status).toBe("needsBalances");
    expect(review.blockers).toContain("NEEDS_BALANCES");
  });
});

describe("sync status", () => {
  it("before any run: every reported account, no run, nothing scheduled", async () => {
    const { getSyncStatus } = await import("../src/index.ts");
    const status = await getSyncStatus(s.db, s.companyId);
    expect(status).toMatchObject({
      lastRun: null,
      lastOkAt: null,
      nextRunAfter: null,
      pendingReviewBatches: 0,
      reviewBatches: [],
      lastInvoiceSync: null,
    });
    expect(status.accounts.map((a) => [a.mercuryAccountId, a.status])).toEqual([
      [CHECKING, "synced"],
      [CARD, "synced"],
    ]);
  });

  it("after a run: the run, its counts, the next run 20 h later (when the scheduler finds it due), and a paused account at once", async () => {
    const { getSyncStatus, syncCandidates } = await import("../src/index.ts");
    s.world.txns.push(...threeChecking());
    await run();
    await s.setSign(CARD, null);
    const status = await getSyncStatus(s.db, s.companyId);
    expect(status.lastRun).toMatchObject({ ok: true, message: null });
    // Each run has its id, so the header can tell a run it didn't see start from the last one (review I1).
    expect(status.lastRun?.id).toEqual(expect.any(String));
    expect(status.nextRunAfter?.getTime()).toBe((status.lastOkAt?.getTime() ?? 0) + 20 * 3_600_000);
    expect(status.accounts.find((a) => a.mercuryAccountId === CHECKING)).toMatchObject({ posted: 3, status: "synced" });
    expect(status.accounts.find((a) => a.mercuryAccountId === CARD)?.status).toBe("paused");
    expect(await syncCandidates(s.db)).toEqual([{ companyId: s.companyId, lastOkAt: status.lastOkAt }]);
  });

  describe("batches waiting for review", () => {
    /** Mapped with no sign evidence, so the account's synced rows stay staged (ruling C2-4). */
    const defaultSign = (id: string) =>
      s.db
        .update(mercuryAccounts)
        .set({ cardSign: "asIs", cardSignEvidence: [] })
        .where(and(eq(mercuryAccounts.companyId, s.companyId), eq(mercuryAccounts.mercuryAccountId, id)));
    const stagedBatches = () =>
      s.db
        .select({ id: importBatches.id, sourceAccountId: importBatches.sourceAccountId })
        .from(importBatches)
        .where(and(eq(importBatches.companyId, s.companyId), eq(importBatches.status, "staged")));

    it("sync status lists each staged Mercury batch with its account and waiting row count", async () => {
      const { getSyncStatus } = await import("../src/index.ts");
      await defaultSign(CHECKING);
      await defaultSign(CARD);
      s.world.txns.push(...threeChecking(), sent("c-1", CARD, "2026-03-04", -9));
      await run();
      const status = await getSyncStatus(s.db, s.companyId);
      const staged = await stagedBatches();
      expect(staged).toHaveLength(2);
      expect(status.reviewBatches.map((b) => [b.accountName, b.rows])).toEqual([
        ["Mercury Checking", 3],
        ["Mercury Credit", 1],
      ]);
      for (const b of status.reviewBatches) {
        expect(staged).toContainEqual({ id: b.batchId, sourceAccountId: b.sourceAccountId });
      }
      expect(status.pendingReviewBatches).toBe(status.reviewBatches.length);
    });

    it("held, duplicate and skipped rows are not counted", async () => {
      const { getSyncStatus } = await import("../src/index.ts");
      await defaultSign(CHECKING);
      s.world.txns.push(
        ...threeChecking(),
        sent("m-4", CHECKING, "2026-03-06", -1),
        sent("m-5", CHECKING, "2026-03-06", -2),
        sent("m-6", CHECKING, "2026-03-07", -3),
      );
      await run();
      await s.db.execute(sql`update import_rows set status = 'held' where bank_ref = 'm-1'`);
      await s.db.execute(sql`update import_rows set status = 'duplicate' where bank_ref = 'm-2'`);
      await s.db.execute(sql`update import_rows set decision = 'skip' where bank_ref = 'm-3'`);
      await s.db.execute(sql`update import_rows set excluded = true where bank_ref = 'm-4'`);
      const status = await getSyncStatus(s.db, s.companyId);
      expect(status.reviewBatches.map((b) => b.rows)).toEqual([2]);
    });

    it("no staged batches gives an empty list", async () => {
      const { getSyncStatus } = await import("../src/index.ts");
      s.world.txns.push(...threeChecking());
      await run();
      const status = await getSyncStatus(s.db, s.companyId);
      expect(status.reviewBatches).toEqual([]);
      expect(status.pendingReviewBatches).toBe(0);
    });
  });

  it("a failed run is reported in words", async () => {
    const { getSyncStatus } = await import("../src/index.ts");
    mock.on("GET", "/accounts", answer(401));
    await run();
    const status = await getSyncStatus(s.db, s.companyId);
    expect(status.lastRun).toMatchObject({ ok: false, message: UNAUTHORIZED_MESSAGE });
    expect(status.lastOkAt).toBeNull();
  });
});

describe("one Sync, AI step last (Wave 1 spec §5.1)", () => {
  /** The fake provider turned on as the default, answering category suggestions with `answer`. */
  async function aiAnswering(answer: (req: AiRequest<unknown>) => unknown): Promise<AiRegistry> {
    await updateAiSettings(s.db, { enabled: ["fake"], defaultProvider: "fake" }, "test");
    return createAiRegistry([createFakeAiProvider({ answers: answer })]);
  }
  /** A provider whose every run is `run` (a failure, or a throw), turned on as the default. */
  async function aiRunning(run: AiProvider["run"]): Promise<AiRegistry> {
    await updateAiSettings(s.db, { enabled: ["fake"], defaultProvider: "fake" }, "test");
    return createAiRegistry([{ ...createFakeAiProvider({ answers: () => undefined }), run }]);
  }
  const noSuggestions = (req: AiRequest<unknown>) =>
    req.task === "categorySuggestion" ? { suggestions: [] } : undefined;
  const syncWith = (registry: AiRegistry | null) =>
    syncMercury(s.db, { client: s.client(), store: store(), registry }, s.companyId, { today: TODAY });
  const lastRunCounts = async () => {
    const [last] = await s.db
      .select()
      .from(mercurySyncRuns)
      .where(eq(mercurySyncRuns.companyId, s.companyId))
      .orderBy(sql`${mercurySyncRuns.startedAt} desc`)
      .limit(1);
    return last?.counts as Record<string, unknown>;
  };

  it("one sync loads statements, seeds, posts, marks matching months, matches invoices, then categorizes", async () => {
    s.world.txns.push(...threeChecking());
    const registry = await aiAnswering(noSuggestions);
    const r = await syncWith(registry);
    expect(r.ok).toBe(true);
    expect(r.categorize).toMatchObject({ status: "done" });
    expect(await lastRunCounts()).toMatchObject({
      statements: expect.any(Number),
      seeded: 0,
      autoMarked: expect.any(Number),
      invoicesMatched: 0,
      categorize: { status: "done" },
    });
    const [audit] = await s.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "mercury.categorize")));
    expect(audit?.after).toMatchObject({ status: "done" });
  });

  it("with no registry the categorize step is skipped and every other step runs", async () => {
    s.world.txns.push(...threeChecking());
    const r = await syncWith(null);
    expect(r).toMatchObject({ ok: true, categorize: { status: "aiOff" } });
    expect(account(r, CHECKING).posted).toBe(3);
    expect(await lastRunCounts()).toMatchObject({
      autoMarked: expect.any(Number),
      categorize: { status: "aiOff" },
    });
  });

  it("an AI timeout never fails the sync", async () => {
    s.world.txns.push(...threeChecking());
    const r = await syncWith(await aiRunning(async () => aiFailure("TIMEOUT")));
    expect(r).toMatchObject({ ok: true, errorCode: null, categorize: { status: "aiFailed", code: "TIMEOUT" } });
    expect(await lastRunCounts()).toMatchObject({ categorize: { status: "aiFailed", code: "TIMEOUT" } });
    const [runRow] = await s.db.select().from(mercurySyncRuns).where(eq(mercurySyncRuns.companyId, s.companyId));
    expect(runRow?.ok).toBe(true);
  });

  it("a statements failure is recorded and the transactions still post", async () => {
    s.world.txns.push(...threeChecking());
    // Only the first statements request (the new-statements step) fails; the sign gate's own read is served.
    let failed = false;
    mock.on("GET", "/account/:account/statements", () => {
      if (failed) return { body: { statements: [] } };
      failed = true;
      return { status: 500, body: { errors: { message: "boom" } } };
    });
    const r = await syncWith(null);
    expect(r.ok).toBe(true);
    expect(account(r, CHECKING).posted).toBe(3);
    const counts = await lastRunCounts();
    expect(counts).toMatchObject({ statementsError: "SERVER" });
    expect(counts).not.toHaveProperty("statements");
  });

  it("a provider that throws is an AI failure (PROVIDER_ERROR), never a failed sync", async () => {
    s.world.txns.push(...threeChecking());
    const r = await syncWith(
      await aiRunning(async () => {
        throw new Error("unexpected");
      }),
    );
    expect(r).toMatchObject({ ok: true, categorize: { status: "aiFailed", code: "PROVIDER_ERROR" } });
    expect(await lastRunCounts()).toMatchObject({ categorize: { status: "aiFailed", code: "PROVIDER_ERROR" } });
  });

  const runRowOk = async () => {
    const [runRow] = await s.db.select().from(mercurySyncRuns).where(eq(mercurySyncRuns.companyId, s.companyId));
    return runRow?.ok;
  };

  it("a throw in the categorize step itself is caught: the fallback outcome and its cause are kept, the sync stays ok", async () => {
    s.world.txns.push(...threeChecking());
    const real = await aiAnswering(noSuggestions);
    // Outside any provider's run: choosing the provider throws (a token-shaped text in it must not be stored).
    const broken: AiRegistry = {
      ...real,
      get: () => {
        throw new Error("registry broke secret-token:ABC123");
      },
    };
    const r = await syncWith(broken);
    const fallback = { status: "aiFailed", code: "PROVIDER_ERROR", sameAsLast: 0, left: 0 };
    expect(r).toMatchObject({ ok: true, errorCode: null });
    expect(r.categorize).toEqual(fallback);
    expect(await runRowOk()).toBe(true);
    const counts = await lastRunCounts();
    expect(counts.categorize).toEqual(fallback);
    expect(counts.categorizeDiagnostic).toBe("Error: registry broke secret-token:[redacted]");
  });

  it("a throw after categorizing keeps the real outcome and records the cause", async () => {
    s.world.txns.push(...threeChecking());
    detectors.broken = true;
    const r = await syncWith(null);
    expect(r).toMatchObject({ ok: true, categorize: { status: "aiOff", sameAsLast: 0 } });
    // The real count of rows still waiting (the three synced ones at least), not the fallback's zero.
    expect(r.categorize?.left).toBeGreaterThanOrEqual(3);
    expect(await runRowOk()).toBe(true);
    const counts = await lastRunCounts();
    expect(counts.categorize).toEqual(r.categorize);
    expect(counts.categorizeDiagnostic).toBe("Error: detectors broke");
  });

  it("a failed run skips the categorize step", async () => {
    mock.on("GET", "/accounts", answer(401));
    let asked = 0;
    const registry = await aiAnswering((req) => {
      asked += 1;
      return noSuggestions(req);
    });
    const r = await syncWith(registry);
    expect(r).toMatchObject({ ok: false, categorize: null });
    expect(asked).toBe(0);
    expect(await lastRunCounts()).not.toHaveProperty("categorize");
  });

  it("a second sync during categorize is refused", async () => {
    s.world.txns.push(...threeChecking());
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const registry = await aiAnswering(async (req) => {
      await gate;
      return noSuggestions(req);
    });
    const seen: (string | null)[] = [];
    const onStep = () => {
      seen.push(syncPhase(s.db, s.companyId));
    };
    const a = syncMercury(s.db, { client: s.client(), store: store(), registry, onStep }, s.companyId, {
      today: TODAY,
    });
    try {
      await vi.waitFor(() => expect(syncPhase(s.db, s.companyId)).toBe("categorize"), { timeout: 10_000 });
      await expect(syncWith(registry)).rejects.toMatchObject({ code: "SYNC_RUNNING" });
    } finally {
      release();
    }
    expect(await a).toMatchObject({ ok: true, categorize: { status: "done" } });
    expect(seen).toEqual(["sync", "sync", "sync"]);
    expect(syncPhase(s.db, s.companyId)).toBeNull();
  });
});

describe("step 1, accounts and signs: what Refresh accounts and Check again did (Wave 1 spec §5.1)", () => {
  /** As a freshly listed Mercury account: nobody has mapped it, and its sign was never checked. */
  async function unmap(mercuryAccountId: string) {
    await s.db
      .update(mercuryAccounts)
      .set({ mapping: null, sourceAccountId: null, cardSign: null, cardSignEvidence: null })
      .where(and(eq(mercuryAccounts.companyId, s.companyId), eq(mercuryAccounts.mercuryAccountId, mercuryAccountId)));
  }
  const rowOf = async (mercuryAccountId: string) => {
    const [row] = await s.db
      .select()
      .from(mercuryAccounts)
      .where(and(eq(mercuryAccounts.companyId, s.companyId), eq(mercuryAccounts.mercuryAccountId, mercuryAccountId)));
    return row;
  };

  it("an unmapped account whose transactions are already in the books is mapped by a sync, and syncs", async () => {
    await unmap(CHECKING);
    const rows = await Promise.all(["E2", "E5", "E7", "E8", "E9"].map((e) => exportRow(s.db, s.companyId, e)));
    const checking = rows.filter((r) => r.account === "Mercury Checking");
    expect(checking.length).toBeGreaterThanOrEqual(3);
    // Mercury lists the export's checking rows again (whatever their dates): the overlap names the books' account.
    s.world.ignoreDates = true;
    s.world.txns.push(...checking.map((r) => sent(r.id, CHECKING, r.date, Number(r.cents) / 100)));
    const r = await run();
    expect(r.ok).toBe(true);
    expect(await rowOf(CHECKING)).toMatchObject({
      mapping: "auto",
      sourceAccountId: await s.sourceId("Mercury Checking"),
      cardSign: "asIs",
    });
    expect(account(r, CHECKING)).toMatchObject({ status: "synced", posted: 0 });
    const mapped = await s.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "mercury.map_account")));
    expect(mapped.at(-1)).toMatchObject({ actor: "system", entityId: CHECKING });
  });

  it("an account the owner chose Don't sync for is never looked at to map", async () => {
    await s.db
      .update(mercuryAccounts)
      .set({ mapping: "user", sourceAccountId: null })
      .where(and(eq(mercuryAccounts.companyId, s.companyId), eq(mercuryAccounts.mercuryAccountId, CARD)));
    const r = await run();
    expect(r.ok).toBe(true);
    expect(await rowOf(CARD)).toMatchObject({ mapping: "user", sourceAccountId: null });
    const proposed = await s.db.$count(
      auditLog,
      and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "mercury.propose_mapping")),
    );
    expect(proposed).toBe(0);
  });

  it("a paused card whose evidence now agrees is unpaused by a sync", async () => {
    await s.setSign(CARD, null);
    // A closed statement that now ties out as Mercury states it: start + its lines = end.
    s.world.statements[CARD] = [
      {
        startDate: "2026-02-01",
        endDate: "2026-02-28",
        startingBalance: -100,
        endingBalance: -130,
        transactions: [{ id: "c-stmt-1", amount: -30 }],
      },
    ];
    s.world.txns.push(sent("c-new", CARD, "2026-03-04", 45));
    const r = await run();
    expect(r.ok).toBe(true);
    expect((await rowOf(CARD))?.cardSign).toBe("asIs");
    expect(account(r, CARD)).toMatchObject({ status: "synced", posted: 1 });
  });

  /** What the run kept about accounts Mercury wouldn't answer for in step 1. */
  const unanswered = async () => {
    const [last] = await s.db
      .select({ counts: mercurySyncRuns.counts })
      .from(mercurySyncRuns)
      .where(eq(mercurySyncRuns.companyId, s.companyId))
      .orderBy(sql`${mercurySyncRuns.startedAt} desc`)
      .limit(1);
    return (last?.counts as { unanswered?: unknown } | undefined)?.unanswered;
  };

  it("a paused card whose statements answer 404 stays paused, and the rest of the sync succeeds", async () => {
    await s.setSign(CARD, null);
    mock.on("GET", `/credit/${CARD}/statements`, answer(404, { errors: { message: "Not found" } }));
    s.world.txns.push(sent("ck-1", CHECKING, "2026-03-04", -12));
    const r = await run();
    expect(r.ok).toBe(true);
    expect(account(r, CARD)).toMatchObject({ status: "paused", posted: 0 });
    expect(account(r, CHECKING)).toMatchObject({ status: "synced", posted: 1 });
    expect((await rowOf(CARD))?.cardSign).toBeNull();
    expect(await unanswered()).toEqual([{ mercuryAccountId: CARD, step: "sign", code: "NOT_FOUND" }]);
  });

  it("an unmapped account Mercury refuses to list transactions for stays unmapped, and the rest syncs", async () => {
    s.world.depository = [
      { id: CHECKING, name: "Mercury Checking", kind: "checking" },
      { id: "mx-gone", name: "Gone Savings", kind: "savings" },
    ];
    s.world.refuse = { "mx-gone": 400 };
    s.world.txns.push(sent("ck-1", CHECKING, "2026-03-04", -12));
    const r = await run();
    expect(r.ok).toBe(true);
    expect(account(r, "mx-gone")).toMatchObject({ status: "needsMapping" });
    expect(account(r, CHECKING)).toMatchObject({ status: "synced", posted: 1 });
    expect((await rowOf("mx-gone"))?.mapping).toBeNull();
    expect(await unanswered()).toEqual([{ mercuryAccountId: "mx-gone", step: "mapping", code: "BAD_REQUEST" }]);
  });

  it("a paused account whose books account is archived is not checked again", async () => {
    await s.setSign(CARD, null);
    await updateSourceAccount(s.db, s.companyId, await s.sourceId("Mercury Credit"), { archived: true }, "test");
    const before = mock.requests.length;
    const r = await run();
    expect(r.ok).toBe(true);
    const asked = mock.requests.slice(before).filter((q) => q.path.startsWith(`/credit/${CARD}`));
    expect(asked).toEqual([]);
    const detected = await s.db.$count(
      auditLog,
      and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "mercury.detect_sign"), eq(auditLog.entityId, CARD)),
    );
    expect(detected).toBe(0);
  });
});

describe("Mercury refusing one account: named, and asked again (N2, N3)", () => {
  const byAccount = (id: string) =>
    and(eq(mercuryAccounts.companyId, s.companyId), eq(mercuryAccounts.mercuryAccountId, id));
  const lastCounts = async () => {
    const [last] = await s.db
      .select({ counts: mercurySyncRuns.counts })
      .from(mercurySyncRuns)
      .where(eq(mercurySyncRuns.companyId, s.companyId))
      .orderBy(sql`${mercurySyncRuns.startedAt} desc`)
      .limit(1);
    return last?.counts as Record<string, unknown> | undefined;
  };
  const historyMarks = (id: string) =>
    s.db.$count(
      auditLog,
      and(
        eq(auditLog.companyId, s.companyId),
        eq(auditLog.action, "mercury.statements_history"),
        eq(auditLog.entityId, id),
      ),
    );
  const syncProblems = async () =>
    (await needsYou(s.db, s.companyId, TODAY)).items.flatMap((i) => (i.kind === "syncProblem" ? [i] : []));

  it("a card whose statements Mercury refuses (400) is named beside step 1's; the others load, and it is read again (N3)", async () => {
    s.world.depository = [
      { id: CHECKING, name: "Mercury Checking", kind: "checking" },
      { id: "mx-gone", name: "Gone Savings", kind: "savings" },
    ];
    s.world.refuse = { "mx-gone": 400 };
    s.world.statements[CHECKING] = [{ startDate: "2026-01-01", endDate: "2026-01-31", endingBalance: 10 }];
    mock.on("GET", `/credit/${CARD}/statements`, answer(400, { errors: { message: "Invalid" } }));
    expect((await run()).ok).toBe(true);
    const counts = await lastCounts();
    expect(counts?.unanswered).toEqual([
      { mercuryAccountId: "mx-gone", step: "mapping", code: "BAD_REQUEST" },
      { mercuryAccountId: CARD, step: "statements", code: "BAD_REQUEST" },
    ]);
    expect(counts).not.toHaveProperty("statementsError");
    const checking = await s.db.$count(
      mercuryStatements,
      and(eq(mercuryStatements.companyId, s.companyId), eq(mercuryStatements.mercuryAccountId, CHECKING)),
    );
    expect(checking).toBe(1);
    expect(await historyMarks(CARD)).toBe(0);
    expect(await syncProblems()).toContainEqual(
      expect.objectContaining({ code: "STATEMENTS_UNANSWERED", fix: "tryAgain", mercuryAccountId: CARD }),
    );

    // Mercury answers next time: the card's whole history is loaded, and the item goes.
    mock.on("GET", `/credit/${CARD}/statements`, answer(200, { statements: [] }));
    expect((await run()).ok).toBe(true);
    expect(await historyMarks(CARD)).toBe(1);
    expect((await syncProblems()).map((p) => p.code)).not.toContain("STATEMENTS_UNANSWERED");
  });

  it("an account whose first sign check Mercury refuses shows in Needs you, and an answered sync settles it (N2)", async () => {
    await s.db.update(mercuryAccounts).set({ cardSign: null, cardSignEvidence: null }).where(byAccount(CARD));
    s.world.refuse = { [CARD]: 404 };
    const r = await run();
    expect(r.ok).toBe(true);
    expect(account(r, CARD)).toMatchObject({ status: "paused", posted: 0 });
    const [refused] = (await syncProblems()).filter((p) => p.mercuryAccountId === CARD);
    expect(refused).toMatchObject({ code: "SIGN_UNANSWERED", fix: "retryOrSkip" });
    expect(refused?.message).toContain("Mercury wouldn't send Mercury credit card's transactions");

    // Mercury answers, and a closed statement ties out as Mercury states it.
    s.world.refuse = {};
    s.world.statements[CARD] = [
      {
        startDate: "2026-02-01",
        endDate: "2026-02-28",
        startingBalance: -100,
        endingBalance: -130,
        transactions: [{ id: "c-stmt-1", amount: -30 }],
      },
    ];
    expect((await run()).ok).toBe(true);
    const [row] = await s.db.select().from(mercuryAccounts).where(byAccount(CARD));
    expect(row?.cardSign).toBe("asIs");
    expect((await syncProblems()).filter((p) => p.mercuryAccountId === CARD)).toEqual([]);
  });
});
