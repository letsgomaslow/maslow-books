import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDatabase, DatabaseLockedError, openDatabase, takeOverStale, wrapCloser } from "../src/db/client.ts";

function runChild(script: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => {
      out += d.toString();
    });
    child.on("error", reject);
    child.on("close", () => resolve(out));
  });
}

it("opens an in-memory database with migrations applied", async () => {
  const db = await openDatabase();
  const result = await db.execute(sql`select count(*)::int as n from companies`);
  expect(result.rows[0]).toEqual({ n: 0 });
  await closeDatabase(db);
});

describe("one process at a time per data directory", () => {
  const dirs: string[] = [];
  afterAll(async () => {
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });
  async function dataDir(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "books-lock-"));
    dirs.push(root);
    return join(root, "books.db");
  }
  const lockFile = (dir: string) => join(dir, ".books.lock");

  it("refuses a second open of the same directory until the first is closed", async () => {
    const dir = await dataDir();
    const first = await openDatabase({ dataDir: dir });
    expect((await readFile(lockFile(dir), "utf8")).trim()).toBe(String(process.pid));
    await expect(openDatabase({ dataDir: dir })).rejects.toBeInstanceOf(DatabaseLockedError);
    await expect(openDatabase({ dataDir: dir })).rejects.toThrow(/in use by process \d+/);
    await closeDatabase(first);
    expect(existsSync(lockFile(dir))).toBe(false);
    const second = await openDatabase({ dataDir: dir });
    const result = await second.execute(sql`select count(*)::int as n from companies`);
    expect(result.rows[0]).toEqual({ n: 0 });
    await closeDatabase(second);
  }, 60_000);

  it("takes over a stale lock left by a process that has exited", async () => {
    const dir = await dataDir();
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    if (!dead) throw new Error("could not spawn a child process");
    await mkdir(dir, { recursive: true });
    await writeFile(lockFile(dir), String(dead));
    const db = await openDatabase({ dataDir: dir });
    expect((await readFile(lockFile(dir), "utf8")).trim()).toBe(String(process.pid));
    await closeDatabase(db);
    expect(existsSync(lockFile(dir))).toBe(false);
  }, 60_000);

  it("releases the lock when the database is closed", async () => {
    const dir = await dataDir();
    const db = await openDatabase({ dataDir: dir });
    await closeDatabase(db);
    expect(existsSync(lockFile(dir))).toBe(false);
  }, 60_000);

  it("closeDatabase closes through the registered closer, once", async () => {
    const db = await openDatabase();
    await closeDatabase(db);
    await expect(db.execute(sql`select 1`)).rejects.toThrow();
    await expect(closeDatabase(db)).resolves.toBeUndefined();
  });

  it("wrapCloser runs its cleanup around the registered closer, once", async () => {
    const db = await openDatabase();
    const steps: string[] = [];
    wrapCloser(db, async (close) => {
      await close();
      steps.push("after");
    });
    await closeDatabase(db);
    await closeDatabase(db);
    expect(steps).toEqual(["after"]);
    await expect(db.execute(sql`select 1`)).rejects.toThrow();
  });

  it("wrapCloser refuses a db with no registered closer", async () => {
    const db = await openDatabase();
    await closeDatabase(db);
    expect(() => wrapCloser(db, async () => {})).toThrow("wrapCloser: db has no registered closer");
  });

  it("lock with empty pid is treated as held", async () => {
    const dir = await dataDir();
    await mkdir(dir, { recursive: true });
    await writeFile(lockFile(dir), "");
    await expect(openDatabase({ dataDir: dir })).rejects.toBeInstanceOf(DatabaseLockedError);
    await writeFile(lockFile(dir), "not-a-pid");
    await expect(openDatabase({ dataDir: dir })).rejects.toBeInstanceOf(DatabaseLockedError);
    expect(existsSync(lockFile(dir))).toBe(true);
  }, 60_000);

  it("racing processes taking over one stale lock yield exactly one owner", async () => {
    const dir = await dataDir();
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    if (!dead) throw new Error("could not spawn a child process");
    await mkdir(dir, { recursive: true });
    await writeFile(lockFile(dir), String(dead));
    const barrier = join(dirname(dir), "go");
    const script = fileURLToPath(new URL("./lock-child.ts", import.meta.url));
    const children = Array.from({ length: 6 }, () => runChild(script, [dir, barrier, "1500"]));
    await new Promise((resolve) => setTimeout(resolve, 1500)); // let every child reach the barrier
    await writeFile(barrier, "");
    const outputs = (await Promise.all(children)).map((o) => o.trim());
    expect(outputs.filter((o) => o === "OWNER")).toHaveLength(1);
    expect(outputs.filter((o) => o === "LOCKED")).toHaveLength(5);
  }, 60_000);

  it("never moves a lock that turned live while a takeover was pending", async () => {
    const dir = await dataDir();
    await mkdir(dir, { recursive: true });
    await writeFile(lockFile(dir), String(process.pid)); // a live holder that appeared after the stale read
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    if (!dead) throw new Error("could not spawn a child process");
    let err: unknown;
    try {
      takeOverStale(dir, lockFile(dir), dead);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DatabaseLockedError);
    expect((err as DatabaseLockedError).pid).toBe(process.pid);
    expect((await readFile(lockFile(dir), "utf8")).trim()).toBe(String(process.pid));
    expect((await readdir(dir)).filter((f) => f !== ".books.lock" && f.startsWith(".books.lock"))).toEqual([]);
  }, 60_000);

  it("locked error explains how to clear a stuck lock", async () => {
    const dir = await dataDir();
    const first = await openDatabase({ dataDir: dir });
    const err = await openDatabase({ dataDir: dir }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DatabaseLockedError);
    const message = (err as Error).message;
    expect(message).toContain(String(process.pid));
    expect(message).toContain(`If no books process is running, delete ${lockFile(dir)}`);
    await closeDatabase(first);
  }, 60_000);
});
