import {
  type AiRegistry,
  type AiRequest,
  type BooksDb,
  confirmMapping,
  createAiRegistry,
  createFakeAiProvider,
  createFileStore,
  createMemorySecretStore,
  createMercuryClient,
  listSourceAccounts,
  type MercuryClient,
  refreshMercuryAccounts,
  saveMercuryToken,
  schema,
  setCloseDate,
  updateAiSettings,
} from "@maslow/books-core";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CARD,
  CHECKING,
  type MercuryWorld,
  sent,
  serveWorld,
  TOKEN,
} from "../../../../packages/books-core/test/support/mercury-sync-fixture.ts";
import { type MercuryMock, startMercuryMock } from "../../../../packages/books-core/test/support/mock-server.ts";
import { type MercuryScheduler, schedulerEnabled, startMercuryScheduler } from "../mercury-scheduler.ts";
import { mercuryRoutes } from "../routes/mercury.ts";
import { call, callAs, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

const HOUR = 3_600_000;
const { mercuryAccounts, mercurySyncRuns } = schema;

/** Timers the test fires by hand: nothing runs on its own. */
class FakeTimers {
  pending = new Map<number, { fn: () => void; ms: number }>();
  private next = 1;
  set = (fn: () => void, ms: number): unknown => {
    const id = this.next++;
    this.pending.set(id, { fn, ms });
    return id;
  };
  clear = (handle: unknown): void => {
    this.pending.delete(handle as number);
  };
  /** Fires every timer set so far (timers they set wait for the next call). */
  fire(): void {
    const due = [...this.pending.entries()];
    for (const [id, t] of due) {
      this.pending.delete(id);
      t.fn();
    }
  }
}

let mock: MercuryMock;
let h: Harness;
let world: MercuryWorld;
const secrets = createMemorySecretStore();
let scheduler: MercuryScheduler | null = null;

beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.reset();
  world = { txns: [], statements: {}, ignoreAccountFilter: false, ignoreDates: false };
  serveWorld(mock, world);
  h = await startHarness({ secrets, mercury: { baseUrl: mock.baseUrl } });
  await connect(h.db, h.workingId);
});
afterEach(async () => {
  scheduler?.stop();
  await scheduler?.idle();
  scheduler = null;
  await h.close();
});

const client = (fetchImpl?: typeof fetch): MercuryClient =>
  createMercuryClient({ baseUrl: mock.baseUrl, token: TOKEN, maxRetries: 0, fetch: fetchImpl });

/** The working books connected, both accounts mapped with confirmed signs (as Task 10 leaves them). */
async function connect(db: BooksDb, companyId: string) {
  await saveMercuryToken(db, secrets, companyId, TOKEN, "test");
  await refreshMercuryAccounts(db, client(), companyId);
  const accounts = await listSourceAccounts(db, companyId);
  const id = (name: string) => accounts.find((a) => a.name === name)?.id ?? "";
  await confirmMapping(db, companyId, CHECKING, { sourceAccountId: id("Mercury Checking") }, "test");
  await confirmMapping(db, companyId, CARD, { sourceAccountId: id("Mercury Credit") }, "test");
  const evidence = [{ method: "overlap", matches: 4, agreeing: 4, detail: "test" }];
  await db
    .update(mercuryAccounts)
    .set({ cardSign: "asIs", cardSignEvidence: evidence })
    .where(eq(mercuryAccounts.companyId, companyId));
}

const runs = (companyId: string) => h.db.$count(mercurySyncRuns, and(eq(mercurySyncRuns.companyId, companyId)));

function start(clock: { now: Date }, timers: FakeTimers, fetchImpl?: typeof fetch, registry: AiRegistry | null = null) {
  scheduler = startMercuryScheduler({
    db: h.db,
    secrets,
    clientFactory: async () => client(fetchImpl),
    store: createFileStore("/nonexistent-books-files", h.db),
    registry,
    now: () => clock.now,
    setTimer: timers.set,
    clearTimer: timers.clear,
    random: () => 0.5,
    log: () => {},
  });
  return scheduler;
}

describe("startMercuryScheduler", () => {
  it("runs each connected working business once at start (never the mirror)", async () => {
    world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    const timers = new FakeTimers();
    const s = start({ now: new Date("2026-03-10T09:00:00Z") }, timers);
    expect(await runs(h.workingId)).toBe(0);
    timers.fire();
    await s.idle();
    expect(await runs(h.workingId)).toBe(1);
    expect(await runs(h.mirrorId)).toBe(0);
  });

  it("at start it runs only the businesses that are due: never synced yes, 19 h no, 21 h yes", async () => {
    const t0 = new Date("2026-03-10T09:00:00Z");
    const startUpRun = async (clock: { now: Date }) => {
      const timers = new FakeTimers();
      const s = start(clock, timers);
      timers.fire();
      await s.idle();
      s.stop();
      return runs(h.workingId);
    };
    expect(await startUpRun({ now: t0 })).toBe(1);
    expect(await startUpRun({ now: new Date(t0.getTime() + 19 * HOUR) })).toBe(1);
    expect(await startUpRun({ now: new Date(t0.getTime() + 21 * HOUR) })).toBe(2);
  });

  it("the hourly check runs a business 20 h after its last good sync: 19 h no, 21 h yes", async () => {
    const clock = { now: new Date("2026-03-10T09:00:00Z") };
    const timers = new FakeTimers();
    const s = start(clock, timers);
    timers.fire();
    await s.idle();
    expect(await runs(h.workingId)).toBe(1);
    const [tick] = [...timers.pending.values()];
    expect(tick?.ms).toBe(HOUR);
    clock.now = new Date(clock.now.getTime() + 19 * HOUR);
    timers.fire();
    await s.idle();
    expect(await runs(h.workingId)).toBe(1);
    clock.now = new Date(clock.now.getTime() + 2 * HOUR);
    timers.fire();
    await s.idle();
    expect(await runs(h.workingId)).toBe(2);
  });

  it("an overlapping Sync now is refused with SYNC_RUNNING", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow: typeof fetch = async (input, init) => {
      await gate;
      return fetch(input, init);
    };
    const s = start({ now: new Date("2026-03-10T09:00:00Z") }, new FakeTimers(), slow);
    const first = s.runNow(h.workingId);
    await expect(s.runNow(h.workingId)).rejects.toMatchObject({ code: "SYNC_RUNNING" });
    release();
    expect((await first).ok).toBe(true);
  });

  it("scheduled runs get the shared AI registry", async () => {
    world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await updateAiSettings(h.db, { enabled: ["fake"], defaultProvider: "fake" }, "test");
    let asked = 0;
    const answers = (req: AiRequest<unknown>) => {
      if (req.task !== "categorySuggestion") return undefined;
      asked += 1;
      return { suggestions: [] };
    };
    const registry = createAiRegistry([createFakeAiProvider({ answers })]);
    const timers = new FakeTimers();
    const s = start({ now: new Date("2026-03-10T09:00:00Z") }, timers, undefined, registry);
    timers.fire();
    await s.idle();
    expect(asked).toBe(1);
  });

  it("stop() clears its timers; nothing runs afterwards", async () => {
    const timers = new FakeTimers();
    const s = start({ now: new Date("2026-03-10T09:00:00Z") }, timers);
    s.stop();
    expect(timers.pending.size).toBe(0);
    await s.idle();
    expect(await runs(h.workingId)).toBe(0);
  });

  it("is on by default, off with BOOKS_MERCURY_SCHEDULER=off, never under Vitest", () => {
    expect(schedulerEnabled({})).toBe(true);
    expect(schedulerEnabled({ BOOKS_MERCURY_SCHEDULER: "off" })).toBe(false);
    expect(schedulerEnabled({ VITEST: "true" })).toBe(false);
  });
});

describe("sync routes", () => {
  const w = (path: string) => `/api/companies/${h.workingId}${path}`;

  it("POST /mercury/sync runs a sync and answers with its result; the status says what happened", async () => {
    world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    const r = await call<{ ok: boolean; accounts: { mercuryAccountId: string; posted: number }[] }>(
      h,
      "POST",
      w("/mercury/sync"),
    );
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.accounts.find((a) => a.mercuryAccountId === CHECKING)?.posted).toBe(1);
    const status = await call<{ lastRun: { ok: boolean }; lastOkAt: string; nextRunAfter: string }>(
      h,
      "GET",
      w("/mercury/sync/status"),
    );
    expect(status.status).toBe(200);
    expect(status.body.lastRun.ok).toBe(true);
    expect(Date.parse(status.body.nextRunAfter) - Date.parse(status.body.lastOkAt)).toBe(20 * HOUR);
  });

  it("GET /mercury/sync/status lists the batches waiting for review, with their account and row count", async () => {
    await h.db.update(mercuryAccounts).set({ cardSignEvidence: [] }).where(eq(mercuryAccounts.companyId, h.workingId));
    world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12), sent("m-2", CHECKING, "2026-03-04", -5));
    await call(h, "POST", w("/mercury/sync"));
    const status = await call<{
      pendingReviewBatches: number;
      reviewBatches: { batchId: string; sourceAccountId: string; accountName: string; rows: number }[];
    }>(h, "GET", w("/mercury/sync/status"));
    expect(status.status).toBe(200);
    expect(status.body.pendingReviewBatches).toBe(1);
    expect(status.body.reviewBatches).toEqual([
      { batchId: expect.any(String), sourceAccountId: expect.any(String), accountName: "Mercury Checking", rows: 2 },
    ]);
  });

  it("two Sync now at once: one answers 409 SYNC_RUNNING", async () => {
    const [a, b] = await Promise.all([call(h, "POST", w("/mercury/sync")), call(h, "POST", w("/mercury/sync"))]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const refused = [a, b].find((x) => x.status === 409) as { body: ErrorBody };
    expect(refused.body.error.code).toBe("SYNC_RUNNING");
  });

  it("the mirror can't sync", async () => {
    const r = await call<ErrorBody>(h, "POST", `/api/companies/${h.mirrorId}/mercury/sync`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
  });

  it("POST /mercury/changes/:mercuryId/apply applies Mercury's change", async () => {
    world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await call(h, "POST", w("/mercury/sync"));
    world.txns = [sent("m-1", CHECKING, "2026-03-03", -15)];
    await call(h, "POST", w("/mercury/sync"));
    const r = await call<{ applied: boolean }>(h, "POST", w("/mercury/changes/m-1/apply"));
    expect(r).toEqual({ status: 200, body: { applied: true } });
    const again = await call<ErrorBody>(h, "POST", w("/mercury/changes/m-1/apply"));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("NO_MERCURY_CHANGE");
  });

  it("a change that would post into a later month is 403 for a bookkeeper, and an accountant may apply it", async () => {
    world.txns.push(sent("m-1", CHECKING, "2026-03-03", -12));
    await call(h, "POST", w("/mercury/sync"));
    world.txns = [{ ...sent("m-1", CHECKING, "2026-03-03", -12), status: "reversed" }];
    await call(h, "POST", w("/mercury/sync"));
    await setCloseDate(h.db, h.workingId, "2026-03-04", "test");
    const sync = { runNow: () => Promise.reject(new Error("not used")), idle: async () => {} };
    const routes = mercuryRoutes(h.db, { secrets, baseUrl: mock.baseUrl, sync });
    const path = w("/mercury/changes/m-1/apply");
    const refused = await callAs<ErrorBody>("bookkeeper", routes, "POST", path);
    expect([refused.status, refused.body.error.code]).toEqual([403, "PRIOR_PERIOD_NOT_ALLOWED"]);
    expect(await callAs("accountant", routes, "POST", path)).toEqual({ status: 200, body: { applied: true } });
  });
});
