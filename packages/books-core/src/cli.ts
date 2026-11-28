#!/usr/bin/env node
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { and, eq, isNotNull } from "drizzle-orm";
import {
  type BooksDb,
  backfillFromMirror,
  closeDatabase,
  compareWithMercury,
  createCompany,
  type DetectResult,
  detectCleanupTasks,
  formatCents,
  ImportError,
  type ImportMode,
  type ImportSummary,
  importMercuryExport,
  type LineKey,
  type MercuryChange,
  type MercuryChangeReport,
  openDatabase,
  type ParityResult,
  readMercuryExport,
  reportMercuryChanges,
  schema,
  type TaskRow,
} from "./index.ts";

/** The names the CLI gives the companies it creates (and the only way to find them in a database without roles). */
const LEGACY_NAMES: Record<ImportMode, string> = { working: "Working books", mirror: "Mercury mirror" };
const ACTOR = "cli";
const MAX_MISMATCHES_SHOWN = 20;
/** `<maslow-books>/.data/books.db`, resolved from this file so it does not depend on the cwd. */
const DEFAULT_DATA_DIR = fileURLToPath(new URL("../../../.data/books.db", import.meta.url));

class UsageError extends Error {}

const USAGE = `Usage:
  books import --mode mirror|working --export <dir> [--data-dir <dir>]
  books parity --export <dir>
  books changes --export <dir> [--data-dir <dir>]
  books tasks [--as-of YYYY-MM-DD] [--data-dir <dir>]
  books backfill [--data-dir <dir>]
Global: --verbose (print stack traces)`;

const OPTIONS = {
  mode: { type: "string" },
  export: { type: "string" },
  "data-dir": { type: "string" },
  "as-of": { type: "string" },
  verbose: { type: "boolean", default: false },
} as const;

function required(value: string | undefined, flag: string): string {
  if (!value) throw new UsageError(`missing --${flag}`);
  return value;
}

/**
 * The company holding Mercury role `role`. Companies are found by `mercury_role`, so the owner may rename the
 * working books; a database from before roles existed (no row has one) is matched once by the old name and kind,
 * and that row gets the role.
 */
async function findMercuryCompany(db: BooksDb, role: ImportMode): Promise<string | null> {
  const { companies } = schema;
  const [byRole] = await db.select({ id: companies.id }).from(companies).where(eq(companies.mercuryRole, role));
  if (byRole) return byRole.id;
  const [anyRole] = await db.select({ id: companies.id }).from(companies).where(isNotNull(companies.mercuryRole));
  if (anyRole) return null;
  const [byName] = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.name, LEGACY_NAMES[role]), eq(companies.kind, role)));
  if (!byName) return null;
  await db.update(companies).set({ mercuryRole: role }).where(eq(companies.id, byName.id));
  return byName.id;
}

async function findOrCreateCompany(db: BooksDb, role: ImportMode, booksStartDate: string): Promise<string> {
  const found = await findMercuryCompany(db, role);
  if (found) return found;
  const input = { name: LEGACY_NAMES[role], booksStartDate, kind: role, mercuryRole: role };
  return (await createCompany(db, input, ACTOR)).id;
}

/** Calendar date (UTC) of the earliest journal entry in the export. */
async function earliestEntryDate(exportDir: string): Promise<string> {
  const { journalEntries } = await readMercuryExport(exportDir);
  if (journalEntries.length === 0) throw new Error(`export ${exportDir} has no journal entries`);
  const dates = journalEntries.map((e) => new Date(e.datetime).toISOString().slice(0, 10));
  // biome-ignore lint/complexity/useMathMinMax: ISO date strings, not numbers (Math.min would give NaN)
  return dates.reduce((a, b) => (b < a ? b : a));
}

async function importInto(db: BooksDb, mode: ImportMode, exportDir: string): Promise<ImportSummary> {
  const companyId = await findOrCreateCompany(db, mode, await earliestEntryDate(exportDir));
  return importMercuryExport(db, { exportDir, companyId, mode, actor: ACTOR });
}

function formatSummary(s: ImportSummary): string {
  const rows: [string, string | number][] = [
    ["ledgers", s.ledgers],
    ["sourceAccounts", s.sourceAccounts],
    ["entries", s.entries],
    ["lines", s.lines],
    ["bankTransactions", s.bankTransactions],
    ["invoices", s.invoices],
    ["skippedExisting", s.skippedExisting],
    ["insertedIntoLockedPeriod", s.insertedIntoLockedPeriod],
    ["closeDate", s.closeDate ?? "(none)"],
    ["replacedExisting", String(s.replacedExisting)],
    ...Object.entries(s.skipped).map(([k, v]): [string, number] => [`skipped.${k}`, v]),
  ];
  return rows.map(([k, v]) => `${k.padEnd(28)}${v}`).join("\n");
}

async function cmdImport(values: { mode?: string; export?: string; "data-dir"?: string }): Promise<string> {
  const mode = required(values.mode, "mode");
  if (mode !== "mirror" && mode !== "working") throw new UsageError(`--mode must be mirror or working, got "${mode}"`);
  const exportDir = resolve(required(values.export, "export"));
  const dataDir = resolve(values["data-dir"] ?? DEFAULT_DATA_DIR);
  await mkdir(dirname(dataDir), { recursive: true });
  const db = await openDatabase({ dataDir });
  try {
    return `Import (${mode}) into ${dataDir}\n${formatSummary(await importInto(db, mode, exportDir))}`;
  } finally {
    await closeDatabase(db);
  }
}

function formatParity(r: ParityResult): string {
  const lines = Object.entries(r.byReport).map(
    ([name, c]) => `${name.padEnd(16)}checked ${c.checked}, mismatched ${c.mismatched}`,
  );
  lines.push(`TOTAL: ${r.checked} cells checked, ${r.mismatches.length} mismatches`);
  for (const m of r.mismatches.slice(0, MAX_MISMATCHES_SHOWN)) {
    lines.push(
      `  ${m.report} ${m.column} [${m.field}] ${m.row}: mercury ${formatCents(m.mercury)} vs ours ${formatCents(m.ours)}`,
    );
  }
  if (r.mismatches.length > MAX_MISMATCHES_SHOWN)
    lines.push(`  ... ${r.mismatches.length - MAX_MISMATCHES_SHOWN} more`);
  return lines.join("\n");
}

async function cmdParity(values: { export?: string }): Promise<{ output: string; ok: boolean }> {
  const exportDir = resolve(required(values.export, "export"));
  const db = await openDatabase();
  try {
    const companyId = await findOrCreateCompany(db, "mirror", await earliestEntryDate(exportDir));
    await importMercuryExport(db, { exportDir, companyId, mode: "mirror", actor: ACTOR });
    const result = await compareWithMercury(db, companyId, exportDir);
    return { output: formatParity(result), ok: result.mismatches.length === 0 };
  } finally {
    await closeDatabase(db);
  }
}

/**
 * The words a task title had before Wave 2 (CLI output keeps them, spec §5.3): the stored title carries the owner words,
 * and its interpolated tail (a description, ledger name or date) is the same in both, so only the lead is swapped.
 */
const LEGACY_LEADS = new Map<string, [owner: string, legacy: string]>([
  [
    "cardPaymentToCardPayable",
    ["Card payment added to the card's balance: ", "Card payment posted to card liability: "],
  ],
  ["clearingBalanceNonZero", ["Transfers that don't match up: ", "Clearing balance not zero: "]],
  ["debtWithoutOrigination", ["Debt with no recorded borrowing: ", "Debt with no origination: "]],
  ["automatedEquityCategorization", ["Owner money categorized automatically: ", "Equity categorized automatically: "]],
  ["mercuryStatementMismatch", ["Doesn't match the bank: ", "Mercury's statement doesn't match the books: "]],
]);

export function legacyTitle(kind: string, title: string): string {
  const leads = LEGACY_LEADS.get(kind);
  if (!leads) return title;
  const [owner, legacy] = leads;
  return title.startsWith(owner) ? legacy + title.slice(owner.length) : title;
}

function formatTasks(open: TaskRow[], r: DetectResult, asOf: string): string {
  const byKind = new Map<string, TaskRow[]>();
  for (const t of open) byKind.set(t.kind, [...(byKind.get(t.kind) ?? []), t]);
  const lines = [
    `Cleanup tasks as of ${asOf}: ${open.length} open (${r.created} created, ${r.reopened} reopened, ${r.autoResolved} auto-resolved)`,
  ];
  for (const [kind, rows] of [...byKind].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push("", `${kind} (${rows.length})`);
    for (const t of rows)
      lines.push(`  ${t.periodDate ?? "          "}  ${legacyTitle(t.kind, t.title)}${amountSuffix(t.detail)}`);
  }
  return lines.join("\n");
}

function amountSuffix(detail: unknown): string {
  const cents = (detail as { amountCents?: unknown } | null)?.amountCents;
  return typeof cents === "string" ? `  [${formatCents(BigInt(cents))}]` : "";
}

async function workingCompanyId(db: BooksDb): Promise<string> {
  const id = await findMercuryCompany(db, "working");
  if (!id) throw new Error(`no working books yet; run "books import --mode working" first`);
  return id;
}

async function cmdTasks(values: { "as-of"?: string; "data-dir"?: string }): Promise<string> {
  const asOf = values["as-of"] ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new UsageError(`--as-of must be YYYY-MM-DD, got "${asOf}"`);
  const db = await openDatabase({ dataDir: resolve(values["data-dir"] ?? DEFAULT_DATA_DIR) });
  try {
    const result = await detectCleanupTasks(db, await workingCompanyId(db), { asOf });
    return formatTasks(result.open, result, asOf);
  } finally {
    await closeDatabase(db);
  }
}

const KIND_LABELS: Record<MercuryChange["kind"], string> = {
  recategorized: "recategorized",
  editedInApp: "edited in the app",
  missingFromExport: "missing from the export",
};

const formatLines = (lines: LineKey[]): string =>
  lines.length === 0
    ? "(none)"
    : lines.map((l) => `${l.ledgerCode} ${l.ledgerName} ${formatCents(l.amountCents)}`).join(", ");

function formatChange(c: MercuryChange): string {
  const theirs = c.kind === "missingFromExport" ? "(not in the export)" : formatLines(c.theirs);
  const flags = c.locked ? `${c.kind}, locked` : c.kind;
  return `  ${c.date} ${c.description ?? "(no description)"}  ours: ${formatLines(c.ours)}  →  Mercury: ${theirs}  [${flags}]`;
}

/** One line per change, then the counts (`<n> changes` first). */
function formatChanges(r: MercuryChangeReport): string {
  const lines = [`Mercury changes to the working books since ${r.since} (export through ${r.exportEnd})`];
  lines.push(...r.changes.map(formatChange));
  const byKind = (Object.keys(KIND_LABELS) as MercuryChange["kind"][]).map(
    (k) => `${r.changes.filter((c) => c.kind === k).length} ${KIND_LABELS[k]}`,
  );
  const n = r.newInExport;
  const range = n.firstDate ? ` (${n.firstDate} to ${n.lastDate})` : "";
  lines.push(`${r.changes.length} changes (${byKind.join(", ")}); ${r.unchanged} unchanged`);
  lines.push(`${n.count} new in the export${range}, not imported into the working books`);
  return lines.join("\n");
}

async function cmdChanges(values: { export?: string; "data-dir"?: string }): Promise<string> {
  const exportDir = resolve(required(values.export, "export"));
  const db = await openDatabase({ dataDir: resolve(values["data-dir"] ?? DEFAULT_DATA_DIR) });
  try {
    return formatChanges(await reportMercuryChanges(db, await workingCompanyId(db), exportDir));
  } finally {
    await closeDatabase(db);
  }
}

/** After the Dec 28 mirror refresh: fills the Mercury comparison rows a daily pull missed from the mirror. */
async function cmdBackfill(values: { "data-dir"?: string }): Promise<string> {
  const db = await openDatabase({ dataDir: resolve(values["data-dir"] ?? DEFAULT_DATA_DIR) });
  try {
    const companyId = await workingCompanyId(db);
    const mirrorId = await findMercuryCompany(db, "mirror");
    if (!mirrorId) throw new Error("no Mercury mirror in this data folder");
    const { filled } = await backfillFromMirror(db, companyId, mirrorId);
    return `Filled ${filled} Mercury categorizations from the mirror`;
  } finally {
    await closeDatabase(db);
  }
}

/** Runs the CLI; returns the process exit code. */
export async function main(argv: string[]): Promise<number> {
  let verbose = argv.includes("--verbose");
  try {
    const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
    verbose = values.verbose;
    switch (positionals[0]) {
      case "import":
        console.log(await cmdImport(values));
        return 0;
      case "parity": {
        const { output, ok } = await cmdParity(values);
        console.log(output);
        return ok ? 0 : 1;
      }
      case "tasks":
        console.log(await cmdTasks(values));
        return 0;
      case "changes":
        console.log(await cmdChanges(values));
        return 0;
      case "backfill":
        console.log(await cmdBackfill(values));
        return 0;
      default:
        throw new UsageError(positionals[0] ? `unknown command "${positionals[0]}"` : "missing command");
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const oneLine = message.split("\n")[0] ?? message;
    console.error(`books: ${oneLine}${e instanceof UsageError ? " (see usage below)" : ""}`);
    if (e instanceof UsageError) console.error(USAGE);
    if (e instanceof ImportError && e.details) console.error(formatChanges(e.details.report));
    if (verbose && e instanceof Error && e.stack) console.error(e.stack);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
