import type { EntryDetail, JournalRow, LedgerNode } from "../src/index";
import { ledgerNode, MIRROR, WORKING } from "./helpers";

/** Journal-entries screen fixtures: a manual entry, a correction and a locked entry, with their API routes. */
export const co = `/api/companies/${WORKING.id}`;
const mi = `/api/companies/${MIRROR.id}`;

const LEDGERS: LedgerNode[] = [
  ledgerNode("checking", "1101", "Checking", "asset"),
  ledgerNode("ccp", "21000", "Credit Cards Payable", "liability"),
  ledgerNode("rent", "61000", "Rent", "expense"),
];

function journalRow(entryId: string, over: Partial<JournalRow>): JournalRow {
  return {
    entryId,
    date: "2026-03-31",
    createdAt: "2026-03-31T00:00:00Z",
    description: entryId,
    debitLedgerNames: ["Rent"],
    creditLedgerNames: ["Checking"],
    amountCents: "100000",
    creationSource: "manual",
    locked: false,
    priorPeriodCorrection: false,
    ...over,
  };
}
const ROWS: JournalRow[] = [
  journalRow("je-rent", { description: "Accrue March rent" }),
  journalRow("je-fix", {
    date: "2026-01-01",
    description: "Correct E4",
    debitLedgerNames: ["Transfers Between Accounts"],
    creditLedgerNames: ["Credit Cards Payable"],
    amountCents: "30000",
    creationSource: "correction",
    priorPeriodCorrection: true,
  }),
];

const line = (id: string, ledgerId: string, code: string, name: string, cents: string, memo: string | null = null) => ({
  id,
  ledgerId,
  ledgerName: name,
  ledgerCode: code,
  amountCents: cents,
  memo,
  bankTransactionId: null,
  tags: [],
});

function detail(id: string, over: Partial<EntryDetail["entry"]>, lines: EntryDetail["lines"]): EntryDetail {
  return {
    entry: {
      id,
      date: "2026-03-31",
      at: null,
      description: id,
      creationSource: "manual",
      reviewStatus: "reviewed",
      badge: null,
      isOpeningBalance: false,
      priorPeriodCorrection: false,
      correctsEntryId: null,
      locked: false,
      ...over,
    },
    lines,
    bankTransactions: [],
    autocat: null,
    history: [],
    attachments: [],
    invoicePayments: [],
    tags: [],
  };
}
const RENT = detail("je-rent", { description: "Accrue March rent" }, [
  line("l1", "rent", "61000", "Rent", "100000", "March"),
  line("l2", "checking", "1101", "Checking", "-100000"),
]);
const FIX = detail(
  "je-fix",
  {
    date: "2026-01-01",
    description: "Correct E4",
    creationSource: "correction",
    priorPeriodCorrection: true,
    correctsEntryId: "e4",
  },
  [line("l3", "ccp", "21000", "Credit Cards Payable", "-30000"), line("l4", "checking", "1101", "Checking", "30000")],
);
const LOCKED = detail("je-old", { date: "2025-06-30", description: "June accrual", locked: true }, [
  line("l5", "rent", "61000", "Rent", "5000"),
  line("l6", "checking", "1101", "Checking", "-5000"),
]);

export function journalRoutes(): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/ledgers`]: LEDGERS,
    [`GET ${co}/journal-entries`]: { rows: ROWS, total: 2 },
    [`GET ${co}/entries/je-rent`]: RENT,
    [`GET ${co}/entries/je-fix`]: FIX,
    [`GET ${co}/entries/je-old`]: LOCKED,
    [`POST ${co}/journal-entries`]: { id: "je-new" },
    [`PUT ${co}/journal-entries/je-rent`]: { id: "je-rent" },
    [`DELETE ${co}/journal-entries/je-rent`]: undefined,
    [`GET ${mi}/tasks`]: [],
    [`GET ${mi}/ledgers`]: LEDGERS,
    [`GET ${mi}/journal-entries`]: { rows: ROWS, total: 2 },
    [`GET ${mi}/entries/je-rent`]: RENT,
  };
}
