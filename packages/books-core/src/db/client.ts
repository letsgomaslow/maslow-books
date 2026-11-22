import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
  /** The holder's pid, or null when the lock file has no readable pid (it is then treated as held). */
  readonly pid: number | null;
  constructor(dataDir: string, pid: number | null) {
    const holder = pid === null ? "an unidentified process (lock file has no pid)" : `process ${pid}`;
    super(
      `Database ${dataDir} is in use by ${holder}; close it there first (one process at a time). ` +
        `If no books process is running, delete ${join(dataDir, LOCK_FILE)}`,
    );
    this.name = "DatabaseLockedError";
    this.dataDir = dataDir;
    this.pid = pid;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

const isEexist = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "EEXIST";
const isEnoent = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "ENOENT";

function tryCreate(file: string): boolean {
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" });
    return true;
  } catch (e) {
    if (isEexist(e)) return false;
    throw e;
  }
}

/** Holder pid; "gone" when the file vanished; null when it is empty or unparseable (treated as held). */
function holderOf(file: string): number | null | "gone" {
  let text: string;
  try {
    text = readFileSync(file, "utf8").trim();
  } catch (e) {
    if (isEnoent(e)) return "gone";
    throw e;
  }
  const pid = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

/**
 * Take over a lock whose process is dead: rename it aside (atomic, so only one contender moves it), then
 * race on `wx`; whoever creates the file owns it. If the file we moved turns out to be a live lock someone
 * else just took, put it back and report it as held.
 */
function takeOverStale(dataDir: string, file: string, stalePid: number): boolean {
  const aside = `${file}.stale-${process.pid}-${crypto.randomUUID()}`;
  try {
    renameSync(file, aside);
  } catch (e) {
    if (!isEnoent(e)) throw e;
    return tryCreate(file);
  }
  const moved = holderOf(aside);
  if (moved !== stalePid) {
    try {
      linkSync(aside, file);
    } catch {
      // Someone created a newer lock meanwhile; theirs stands.
    }
    rmSync(aside, { force: true });
    throw new DatabaseLockedError(dataDir, typeof moved === "number" ? moved : null);
  }
  rmSync(aside, { force: true });
  return tryCreate(file);
}

/**
 * Take the data directory's lock file; a lock whose process has exited is stale and taken over atomically.
 * A lock with an empty or unparseable pid is treated as held, never taken over. Returns the release
 * function (it only removes a lock this process still holds).
 */
function acquireLock(dataDir: string): () => void {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, LOCK_FILE);
  if (!claim(dataDir, file)) throw new DatabaseLockedError(dataDir, holderPid(file));
  return () => {
    try {
      if (holderOf(file) === process.pid) rmSync(file, { force: true });
    } catch {
      // Already gone.
    }
  };
}

const holderPid = (file: string): number | null => {
  const holder = holderOf(file);
  return typeof holder === "number" ? holder : null;
};

/** One create attempt, plus one retry when the holder's file vanished between create and read. */
function claim(dataDir: string, file: string): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (tryCreate(file)) return true;
    const holder = holderOf(file);
    if (holder === "gone") continue;
    if (holder === null || isAlive(holder)) return false;
    return takeOverStale(dataDir, file, holder);
  }
  return false;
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
