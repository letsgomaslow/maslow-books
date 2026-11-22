import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

const TEMP_PREFIX = "maslow-books-e2e-";

/** A new, empty directory for one test's data (always under the OS temp dir, never `.data/`). */
export async function makeTempDir(): Promise<string> {
  return mkdtemp(join(await realpath(tmpdir()), TEMP_PREFIX));
}

/** Throws unless `path` is inside the OS temp dir: the e2e suite must never open the real `.data/` books. */
export async function assertUnderTemp(path: string): Promise<void> {
  // The parent exists (a `makeTempDir` dir); resolve symlinks such as macOS /tmp -> /private/tmp on both sides.
  const real = join(await realpath(dirname(resolve(path))), basename(path));
  const rel = relative(await realpath(tmpdir()), real);
  if (rel === "" || rel.startsWith("..") || rel.startsWith(sep)) {
    throw new Error(`refusing to use ${path}: e2e data dirs must live under the OS temp dir`);
  }
}
