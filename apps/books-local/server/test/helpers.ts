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
  type Role,
} from "@maslow/books-core";
import express, { type Express, type RequestHandler } from "express";
import { type AppOptions, createApp } from "../app.ts";
import { errorHandler } from "../errors.ts";
import type { Caller } from "../scope.ts";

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
  const served = await serve(createApp(db, { filesDir, ...opts }));
  return {
    db,
    base: served.base,
    workingId,
    mirrorId,
    filesDir,
    close: async () => {
      await served.close();
      await closeDatabase(db);
      await rm(filesDir, { recursive: true, force: true });
    },
  };
}

export interface Reply<T = unknown> {
  status: number;
  body: T;
}

export async function call<T = unknown>(
  h: Pick<Harness, "base">,
  method: string,
  path: string,
  body?: unknown,
): Promise<Reply<T>> {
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

/** An app on a random port: its address, and how to stop it. */
export async function serve(app: Express): Promise<{ base: string; close(): Promise<void> }> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * One request to `router`, mounted under `/api/companies/:companyId` as the app mounts it, by someone who has `role` in
 * the business (the local app is always the owner). Their actor is `test-<role>`.
 */
export async function callAs<T = unknown>(
  role: Role,
  router: RequestHandler,
  method: string,
  path: string,
  body?: unknown,
): Promise<Reply<T>> {
  const app = express();
  app.use(express.json());
  const scope: RequestHandler = (req, res, next) => {
    res.locals.company = { id: req.params.companyId };
    res.locals.caller = { actor: `test-${role}`, role } satisfies Caller;
    next();
  };
  app.use("/api/companies/:companyId", scope, router);
  app.use(errorHandler);
  const served = await serve(app);
  try {
    return await call<T>(served, method, path, body);
  } finally {
    await served.close();
  }
}
