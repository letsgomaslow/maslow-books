import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, ledgers } from "../src/db/schema.ts";
import { createFileStore, type FileStore } from "../src/files/store.ts";
import {
  createCompany,
  createSourceAccount,
  type Extractor,
  type ExtractResult,
  type NormalizedRow,
  type SourceAccountKind,
  type StatementBalances,
  type StatementKind,
  stageRows,
  stageStatement,
} from "../src/index.ts";

/** A row builder: `row("2026-03-03", "COFFEE", -450n)`; the index is the row's position when staged. */
export function row(date: string, description: string, amountCents: bigint, more: Partial<NormalizedRow> = {}) {
  return { index: 0, date, description, amountCents, runningBalanceCents: null, bankRef: null, page: null, ...more };
}

/** Rows numbered in order, with statement balances that tie out from `beginningCents`. */
export function tiedOut(
  rows: NormalizedRow[],
  kind: StatementKind = "bank",
  beginningCents = 0n,
): { rows: NormalizedRow[]; balances: StatementBalances } {
  const numbered = rows.map((r, i) => ({ ...r, index: i }));
  const sum = numbered.reduce((acc, r) => acc + r.amountCents, 0n);
  const dates = numbered.map((r) => r.date).sort();
  return {
    rows: numbered,
    balances: {
      periodStart: dates[0] ?? null,
      periodEnd: dates.at(-1) ?? null,
      beginningCents,
      endingCents: kind === "bank" ? beginningCents + sum : beginningCents - sum,
      source: "file",
    },
  };
}

/** A hand-made extractor (the CSV and PDF parsers arrive in Tasks 15–16). */
export function extractRows(rows: NormalizedRow[], kind: StatementKind = "bank", beginningCents = 0n) {
  const { rows: numbered, balances } = tiedOut(rows, kind, beginningCents);
  return async (): Promise<ExtractResult> => ({
    kind: "rows",
    rows: numbered,
    balances,
    warnings: [],
    extractor: "csv",
  });
}

export interface Books {
  db: BooksDb;
  companyId: string;
  store: FileStore;
  /** Ledger id by sort code. */
  ledger(code: string): Promise<string>;
  /** A new account; `last4` is optional (OFX files are matched by it, ruling R5). */
  account(name: string, kind: SourceAccountKind, opts?: { last4?: string }): Promise<{ id: string; ledgerId: string }>;
  /** Stages `rows` (tied out) for `accountId` through `stageRows` (no file). */
  stage(
    accountId: string,
    rows: NormalizedRow[],
    opts?: {
      kind?: StatementKind;
      format?: "csv" | "pdf" | "mercuryApi" | "ofx";
      beginningCents?: bigint;
      /** Replaces the tied-out balances, so a batch can stage without them. */
      balances?: StatementBalances;
    },
  ): Promise<string>;
  /** Stages `rows` as a file of `bytes` through `stageStatement`. */
  upload(accountId: string, bytes: string, rows: NormalizedRow[], kind?: StatementKind): Promise<string>;
  auditCount(action: string): Promise<number>;
  close(): Promise<void>;
}

export async function ledgerByCode(db: BooksDb, companyId: string, code: string): Promise<string> {
  const [hit] = await db
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, code)));
  if (!hit) throw new Error(`No ledger ${code}`);
  return hit.id;
}

/** Wraps an existing company (a starter business, or a Mercury import) with the import helpers. */
export async function booksFor(db: BooksDb, companyId: string): Promise<Books> {
  const filesDir = await mkdtemp(join(tmpdir(), "books-files-"));
  const store = createFileStore(filesDir, db);
  return {
    db,
    companyId,
    store,
    ledger: (code) => ledgerByCode(db, companyId, code),
    async account(name, kind, opts = {}) {
      const view = await createSourceAccount(db, companyId, { name, kind, ...opts }, "test");
      return { id: view.id, ledgerId: view.ledgerId ?? "" };
    },
    async stage(accountId, rows, opts = {}) {
      const kind = opts.kind ?? "bank";
      const tied = tiedOut(rows, kind, opts.beginningCents ?? 0n);
      const numbered = tied.rows;
      const balances = opts.balances ?? tied.balances;
      const format = opts.format ?? "csv";
      const extractor: Extractor = format === "pdf" ? "pdfLocal" : format;
      const input = { sourceAccountId: accountId, statementKind: kind, format, extractor, rows: numbered, balances };
      return (await stageRows(db, companyId, input, "test")).batchId;
    },
    async upload(accountId, bytes, rows, kind = "bank") {
      const input = {
        sourceAccountId: accountId,
        statementKind: kind,
        fileName: "statement.csv",
        mediaType: "text/csv",
        bytes: new TextEncoder().encode(bytes),
      };
      return (await stageStatement(db, store, companyId, input, extractRows(rows, kind), "test")).batchId;
    },
    async auditCount(action) {
      return db.$count(auditLog, and(eq(auditLog.companyId, companyId), eq(auditLog.action, action)));
    },
    close: () => rm(filesDir, { recursive: true, force: true }),
  };
}

/** A new business with the starter chart (19000, 19300, 43600, 59900 …) and a books start of 2025-01-01. */
export async function starterBooks(db: BooksDb): Promise<Books> {
  const { id } = await createCompany(db, { name: "Acme", booksStartDate: "2025-01-01", chart: "starter" });
  return booksFor(db, id);
}
