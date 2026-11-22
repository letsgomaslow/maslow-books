import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDatabase, DatabaseLockedError, openDatabase } from "../src/db/client.ts";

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

  it("releases the lock when the client is closed directly", async () => {
    const dir = await dataDir();
    const db = await openDatabase({ dataDir: dir });
    await db.$client.close();
    expect(existsSync(lockFile(dir))).toBe(false);
  }, 60_000);
});
