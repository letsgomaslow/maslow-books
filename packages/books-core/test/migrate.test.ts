import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pendingMigrations } from "../src/db/backup.ts";
import { closeDatabase } from "../src/db/client.ts";
import { describeDbError, migratePostgres, openPostgres } from "../src/db/postgres.ts";
import { seedBasicCompany } from "./helpers.ts";
import { startPgServer } from "./pg-server.ts";

const directUrl = process.env.BOOKS_TEST_DATABASE_URL_DIRECT;
let counter = 0;
const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

/**
 * Run database work and rethrow any failure as a plain Error carrying only `describeDbError`'s text: a bad URL or a
 * network error would otherwise print the connection string, password or host in vitest's serialized error.
 */
async function safe<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw new Error(describeDbError(e));
  }
}

/** The same URL pointing at another database (the path is the database name). */
function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** Run one statement on the admin database at `adminUrl` (create/drop of per-test databases). */
async function admin(adminUrl: string, statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/**
 * A fresh, empty database per test: a new in-memory PGlite behind a socket locally, or a new `books_test_<n>` on the
 * real database when `BOOKS_TEST_DATABASE_URL_DIRECT` is set. Every real-database setup and teardown error is
 * sanitized; the URL, password and host are never printed.
 */
async function freshDatabase(): Promise<{ url: string; stop(): Promise<void> }> {
  if (directUrl === undefined) return startPgServer();
  const adminUrl = directUrl;
  const name = `books_test_${process.pid}_${Date.now()}_${counter++}`;
  const url = await safe(async () => {
    const target = withDatabase(adminUrl, name);
    await admin(adminUrl, `create database ${name}`);
    return target;
  });
  return { url, stop: () => safe(() => admin(adminUrl, `drop database if exists ${name} with (force)`)) };
}

describe("hosted Postgres migrations", () => {
  let url: string;
  let stop: () => Promise<void>;

  beforeEach(async () => {
    stop = async () => {}; // a failed setup leaves nothing to tear down
    ({ url, stop } = await freshDatabase());
  });
  afterEach(async () => {
    await stop();
  });

  it("applies all 33 migrations to an empty database, then nothing", async () => {
    expect((await safe(() => migratePostgres({ url, log: () => {} }))).applied).toHaveLength(33);
    expect((await safe(() => migratePostgres({ url, log: () => {} }))).applied).toEqual([]);
  });

  // the socket harness shares one session, so advisory locks are re-entrant; Review Focus 4 is proven by the Neon run
  // (locally the second migrator fails with "relation already exists", so this runs only against a real database)
  it.skipIf(!directUrl)("two concurrent migrations end with each migration recorded once", async () => {
    await safe(() => Promise.all([migratePostgres({ url, log: () => {} }), migratePostgres({ url, log: () => {} })]));
    const db = await openPostgres({ url, max: 1 });
    try {
      const { rows } = await safe(() =>
        db.execute<{ n: number }>(sql`select count(*)::int as n from drizzle.__drizzle_migrations`),
      );
      expect(rows[0]?.n).toBe(33);
    } finally {
      await closeDatabase(db);
    }
  });

  it("openPostgres reads and writes after migration", async () => {
    await safe(() => migratePostgres({ url, log: () => {} }));
    const db = await openPostgres({ url });
    try {
      const { companyId } = await safe(() => seedBasicCompany(db));
      expect(typeof companyId).toBe("string");
    } finally {
      await closeDatabase(db);
    }
  });

  it("pendingMigrations reads a node-postgres client: 33 applied, none pending", async () => {
    await safe(() => migratePostgres({ url, log: () => {} }));
    const client = new pg.Client({ connectionString: url });
    await safe(() => client.connect());
    try {
      expect(await safe(() => pendingMigrations(client, migrationsFolder))).toEqual({ applied: 33, pending: [] });
    } finally {
      await client.end();
    }
  });
});

describe("describeDbError", () => {
  it("drops the password from a bad URL (Node puts the whole input on the error)", () => {
    let caught: unknown;
    try {
      new URL("postgres://someone:made-up-secret@db.invalid.example:99999/books");
    } catch (e) {
      caught = e;
    }
    expect((caught as { input?: string }).input).toContain("made-up-secret");
    const text = describeDbError(caught);
    expect(text).toBe("ERR_INVALID_URL");
    expect(text).not.toContain("made-up-secret");
    expect(text).not.toContain("db.invalid.example");
  });

  it("drops the host from a network error, also when drizzle wraps it", () => {
    const network = Object.assign(new Error("getaddrinfo ENOTFOUND db.invalid.example"), {
      code: "ENOTFOUND",
      hostname: "db.invalid.example",
    });
    for (const e of [network, new Error("Failed query: select 1", { cause: network })]) {
      const text = describeDbError(e);
      expect(text).toBe("ENOTFOUND");
      expect(text).not.toContain("db.invalid.example");
    }
  });

  it("keeps a server error's code and message; handles null and non-errors", () => {
    const server = new pg.DatabaseError('relation "companies" already exists', 0, "error");
    server.code = "42P07";
    expect(describeDbError(server)).toBe('42P07: relation "companies" already exists');
    expect(describeDbError(null)).toBe("unknown database error");
    expect(describeDbError(undefined)).toBe("unknown database error");
    expect(describeDbError("postgres://someone:made-up-secret@db.invalid.example/books")).toBe(
      "unknown database error",
    );
  });
});
