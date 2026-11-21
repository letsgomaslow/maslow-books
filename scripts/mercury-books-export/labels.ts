// Turns exported journal entries into training labels for the rebuild's "vendor memory"
// (normalized merchant → ledger). A wrong label teaches the categorizer a wrong habit,
// so only entries we trust should become labels.

import type { JournalEntry, LineEntry } from './types.ts';

export interface Label {
  journalEntryId: string;
  date: string;
  merchant: string; // counterparty name, else the bank description
  description: string;
  amountCents: number; // signed from the bank account's view: + money in, − money out
  splits: Array<{ ledgerId: string; ledgerName?: string; cents: number }>;
  method: string; // how Mercury categorized it
  confidence: number | null;
  reviewed: boolean;
}

/**
 * Decide whether Mercury's categorization of this entry is trustworthy enough to learn from.
 *
 * Useful fields:
 *   je.reviewStatus            'reviewed' | 'unreviewed'  (a human marked it reviewed)
 *   je.autocatResult?.method   'rule' | 'transactionKindDefaults' | 'similarity' | 'embedding' | 'llmClassifier' | 'transfersBetweenAccounts'
 *                              (missing when a person categorized it by hand)
 *   je.autocatResult?.confidence  0–1
 *   je.creationSource          'transaction' for bank-feed entries
 *
 * Context from this org: no rules exist and almost every entry was auto-categorized, with few reviewed.
 */
export function isTrustedLabel(je: JournalEntry): boolean {
  // TODO(you): replace this placeholder with your policy (about 5–10 lines).
  return je.reviewStatus === 'reviewed';
}

const isSourceLine = (l: LineEntry) => Boolean(l.transactionId || l.transaction);
const sign = (l: LineEntry) => (l.debitCredit === 'debit' ? 1 : -1);

function toLabel(je: JournalEntry): Label | null {
  const lines = je.lineEntries ?? [];
  const source = lines.find(isSourceLine);
  const opposing = lines.filter((l) => l !== source);
  if (!source || !opposing.length) return null;
  const txn = source.transaction;
  return {
    journalEntryId: je.id,
    date: je.datetime.slice(0, 10),
    merchant: (txn?.counterpartyName || txn?.description || je.description || '').trim(),
    description: txn?.description ?? je.description ?? '',
    amountCents: sign(source) * Math.round(source.amount * 100), // debit to a bank ledger = money in
    splits: opposing.map((l) => ({ ledgerId: l.ledgerId, ledgerName: l.ledgerName, cents: Math.round(l.amount * 100) })),
    method: je.autocatResult?.method ?? 'manual',
    confidence: je.autocatResult?.confidence ?? null,
    reviewed: je.reviewStatus === 'reviewed',
  };
}

export function buildLabels(entries: JournalEntry[]): Label[] {
  return entries
    .filter((je) => je.creationSource === 'transaction' && isTrustedLabel(je))
    .map(toLabel)
    .filter((l): l is Label => l !== null);
}
