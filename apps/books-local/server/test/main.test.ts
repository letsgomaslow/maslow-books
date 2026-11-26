import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { closeDatabase, createCompany, openDatabase, schema } from "@maslow/books-core";
import { afterAll, describe, expect, it } from "vitest";

const MAIN = fileURLToPath(new URL("../main.ts", import.meta.url));

function start(dir: string): ChildProcess {
  return spawn("node", [MAIN], {
    env: {
      ...process.env,
      BOOKS_DATA_DIR: dir,
      BOOKS_PORT: "0",
      BOOKS_SECRET_STORE: "memory",
      BOOKS_AI_PROVIDERS: "fake",
      BOOKS_MERCURY_SCHEDULER: "off",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Collects a child's output; `done` resolves once the child has closed, so stdio is fully flushed. */
function collect(child: ChildProcess): { out(): string; err(): string; done: Promise<number | null> } {
  let out = "";
  let err = "";
  child.stdout?.on("data", (d: Buffer) => {
    out += d.toString();
  });
  child.stderr?.on("data", (d: Buffer) => {
    err += d.toString();
  });
  const done = new Promise<number | null>((resolve) => child.on("close", (code) => resolve(code)));
  return { out: () => out, err: () => err, done };
}

async function until(read: () => string, pattern: RegExp): Promise<string> {
  for (let i = 0; i < 600; i++) {
    if (pattern.test(read())) return read();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${pattern}; saw: ${read()}`);
}

describe("main", () => {
  const children: ChildProcess[] = [];
  const dirs: string[] = [];
  afterAll(async () => {
    for (const c of children) c.kill("SIGKILL");
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });

  it("refuses to start on a locked data dir and exits 1 with the lock message", async () => {
    const dir = await mkdtemp(join(tmpdir(), "books-local-"));
    dirs.push(dir);
    const first = start(dir);
    children.push(first);
    const firstOut = collect(first);
    expect(await until(firstOut.out, /listening on http:\/\/127\.0\.0\.1:\d+/)).toContain("127.0.0.1");

    const second = start(dir);
    children.push(second);
    const secondOut = collect(second);
    expect(await secondOut.done).toBe(1);
    expect(secondOut.err()).toContain(`process ${first.pid}`);
    expect(secondOut.err().trim().split("\n")).toHaveLength(1);

    first.kill("SIGTERM");
    expect(await firstOut.done).toBe(0);
  });

  it("sends receipts left mid-read by the last run back to the inbox at start (final review A F2-2)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "books-local-"));
    dirs.push(dir);
    const db = await openDatabase({ dataDir: dir });
    const { id: companyId } = await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01" });
    const [file] = await db
      .insert(schema.files)
      .values({ companyId, sha256: "a".repeat(64), fileName: "r.png", mediaType: "image/png", byteSize: 1 })
      .returning();
    await db.insert(schema.receipts).values({ companyId, fileId: file?.id ?? "", status: "extracting" });
    await closeDatabase(db);
    const child = start(dir);
    children.push(child);
    const out = collect(child);
    await until(out.out, /listening on/);
    child.kill("SIGTERM");
    expect(await out.done).toBe(0);
    expect(out.out()).toContain("1 receipt was being read when Books last stopped: it is back in the inbox");
    const after = await openDatabase({ dataDir: dir });
    const rows = await after.select({ status: schema.receipts.status }).from(schema.receipts);
    await closeDatabase(after);
    expect(rows).toEqual([{ status: "needsReview" }]);
  });
});
