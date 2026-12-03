// The daily Mercury sync (on by default while the app is open): at start, and at each hourly check, it runs any
// connected working business that has never synced OK or whose last good sync is 20 hours old (a Mac that slept
// catches up the same day). The header's Sync shares the same runner; books-core allows one run per business at a time
// (`SYNC_RUNNING`).
import {
  type AiRegistry,
  assertMercuryCompany,
  type BooksDb,
  type FileStore,
  localToday,
  type MercuryClient,
  MercuryError,
  type SecretStore,
  SYNC_DUE_MS,
  type SyncResult,
  syncCandidates,
  syncMercury,
} from "@maslow/books-core";

const HOUR_MS = 3_600_000;
const JITTER_MS = 5 * 60_000;

export interface MercurySchedulerDeps {
  db: BooksDb;
  secrets: SecretStore;
  /** A client carrying the business's token (`mercuryClientFor`); throws `NOT_CONNECTED` without one. */
  clientFactory: (companyId: string) => Promise<MercuryClient>;
  store: FileStore;
  /** The server's one AI registry, so scheduled runs categorize too (spec §5.1 step 9); null offers none. */
  registry: AiRegistry | null;
  now: () => Date;
  /** Injected in tests (a fake clock); default `setTimeout`, unref'd so it never keeps the process alive. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** 0–1, for the ±5 minute jitter; default `Math.random`. */
  random?: () => number;
  /** One line per failed scheduled run (a code, never Mercury's text or the token); default `console.warn`. */
  log?: (line: string) => void;
}

/** Runs a sync on demand (the header's Sync); `idle` waits for every run in flight (before the database closes). */
export interface MercurySyncRunner {
  runNow(companyId: string): Promise<SyncResult>;
  idle(): Promise<void>;
}

export interface MercuryScheduler extends MercurySyncRunner {
  /** Clears the timers; a run in flight finishes (await `idle`). */
  stop(): void;
}

/** The daily schedule runs unless `BOOKS_MERCURY_SCHEDULER=off`, and never under tests. */
export function schedulerEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.BOOKS_MERCURY_SCHEDULER !== "off" && !env.VITEST;
}

/** A sync runner with no timers: what the header's Sync uses when the schedule is off. */
export function createMercurySync(deps: MercurySchedulerDeps): MercurySyncRunner {
  const inFlight = new Set<Promise<unknown>>();
  const runNow = (companyId: string): Promise<SyncResult> => {
    const run = (async () => {
      // The mirror and a demo are refused before the token is even looked up.
      await assertMercuryCompany(deps.db, companyId);
      const client = await deps.clientFactory(companyId);
      const now = deps.now();
      const syncDeps = { client, store: deps.store, registry: deps.registry };
      return syncMercury(deps.db, syncDeps, companyId, { today: localToday(now), now });
    })();
    inFlight.add(run);
    void run.catch(() => {}).finally(() => inFlight.delete(run));
    return run;
  };
  const idle = async () => {
    while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
  };
  return { runNow, idle };
}

/** Timers whose callbacks are tracked until done (`idle`) and never fire after `stop`. */
function trackedTimers(deps: MercurySchedulerDeps) {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms).unref());
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const timers = new Set<unknown>();
  const work = new Set<Promise<void>>();
  const state = { stopped: false };
  const later = (fn: () => Promise<void>, ms: number) => {
    const handle = setTimer(() => {
      timers.delete(handle);
      if (state.stopped) return;
      const done = fn().finally(() => work.delete(done));
      work.add(done);
    }, ms);
    timers.add(handle);
  };
  const stop = () => {
    state.stopped = true;
    for (const h of timers) clearTimer(h);
    timers.clear();
  };
  const idle = async () => {
    while (work.size > 0) await Promise.allSettled([...work]);
  };
  return { later, stop, idle, state };
}

/** One scheduled run: a failure is logged by code only (never Mercury's text or the token). */
async function runLogged(runner: MercurySyncRunner, companyId: string, log: (line: string) => void): Promise<void> {
  try {
    const result = await runner.runNow(companyId);
    if (!result.ok) log(`books: the Mercury sync of ${companyId} stopped (${result.errorCode})`);
  } catch (e) {
    // A Sync the owner pressed, already running, is fine.
    if (e instanceof MercuryError && e.code === "SYNC_RUNNING") return;
    log(`books: the Mercury sync of ${companyId} failed (${e instanceof MercuryError ? e.code : "error"})`);
  }
}

/** Starts the schedule: a run per due, connected working business right away, then the hourly check. */
export function startMercuryScheduler(deps: MercurySchedulerDeps): MercuryScheduler {
  const runner = createMercurySync(deps);
  const random = deps.random ?? Math.random;
  const log = deps.log ?? ((line: string) => console.warn(line));
  const t = trackedTimers(deps);
  const hourly = () => HOUR_MS + Math.round((random() * 2 - 1) * JITTER_MS);
  const runDue = async () => {
    const now = deps.now().getTime();
    for (const c of await syncCandidates(deps.db)) {
      if (t.state.stopped) return;
      if (!c.lastOkAt || now - c.lastOkAt.getTime() >= SYNC_DUE_MS) await runLogged(runner, c.companyId, log);
    }
  };
  const tick = async () => {
    await runDue();
    if (!t.state.stopped) t.later(tick, hourly());
  };
  // The start-up run (the same due rule) first; the hourly check is armed once it is done.
  t.later(async () => {
    await runDue();
    if (!t.state.stopped) t.later(tick, hourly());
  }, 0);
  return {
    runNow: runner.runNow,
    async idle() {
      await t.idle();
      await runner.idle();
    },
    stop: t.stop,
  };
}
