import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { localToday } from "../dates.ts";

/**
 * Lock file inside a data directory; holds the pid of the process that has the database open. A backup leaves it out:
 * a copy is not held by any process.
 */
export const LOCK_FILE = ".books.lock";

/** The one method `pendingMigrations` needs; PGlite and a node-postgres `PoolClient` both have it. */
export interface MigrationsClient {
  query<T>(sql: string): Promise<{ rows: T[] }>;
}

/**
 * Which journal migrations the database has not applied yet. A journal entry is pending when its `when` is
 * later than the newest `created_at` in drizzle's table (the migrator's own rule); `applied` is that table's
 * row count, 0 when the table does not exist (a new database).
 */
export async function pendingMigrations(
  client: MigrationsClient,
  migrationsFolder: string,
): Promise<{ applied: number; pending: string[] }> {
  const journal = JSON.parse(await readFile(join(migrationsFolder, "meta/_journal.json"), "utf8")) as {
    entries: { tag: string; when: number }[];
  };
  const exists = await client.query<{ present: boolean }>(
    "select to_regclass('drizzle.__drizzle_migrations') is not null as present",
  );
  if (!exists.rows[0]?.present) return { applied: 0, pending: journal.entries.map((e) => e.tag) };
  const { rows } = await client.query<{ applied: number; last: string | null }>(
    "select count(*)::int as applied, max(created_at)::text as last from drizzle.__drizzle_migrations",
  );
  const { applied, last } = rows[0] ?? { applied: 0, last: null };
  const lastMs = last === null ? -Infinity : Number(last);
  return { applied, pending: journal.entries.filter((e) => e.when > lastMs).map((e) => e.tag) };
}

/** Where a copy goes: `<parent>/backups/<name>-before-<tag>-<YYYY-MM-DD-HHMMSS>` (local time), `-2`, `-3`… when taken. */
export function backupPath(dataDir: string, firstPendingTag: string, now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const base = join(
    dirname(dataDir),
    "backups",
    `${basename(dataDir)}-before-${firstPendingTag}-${localToday(now)}-${time}`,
  );
  let path = base;
  for (let n = 2; existsSync(path); n++) path = `${base}-${n}`;
  return path;
}

/**
 * Recursive copy of a data directory, leaving out the lock file and any `*.takeover` entry. Creates `backups/`. A copy
 * that fails partway is removed before the error is rethrown, so a half copy never sits under a normal backup name.
 */
export function copyDataDir(dataDir: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  try {
    cpSync(dataDir, to, {
      recursive: true,
      errorOnExist: true,
      filter: (src) => {
        const name = basename(src);
        return name !== LOCK_FILE && !name.endsWith(".takeover");
      },
    });
  } catch (e) {
    rmSync(to, { recursive: true, force: true });
    throw e;
  }
}
