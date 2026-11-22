# Mercury Books export: file layout and record fields (observed in the real export; field names only)

Produced by `maslow-books/scripts/mercury-books-export/export.ts` (see its `types.ts`). Layout of an export dir:

```
manifest.json                 { exportedAt, apiBase, range: { start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' }, steps, counts, requests, notes, checks, files[] }
instances.json                [ { booksId, organizationId, companyName, callsign, relationship } ]
ledgers.json                  [ Ledger ]
ledger-balances.json          { startDate, endDate, ledgerBalances: [ { ledgerId, openingBalance, closingBalance, netActivity, debitCredit, type, subType } ] }
source-accounts.json          [ { id, name, ledgerId, debitCredit, businessPersonal, origin } ]      origin: mercury|plaid|rutterCommerce|manual
tag-groups.json               [ { id, name, ownership, createdAt } ]
tags.json                     [ { id, name, tagGroupId, tagGroupName, enabled } ]   (may be empty)
rules.json                    [ ]  (may be empty)
bills.json                    [ ]  (may be empty)
invoices.json                 [ Invoice ]
journal-entries/YYYY-MM.jsonl one JournalEntry per line (may be empty files)
transactions/<sourceAccountId>/YYYY.jsonl   one BooksTransaction per line
reports/{balance-sheet,profit-and-loss,cash-flow}_YYYY.json   (see mercury-report-shape.md)
labels.jsonl, verify-report.{json,md}       (derived; ignore for import)
```

## Ledger
`{ id, name, sortCode, type, subType, debitCredit, parentId?, isRequired, editable, deletable, deleteBlockedReason?, requiredLedgerPurpose?, financialAccountType?, openingBalance? }`
- `type`: asset|liability|equity|revenue|expense; `debitCredit`: debit|credit (= our normal_side).
- **`openingBalance` is informational only.** In the real books, opening balances exist as ordinary journal entries
  (creationSource `manual`, `isOpeningBalance: true`, credited to "Opening Balance Retained Earnings"). Store `openingBalance` in
  `ledgers.opening_balance_cents` for reference but NEVER post it or add it to activity — that would double count.

## JournalEntry
`{ id, description, datetime, creationDate, lineEntryIds[], lineEntries[], isOpeningBalance, creationSource, autocatResult?, categorizationStatus, reviewStatus, transfer? }`
- `datetime` is ISO-8601 UTC with real times (e.g. `2026-03-01T02:00:00Z`, `…T00:35:10.534588Z`); `entry_date = datetime.slice(0,10)`.
- `creationSource`: manual|transaction|accrual|paymentApplication|legacy|scheduledAccrual. Real data: transaction 1267, paymentApplication 32, manual 3.
- `autocatResult`: `{ id, ledgerId, method, confidence, createdAt }`; method ∈ rule|transactionKindDefaults|similarity|embedding|llmClassifier|transfersBetweenAccounts.
- `reviewStatus`: reviewed|unreviewed.

## LineEntry (inside lineEntries[])
`{ id, amount, debitCredit, description, ledgerId, transactionId?, transaction?, datetime, editable, ledgerName, journalEntryId, journalEntryDescription, categorizationStatus, opposingLedgerIds[], paymentApplications[], tags[], sortOrder, relatedLineEntryId? }`
- `amount` is UNSIGNED dollars (0–2 decimals); side is `debitCredit`. Our `amount_cents = toCents(amount) * (debit ? 1n : -1n)`.
- `transaction` (present on the bank/card side line of bank-feed entries):
  `{ id, amount, datetime, description, postedStatus, reviewStatus, journalEntryId, sourceAccountId, ledgerId, lineEntryId, opposingLineEntryIds[], personal, externalMetadataId, counterpartyName, attachments[], merchantType, teamMemberId, teamMemberName, transactionMethodKind, cardLastFourDigits, customCategoryId, customCategoryName, categorizationMethod }`
  `externalMetadataId` = Mercury banking transaction id (our `bank_transactions.ext_bank_id`).

## BooksTransaction (transactions/<sourceAccountId>/YYYY.jsonl)
`{ id, sourceAccountId, amount, datetime, description, reviewStatus, postedStatus, journalEntryId, lineEntryId, ledgerId, categorizationLines[], personal, counterpartyName, merchantType, teamMemberId, teamMemberName, transactionMethodKind, cardLastFourDigits, categorizationMethod, note, attachments[] }`
- `amount` is SIGNED dollars from the source account's perspective.
- `categorizationMethod` ∈ ai|rules|similarity|transferBetweenAccounts|uncategorized|user.
- No `externalMetadataId` here — get it from the matching journal line's `transaction.externalMetadataId` (join on `id` = line `transactionId`).
- Real data: 1,299 transactions vs 1,267 `transaction`-sourced entries (some entries have 2 bank sides, e.g. internal transfers).

## Invoice
`{ id, referenceNumber, customer: {…}, effectiveDate, dueDate, status, displayStatus, grossAmount, amountRemaining, lines[], paymentApplications[] }`
