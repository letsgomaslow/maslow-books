// Local stand-in for the Books REST API, used to test the export end to end.
//   node scripts/mercury-books-export/test/mock-server.ts <port-file>
// Behaviour: Bearer "test-token" only; GET only; pages of 2; one 429 on the first journal-entries call;
// MOCK_REJECT_FULL_EXPAND=1 makes the full expand set fail with 400.

import { writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

type Side = 'debit' | 'credit';
const L = (id: string, name: string, type: string, subType: string, debitCredit: Side, requiredLedgerPurpose: string | null = null) => ({ id, name, type, subType, debitCredit, requiredLedgerPurpose });
const ledgers = [
  L('LBANK', 'Checking 0001', 'asset', 'currentAssets', 'debit'),
  L('LXFER', 'Transfers Between Accounts', 'asset', 'transfersBetweenAccounts', 'debit', 'accountTransfers'),
  L('LCARD', 'Credit Card', 'liability', 'currentLiabilities', 'credit'),
  L('LOBRE', 'Opening Balance Retained Earnings', 'equity', 'retainedEarnings', 'credit', 'openingBalances'),
  L('LREV', 'Sales Revenue', 'revenue', 'operatingRevenues', 'credit'),
  L('LMEAL', 'Meals', 'expense', 'operatingExpenses', 'debit'),
  L('LUNCAT', 'Uncategorized Cash Outflow', 'expense', 'otherExpenses', 'debit', 'uncatOutflow'),
];
const sideOf = new Map(ledgers.map((l) => [l.id, l.debitCredit]));
const sourceAccounts = [
  { id: 'SABANK', name: 'Checking 0001', ledgerId: 'LBANK', origin: 'mercury' },
  { id: 'SACARD', name: 'Credit Card', ledgerId: 'LCARD', origin: 'mercury' },
];

let seq = 0;
function je(date: string, desc: string, dr: string, cr: string, amount: number, extra: Record<string, unknown> = {}) {
  const id = `JE${++seq}`;
  const src = ['LBANK', 'LCARD'].find((l) => l === dr || l === cr);
  const fromBankFeed = (extra.creationSource ?? 'transaction') === 'transaction';
  const line = (ledgerId: string, debitCredit: Side) => ({
    id: `${id}-${debitCredit}`, ledgerId, ledgerName: ledgers.find((l) => l.id === ledgerId)?.name, amount, debitCredit,
    ...(ledgerId === src && fromBankFeed ?{ transactionId: `T${id}`, transaction: { id: `T${id}`, counterpartyName: desc, description: desc.toUpperCase() } } : {}),
  });
  return { id, datetime: `${date}T12:00:00Z`, description: desc, creationSource: 'transaction', reviewStatus: 'unreviewed', lineEntries: [line(dr, 'debit'), line(cr, 'credit')], ...extra };
}
const ai = (method: string, confidence: number) => ({ autocatResult: { method, confidence } });
const journalEntries = [
  je('2026-09-01', 'Opening balance', 'LBANK', 'LOBRE', 1000, { creationSource: 'manual', isOpeningBalance: true }),
  je('2026-09-03', 'Corner Deli', 'LMEAL', 'LCARD', 12.34, { reviewStatus: 'reviewed', ...ai('llmClassifier', 0.93) }),
  je('2026-09-10', 'Acme Customer', 'LBANK', 'LREV', 500, { reviewStatus: 'reviewed' }),
  je('2026-09-20', 'Transfer to external', 'LXFER', 'LBANK', 100, ai('transfersBetweenAccounts', 1)),
  je('2026-10-02', 'Corner Deli', 'LMEAL', 'LCARD', 10, ai('similarity', 0.88)),
  je('2026-10-09', 'Corner Deli', 'LMEAL', 'LCARD', 20, ai('similarity', 0.88)),
  je('2026-10-15', 'Pizza Place', 'LMEAL', 'LCARD', 30, ai('llmClassifier', 0.61)),
  je('2026-10-20', 'Unknown ACH', 'LUNCAT', 'LBANK', 7),
];

const inRange = (d: string, s?: string | null, e?: string | null) => (!s || d.slice(0, 10) >= s) && (!e || d.slice(0, 10) <= e);
const cents = (n: number) => Math.round(n * 100);

/** Natural-side balance of a ledger over entries dated on/before `upTo` (exclusive of entries on/after `before`). */
function balance(ledgerId: string, filter: (date: string) => boolean): number {
  let c = 0;
  for (const e of journalEntries) if (filter(e.datetime)) for (const l of e.lineEntries) if (l.ledgerId === ledgerId) c += (l.debitCredit === 'debit' ? 1 : -1) * cents(l.amount);
  return (sideOf.get(ledgerId) === 'credit' ? -c : c) / 100;
}

function page<T>(items: T[], key: string, q: URLSearchParams, size = 2) {
  const offset = Number(q.get('pageToken') ?? 0);
  const next = offset + size < items.length ? String(offset + size) : null;
  return { [key]: items.slice(offset, offset + size), nextPageToken: next, prevPageToken: offset ? String(offset - size) : null };
}

function transactions(q: URLSearchParams) {
  const ledgerId = sourceAccounts.find((a) => a.id === q.get('sourceAccountId'))?.ledgerId;
  return journalEntries
    .filter((e) => e.creationSource === 'transaction' && inRange(e.datetime, q.get('startDate'), q.get('endDate')) && e.reviewStatus === q.get('reviewStatus'))
    .flatMap((e) => e.lineEntries.filter((l) => l.ledgerId === ledgerId && 'transactionId' in l).map((l) => ({ id: (l as { transactionId: string }).transactionId, sourceAccountId: q.get('sourceAccountId'), journalEntryId: e.id, reviewStatus: e.reviewStatus, postedStatus: 'posted' })));
}

function balanceSheet(q: URLSearchParams) {
  const end = q.get('endDate') ?? '9999-12-31';
  const total = (types: string[]) => ledgers.filter((l) => types.includes(l.type)).reduce((s, l) => s + cents(balance(l.id, (d) => d.slice(0, 10) <= end)) * (l.type === 'expense' ? -1 : 1), 0) / 100;
  const row = (name: string, type: string, v: number) => ({ name, type, totalAmounts: [v] });
  return { columns: [end], rows: [row('Assets', 'asset', total(['asset'])), row('Liabilities', 'liability', total(['liability'])), row('Equity', 'equity', total(['equity', 'revenue', 'expense']))], retainedEarnings: {} };
}

let jeCalls = 0;
function route(path: string, q: URLSearchParams): [number, unknown] {
  switch (path) {
    case '/api/v1/books/instances': return [200, page([{ booksId: 'B1', companyName: 'Test Co', relationship: 'self' }], 'instances', q)];
    case '/api/v1/books/ledgers': return [200, page(ledgers, 'ledgers', q)];
    case '/api/v1/books/source-accounts': return [200, { sourceAccounts }];
    case '/api/v1/books/tag-groups': return [200, page([{ id: 'TG1', name: 'Department' }], 'tagGroups', q)];
    case '/api/v1/books/tags': return [200, page([], 'tags', q)];
    case '/api/v1/books/rules': return [200, { rules: [] }];
    case '/api/v1/books/bills': return [200, page([], 'bills', q)];
    case '/api/v1/books/invoices': return [200, page([], 'invoices', q)];
    case '/api/v1/books/transactions': return [200, page(transactions(q), 'transactions', q)];
    case '/api/v1/books/reports/balance-sheet': return [200, balanceSheet(q)];
    case '/api/v1/books/reports/profit-and-loss': case '/api/v1/books/reports/cash-flow': return [200, { columns: [], rows: [] }];
    case '/api/v1/books/ledger-balances': {
      const s = q.get('startDate')!, e = q.get('endDate')!;
      return [200, { ledgerBalances: q.get('ledgerIds')!.split(',').map((id) => ({ ledgerId: id, openingBalance: balance(id, (d) => d.slice(0, 10) < s), closingBalance: balance(id, (d) => d.slice(0, 10) <= e) })) }];
    }
    case '/api/v1/books/journal-entries': {
      jeCalls++;
      if (jeCalls === 2) return [429, { error: 'slow down' }];
      if (process.env.MOCK_REJECT_FULL_EXPAND && (q.get('expand') ?? '').includes('transfer')) return [400, { error: 'invalid expand' }];
      const rows = journalEntries.filter((e) => inRange(e.datetime, q.get('startDate'), q.get('endDate')));
      return [200, page(rows, 'journalEntries', q, Math.min(2, Number(q.get('limit') ?? 2)))];
    }
    default: return [404, { error: `no route ${path}` }];
  }
}

const stats = { requests: 0, nonGet: 0 };
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  stats.requests++;
  const url = new URL(req.url ?? '/', 'http://localhost');
  const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/__stats') return send(200, stats);
  if (req.method !== 'GET') return stats.nonGet++, send(405, { error: 'GET only' });
  if (req.headers.authorization !== 'Bearer test-token') return send(401, { error: 'bad token' });
  const [status, body] = route(url.pathname, url.searchParams);
  send(status, body, status === 429 ? { 'retry-after': '0' } : {});
});

server.listen(0, '127.0.0.1', () => {
  const port = (server.address() as { port: number }).port;
  writeFileSync(process.argv[2] ?? 'mock-port.txt', String(port));
});
