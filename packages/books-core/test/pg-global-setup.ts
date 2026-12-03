import pg from "pg";
import { migratePostgres } from "../src/db/postgres.ts";
import { admin, safe, TEMPLATE_DB, withDatabase } from "./pg-url.ts";

/** Drop every per-test database a run left behind (tests that never close theirs), then the template. */
async function dropTestDatabases(directUrl: string): Promise<void> {
  const left = await admin<{ name: string }>(
    directUrl,
    "select datname as name from pg_database where starts_with(datname, 'books_test_') and datname <> $1",
    [TEMPLATE_DB],
  );
  for (const { name } of left) {
    if (!/^books_test_[a-z0-9_]+$/.test(name)) continue; // only names the test helpers make
    await admin(directUrl, `drop database if exists ${pg.escapeIdentifier(name)} with (force)`);
  }
  await admin(directUrl, `drop database if exists ${TEMPLATE_DB} with (force)`);
}

/**
 * Real-Postgres runs only (`BOOKS_TEST_DATABASE_URL_DIRECT` set): create and migrate `books_test_template` once, over
 * the direct URL (the migrator's advisory lock needs a session, which a transaction pooler does not keep). Every
 * error is reduced to `describeDbError`'s text; no URL is printed.
 *
 * Env: `BOOKS_TEST_DATABASE_URL` (pooled) and `BOOKS_TEST_DATABASE_URL_DIRECT` (direct) on a Neon test branch. One run
 * per Neon branch at a time; the sweep drops other runs' books_test_ databases.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const directUrl = process.env.BOOKS_TEST_DATABASE_URL_DIRECT;
  if (!directUrl) throw new Error("pg-global-setup needs BOOKS_TEST_DATABASE_URL_DIRECT");
  await safe(async () => {
    await dropTestDatabases(directUrl);
    await admin(directUrl, `create database ${TEMPLATE_DB}`);
    await migratePostgres({ url: withDatabase(directUrl, TEMPLATE_DB), log: () => {} });
    // `create database … template` fails (55006) while any session is connected to the template. Neon's own
    // background sessions visit every database, so refuse new connections the way Postgres does for template0.
    await admin(directUrl, `alter database ${TEMPLATE_DB} with allow_connections false`);
  });
  return () => safe(() => dropTestDatabases(directUrl));
}
