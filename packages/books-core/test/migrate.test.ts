import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pendingMigrations } from "../src/db/backup.ts";
import { closeDatabase } from "../src/db/client.ts";
import { migratePostgres, openPostgres } from "../src/db/postgres.ts";
import { seedBasicCompany } from "./helpers.ts";
import { startPgServer } from "./pg-server.ts";

const directUrl = process.env.BOOKS_TEST_DATABASE_URL_DIRECT;
let counter = 0;
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

/** The same URL pointing at another database (the path is the database name). */
function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** Run one statement on the admin database at `directUrl` (create/drop of per-test databases). */
async function admin(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: directUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/**
 * A fresh, empty database per test: a new in-memory PGlite behind a socket locally, or a new `books_test_<n>` on the
 * real database when `BOOKS_TEST_DATABASE_URL_DIRECT` is set. Never logs the URL or host.
 */
async function freshDatabase(): Promise<{ url: string; stop(): Promise<void> }> {
  if (directUrl === undefined) return startPgServer();
  const name = `books_test_${process.pid}_${Date.now()}_${counter++}`;
  await admin(`create database ${name}`);
  return {
    url: withDatabase(directUrl, name),
    stop: () => admin(`drop database if exists ${name} with (force)`),
  };
}

describe("hosted Postgres migrations", () => {
  let url: string;
  let stop: () => Promise<void>;

  beforeEach(async () => {
    ({ url, stop } = await freshDatabase());
  });
  afterEach(async () => {
    await stop();
  });

  it("applies all 33 migrations to an empty database, then nothing", async () => {
    expect((await migratePostgres({ url, log: () => {} })).applied).toHaveLength(33);
    expect((await migratePostgres({ url, log: () => {} })).applied).toEqual([]);
  });

  // the socket harness shares one session, so advisory locks are re-entrant; Review Focus 4 is proven by the Neon run
  // (locally the second migrator fails with "relation already exists", so this runs only against a real database)
  it.skipIf(!directUrl)("two concurrent migrations end with each migration recorded once", async () => {
    await Promise.all([migratePostgres({ url, log: () => {} }), migratePostgres({ url, log: () => {} })]);
    const db = await openPostgres({ url, max: 1 });
    const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
    expect(rows[0]?.n).toBe(33);
    await closeDatabase(db);
  });

  it("openPostgres reads and writes after migration", async () => {
    await migratePostgres({ url, log: () => {} });
    const db = await openPostgres({ url });
    const { companyId } = await seedBasicCompany(db);
    expect(typeof companyId).toBe("string");
    await closeDatabase(db);
  });

  it("pendingMigrations reads a node-postgres client: 33 applied, none pending", async () => {
    await migratePostgres({ url, log: () => {} });
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      expect(await pendingMigrations(client, migrationsFolder)).toEqual({ applied: 33, pending: [] });
    } finally {
      await client.end();
    }
  });
});
