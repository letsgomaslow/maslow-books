import pg from "pg";
import { describeDbError } from "../src/db/postgres.ts";

/** The template every per-test database on a real server is copied from (made by `pg-global-setup.ts`). */
export const TEMPLATE_DB = "books_test_template";

/**
 * Run database work and rethrow any failure as a plain Error carrying only `describeDbError`'s text: a bad URL or a
 * network error would otherwise print the connection string, password or host in vitest's serialized error.
 */
export async function safe<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw new Error(describeDbError(e));
  }
}

/** The same URL pointing at another database (the path is the database name). */
export function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** Run one statement on the admin database at `adminUrl` (create/drop of per-test databases); returns its rows. */
export async function admin<R extends pg.QueryResultRow = pg.QueryResultRow>(
  adminUrl: string,
  statement: string,
  params: unknown[] = [],
): Promise<R[]> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    return (await client.query<R>(statement, params)).rows;
  } finally {
    await client.end();
  }
}
