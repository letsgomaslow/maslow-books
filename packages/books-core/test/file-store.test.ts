import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { files } from "../src/db/schema.ts";
import { createCompany, createFileStore } from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)));
}

describe("file store", () => {
  it("the same bytes twice are one files row and one file on disk, under the root", async () => {
    const db = await newTestDb();
    const { id: companyId } = await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01" });
    const root = await mkdtemp(join(tmpdir(), "books-files-"));
    roots.push(root);
    const store = createFileStore(root, db);
    const bytes = new TextEncoder().encode("Date,Description,Amount\n2026-03-01,COFFEE,-4.50\n");
    const a = await store.put(companyId, bytes, { fileName: "march.csv", mediaType: "text/csv" });
    const b = await store.put(companyId, bytes, { fileName: "march (1).csv", mediaType: "text/csv" });
    expect(b).toEqual(a);
    expect(a).toMatchObject({ fileName: "march.csv", mediaType: "text/csv", byteSize: bytes.length });
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await db.$count(files)).toBe(1);
    const onDisk = await listFiles(root);
    expect(onDisk).toEqual([join(companyId, a.sha256.slice(0, 2), `${a.sha256}.csv`)]);
    expect((await store.pathFor(companyId, a.id)).startsWith(root)).toBe(true);
    const read = await store.read(companyId, a.id);
    expect(new TextDecoder().decode(read.bytes)).toBe(new TextDecoder().decode(bytes));
    expect(await readFile(await store.pathFor(companyId, a.id), "utf8")).toContain("COFFEE");
  });

  it("refuses a root inside the repository's tracked files", () => {
    const db = {} as Parameters<typeof createFileStore>[1];
    const inRepo = new URL("../src/import", import.meta.url).pathname;
    expect(() => createFileStore(inRepo, db)).toThrow(/git/);
  });
});
