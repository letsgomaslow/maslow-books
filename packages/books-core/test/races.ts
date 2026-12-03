// Two writers at once, on a real Postgres: PGlite has one session, so there nothing ever waits.
import { setTimeout as sleep } from "node:timers/promises";
import { sql } from "drizzle-orm";
import type { BooksDb } from "../src/db/client.ts";
import type { Tx } from "../src/ledger/audit.ts";

const GIVE_UP_MS = 10_000;

/** Whether `done` turned true (false) or a session of this database waits on a lock (true), whichever comes first. */
async function waitsOnLock(db: BooksDb, done: () => boolean): Promise<boolean> {
  const giveUpAt = Date.now() + GIVE_UP_MS;
  while (!done()) {
    const { rows } = await db.execute(
      sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (rows.length > 0) return true;
    if (Date.now() > giveUpAt) throw new Error("The second writer neither finished nor waited on a lock");
    await sleep(10);
  }
  return false;
}

/**
 * Runs `first` in an open transaction, and `second` (on its own connection) before that commits. `startSecond` starts
 * `second` and returns once it waits on a lock or has settled; if `first` doesn't call it, it runs after `first` and
 * before the commit. `waited`: whether `second` was seen waiting. Both are always awaited, as Postgres may pick either
 * as a deadlock's victim. `db` needs at least 3 connections (`newTestDb({ max: 4 })`), because the poll can't run on
 * `first`'s: a transaction keeps one snapshot of `pg_stat_activity`.
 */
export async function race<A, B>(
  db: BooksDb,
  first: (tx: Tx, startSecond: () => Promise<void>) => Promise<A>,
  second: () => Promise<B>,
): Promise<{ first: PromiseSettledResult<A>; second: PromiseSettledResult<B>; waited: boolean }> {
  let waited = false;
  let running: Promise<PromiseSettledResult<B>[]> | undefined;
  const startSecond = async (): Promise<void> => {
    if (running) return;
    let settled = false;
    running = Promise.allSettled([second()]).finally(() => {
      settled = true;
    });
    waited = await waitsOnLock(db, () => settled);
  };
  const [firstResult] = await Promise.allSettled([
    db.transaction(async (tx) => {
      const result = await first(tx, startSecond);
      await startSecond();
      return result;
    }),
  ]);
  const [secondResult] = (await running) ?? [];
  // `first` failed before `second` started: nothing raced.
  if (!secondResult) throw firstResult.status === "rejected" ? firstResult.reason : new Error("Nothing raced");
  return { first: firstResult, second: secondResult, waited };
}
