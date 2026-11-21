import { type BooksDb, openDatabase } from "../src/db/client.ts";
import { type LedgerInput, upsertLedgers } from "../src/ledger/chart.ts";
import { createCompany } from "../src/ledger/company.ts";
import { postEntry } from "../src/ledger/post.ts";

export async function newTestDb(): Promise<BooksDb> {
  return openDatabase();
}

/** A company with Cash (10000), Revenue (40000) and Office Expense (54000); returns ids by sort code. */
export async function seedBasicCompany(db: BooksDb, opts: { name?: string; booksStartDate?: string } = {}) {
  const { id: companyId } = await createCompany(db, {
    name: opts.name ?? "Acme",
    booksStartDate: opts.booksStartDate ?? "2025-01-01",
  });
  const ids = await upsertLedgers(db, companyId, [
    { sortCode: "10000", name: "Cash", type: "asset", subType: "cash", normalSide: "debit" },
    { sortCode: "40000", name: "Revenue", type: "revenue", subType: "sales", normalSide: "credit" },
    { sortCode: "54000", name: "Office Expense", type: "expense", subType: "operating", normalSide: "debit" },
  ]);
  const ledger = (code: string): string => {
    const id = ids.get(code);
    if (!id) throw new Error(`No ledger ${code}`);
    return id;
  };
  return { companyId, cash: ledger("10000"), revenue: ledger("40000"), expense: ledger("54000"), ids };
}

/**
 * The Task 4 / Task 5 mini scenario (E1–E9): a Mercury-like chart and nine entries posted through postEntry.
 * Returns the company id and ledger ids keyed by sort code.
 */
export async function seedMiniCompany(db: BooksDb) {
  const { id: companyId } = await createCompany(db, { name: "Mini Co", booksStartDate: "2025-01-01" });
  const ids = await upsertLedgers(db, companyId, MINI_LEDGERS);
  const ledger = (code: string): string => {
    const id = ids.get(code);
    if (!id) throw new Error(`No ledger ${code}`);
    return id;
  };
  for (const e of MINI_ENTRIES) {
    await postEntry(
      db,
      companyId,
      {
        date: e.at.slice(0, 10),
        at: e.at,
        description: e.label,
        creationSource: e.openingBalance ? "manual" : "transaction",
        isOpeningBalance: e.openingBalance ?? false,
        categorizationMethod: e.method,
        lines: [
          { ledgerId: ledger(e.debit), amountCents: e.cents },
          { ledgerId: ledger(e.credit), amountCents: -e.cents },
        ],
      },
      "test",
    );
  }
  return { companyId, ids, ledger };
}

export const MINI_LEDGERS: LedgerInput[] = [
  {
    sortCode: "10000",
    name: "Cash and Cash Equivalents",
    type: "asset",
    subType: "currentAssets",
    normalSide: "debit",
    reportCashFlow: true,
  },
  {
    sortCode: "1101",
    name: "Checking",
    type: "asset",
    subType: "currentAssets",
    normalSide: "debit",
    parentKey: "10000",
    reportCashFlow: true,
    financialAccountType: "bankAccount",
  },
  {
    sortCode: "19000",
    name: "Transfers Between Accounts",
    type: "asset",
    subType: "transfersBetweenAccounts",
    normalSide: "debit",
    requiredPurpose: "accountTransfers",
  },
  {
    sortCode: "21000",
    name: "Credit Cards Payable",
    type: "liability",
    subType: "currentLiabilities",
    normalSide: "credit",
  },
  {
    sortCode: "2101",
    name: "Card",
    type: "liability",
    subType: "currentLiabilities",
    normalSide: "credit",
    parentKey: "21000",
    financialAccountType: "creditCard",
  },
  {
    sortCode: "24500",
    name: "Short Term Debt",
    type: "liability",
    subType: "currentLiabilities",
    normalSide: "credit",
  },
  { sortCode: "32200", name: "Owner Contributions", type: "equity", subType: "equity", normalSide: "credit" },
  {
    sortCode: "80100",
    name: "Opening Balance RE",
    type: "equity",
    subType: "retainedEarnings",
    normalSide: "credit",
    requiredPurpose: "openingBalances",
  },
  {
    sortCode: "80200",
    name: "Retained Earnings",
    type: "equity",
    subType: "retainedEarnings",
    normalSide: "credit",
    requiredPurpose: "retainedEarnings",
  },
  {
    sortCode: "80300",
    name: "Current Year Earnings",
    type: "equity",
    subType: "retainedEarnings",
    normalSide: "credit",
    requiredPurpose: "currentYearEarnings",
  },
  { sortCode: "41000", name: "Sales Revenue", type: "revenue", subType: "operatingRevenues", normalSide: "credit" },
  { sortCode: "54000", name: "Technology", type: "expense", subType: "operatingExpenses", normalSide: "debit" },
  {
    sortCode: "54020",
    name: "Software and Subscriptions",
    type: "expense",
    subType: "operatingExpenses",
    normalSide: "debit",
    parentKey: "54000",
  },
  { sortCode: "55500", name: "Meals", type: "expense", subType: "operatingExpenses", normalSide: "debit" },
  {
    sortCode: "59900",
    name: "Uncategorized Cash Outflow",
    type: "expense",
    subType: "otherExpenses",
    normalSide: "debit",
    requiredPurpose: "uncatOutflow",
  },
];

interface MiniEntry {
  label: string;
  at: string;
  debit: string;
  credit: string;
  cents: bigint;
  method?: string;
  openingBalance?: boolean;
}

export const MINI_ENTRIES: MiniEntry[] = [
  { label: "E1", at: "2025-01-01T00:00:00Z", debit: "1101", credit: "80100", cents: 100000n, openingBalance: true },
  { label: "E2", at: "2025-06-10T15:00:00Z", debit: "1101", credit: "41000", cents: 50000n, method: "llmClassifier" },
  { label: "E3", at: "2025-07-05T12:00:00Z", debit: "55500", credit: "2101", cents: 4025n, method: "llmClassifier" },
  { label: "E4", at: "2025-08-01T12:00:00Z", debit: "21000", credit: "1101", cents: 30000n, method: "llmClassifier" },
  { label: "E5", at: "2025-09-01T12:00:00Z", debit: "24500", credit: "1101", cents: 10000n, method: "llmClassifier" },
  { label: "E6", at: "2026-01-15T03:30:00Z", debit: "54020", credit: "2101", cents: 2000n, method: "embedding" },
  {
    label: "E7",
    at: "2026-02-01T12:00:00Z",
    debit: "19000",
    credit: "1101",
    cents: 15000n,
    method: "transfersBetweenAccounts",
  },
  { label: "E8", at: "2026-02-10T12:00:00Z", debit: "59900", credit: "1101", cents: 750n },
  { label: "E9", at: "2026-03-01T02:00:00Z", debit: "1101", credit: "32200", cents: 25000n, method: "llmClassifier" },
];
