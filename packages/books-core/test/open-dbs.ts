import { afterAll, afterEach, beforeEach } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";

/**
 * Closes every `newTestDb` database a test leaves open. In memory a leftover is gone when its worker exits; on a real
 * server it is a ~10 MB database that stays until the run ends, and ~110 of them fill a 1 GB Neon project (53100).
 *
 * A vitest setup file, so its hooks wrap the test file's own: its `beforeEach` runs first and its `afterEach` last. A
 * database opened in `beforeAll` is already open when the test starts, so it lives until the file ends.
 */
const open = new Set<BooksDb>();
let openBeforeTest = new Set<BooksDb>();

export function trackTestDb(db: BooksDb): BooksDb {
  open.add(db);
  return db;
}

async function closeAll(dbs: BooksDb[]): Promise<void> {
  for (const db of dbs) open.delete(db);
  const results = await Promise.allSettled(dbs.map((db) => closeDatabase(db))); // a no-op if the test closed it
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}

beforeEach(() => {
  openBeforeTest = new Set(open);
});
afterEach(() => closeAll([...open].filter((db) => !openBeforeTest.has(db))));
afterAll(() => closeAll([...open]));
