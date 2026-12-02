import { migratePostgres } from "../src/db/postgres.ts";
import { admin, safe, TEMPLATE_DB, withDatabase } from "./pg-url.ts";

/** Drop every per-test database a run left behind (tests that never close theirs), then the template. */
async function dropTestDatabases(directUrl: string): Promise<void> {
  const left = await admin<{ name: string }>(
    directUrl,
    `select datname as name from pg_database where datname like 'books\\_test\\_%' and datname <> '${TEMPLATE_DB}'`,
  );
  for (const { name } of left) await admin(directUrl, `drop database if exists "${name}" with (force)`);
  await admin(directUrl, `drop database if exists ${TEMPLATE_DB} with (force)`);
}

/**
 * Real-Postgres runs only (`BOOKS_TEST_DATABASE_URL_DIRECT` set): create and migrate `books_test_template` once, over
 * the direct URL (the migrator's advisory lock needs a session, which a transaction pooler does not keep). Every
 * error is reduced to `describeDbError`'s text; no URL is printed.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const directUrl = process.env.BOOKS_TEST_DATABASE_URL_DIRECT;
  if (!directUrl) throw new Error("pg-global-setup needs BOOKS_TEST_DATABASE_URL_DIRECT");
  await safe(async () => {
    await dropTestDatabases(directUrl);
    await admin(directUrl, `create database ${TEMPLATE_DB}`);
    await migratePostgres({ url: withDatabase(directUrl, TEMPLATE_DB), log: () => {} });
  });
  return () => safe(() => dropTestDatabases(directUrl));
}
