import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { backupPath, copyDataDir, LOCK_FILE, pendingMigrations } from "./backup.ts";
import * as schema from "./schema.ts";
import type { BooksDb } from "./types.ts";

export type { BooksDb } from "./types.ts";

const closers = new WeakMap<BooksDb, () => Promise<void>>();

/** Register how to close `db` (and release anything tied to it). `closeDatabase` calls it exactly once. */
export function registerCloser(db: BooksDb, close: () => Promise<void>): void {
  closers.set(db, close);
}

/** Replace `db`'s closer with `wrap`, which receives the current one (to run before or after its own cleanup). */
export function wrapCloser(db: BooksDb, wrap: (close: () => Promise<void>) => Promise<void>): void {
  const close = closers.get(db);
  if (close === undefined) throw new Error("wrapCloser: db has no registered closer");
  closers.set(db, () => wrap(close));
}

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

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

/** A takeover mutex older than this is a crashed contender's leftover and is cleared. */
const TAKEOVER_MUTEX_STALE_MS = 30_000;

/** Take the takeover mutex (an atomically created directory), clearing one a crashed contender left behind. */
function tryTakeMutex(mutex: string): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(mutex);
      return true;
    } catch (e) {
      if (!isEexist(e)) throw e;
      try {
        if (Date.now() - statSync(mutex).mtimeMs < TAKEOVER_MUTEX_STALE_MS) return false;
        rmSync(mutex, { recursive: true, force: true });
      } catch (inner) {
        if (!isEnoent(inner)) throw inner;
      }
    }
  }
  return false;
}

/**
 * Take over a lock whose process (`stalePid`) is dead. Contenders serialize on a mutex directory, so a
 * live lock is never moved: the winner re-reads the lock, and only if it still names the dead pid does it
 * rename it aside (a unique name) and race on `wx`; whoever creates the file owns it. A contender that
 * loses the mutex, or finds the lock now held by a live process, gets `DatabaseLockedError`.
 */
export function takeOverStale(dataDir: string, file: string, stalePid: number): boolean {
  const mutex = `${file}.takeover`;
  if (!tryTakeMutex(mutex)) throw new DatabaseLockedError(dataDir, holderPid(file));
  try {
    const current = holderOf(file);
    if (current !== "gone" && current !== stalePid) throw new DatabaseLockedError(dataDir, holderPid(file));
    if (current === stalePid) {
      const aside = `${file}.stale-${process.pid}-${crypto.randomUUID()}`;
      renameSync(file, aside);
      rmSync(aside, { force: true });
    }
    return tryCreate(file);
  } finally {
    rmSync(mutex, { recursive: true, force: true });
  }
}

/**
 * Take the data directory's lock file; a lock whose process has exited is stale and taken over atomically.
 * A lock with an empty or unparseable pid is treated as held, never taken over. Returns the release
 * function (it only removes a lock this process still holds).
 */
export function acquireLock(dataDir: string): () => void {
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
 * this process until the database is closed (`closeDatabase`); opening it while
 * another live process holds it throws `DatabaseLockedError`. When an existing data directory has migrations
 * to apply, a copy of it is saved next to it (under `backups/`) first; if that copy fails nothing is migrated.
 */
export async function openDatabase(
  opts: { dataDir?: string; migrationsFolder?: string; now?: () => Date; log?: (line: string) => void } = {},
): Promise<BooksDb> {
  const { dataDir, migrationsFolder: folder = migrationsFolder, now = () => new Date(), log = console.log } = opts;
  const release = dataDir === undefined ? () => {} : acquireLock(dataDir);
  try {
    const client = await openClient(dataDir, folder, now, log);
    const close = client.close.bind(client);
    const closeAndRelease = async (): Promise<void> => {
      try {
        await close();
      } finally {
        release();
      }
    };
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: folder }).catch(async (e: unknown) => {
      await closeAndRelease();
      throw e;
    });
    registerCloser(db, closeAndRelease);
    return db;
  } catch (e) {
    release();
    throw e;
  }
}

/** The raw PGlite client; for an existing data directory with pending migrations, copy it first and reopen. */
async function openClient(
  dataDir: string | undefined,
  folder: string,
  now: () => Date,
  log: (line: string) => void,
): Promise<PGlite> {
  let client = new PGlite(dataDir);
  if (dataDir === undefined) return client;
  try {
    const { applied, pending } = await pendingMigrations(client, folder);
    const [firstPending] = pending;
    if (applied === 0 || firstPending === undefined) return client;
    await client.close();
    const to = backupPath(dataDir, firstPending, now());
    copyDataDir(dataDir, to);
    log(`books: saved a copy of your books at ${to} before updating them`);
    client = new PGlite(dataDir);
    return client;
  } catch (e) {
    await client.close().catch(() => {});
    throw e;
  }
}

/** Close the database through its registered closer, once; a second call is a no-op. */
export async function closeDatabase(db: BooksDb): Promise<void> {
  const close = closers.get(db);
  if (close === undefined) return;
  closers.delete(db);
  await close();
}
