// Minimal shapes of the Books API objects the export and checks rely on.
// Fields not listed here are still written to disk untouched.

export type DebitCredit = 'debit' | 'credit';

export interface Ledger {
  id: string;
  name: string;
  sortCode?: string;
  type: string;
  subType: string;
  debitCredit: DebitCredit;
  parentId?: string | null;
  requiredLedgerPurpose?: string | null;
  openingBalance?: number | null;
}

export interface LedgerBalance {
  ledgerId: string;
  openingBalance: number;
  closingBalance: number;
  netActivity?: number;
  debitCredit?: DebitCredit;
}

export interface BooksTransactionRef {
  id: string;
  externalMetadataId?: string;
  counterpartyName?: string;
  description?: string;
}

export interface LineEntry {
  id: string;
  ledgerId: string;
  ledgerName?: string;
  amount: number; // unsigned; the side is in debitCredit
  debitCredit: DebitCredit;
  description?: string;
  transactionId?: string | null;
  transaction?: BooksTransactionRef | null;
}

export interface AutocatResult {
  method?: string; // rule | transactionKindDefaults | similarity | embedding | llmClassifier | transfersBetweenAccounts
  confidence?: number; // 0-1
  ledgerId?: string;
  ruleId?: string;
}

export interface JournalEntry {
  id: string;
  datetime: string;
  description?: string;
  creationSource?: string; // manual | transaction | accrual | paymentApplication | legacy | scheduledAccrual
  isOpeningBalance?: boolean;
  categorizationStatus?: string;
  reviewStatus?: 'reviewed' | 'unreviewed';
  reviewStatusSetAt?: string | null;
  lineEntries?: LineEntry[];
  autocatResult?: AutocatResult | null;
}

export interface BooksTransaction {
  id: string;
  sourceAccountId: string;
  journalEntryId?: string | null;
  reviewStatus: 'reviewed' | 'unreviewed';
  postedStatus?: string;
  categorizationMethod?: string;
}

export interface SourceAccount {
  id: string;
  name: string;
  ledgerId: string;
  origin: string;
}
