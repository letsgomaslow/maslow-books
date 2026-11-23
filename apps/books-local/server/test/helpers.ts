import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BooksDb,
  closeDatabase,
  createCompany,
  type ImportMode,
  importMercuryExport,
  listJournalEntries,
  listTransactions,
  openDatabase,
} from "@maslow/books-core";
import { type AppOptions, createApp } from "../app.ts";

export const FIXTURE = fileURLToPath(
  new URL("../../../../packages/books-core/test/fixtures/mercury-export-mini", import.meta.url),
);

export interface Harness {
  db: BooksDb;
  base: string;
  workingId: string;
  mirrorId: string;
  /** A temp dir of this harness's own for uploaded files (never `.data/files`); removed on close. */
  filesDir: string;
  close(): Promise<void>;
}

async function importInto(db: BooksDb, name: string, mode: ImportMode): Promise<string> {
  const { id } = await createCompany(db, { name, booksStartDate: "2025-01-01", kind: mode, mercuryRole: mode }, "test");
  await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode, actor: "test" });
  return id;
}

/**
 * An in-memory database seeded with both fixture imports (working and mirror), served on a random port, with
 * uploaded files under a temp dir of its own.
 */
export async function startHarness(opts: AppOptions = {}): Promise<Harness> {
  const db = await openDatabase();
  const workingId = await importInto(db, "Working books", "working");
  const mirrorId = await importInto(db, "Mercury mirror", "mirror");
  const filesDir = await mkdtemp(join(tmpdir(), "books-local-files-"));
  const server: Server = await new Promise((resolve) => {
    const s = createApp(db, { filesDir, ...opts }).listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    db,
    base,
    workingId,
    mirrorId,
    filesDir,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await closeDatabase(db);
      await rm(filesDir, { recursive: true, force: true });
    },
  };
}

export interface Reply<T = unknown> {
  status: number;
  body: T;
}

export async function call<T = unknown>(h: Harness, method: string, path: string, body?: unknown): Promise<Reply<T>> {
  const res = await fetch(`${h.base}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

export type ErrorBody = { error: { code: string; message: string; details?: unknown } };

/** Entry id of the first transaction whose description starts with `prefix`. */
export async function transactionEntryId(db: BooksDb, companyId: string, prefix: string): Promise<string> {
  const { rows } = await listTransactions(db, companyId, {});
  const row = rows.find((r) => r.description.startsWith(prefix));
  if (!row) throw new Error(`no transaction starting "${prefix}"`);
  return row.entryId;
}

export async function journalEntryId(db: BooksDb, companyId: string, prefix: string): Promise<string> {
  const { rows } = await listJournalEntries(db, companyId, {});
  const row = rows.find((r) => r.description.startsWith(prefix));
  if (!row) throw new Error(`no journal entry starting "${prefix}"`);
  return row.entryId;
}
