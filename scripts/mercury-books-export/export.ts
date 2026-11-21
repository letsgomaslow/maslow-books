// Export everything a Mercury Books replacement needs, using the read-only Books REST API.
//
//   node --env-file=.env.local scripts/mercury-books-export/export.ts [--start YYYY-MM-DD] [--end YYYY-MM-DD]
//        [--out DIR] [--only steps] [--force] [--books-id ID]
//
// Env: MERCURY_API_TOKEN (Read Only token, required), MERCURY_API_BASE (default https://api.mercury.com/api/v1).
// Plan and file list: docs/mercury-books/06-export-plan.md

import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createClient, HttpError, type BooksClient, type Query } from './client.ts';
import { chunk, countJsonl, existsSync, listFiles, monthWindows, relativeTo, sha256File, todayUtc, writeJson, writeJsonl, yearWindows } from './io.ts';
import type { JournalEntry, Ledger, SourceAccount } from './types.ts';
import { runChecks } from './verify.ts';

interface Ctx {
  client: BooksClient;
  out: string;
  start: string;
  end: string;
  force: boolean;
  scope: Query; // { booksId } when given
  ledgers: Ledger[];
  sourceAccounts: SourceAccount[];
  notes: Record<string, unknown>;
}

type Step = (ctx: Ctx) => Promise<number>;

const FULL_EXPAND = ['lineEntries', 'lineEntriesTransactions', 'lineEntriesOpposingLedgerIds', 'lineEntriesPaymentApplications', 'accrualSource', 'transfer', 'autocatResult'];
const EXPAND_FALLBACKS = [FULL_EXPAND, ['lineEntries', 'lineEntriesTransactions', 'autocatResult'], ['lineEntries']];

async function simpleList(ctx: Ctx, path: string, key: string, file: string, query: Query = {}): Promise<number> {
  const items = await ctx.client.getAll<unknown>(path, { ...ctx.scope, ...query }, key);
  writeJson(join(ctx.out, file), items);
  return items.length;
}

const instances: Step = async (ctx) => simpleList(ctx, '/books/instances', 'instances', 'instances.json', { limit: 1000, booksId: undefined });

const ledgers: Step = async (ctx) => {
  ctx.ledgers = await ctx.client.getAll<Ledger>('/books/ledgers', { ...ctx.scope, limit: 1000 }, 'ledgers');
  writeJson(join(ctx.out, 'ledgers.json'), ctx.ledgers);
  return ctx.ledgers.length;
};

const ledgerBalances: Step = async (ctx) => {
  const rows: unknown[] = [];
  for (const ids of chunk(ctx.ledgers.map((l) => l.id), 100)) {
    const res = await ctx.client.get<{ ledgerBalances: unknown[] }>('/books/ledger-balances', { ...ctx.scope, ledgerIds: ids, startDate: ctx.start, endDate: ctx.end });
    rows.push(...res.ledgerBalances);
  }
  writeJson(join(ctx.out, 'ledger-balances.json'), { startDate: ctx.start, endDate: ctx.end, ledgerBalances: rows });
  return rows.length;
};

const sourceAccounts: Step = async (ctx) => {
  const res = await ctx.client.get<{ sourceAccounts: SourceAccount[] }>('/books/source-accounts', ctx.scope);
  ctx.sourceAccounts = res.sourceAccounts;
  writeJson(join(ctx.out, 'source-accounts.json'), ctx.sourceAccounts);
  return ctx.sourceAccounts.length;
};

const tags: Step = async (ctx) =>
  (await simpleList(ctx, '/books/tag-groups', 'tagGroups', 'tag-groups.json', { limit: 1000 })) +
  (await simpleList(ctx, '/books/tags', 'tags', 'tags.json', { limit: 1000, includeDisabled: true }));

const rules: Step = async (ctx) => simpleList(ctx, '/books/rules', 'rules', 'rules.json', { limit: 100 });
const bills: Step = async (ctx) => simpleList(ctx, '/books/bills', 'bills', 'bills.json', { limit: 1000 });
const invoices: Step = async (ctx) => simpleList(ctx, '/books/invoices', 'invoices', 'invoices.json', { limit: 1000 });

/** Fetch one window of journal entries, stepping down to smaller expand sets if the API rejects one. */
async function fetchJournalEntries(ctx: Ctx, start: string, end: string): Promise<JournalEntry[]> {
  for (const expand of EXPAND_FALLBACKS) {
    try {
      const query = { ...ctx.scope, startDate: start, endDate: end, expand, limit: 1000, journalEntrySort: 'dateTimeAsc' };
      const rows = await ctx.client.getAll<JournalEntry>('/books/journal-entries', query, 'journalEntries');
      ctx.notes.journalEntryExpand = expand;
      return rows;
    } catch (err) {
      if (!(err instanceof HttpError && err.status === 400) || expand === EXPAND_FALLBACKS.at(-1)) throw err;
      console.warn(`  expand=${expand.join(',')} rejected (400); trying a smaller set`);
    }
  }
  return [];
}

const journalEntries: Step = async (ctx) => {
  let total = 0;
  for (const w of monthWindows(ctx.start, ctx.end)) {
    const file = join(ctx.out, 'journal-entries', `${w.label}.jsonl`);
    if (existsSync(file) && !ctx.force) {
      total += countJsonl(file);
      continue;
    }
    const rows = await fetchJournalEntries(ctx, w.start, w.end);
    writeJsonl(file, rows);
    console.log(`  journal-entries ${w.label}: ${rows.length}`);
    total += rows.length;
  }
  return total;
};

const transactions: Step = async (ctx) => {
  let total = 0;
  for (const acct of ctx.sourceAccounts) {
    for (const w of yearWindows(ctx.start, ctx.end)) {
      const file = join(ctx.out, 'transactions', acct.id, `${w.label}.jsonl`);
      if (existsSync(file) && !ctx.force) {
        total += countJsonl(file);
        continue;
      }
      const rows: unknown[] = [];
      for (const reviewStatus of ['reviewed', 'unreviewed']) {
        const q = { ...ctx.scope, sourceAccountId: acct.id, startDate: w.start, endDate: w.end, reviewStatus, enrich: true };
        rows.push(...(await ctx.client.getAll<unknown>('/books/transactions', q, 'transactions')));
      }
      writeJsonl(file, rows);
      total += rows.length;
    }
  }
  return total;
};

const REPORTS: Array<[string, string]> = [
  ['profit-and-loss', '/books/reports/profit-and-loss'],
  ['balance-sheet', '/books/reports/balance-sheet'],
  ['cash-flow', '/books/reports/cash-flow'],
];

const reports: Step = async (ctx) => {
  let files = 0;
  for (const w of yearWindows(ctx.start, ctx.end)) {
    for (const [name, path] of REPORTS) {
      const query: Query = { ...ctx.scope, startDate: w.start, endDate: w.end, period: 'monthly' };
      if (name !== 'cash-flow') query.includeEmpty = true;
      writeJson(join(ctx.out, 'reports', `${name}_${w.label}.json`), await ctx.client.get(path, query));
      files++;
    }
  }
  return files;
};

// Order matters: ledgers and source accounts populate ctx for later steps.
const STEPS: Record<string, Step> = { instances, ledgers, 'ledger-balances': ledgerBalances, 'source-accounts': sourceAccounts, tags, rules, 'journal-entries': journalEntries, transactions, bills, invoices, reports };
const PREREQS: Record<string, string> = { 'ledger-balances': 'ledgers', transactions: 'source-accounts' };

/** Earliest journal entry date, used as the default --start. */
async function detectStart(client: BooksClient, scope: Query): Promise<string> {
  const res = await client.get<{ journalEntries: JournalEntry[] }>('/books/journal-entries', { ...scope, limit: 1, journalEntrySort: 'dateTimeAsc' });
  const first = res.journalEntries[0]?.datetime;
  if (!first) throw new Error('No journal entries found; pass --start explicitly.');
  return first.slice(0, 10);
}

function readConfig() {
  const { values } = parseArgs({
    options: { start: { type: 'string' }, end: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' }, force: { type: 'boolean', default: false }, 'books-id': { type: 'string' } },
  });
  const token = process.env.MERCURY_API_TOKEN;
  if (!token) throw new Error('MERCURY_API_TOKEN is not set. Create a Read Only token in Mercury → Settings → API Tokens and put it in .env.local.');
  const baseUrl = process.env.MERCURY_API_BASE ?? 'https://api.mercury.com/api/v1';
  const end = values.end ?? todayUtc();
  const out = values.out ?? join('.data', 'mercury-books-export', todayUtc());
  const only = values.only ? values.only.split(',').map((s) => s.trim()) : Object.keys(STEPS);
  const unknown = only.filter((s) => !STEPS[s]);
  if (unknown.length) throw new Error(`Unknown step(s): ${unknown.join(', ')}. Valid: ${Object.keys(STEPS).join(', ')}`);
  return { token, baseUrl, start: values.start, end, out, only, force: values.force ?? false, booksId: values['books-id'] };
}

function writeManifest(ctx: Ctx, cfg: ReturnType<typeof readConfig>, counts: Record<string, number>, checks: unknown): void {
  const files = listFiles(ctx.out).filter((f) => !f.endsWith('manifest.json'));
  writeJson(join(ctx.out, 'manifest.json'), {
    exportedAt: new Date().toISOString(),
    apiBase: cfg.baseUrl,
    range: { start: ctx.start, end: ctx.end },
    steps: cfg.only,
    counts,
    requests: ctx.client.requestCount(),
    notes: ctx.notes,
    checks,
    files: files.map((f) => ({ path: relativeTo(ctx.out, f), sha256: sha256File(f) })),
  });
}

async function main(): Promise<void> {
  const cfg = readConfig();
  const client = createClient({ baseUrl: cfg.baseUrl, token: cfg.token, log: (m) => console.warn(m) });
  const scope: Query = { booksId: cfg.booksId };
  const start = cfg.start ?? (await detectStart(client, scope));
  const ctx: Ctx = { client, out: cfg.out, start, end: cfg.end, force: cfg.force, scope, ledgers: [], sourceAccounts: [], notes: {} };
  console.log(`Exporting Mercury Books ${start} → ${cfg.end} into ${cfg.out}`);
  const toRun = new Set(cfg.only.flatMap((s) => (PREREQS[s] ? [PREREQS[s], s] : [s])));
  const counts: Record<string, number> = {};
  for (const [name, step] of Object.entries(STEPS)) {
    if (!toRun.has(name)) continue;
    counts[name] = await step(ctx);
    console.log(`✔ ${name}: ${counts[name]}`);
  }
  const checks = runChecks(cfg.out);
  writeManifest(ctx, cfg, counts, checks.summary);
  console.log(`\nChecks: ${checks.summary.passed ? 'PASSED' : 'FAILED'} — see ${join(cfg.out, 'verify-report.md')}`);
  if (!checks.summary.passed) process.exitCode = 2;
}

main().catch((err: unknown) => {
  console.error(`\nExport failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
