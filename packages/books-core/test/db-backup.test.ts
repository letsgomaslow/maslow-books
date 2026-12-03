import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCK_FILE } from "../src/db/backup.ts";
import { closeDatabase, openDatabase } from "../src/db/client.ts";

const MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));
const N = 20;
const NOW = new Date(2026, 10, 26, 14, 30, 0);
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const tmp = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "books-backup-"));
  dirs.push(dir);
  return dir;
};

async function tagAt(index: number): Promise<string> {
  const tag = (await journalTags())[index];
  if (tag === undefined) throw new Error(`no migration at ${index}`);
  return tag;
}

async function journalTags(): Promise<string[]> {
  const journal = JSON.parse(await readFile(join(MIGRATIONS, "meta/_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  return journal.entries.map((e) => e.tag);
}

/** A data dir migrated with only the first `count` journal entries, one company row inserted, closed. */
async function oldLevelDir(dataDir: string, count: number): Promise<void> {
  const cut = await tmp();
  await cp(MIGRATIONS, cut, { recursive: true });
  const file = join(cut, "meta/_journal.json");
  const journal = JSON.parse(await readFile(file, "utf8")) as { entries: unknown[] };
  journal.entries = journal.entries.slice(0, count);
  await writeFile(file, JSON.stringify(journal));
  const client = new PGlite(dataDir);
  await migrate(drizzle(client), { migrationsFolder: cut });
  await client.query(
    "insert into companies (id, name, books_start_date, kind) values ('c1', 'Old books', '2025-01-01', 'working')",
  );
  await client.close();
}

const count = async (client: PGlite, table: string): Promise<number> =>
  (await client.query<{ c: number }>(`select count(*)::int as c from ${table}`)).rows[0]?.c ?? -1;

async function applied(dir: string): Promise<{ n: number; companies: number }> {
  const client = new PGlite(dir);
  const result = {
    n: await count(client, "drizzle.__drizzle_migrations"),
    companies: await count(client, "companies"),
  };
  await client.close();
  return result;
}

describe("copy before pending migrations", () => {
  it("an existing data dir with a pending migration is copied before migrating", async () => {
    const root = await tmp();
    const dataDir = join(root, "books.db");
    await oldLevelDir(dataDir, N);
    const tag = await tagAt(N);
    const log = vi.fn();
    const db = await openDatabase({ dataDir, now: () => NOW, log });
    const copy = `${root}/backups/books.db-before-${tag}-2026-11-26-143000`;
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(`books: saved a copy of your books at ${copy} before updating them`);
    expect(existsSync(join(copy, LOCK_FILE))).toBe(false);
    const migrations = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
    );
    expect(migrations.rows[0]?.n).toBe((await journalTags()).length);
    await closeDatabase(db);
    expect(await applied(copy)).toEqual({ n: N, companies: 1 });
  });

  it("opening an up-to-date data dir makes no copy", async () => {
    const root = await tmp();
    const dataDir = join(root, "books.db");
    const log = vi.fn();
    await closeDatabase(await openDatabase({ dataDir, now: () => NOW, log }));
    await closeDatabase(await openDatabase({ dataDir, now: () => NOW, log }));
    expect(log).not.toHaveBeenCalled();
    expect(existsSync(join(root, "backups"))).toBe(false);
  });

  it("a new data dir makes no copy", async () => {
    const root = await tmp();
    const log = vi.fn();
    await closeDatabase(await openDatabase({ dataDir: join(root, "books.db"), now: () => NOW, log }));
    expect(log).not.toHaveBeenCalled();
    expect(existsSync(join(root, "backups"))).toBe(false);
  });

  it("a second copy in the same second gets -2", async () => {
    const root = await tmp();
    const dataDir = join(root, "books.db");
    await oldLevelDir(dataDir, N);
    const tag = await tagAt(N);
    const first = join(root, "backups", `books.db-before-${tag}-2026-11-26-143000`);
    mkdirSync(first, { recursive: true });
    writeFileSync(join(first, "marker.txt"), "x");
    const log = vi.fn();
    await closeDatabase(await openDatabase({ dataDir, now: () => NOW, log }));
    expect(log).toHaveBeenCalledWith(`books: saved a copy of your books at ${first}-2 before updating them`);
    expect(readdirSync(first)).toEqual(["marker.txt"]);
  });

  it("when the copy fails, nothing is migrated and the lock is released", async () => {
    const root = await tmp();
    const dataDir = join(root, "books.db");
    await oldLevelDir(dataDir, N);
    writeFileSync(join(root, "backups"), "not a folder");
    await expect(openDatabase({ dataDir, now: () => NOW, log: vi.fn() })).rejects.toThrow();
    expect(existsSync(join(dataDir, LOCK_FILE))).toBe(false);
    expect((await applied(dataDir)).n).toBe(N);
  });

  it("a copy that fails partway leaves no half folder under backups/, and nothing is migrated", async () => {
    const root = await tmp();
    const dataDir = join(root, "books.db");
    await oldLevelDir(dataDir, N);
    // An unreadable file: `cpSync` has already created the copy's folder (and copied files) when it reaches it.
    const unreadable = join(dataDir, "zz-unreadable");
    writeFileSync(unreadable, "x");
    chmodSync(unreadable, 0o000);
    await expect(openDatabase({ dataDir, now: () => NOW, log: vi.fn() })).rejects.toThrow();
    expect(readdirSync(join(root, "backups"))).toEqual([]);
    expect(existsSync(join(dataDir, LOCK_FILE))).toBe(false);
    expect((await applied(dataDir)).n).toBe(N);
  });

  it("the in-memory database makes no copy", async () => {
    const log = vi.fn();
    await closeDatabase(await openDatabase({ log }));
    expect(log).not.toHaveBeenCalled();
  });
});
