import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema.ts";

export type BooksDb = ReturnType<typeof drizzle<typeof schema, PGlite>>;

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** Lock file inside a data directory; holds the pid of the process that has the database open. */
export const LOCK_FILE = ".books.lock";

/** The data directory is open in another live process (PGlite is single-process; writes would be lost). */
export class DatabaseLockedError extends Error {
  readonly dataDir: string;
  readonly pid: number;
  constructor(dataDir: string, pid: number) {
    super(`Database ${dataDir} is in use by process ${pid}; close it there first (one process at a time)`);
    this.name = "DatabaseLockedError";
    this.dataDir = dataDir;
    this.pid = pid;
  }
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function tryCreate(file: string): boolean {
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" });
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
}

const holderOf = (file: string): number => Number(readFileSync(file, "utf8").trim());

/**
 * Take the data directory's lock file; a lock whose process has exited is stale and taken over.
 * Returns the release function (it only removes a lock this process still holds).
 */
function acquireLock(dataDir: string): () => void {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, LOCK_FILE);
  if (!tryCreate(file)) {
    const holder = holderOf(file);
    if (isAlive(holder)) throw new DatabaseLockedError(dataDir, holder);
    rmSync(file, { force: true });
    if (!tryCreate(file)) throw new DatabaseLockedError(dataDir, holderOf(file));
  }
  return () => {
    try {
      if (holderOf(file) === process.pid) rmSync(file, { force: true });
    } catch {
      // Already gone.
    }
  };
}

/**
 * Open (and migrate) the books database. No `dataDir` means in-memory. A data directory is locked to
 * this process until the database is closed (`closeDatabase`, or `db.$client.close()`); opening it while
 * another live process holds it throws `DatabaseLockedError`.
 */
export async function openDatabase(opts: { dataDir?: string } = {}): Promise<BooksDb> {
  const release = opts.dataDir === undefined ? () => {} : acquireLock(opts.dataDir);
  try {
    const client = new PGlite(opts.dataDir);
    const close = client.close.bind(client);
    client.close = async () => {
      try {
        await close();
      } finally {
        release();
      }
    };
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder }).catch(async (e: unknown) => {
      await client.close();
      throw e;
    });
    return db;
  } catch (e) {
    release();
    throw e;
  }
}

/** Close the database and release its data-directory lock. */
export async function closeDatabase(db: BooksDb): Promise<void> {
  await db.$client.close();
}
