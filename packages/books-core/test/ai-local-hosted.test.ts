// Ruling R13: the hosted app never uses the local model provider. A server can't reach the owner's computer, and a
// user-set address on a server is a request-forgery hole. Passes trivially until apps/books-cloud exists: it only reads
// source text, so after the H2a rebase a books-cloud test should also build the hosted registry and find no provider
// of kind "local" (local-model plan, Task 11).
import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CLOUD = fileURLToPath(new URL("../../../apps/books-cloud/", import.meta.url));
const FORBIDDEN = [
  "createLocalModelProvider",
  "isLocalModelProvider",
  "loadLocalModelSettings",
  'kind: "local"',
  // books-local's provider list registers the local model, and its start-up loads its settings.
  "aiProvidersFromEnv",
  "books-local/server/main",
];

/** Every `.ts`/`.tsx` file under `dir` (not `node_modules`); a missing folder has none. */
async function sourceFiles(dir: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== "node_modules") files.push(...(await sourceFiles(path)));
    else if (entry.isFile() && /\.tsx?$/.test(entry.name)) files.push(path);
  }
  return files;
}

describe("hosted (books-cloud)", () => {
  it("books-cloud never uses the local provider", async () => {
    const offenders: string[] = [];
    for (const file of await sourceFiles(CLOUD)) {
      const text = await readFile(file, "utf8");
      if (FORBIDDEN.some((word) => text.includes(word))) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
