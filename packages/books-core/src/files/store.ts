import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { files } from "../db/schema.ts";
import { NotFoundError } from "../ledger/errors.ts";

export interface StoredFile {
  id: string;
  sha256: string;
  fileName: string;
  mediaType: string;
  byteSize: number;
}

export interface FileStore {
  /** Stores `bytes` once per company: the same bytes again return the existing file (its first name). */
  put(companyId: string, bytes: Uint8Array, meta: { fileName: string; mediaType: string }): Promise<StoredFile>;
  read(companyId: string, fileId: string): Promise<{ bytes: Uint8Array; file: StoredFile }>;
  /** `<root>/<companyId>/<sha[0..2]>/<sha>.<ext>`. */
  pathFor(companyId: string, fileId: string): Promise<string>;
}

/** The maslow-books checkout; only its git-ignored `.data/` may hold uploaded files. */
const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

/** `BOOKS_FILES_DIR`, else `<maslow-books>/.data/files` (git-ignored). */
export function defaultFilesDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.BOOKS_FILES_DIR ?? join(REPO_ROOT, ".data", "files");
}

const inside = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep) && rel !== "..");
};

function assertOutsideTrackedFiles(rootDir: string): void {
  const root = resolve(rootDir);
  if (inside(root, REPO_ROOT) && !inside(root, join(REPO_ROOT, ".data"))) {
    throw new Error(`Files must not be stored inside the git-tracked repository (${root}); use .data/files`);
  }
}

const MEDIA_EXT: Record<string, string> = {
  "text/csv": "csv",
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
};

function extensionFor(fileName: string, mediaType: string): string {
  const fromName = extname(fileName).slice(1).toLowerCase();
  if (/^[a-z0-9]{1,8}$/.test(fromName)) return fromName;
  return MEDIA_EXT[mediaType] ?? "bin";
}

type FileRow = typeof files.$inferSelect;
const toStored = (r: FileRow): StoredFile => ({
  id: r.id,
  sha256: r.sha256,
  fileName: r.fileName,
  mediaType: r.mediaType,
  byteSize: r.byteSize,
});

/** Content-addressed file storage under `rootDir`, with one `files` row per company and hash. */
export function createFileStore(rootDir: string, db: BooksDb): FileStore {
  assertOutsideTrackedFiles(rootDir);
  const root = resolve(rootDir);
  const pathOf = (companyId: string, r: Pick<FileRow, "sha256" | "fileName" | "mediaType">): string =>
    join(root, companyId, r.sha256.slice(0, 2), `${r.sha256}.${extensionFor(r.fileName, r.mediaType)}`);
  const find = async (companyId: string, where: ReturnType<typeof eq>): Promise<FileRow | undefined> => {
    const [hit] = await db
      .select()
      .from(files)
      .where(and(eq(files.companyId, companyId), where));
    return hit;
  };
  const load = async (companyId: string, fileId: string): Promise<FileRow> => {
    const hit = await find(companyId, eq(files.id, fileId));
    if (!hit) throw new NotFoundError(`File ${fileId} not found`);
    return hit;
  };
  return {
    async put(companyId, bytes, meta) {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const existing = await find(companyId, eq(files.sha256, sha256));
      if (existing) return toStored(existing);
      const path = pathOf(companyId, { sha256, ...meta });
      await mkdir(dirname(path), { recursive: true });
      const temp = `${path}.${crypto.randomUUID()}.tmp`;
      await writeFile(temp, bytes);
      await rename(temp, path);
      const values = { id: crypto.randomUUID(), companyId, sha256, byteSize: bytes.length, ...meta };
      await db.insert(files).values(values).onConflictDoNothing();
      const stored = await find(companyId, eq(files.sha256, sha256));
      if (!stored) throw new Error(`File ${sha256} was not stored`);
      return toStored(stored);
    },
    async read(companyId, fileId) {
      const row = await load(companyId, fileId);
      return { bytes: new Uint8Array(await readFile(pathOf(companyId, row))), file: toStored(row) };
    },
    async pathFor(companyId, fileId) {
      return pathOf(companyId, await load(companyId, fileId));
    },
  };
}
