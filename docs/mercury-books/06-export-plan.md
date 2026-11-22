# Mercury Books: Data Export Plan

**Why:** Books is free until **Dec 31, 2026**, and billing ($35/mo) starts automatically on **Jan 1, 2027**. The Books API and Books MCP stop working
when the subscription ends. Everything the rebuild needs from Books must be exported **before** you cancel.
Banking data (transactions, statements, invoices, recipients) is **not** on the deadline: the banking API keeps working without Books.

## 1. Approach: a read-only REST script, not MCP

| | Books REST + script (chosen) | Books MCP through Claude |
|---|---|---|
| Completeness | Pages every endpoint to the end; manifest with counts | Agent-paced; easy to miss pages |
| Repeatable | Re-run any time; resumes per month file | Different every run |
| Volume | Thousands of entries straight to disk | Every record passes through the model's context |
| Auth | One **Read Only** API token (no IP allowlist) | OAuth login, ~3-day sessions |
| Safety | Client can only send `GET` | Write tools are present in the same session |

Use MCP afterwards for spot checks ("does Books say October net income is X?") against the exported numbers.

## 2. What gets exported

Script: [`scripts/mercury-books-export/export.ts`](../../scripts/mercury-books-export/export.ts). Output: `.data/mercury-books-export/<run-date>/` (git-ignored).

| File | Endpoint | Why we need it |
|---|---|---|
| `instances.json` | `GET /books/instances` | Which books the token sees |
| `ledgers.json` | `GET /books/ledgers` | Chart of accounts, incl. ids, codes, parents, flags, opening balances |
| `ledger-balances.json` | `GET /books/ledger-balances` | Opening and closing balance per ledger, for tie-out |
| `source-accounts.json` | `GET /books/source-accounts` | Which bank/card account feeds which ledger |
| `tag-groups.json`, `tags.json` | `GET /books/tag-groups`, `/books/tags?includeDisabled=true` | Dimensions |
| `rules.json` | `GET /books/rules` | Categorization rules (Books omits rules it can't represent) |
| `journal-entries/YYYY-MM.jsonl` | `GET /books/journal-entries` with `expand=lineEntries,lineEntriesTransactions,lineEntriesOpposingLedgerIds,lineEntriesPaymentApplications,accrualSource,transfer,autocatResult` | **The ledger itself**, with how each entry was categorized (`autocatResult.method`, `confidence`) and its link to the bank transaction (`externalMetadataId`) |
| `transactions/<sourceAccountId>/YYYY.jsonl` | `GET /books/transactions?enrich=true` (reviewed + unreviewed) | Review status, categorization method, counterparty, card, team member, Mercury category per bank transaction |
| `bills.json`, `invoices.json` | `GET /books/bills`, `/books/invoices` | AR/AP with lines and payment applications |
| `reports/{profit-and-loss,balance-sheet,cash-flow}_YYYY.json` | `GET /books/reports/*?period=monthly` | Mercury's own numbers, which our engine must reproduce or explain |
| `manifest.json` | — | Run parameters, counts, file hashes, which `expand` set was accepted |
| `verify-report.{json,md}` | (offline) | Checks in §4 |
| `labels.jsonl` | (offline) | Categorizations trusted enough to seed vendor memory (policy in `labels.ts`) |

**Not available through the public API** (capture manually if you care):

| Item | Manual fallback |
|---|---|
| Reconciliation history (monthly windows and statuses) | Not needed: the rebuild re-derives it from bank statements (banking API, available after cancelling) |
| Close date | Write it down from Settings → Books Details |
| Comments / audit log, Command history, AI-filter recents | Not needed for the ledger |
| Receipt files | Transactions include attachment links that expire after 1 hour. Receipts remain in Mercury banking anyway |
| Report XLSX as Mercury renders them | Optional: the Download button on each report |

## 3. Steps and timeline

| When | Step | Who |
|---|---|---|
| Done | Script tested end to end against a local mock API: `bash scripts/mercury-books-export/test/run.sh` (paging, 429 retry, resume, expand fallback, missing-month detection, URL/token guards, GET-only) | Claude |
| Now | Decide the label-trust policy in `scripts/mercury-books-export/labels.ts` → `isTrustedLabel` (placeholder: reviewed entries only) | You |
| Now | In Mercury → Settings → **API Tokens**, create a **Read Only** token. Your user must have the Mercury Books role permissions, or `/books/*` returns 403. | You |
| Now | Save it to `maslow-books/.env.local` as `MERCURY_API_TOKEN=…` (git-ignored; never paste it into chat) | You |
| Now | Run `node --env-file=.env.local scripts/mercury-books-export/export.ts` from `maslow-books/` | You (or me, without seeing the token) |
| Now | Read `verify-report.md`; resolve any failed check (usually re-run with `--force --only journal-entries`) | Both |
| ~Dec 28 | Final run (new folder) to catch December activity | You |
| Before Jan 1 | Back up the export folder (encrypted). Then decide: cancel Books, or keep it | You |

Options: `--start YYYY-MM-DD` (default: date of the earliest journal entry, found automatically), `--end` (default today UTC),
`--out DIR`, `--only step1,step2`, `--force` (re-fetch month files that already exist), `--books-id`.

## 4. Acceptance checks (written by `verify.ts`)

1. **Every journal entry balances** (Σ debits = Σ credits, in cents).
2. **Ledger tie-out:** for every ledger, opening balance + exported line activity = Books' closing balance. A mismatch means missing pages or months.
3. **Transaction links:** every exported bank transaction with a `journalEntryId` is present in the journal-entry export.
4. **Report tie-out:** the last Balance Sheet column's total assets = total liabilities + equity.
5. **Quality findings (informational):** clearing and uncategorized ledgers with non-zero balances; the mix of categorization methods and review status.
   These describe Mercury's books, not the export.

Export is accepted when checks 1–4 pass. Check 5 feeds the cutover decision (blueprint §2, step 7–8).

## 5. Security
- The token is **read-only** and only lives in `.env.local`. The script sends it only in the `Authorization` header to the configured API base, never logs it,
  and refuses to run if the base URL isn't `https://api.mercury.com` or a localhost mock.
- The client can only send `GET`.
- The export folder holds real financial data. It is git-ignored; keep it on an encrypted disk. Keep the token after the final run: Plan 3's daily banking sync reuses it from the app's Keychain storage. Delete `.env.local` only once the token has moved into the app (see the README's "Dec 28 refresh" runbook).
