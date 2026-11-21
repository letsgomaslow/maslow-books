// Offline checks over an export folder. Run automatically by export.ts, or on its own:
//   node scripts/mercury-books-export/verify.ts <export-dir>
// Checks 1-4 decide whether the export is complete; the quality section describes Mercury's books.

import { join } from 'node:path';
import { existsSync, listFiles, readJson, readJsonl, toCents, writeJson, writeJsonl, writeText } from './io.ts';
import { buildLabels } from './labels.ts';
import type { BooksTransaction, JournalEntry, Ledger, LedgerBalance } from './types.ts';

interface Check {
  name: string;
  passed: boolean | 'skipped';
  detail: string;
  failures?: unknown[];
}

const signedCents = (amount: number, side: 'debit' | 'credit') => (side === 'debit' ? 1 : -1) * toCents(amount);

function loadJournalEntries(dir: string): JournalEntry[] {
  return listFiles(join(dir, 'journal-entries')).filter((f) => f.endsWith('.jsonl')).flatMap((f) => readJsonl<JournalEntry>(f));
}

function checkBalanced(entries: JournalEntry[]): Check {
  const bad = entries.filter((je) => (je.lineEntries ?? []).reduce((s, l) => s + signedCents(l.amount, l.debitCredit), 0) !== 0);
  const missingLines = entries.filter((je) => !je.lineEntries).length;
  return {
    name: 'Every journal entry balances',
    passed: bad.length === 0 && missingLines === 0,
    detail: `${entries.length} entries, ${bad.length} unbalanced, ${missingLines} without line entries`,
    failures: bad.slice(0, 20).map((je) => ({ id: je.id, datetime: je.datetime, description: je.description })),
  };
}

/** Exported activity per ledger in debit-positive cents. */
function activityByLedger(entries: JournalEntry[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const je of entries) {
    for (const l of je.lineEntries ?? []) totals.set(l.ledgerId, (totals.get(l.ledgerId) ?? 0) + signedCents(l.amount, l.debitCredit));
  }
  return totals;
}

/**
 * Books never posts to Retained Earnings / Current Year Earnings; it computes them from net income
 * (calendar fiscal year assumed). Return their expected credit-side activity so the tie-out can compare like with like.
 */
function computedEquityActivity(entries: JournalEntry[], ledgers: Ledger[], endDate: string): Map<string, number> {
  const typeOf = new Map(ledgers.map((l) => [l.id, l.type]));
  const yearStart = `${endDate.slice(0, 4)}-01-01`;
  let priorYears = 0;
  let currentYear = 0;
  for (const je of entries) {
    for (const l of je.lineEntries ?? []) {
      if (!['revenue', 'expense'].includes(typeOf.get(l.ledgerId) ?? '')) continue;
      const credit = -signedCents(l.amount, l.debitCredit); // net income is credit-positive
      je.datetime.slice(0, 10) < yearStart ? (priorYears += credit) : (currentYear += credit);
    }
  }
  const out = new Map<string, number>();
  for (const l of ledgers) {
    // Stored debit-positive like activityByLedger, so the natural-side flip below applies to them too.
    if (l.requiredLedgerPurpose === 'retainedEarnings') out.set(l.id, -priorYears);
    if (l.requiredLedgerPurpose === 'currentYearEarnings') out.set(l.id, -currentYear);
  }
  return out;
}

// Books may report balances on the ledger's natural side or debit-positive; accept either, but record which matched.
function checkLedgerTieOut(dir: string, entries: JournalEntry[], ledgers: Ledger[]): Check {
  const file = join(dir, 'ledger-balances.json');
  if (!existsSync(file)) return { name: 'Ledger tie-out', passed: 'skipped', detail: 'ledger-balances.json not exported' };
  const { endDate, ledgerBalances: balances } = readJson<{ endDate: string; ledgerBalances: LedgerBalance[] }>(file);
  const side = new Map(ledgers.map((l) => [l.id, l.debitCredit]));
  const activity = new Map([...activityByLedger(entries), ...computedEquityActivity(entries, ledgers, endDate)]);
  const conventions = { natural: 0, debitPositive: 0 };
  const failures: unknown[] = [];
  for (const b of balances) {
    const delta = toCents(b.closingBalance) - toCents(b.openingBalance);
    const debitPositive = activity.get(b.ledgerId) ?? 0;
    const natural = side.get(b.ledgerId) === 'credit' ? -debitPositive : debitPositive;
    if (delta === natural) conventions.natural++;
    else if (delta === debitPositive) conventions.debitPositive++;
    else failures.push({ ledgerId: b.ledgerId, booksDeltaCents: delta, exportedActivityCents: natural });
  }
  return {
    name: 'Ledger tie-out (opening + exported activity = closing)',
    passed: failures.length === 0,
    detail: `${balances.length} ledgers; matched ${conventions.natural} natural-side, ${conventions.debitPositive} debit-positive; ${failures.length} mismatched`,
    failures,
  };
}

function checkTransactionLinks(dir: string, entries: JournalEntry[]): Check {
  const ids = new Set(entries.map((je) => je.id));
  const txns = listFiles(join(dir, 'transactions')).flatMap((f) => readJsonl<BooksTransaction>(f));
  if (!txns.length) return { name: 'Transaction links', passed: 'skipped', detail: 'no transactions exported' };
  const orphans = txns.filter((t) => t.journalEntryId && !ids.has(t.journalEntryId));
  return {
    name: 'Every posted bank transaction has its journal entry in the export',
    passed: orphans.length === 0,
    detail: `${txns.length} transactions, ${orphans.length} pointing at a missing journal entry`,
    failures: orphans.slice(0, 20).map((t) => ({ id: t.id, journalEntryId: t.journalEntryId })),
  };
}

interface ReportRow {
  name?: string;
  type?: string;
  totalAmounts?: number[];
  amounts?: number[];
}

function lastTotal(rows: ReportRow[], pattern: RegExp): number | undefined {
  const row = rows.find((r) => pattern.test(`${r.type ?? ''} ${r.name ?? ''}`));
  const values = row?.totalAmounts ?? row?.amounts;
  return values?.length ? values[values.length - 1] : undefined;
}

function checkBalanceSheet(dir: string): Check {
  const files = listFiles(join(dir, 'reports')).filter((f) => f.includes('balance-sheet_')).sort();
  const name = 'Balance sheet balances (latest column)';
  if (!files.length) return { name, passed: 'skipped', detail: 'no balance sheet exported' };
  const rows = readJson<{ rows?: ReportRow[] }>(files[files.length - 1]).rows ?? [];
  const [a, l, e] = [/asset/i, /liabilit/i, /equity/i].map((p) => lastTotal(rows, p));
  if (a === undefined || l === undefined || e === undefined) return { name, passed: 'skipped', detail: 'report shape not recognized; compare manually' };
  const diff = toCents(a) - toCents(l) - toCents(e);
  return { name, passed: diff === 0, detail: `assets ${a}, liabilities ${l}, equity ${e}, difference ${diff / 100}` };
}

function qualityFindings(dir: string, entries: JournalEntry[], ledgers: Ledger[]) {
  const watch = ledgers.filter((l) => /transfersBetweenAccounts|uncategorized/i.test(l.subType) || /uncat|accountTransfers/i.test(l.requiredLedgerPurpose ?? ''));
  const file = join(dir, 'ledger-balances.json');
  const balances = existsSync(file) ? readJson<{ ledgerBalances: LedgerBalance[] }>(file).ledgerBalances : [];
  const closing = new Map(balances.map((b) => [b.ledgerId, b.closingBalance]));
  const tally = (key: (je: JournalEntry) => string) =>
    entries.reduce<Record<string, number>>((acc, je) => ((acc[key(je)] = (acc[key(je)] ?? 0) + 1), acc), {});
  return {
    nonZeroClearingOrUncategorized: watch.filter((l) => toCents(closing.get(l.id) ?? 0) !== 0).map((l) => ({ ledger: l.name, closingBalance: closing.get(l.id) })),
    byCreationSource: tally((je) => je.creationSource ?? 'unknown'),
    byAutocatMethod: tally((je) => je.autocatResult?.method ?? 'none'),
    byReviewStatus: tally((je) => je.reviewStatus ?? 'unknown'),
  };
}

function toMarkdown(checks: Check[], quality: ReturnType<typeof qualityFindings>, labelCount: number): string {
  const mark = (p: Check['passed']) => (p === 'skipped' ? '⏭️ skipped' : p ? '✅ pass' : '❌ FAIL');
  const lines = ['# Export verification', '', '| Check | Result | Detail |', '|---|---|---|'];
  for (const c of checks) lines.push(`| ${c.name} | ${mark(c.passed)} | ${c.detail} |`);
  lines.push('', '## Quality findings (about Mercury\'s books, not the export)', '');
  lines.push('Clearing / uncategorized ledgers with a non-zero closing balance:', '');
  for (const q of quality.nonZeroClearingOrUncategorized) lines.push(`- ${q.ledger}: ${q.closingBalance}`);
  if (!quality.nonZeroClearingOrUncategorized.length) lines.push('- none');
  for (const [title, data] of Object.entries({ 'Journal entries by creation source': quality.byCreationSource, 'By auto-categorization method': quality.byAutocatMethod, 'By review status': quality.byReviewStatus })) {
    lines.push('', `**${title}:** ` + Object.entries(data).map(([k, v]) => `${k} ${v}`).join(' · '));
  }
  lines.push('', `Trusted labels written to labels.jsonl: **${labelCount}** (policy: labels.ts → isTrustedLabel)`, '');
  return lines.join('\n');
}

export function runChecks(dir: string) {
  const entries = loadJournalEntries(dir);
  const ledgers = existsSync(join(dir, 'ledgers.json')) ? readJson<Ledger[]>(join(dir, 'ledgers.json')) : [];
  const checks = [checkBalanced(entries), checkLedgerTieOut(dir, entries, ledgers), checkTransactionLinks(dir, entries), checkBalanceSheet(dir)];
  const quality = qualityFindings(dir, entries, ledgers);
  const labels = buildLabels(entries, ledgers);
  writeJsonl(join(dir, 'labels.jsonl'), labels);
  const summary = { passed: checks.every((c) => c.passed !== false), results: checks.map(({ name, passed, detail }) => ({ name, passed, detail })), labels: labels.length };
  writeJson(join(dir, 'verify-report.json'), { summary, checks, quality });
  writeText(join(dir, 'verify-report.md'), toMarkdown(checks, quality, labels.length));
  return { summary, checks, quality };
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) throw new Error('Usage: node scripts/mercury-books-export/verify.ts <export-dir>');
  const { summary } = runChecks(dir);
  for (const r of summary.results) console.log(`${r.passed === true ? '✔' : r.passed === 'skipped' ? '-' : '✘'} ${r.name}: ${r.detail}`);
  const byMethod = readJsonl<{ method: string }>(join(dir, 'labels.jsonl')).reduce<Record<string, number>>((acc, l) => ((acc[l.method] = (acc[l.method] ?? 0) + 1), acc), {});
  console.log(`labels: ${summary.labels}  ${Object.entries(byMethod).map(([m, n]) => `${m} ${n}`).join(' · ')}`);
  if (!summary.passed) process.exitCode = 2;
}
