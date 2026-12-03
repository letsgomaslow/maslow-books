import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { registerCloser } from "./client.ts";
import * as schema from "./schema.ts";
import type { BooksDb } from "./types.ts";

/** The advisory lock every deploy-time migrator takes, so two deploys never migrate at once. */
export const MIGRATE_LOCK_KEY = 727274;

const defaultMigrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

const INT8_OID = 20;
const NUMERIC_OID = 1700;
let parsersInstalled = false;

/**
 * Make raw rows match PGlite's, once per process. A pool-level `types` option would not work: drizzle passes its own
 * per-query `types`, which falls back to these global parsers. PGlite 0.5.17 returns int8 as a number when it is a safe
 * integer and a bigint otherwise, and numeric as a string (node-postgres's default, kept explicitly).
 */
function installTypeParsers(): void {
  if (parsersInstalled) return;
  pg.types.setTypeParser(INT8_OID, (v: string): number | bigint => {
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : BigInt(v);
  });
  pg.types.setTypeParser(NUMERIC_OID, (v: string): string => v);
  parsersInstalled = true;
}

/**
 * A pool that survives dropped connections. node-postgres emits "error" on a client whose connection drops, and an
 * unheard "error" ends the process. pg-pool listens only while a client is idle, so each client also gets a listener for
 * when it is checked out: the running work rejects, and the dead client leaves the pool at once. Its holder can't be
 * relied on for that, because drizzle never releases a client whose `begin` failed, and the lost slot would make later
 * queries wait forever. Only the error's code is printed: a network error's message can name the host.
 */
function createPool(url: string, max: number): pg.Pool {
  const pool = new pg.Pool({ connectionString: url, max });
  const report = (e: Error & { code?: string }) =>
    console.error(`books: a database connection dropped (${e.code ?? "unknown error"})`);
  const checkedOut = new WeakSet<pg.PoolClient>();
  pool.on("error", report); // idle clients; pg-pool removes them itself
  pool.on("acquire", (client) => checkedOut.add(client));
  pool.on("release", (_err, client) => checkedOut.delete(client));
  pool.on("connect", (client) =>
    client.on("error", (e) => {
      if (!checkedOut.has(client)) return;
      report(e);
      client.release(e);
      client.release = () => {}; // the holder may still release it; pg-pool throws on a second release
    }),
  );
  return pool;
}

/** Open a hosted Postgres database through a node-postgres pool. Does not migrate; `closeDatabase` ends the pool. */
export async function openPostgres(opts: { url: string; max?: number }): Promise<BooksDb> {
  installTypeParsers();
  const pool = createPool(opts.url, opts.max ?? 5);
  const db: BooksDb = drizzle({ client: pool, schema });
  registerCloser(db, () => pool.end());
  return db;
}

/** Tags of journal migrations recorded in drizzle's table (matched by `created_at`, the journal's `when`). */
async function appliedTags(client: pg.PoolClient, folder: string): Promise<Set<string>> {
  const journal = JSON.parse(await readFile(join(folder, "meta/_journal.json"), "utf8")) as {
    entries: { tag: string; when: number }[];
  };
  const exists = await client.query<{ present: boolean }>(
    "select to_regclass('drizzle.__drizzle_migrations') is not null as present",
  );
  if (!exists.rows[0]?.present) return new Set();
  const { rows } = await client.query<{ at: string }>(
    "select created_at::text as at from drizzle.__drizzle_migrations",
  );
  const recorded = new Set(rows.map((r) => Number(r.at)));
  return new Set(journal.entries.filter((e) => recorded.has(e.when)).map((e) => e.tag));
}

/**
 * Apply pending migrations to a hosted database at deploy time. One connection holds the advisory lock
 * `MIGRATE_LOCK_KEY` for the whole run, so concurrent migrators queue; `applied` lists the tags this run added.
 */
export async function migratePostgres(opts: {
  url: string;
  migrationsFolder?: string;
  log?: (line: string) => void;
}): Promise<{ applied: string[] }> {
  const { url, migrationsFolder = defaultMigrationsFolder, log = console.log } = opts;
  installTypeParsers();
  const pool = createPool(url, 1);
  try {
    const client = await pool.connect();
    try {
      await client.query("select pg_advisory_lock($1)", [MIGRATE_LOCK_KEY]);
      try {
        const before = await appliedTags(client, migrationsFolder);
        await migrate(drizzle({ client, schema }), { migrationsFolder });
        const after = await appliedTags(client, migrationsFolder);
        const applied = [...after].filter((tag) => !before.has(tag));
        log(applied.length === 0 ? "books: no migrations to apply" : `books: applied ${applied.join(", ")}`);
        return { applied };
      } finally {
        // On a broken connection the unlock fails too; keep the original error (the session's end frees the lock).
        await client.query("select pg_advisory_unlock($1)", [MIGRATE_LOCK_KEY]).catch(() => {});
      }
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

/**
 * What a database error says, safe to print: never the URL, host or password. A server-reported error keeps its
 * SQLSTATE code and message; any other error (a bad URL, whose `input` is the whole connection string; a network error,
 * whose message and properties name the host) is reduced to its code. drizzle's wrapper is unwrapped to its cause.
 */
export function describeDbError(e: unknown): string {
  if (e instanceof pg.DatabaseError) return `${e.code ?? "error"}: ${e.message}`;
  if (e instanceof Error && e.cause !== undefined) return describeDbError(e.cause);
  const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : "unknown database error";
}
