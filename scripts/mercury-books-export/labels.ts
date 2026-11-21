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
 *   targetTypes                account types of the category side, e.g. ['expense'] or ['liability']
 *                              ('asset' | 'liability' | 'equity' | 'revenue' | 'expense')
 *
 * Measured on this org's export (2026-11-21), agreement with each merchant's usual category:
 *   embedding 94–100% at any confidence · llmClassifier ≥0.95: 96%, 0.90–0.95: 81%, <0.90: ~67%
 *   similarity 82% · transfersBetweenAccounts: structural (handled by the transfer matcher, not vendor memory)
 *   0 entries reviewed. The AI also sent 76 card payments to Credit Cards Payable and 21 to owner equity.
 */
export function isTrustedLabel(je: JournalEntry, targetTypes: string[]): boolean {
  if (je.reviewStatus === 'reviewed') return true; // a person confirmed it
  // Balance-sheet targets (card payments, owner equity, loans) are where Mercury's AI went wrong;
  // the transfer matcher and human review own those, so vendor memory never learns them.
  if (targetTypes.some((t) => t !== 'expense' && t !== 'revenue')) return false;
  const method = je.autocatResult?.method;
  const confidence = je.autocatResult?.confidence ?? 0;
  if (method === 'rule') return true;
  if (method === 'embedding') return confidence >= 0.8; // 94–100% consistent; lower scores are mostly self-copies
  if (method === 'llmClassifier') return confidence >= 0.95; // 96% consistent vs 81% just below
  return false; // similarity (82%), transfers, uncategorized and unknown methods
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

/** Account types on the category side of a bank-feed entry (every line except the bank/card line). */
function targetTypesOf(je: JournalEntry, typeOf: Map<string, string>): string[] {
  const source = (je.lineEntries ?? []).find(isSourceLine);
  return (je.lineEntries ?? []).filter((l) => l !== source).map((l) => typeOf.get(l.ledgerId) ?? 'unknown');
}

export function buildLabels(entries: JournalEntry[], ledgers: Array<{ id: string; type: string }>): Label[] {
  const typeOf = new Map(ledgers.map((l) => [l.id, l.type]));
  return entries
    .filter((je) => je.creationSource === 'transaction' && isTrustedLabel(je, targetTypesOf(je, typeOf)))
    .map(toLabel)
    .filter((l): l is Label => l !== null);
}
