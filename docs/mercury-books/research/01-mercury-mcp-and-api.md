# Mercury MCP, Books MCP and Mercury public API: technical reference

> Researched 2026-11-21 from docs.mercury.com only: the raw `.md` pages listed in `https://docs.mercury.com/llms.txt`,
> which carry the full OpenAPI JSON for each endpoint. No browser was used and no account was touched.
> Doc page timestamps go up to 2026-11-18.
>
> **Labels used below:**
> - **[DOC]** means stated in Mercury's docs or OpenAPI.
> - **[INFERRED]** is our reading, not stated by Mercury.
> - **[UNDOCUMENTED]** means we looked and Mercury does not say.
>
> Examples contain no account data. Token strings are placeholders.

---

## 0. Key findings for "replace Mercury Books"

1. **The Books ledger has a public REST API.** It lives under `https://api.mercury.com/api/v1/books/*`, with about 40 operations [DOC].
   - It covers the chart of accounts, journal entries, line entries, categorization (including splits), rules, tags, bills (AP), invoices (AR), payment matching, and P&L, balance sheet and cash-flow reports.
   - Every Books MCP tool has a REST operation with the same `operationId`, so MCP tool parameters can be read off the REST schema [INFERRED, verified by name match].
2. **Books access needs Books.**
   - The MCP docs require "an active Books subscription" [DOC].
   - The REST `/books/*` pages list only role permissions: manage Books, code transactions, manage accounting integrations, and see all accounts. Without these the endpoints return 403 [DOC].
   - They presumably also need the subscription, because a Books instance has to exist [INFERRED].
   - **Consequence:** our app's source of truth must be the **banking API**: transactions, custom categories, notes, attachments, statements, events and webhooks. Treat the Books API as an **export path while the subscription is still live**. Before cancelling, pull ledgers, journal entries with `expand=lineEntries`, rules, tags, tag groups, bills, invoices and opening balances.
3. **Write-back to the bank side is possible without Books.**
   - `PATCH /transaction/{id}` sets or clears the Mercury **custom category** and **note**.
   - `POST /transaction/{id}/attachments` uploads receipts.
   - `/categories` supports create, edit and delete.
   - These are *Mercury custom categories*, not GL accounts. Our own chart of accounts lives in our app.
   - **Architecture consequence:** writing back over REST from a hosted web app needs either a Read-and-Write token (IP allowlist required) or a Custom token whose allowlist requirement for these scopes is [UNDOCUMENTED]. In practice that likely means a static egress IP.
   - The MCP OAuth path with the `transactions:update` scope (`updateTransaction` tool) has no documented allowlist. It is a possible workaround [INFERRED].
4. **There is one MCP server, `https://mcp.mercury.com/mcp`.** It serves both banking and Books tools. Which tools appear depends on OAuth scopes, Books subscription and role [DOC]. "Books MCP" is not a separate server.
5. **Authentication paths differ by surface.**
   - **REST (`api.mercury.com`):** a personal **API token** (Basic or Bearer), or partner OAuth2 at `oauth2.mercury.com`, which needs **prior approval** [DOC].
   - **MCP tools (`mcp.mercury.com/mcp`):** **OAuth 2.0 Dynamic Client Registration with PKCE**. Any client can self-register with no approval [DOC].
   - The DCR token is requested with `resource=https://mcp.mercury.com/mcp`, so it is presumably valid only for MCP tool calls, not REST [INFERRED].
6. **Some things are missing:**
   - No rate limits are documented. We searched and found none; only webhook 429 retries are mentioned.
   - Books has no events or webhooks. Polling is required [DOC].
   - Webhooks don't work in the sandbox [DOC].
   - Events are retained for only 90 days [DOC].

---

## 1. Books MCP

### 1.1 What it is [DOC]
- Books MCP lets an AI tool read Mercury Books data and make supported bookkeeping changes. It "runs on the Mercury MCP server".
- Books changes post to the general ledger immediately. Mercury advises asking the AI to preview changes first, especially bulk ones.
- Each connection acts on **one organization's books**. Accounting firms connect once per client organization.

### 1.2 Requirements [DOC]
- The organization has an active Books subscription.
- The user's role can manage Books, code transactions and manage accounting integrations, and can see all accounts. The "Mercury Books" role toggle grants all four.
- The connector-directory listings of Mercury for ChatGPT, Claude, Cursor and others **do not include Books tools yet**. You must add the server URL as a **custom** connector.
  - This conflicts with the Connecting page, which lists an official Claude connector. That connector exists but lacks Books tools.

### 1.3 Transport and auth [DOC]
- **URL:** `https://mcp.mercury.com/mcp`
- **Transport:** Streamable HTTP. Mercury states it does **not** offer a non-hosted (stdio or local) MCP.
- **Auth:** OAuth 2.0 only. MCP auth with an API token is not documented.
  - The user signs in through a browser and grants scopes for one organization.
  - Read tools use the `read` scope. Each write tool has its own scope (§1.5).
- **Session length:**
  - In Claude (web), a connector session lasts about **3 days** on the same chat thread.
  - CLIs last longer, because a client that requests the `offline_access` scope gets a refresh token.

### 1.4 Connecting (snippets as documented)

**Claude Code** [DOC]

```bash
claude mcp add --transport http -s user mercury https://mcp.mercury.com/mcp
claude mcp login mercury
claude mcp list      # expect: mercury: https://mcp.mercury.com/mcp (HTTP) - ✔ Connected
```

- `-s user` adds the server for every project. Omit it to add it to the current project only.
- During `claude mcp login`, the terminal shows a prompt to paste the redirect URL. You can ignore it: the browser completes the handoff.
- In-session alternative: run `/mcp` and choose **Authenticate**. Use this if the CLI says `unknown command 'login'`.
- Over SSH, use `ssh -t` so the login can prompt.
- Mercury verified these steps with Claude Code 2.1.220 and codex-cli 0.145.0.

**Codex CLI** [DOC]

```bash
codex mcp add mercury --url https://mcp.mercury.com/mcp   # auto-starts OAuth on recent versions
codex mcp login mercury                                    # only if no browser opens / older Codex
codex mcp list                                             # Auth column should read OAuth
```

**Claude.ai (web)** [DOC]
1. Go to Settings > Connectors and click **Add custom connector**.
2. Enter `https://mcp.mercury.com/mcp`.
3. Sign in to Mercury and grant one organization.
- Workspace admins must allow custom connectors.

**Other clients** [DOC]
- Add the URL as a streamable-HTTP server and let the client run OAuth.
- If the client cannot discover the authorization server, give it `https://mcp.mercury.com/.well-known/oauth-protected-resource`.

**Claude Desktop and Cursor** [UNDOCUMENTED]
- Mercury gives no config snippet for either.
- Both have official marketplace listings (§2.1), but per §1.2 those listings lack Books tools.
- For Claude Desktop, the documented path is the same custom-connector flow as Claude.ai [INFERRED].
- A JSON `mcpServers` entry that bridges with `mcp-remote` would be our own construction [INFERRED, not tested].

  ```json
  { "mcpServers": { "mercury": { "command": "npx", "args": ["-y", "mcp-remote", "https://mcp.mercury.com/mcp"] } } }
  ```

  - Two of Mercury's discovery quirks may break generic proxies: a 401 carries no `resource_metadata` pointer, and there is no path-suffixed protected-resource metadata (§2.2).
  - Treat this snippet as untested.

### 1.5 Books MCP tools

All names, scopes and behaviour below are [DOC] from "Supported tools on Mercury's MCP".
- The MCP page gives **no parameter or return schemas**.
- Every Books tool name equals the `operationId` of a REST operation, so the parameters and returns in the right-hand column come from that REST OpenAPI [INFERRED via matching operationId].
- `booksId` is optional everywhere and defaults to the token organization's own instance.
- **Pagination:** Books endpoints use `pageToken` with `nextPageToken`/`prevPageToken`.

#### Read tools (scope `read`)

| Tool | REST equivalent | Key params | Returns |
|---|---|---|---|
| `getBooksInstances` | `GET /books/instances` | `pageToken`, `limit` (1–1000, default 100) | `instances[]{booksId, organizationId, companyName, callsign, relationship: self\|client}`. Call this first. |
| `getBooksSourceAccounts` | `GET /books/source-accounts` | `booksId` | `sourceAccounts[]{id, name, ledgerId, debitCredit, businessPersonal, origin: mercury\|plaid\|rutterCommerce\|manual}`. A source account `id` is **not** a ledger id. |
| `getBooksTransactions` | `GET /books/transactions` | **Required:** `sourceAccountId`, `startDate`, `endDate` (YYYY-MM-DD, UTC, inclusive), `reviewStatus` (`reviewed`\|`unreviewed`; one call per status). **Optional:** `pageToken`, `enrich` (bool) | `transactions[]` (BooksAPITransaction, §3.6) plus `nextPageToken`/`prevPageToken`. Books chooses the page size. |
| `getBooksTransaction` | `GET /books/transaction/{transactionId}` | `sourceAccountId` (required), `enrich` | `{transaction}` |
| `getBooksLedgers` | `GET /books/ledgers` | `type`, `subType`, `debitCredit`, `ids` (≤100), `pageToken`, `limit` (default 50) | `ledgers[]` (chart of accounts; rebuild the tree from `parentId`) |
| `getBooksLedger` | `GET /books/ledger/{ledgerId}` | | `{ledger}` |
| `getBooksLedgerBalances` | `GET /books/ledger-balances` | `ledgerIds` (1–100), `startDate`, `endDate` | Per ledger: `openingBalance`, `closingBalance`, `netActivity`, `debitCredit`, `type`, `subType`. **Children don't roll up**, so request them too. |
| `getBooksLineEntries` | `GET /books/line-entries` | `startDate`, `endDate` (required), `ledgerIds`, `opposingLedgerIds`, `debitCredit`, `minAmount`, `maxAmount`, `sort`, `pageToken`, `limit` | `lineEntries[]{id, ledgerId, ledgerName, journalEntryId, journalEntryDescription, datetime, amount (unsigned), debitCredit, opposingLedgerIds[], tags[], description}`. This is the general-ledger detail. |
| `listBooksJournalEntries` | `GET /books/journal-entries` | Dates; `ledgerId`/`ledgerIdGroups`; `creationSource(s)`; `amount`/`minAmount`/`maxAmount`; `keywords`; `tagIds`; `categorizationStatus`; `reviewStatus`; `categorizationMethod` (`ai`\|`rule`\|`user`\|`matched`\|`uncategorized`); `journalEntrySort`; `expand`; `pageToken`; `limit` | `journalEntries[]` (BooksJournalEntry, §3.6) |
| `retrieveBooksJournalEntry` | `GET /books/journal-entry/{journalEntryId}` | `expand` | `{journalEntry}` |
| `getBooksTagGroups` | `GET /books/tag-groups` | `pageToken`, `limit` | `tagGroups[]`. Each line entry can carry one tag per group. |
| `getBooksTags` | `GET /books/tags` | `tagGroupId`, `name` (exact), `includeDisabled` | `tags[]{id, name, tagGroupId, tagGroupName, enabled}` |
| `getBooksCategorizationRules` | `GET /books/rules` | `pageToken`, `limit` (1–100) | `rules[]{id, conditions[], outputs[], glCodeName, lastApplied, status: active\|inactive\|invalid}`, highest priority first. Rules Books cannot represent are **omitted**. |
| `getBooksProfitAndLoss` | `GET /books/reports/profit-and-loss` | `startDate`, `endDate`, `period` (`daily`\|`monthly`\|`quarterly`\|`yearly`; omit for one column), `includeEmpty`, `includeOnlyClosed` | `BooksAPIReport{columns[], rows[] (tree: amounts[], totalAmounts[], children[], ledgerId, rowKind)}`. Daily spans at most 1 year; other periods at most 5 years. |
| `getBooksBalanceSheet` | `GET /books/reports/balance-sheet` | Same as P&L; `period` defaults to daily | `BooksAPIReport` plus `retainedEarnings{calculatedRetainedEarnings[], calculatedCurrentYearEarnings[]}` |
| `getBooksCashFlow` | `GET /books/reports/cash-flow` | `startDate`, `endDate`, `period`, `includeOnlyClosed` | Starting and ending balances and net cash flow per cash ledger. **Not** an operating/investing/financing statement. |
| `getBooksBills` / `getBooksBill` | `GET /books/bills`, `GET /books/bill/{billId}` | Date ranges; `status`; `displayStatus`; `vendorIds`; `referenceNumber`; amount filters; `keywords`; `sort` | `BooksAPIBill{id, referenceNumber, vendor, effectiveDate, dueDate, status, displayStatus, grossAmount, amountRemaining, lines[], paymentApplications[], notes}` |
| `getBooksInvoices` / `getBooksInvoice` | `GET /books/invoices`, `GET /books/invoice/{invoiceId}` | As for bills, with `customerIds` instead of `vendorIds` | `BooksAPIInvoice` (same shape as a bill, with `customer`) |

#### Write tools (changes post immediately; none go through Mercury's approval queue)

| Tool | OAuth scope | REST | Behaviour and limits |
|---|---|---|---|
| `categorizeBooksTransactions` | `books_transactions:categorize` | `POST /books/transactions/categorize` | Body `{items:[{journalEntryId, splits:[{ledgerId, amount (signed), description?, tagIds?}]}]}`.<br>1–100 items, all or nothing; at most 100 distinct ledgers.<br>Splits must sum **exactly** to the transaction amount, and they **replace** the existing categorization. Last write wins.<br>Errors: 400 lists `errors.itemErrors[{itemIndex, code, message}]`; 404 or 403 rejects the whole request; on a 500, read back before retrying. |
| `createBooksCategorizationRule` | `books_categorization_rules:create` | `POST /books/rules` | Body `{conditions[1..10] (AND), outputs:[{tag:"setLedger", contents:{ledgerId}}]}`.<br>Applies to future imports only. Priority is set automatically by how specific the rule is. |
| `deleteBooksCategorizationRule` | `books_categorization_rules:delete` | `DELETE /books/rule/{ruleId}` | Past categorizations stay. There is no edit: delete the rule and create it again. |
| `bulkCreateBooksJournalEntries` | `journal_entries:create` | `POST /books/journal-entries` | Body is an **array** of `{datetime, description, lineEntries:[{ledgerId, amount, debitCredit, description, tagIds?}]}`. Entries must balance, and ledgers must not be read-only. |
| `bulkUpdateBooksJournalEntries` | `journal_entries:update` | `PUT /books/journal-entries` | Body `{updates:[{journalEntryId, datetime?, description?, reviewStatus?, lineEntryChanges?}]}`, where `lineEntryChanges` creates, updates or deletes lines. |
| `bulkDeleteBooksJournalEntries` | `journal_entries:delete` | `DELETE /books/journal-entries` | Body `{journalEntryIds[]}` |
| `createBooksLedgers` | `ledgers:create` | `POST /books/ledgers` | Up to 100 ledgers of `{name, type, subType, debitCredit, sortCode (digits), parentId?}`.<br>Each item succeeds or fails on its own; the response carries `succeededCount` and `failedCount`, and failed items have `error{code, message}`. |
| `updateBooksLedgers` | `ledgers:update` | `PUT /books/ledgers` | Rename, renumber, re-parent or retype. Required ledgers allow only name, number and parent changes. |
| `deleteBooksLedgers` | `ledgers:delete` | `DELETE /books/ledgers` | Body `{ledgerIds[]}`, processed in order, so list children first.<br>Ledgers with activity, children, a linked source or an integration mapping are skipped with a reason. |
| `setBooksLedgerOpeningBalances` | `ledgers:update` | `PUT /books/ledgers/opening-balances` | Up to 100. A value of 0 clears the balance. Not allowed on Mercury-linked bank or card ledgers. |
| `createBooksBill` / `updateBooksBill` | `accrual_sources:create` / `:update` | `POST /books/bills`, `PATCH /books/bill/{id}` | `vendor` is `{tag:"counterpartyId"\|"recipientId", contents}`; then dates and `lines[{ledgerId, description, amount}]`.<br>Accepts an `Idempotency-Key` header. A paid bill accepts only line `ledgerId` changes. |
| `createBooksInvoice` / `updateBooksInvoice` | `accrual_sources:create` / `:update` | `POST /books/invoices`, `PATCH /books/invoice/{id}` | Needs a Mercury Invoicing `customer` id from `/ar/customers`, plus `referenceNumber`, dates and lines.<br>Can return **202** with `syncStatus: pending`; read it back instead of resending. |
| `createBooksPaymentApplications` | `payment_applications:create` | `POST /books/line-entry/{lineEntryId}/payment-applications` | Matches a transaction's line entry to bills **or** invoices, not both: `applications[{billId\|invoiceId, amount, adjustments?}]`.<br>Replaces the transaction's categorization. |
| `deleteBooksPaymentApplications` | `payment_applications:delete` | `DELETE` on the same path | The transaction becomes uncategorized. Safe to retry; returns 409 if Invoicing still records the payment. |

**Not possible through Books MCP** [DOC]:
- Close or lock periods.
- Reconcile.
- Match or unmatch transfers between accounts.
- Mark a bill or invoice paid without a matching transaction.
- Create tags.
- Connect or unlink feeds.
- Edit rules.
- Categorize to an uncategorized, AR/AP, opening-balance or bank/card ledger.

---

## 2. General Mercury MCP (banking)

### 2.1 Same server, different tool family [DOC]
- The URL, transport and OAuth flow are the same as in §1.3.
- Official directory listings exist for ChatGPT, Claude (`claude.com/marketplace/connectors/mercury`), Cursor, Perplexity, Gemini Enterprise, Town, Grok Bot, Microsoft 365 Copilot, Notion and Replit.
- Status: **Beta**. Available tools depend on account type (personal or business), Mercury permissions and granted scopes.

### 2.2 Building our own MCP client (OAuth DCR) [DOC]

| Step | Endpoint | Notes |
|---|---|---|
| Register once | `POST https://mcp.mercury.com/register` | Body `{redirect_uris[], client_name, token_endpoint_auth_method}`.<br>Use `"none"` for CLI or native apps (no secret). Omit it for a web app with an https redirect, which gets a `client_secret` used via `client_secret_basic`.<br>`client_name` must **not** start with "Mercury". |
| Authorize | `GET https://mcp.mercury.com/authorize` | Opened in a browser with `client_id`, `redirect_uri`, `response_type=code`, an **S256** PKCE `code_challenge` (`plain` is rejected) and `resource=https://mcp.mercury.com/mcp`. |
| Token | `POST https://mcp.mercury.com/token` | `grant_type=authorization_code` with `code_verifier`. Later, `grant_type=refresh_token`, which needs `offline_access`. |
| Call | `POST https://mcp.mercury.com/mcp` | `Authorization: Bearer <access token>` |

- **Discovery:** `/.well-known/oauth-protected-resource` points to `/.well-known/oauth-authorization-server`, both at the root only.
  - Mercury's quirks: a `401` has no `resource_metadata` pointer in `WWW-Authenticate`.
  - Nothing is served at `/.well-known/oauth-protected-resource/mcp`.

**Banking write scopes** [DOC]:

| Scope | Tools |
|---|---|
| `transactions:request` | `requestSendMoney` (needs approval in Mercury) |
| `transfers:request` | `requestTransferMoney` (needs approval in Mercury) |
| `categories:create`, `categories:edit` | `createCategory`, `editCategory` |
| `transactions:update` | `updateTransaction` (note and custom category; immediate) |
| `budgets:manage` | `createBudget`, `updateBudget`, `archiveBudget`, `assignTransactionToBudget` |
| `receipts:manage` | `createReceiptUploadUrl` (upload link expires in 5 minutes), `matchReceipt` |
| `reimbursements:manage` | `createReimbursement`, `updateReimbursement`, `cancelReimbursement`, `approveReimbursement`, `denyReimbursement`, `markReimbursementPaid`. Approving queues a payout in the weekday batch at 1:49 PM ET. |

### 2.3 Banking read tools (scope `read`) [DOC names; params INFERRED from REST where an operationId matches]

| Area | Tools |
|---|---|
| Utility | `getCurrentDate` [shape undocumented; no REST counterpart] |
| Accounts | `getAccounts`, `getAccount`, `getAccountCards`, `getAccountStatements` (date range), `listCredit`, `getCreditAccountStatements`, `getOrganization` |
| Cash summary | `getCashflowSummary`: monthly in, out and net for up to 12 months, **excluding transfers between own Mercury accounts** [shape undocumented; MCP-only] |
| Transactions | `listTransactions` (MCP auto-paginates), `getTransaction` (accountId plus txnId), `getTransactionById` (includes attachments and check images) |
| Categories | `listCategories` (custom categories only) |
| Recipients | `getRecipients`, `getRecipient`, `listRecipientInvites`, `getRecipientInvite`, `listRecipientsAttachments` (W-9, W-8BEN and W-8BEN-E tax forms) |
| Treasury and Invest | `getTreasury`, `getTreasuryTransactions` (personal accounts see `getInvest` and `getInvestActivity`) |
| Cards | `getCard`, `listCards`, `listMerchants` |
| Users and webhooks | `getUser`, `getUsers`, `getWebhook`, `getWebhooks` |
| Approvals | `listSendMoneyApprovalRequests`, `getSendMoneyApprovalRequest`, `listTransferMoneyApprovalRequests`, `getTransferMoneyApprovalRequest` |
| Tasks and SAFEs | `listTasks`, `getTask` [shape undocumented], `getSafeRequests`, `getSafeRequest` |
| AR / Invoicing | `listCustomers`, `getCustomer`, `listProducts`, `listInvoices`, `getInvoice`, `listInvoiceAttachments`, `listInvoicePayments`, `getAttachment` |
| Budgets | `listBudgets`, `getBudget`, `getBudgetMembers`, `getBudgetExpenditures` |
| Receipts and reimbursements (business) | `listReceipts`, `getReceipt`, `listReimbursements`, `getReimbursement`. Reimbursement statuses: `reviewStatus` is submitted, updatesRequested, approved, denied or canceled; `paymentStatus` is pending, initiated, paid, failed or paidOutsideMercury. |

**Where to find parameters and return shapes for banking tools.** The MCP page gives none. Tool names match REST `operationId`s:
- **Matched to a REST spec that we extracted:**
  - Tools: `listTransactions`, `getTransaction`, `getTransactionById`, `getAccounts`, `getAccountStatements`, `listCategories`, `listCredit`, `getCreditAccountStatements`, `getOrganization`, `getRecipients`, `getTreasuryTransactions`, `listCards`, `listCustomers`, `listInvoices`, `listInvoicePayments`, `getAttachment`, `getWebhooks`, `listReceipts`, `updateTransaction`, `createCategory`, `editCategory`.
  - Their parameters and returns are the REST ones in §3.5 and §3.6 [INFERRED via operationId].
- **A REST page exists in `llms.txt` but we did not extract it:** the remaining tools, such as `getAccount`, `getAccountCards`, `getRecipient`, invites, approvals, budgets, reimbursements, SAFEs, `getCard`, `listMerchants`, users, `listProducts`, `getCustomer`, `getInvoice`, `listInvoiceAttachments`, `getWebhook`, `getReceipt`, `createReceiptUploadUrl`, `matchReceipt`, `requestSendMoney` and `requestTransferMoney`.
- **No REST counterpart (MCP-only, shape undocumented):** `getCurrentDate`, `getCashflowSummary`, `listTasks`, `getTask`, `getInvest`, `getInvestActivity`.

**Not exposed as MCP tools, though some exist in REST** [DOC]:
- Create recipients.
- Delete categories (REST has `DELETE /categories/{id}`).
- Manage cards.
- Send invoices.
- Upload a transaction attachment (REST has `POST /transaction/{id}/attachments`).
- Events and webhook creation (REST only).

---

## 3. Mercury REST API

### 3.1 Base URLs [DOC]

| Environment | URL |
|---|---|
| Production | `https://api.mercury.com/api/v1` |
| Sandbox | `https://api-sandbox.mercury.com/api/v1/`. Signup at `sandbox.mercury.com/signup`; it comes pre-loaded with dummy orgs, accounts and transactions. Sandbox tokens only. **Webhooks are not available in the sandbox.** Whether Books exists in the sandbox is [UNDOCUMENTED]. |
| Partner OAuth2 | `https://oauth2.mercury.com` (`GET /oauth2/auth`, `POST /oauth2/token`); sandbox `https://oauth2-sandbox.mercury.com/`. Needs **prior approval** through Mercury's partnerships form. Supports Authorization Code with optional PKCE (S256); refresh needs `offline_access`. Scope strings for partner OAuth are [UNDOCUMENTED] in the pages read. |

### 3.2 Authentication [DOC]
- Create tokens at app.mercury.com → Settings → **API Tokens**. This needs a user with permission to do so, usually an admin.
- **Header (either form works):**
  - HTTP Basic with the token as username and an empty password: `curl --user "$MERCURY_TOKEN:"`
  - `Authorization: Bearer $MERCURY_TOKEN`
- The token string starts with `secret-token:mercury_production_…`. Store it as a secret, never in git.
- **Token tiers:**
  - **Read Only:** fetches all data. **No IP allowlist needed.**
  - **Read and Write:** can initiate transactions without admin approval and manage recipients. **Requires an IP allowlist** (IPv4/IPv6 addresses or CIDR ranges).
  - **Custom:** a chosen set of scopes.
    - Scopes cannot be edited after creation.
    - Scopes marked with an asterisk in the UI require an allowlist; `RequestSendMoney` does not.
    - **Which scopes cover `PATCH /transaction`, attachment upload or `/books/*` writes, and whether those need an allowlist, is [UNDOCUMENTED].** Check in the token-creation UI.
- **Token lifecycle:**
  - A token unused for **45 days is deleted**.
  - A token whose write permission goes unused for 45 days is **downgraded** (to read-only, per the docs' example).
  - Admins get an email 7 days before either happens.
  - Any API call keeps the token alive.
- **Books on REST:** a standard API token works. The token's user needs the four Books permissions (manage Books, code transactions, manage accounting integrations, see all accounts), or the endpoints return 403. One token acts on one organization's books.

### 3.3 Rate limits
- **[UNDOCUMENTED].** No rate-limit page or headers are described, and a web search found nothing.
- The only mention is that webhook deliveries are retried after a `429` from *our* endpoint.
- Design for backoff on 429 and 5xx anyway [INFERRED].

### 3.4 Pagination: it differs by endpoint family [DOC]

| Family | Mechanism |
|---|---|
| `GET /transactions`, `/accounts`, `/categories`, `/recipients`, `/events`, `/webhooks`, `/cards`, `/ar/*`, statements | Cursor. Request `limit` (1–1000, default 1000; cards default 500; credit statements 1–100, default 25), `order`, and `start_after` / `end_before` (UUIDs, mutually exclusive); `/transactions` and receipts also take `start_at`. Responses carry `page{nextPage, previousPage}`. |
| `GET /account/{id}/transactions` (legacy) | `limit` plus `offset`; the response has `total`. **Defaults to the last 30 days** when `start` is omitted. |
| `GET /treasury/{id}/transactions` | Integer `cursor`; `limit` defaults to 100. |
| `/books/*` | Opaque `pageToken` with `nextPageToken`/`prevPageToken`. Resend the same filters each time. For Books transactions the server chooses the page size. |

### 3.5 Banking endpoints relevant to bookkeeping [DOC]

| Method and path | Purpose and key parameters |
|---|---|
| `GET /accounts` | Accounts: `{id, name, nickname, kind, type: mercury\|external\|recipient, status: active\|deleted\|pending\|archived, availableBalance, currentBalance, accountNumber, routingNumber, legalBusinessName, createdAt, dashboardLink, canReceiveTransactions, canSendRealTimePayments}` |
| `GET /credit` | IO credit accounts `{id, status, availableBalance, currentBalance, createdAt}` |
| `GET /transactions` | **All accounts.** Filters:<br>• `accountId[]`, `cardId[]`, `status[]` (pending, sent, cancelled, failed, reversed, blocked)<br>• `search` (description, note, memo, counterparty)<br>• `start`/`end` filter on **createdAt**; `postedStart`/`postedEnd` filter on **postedAt** (the dashboard shows postedAt)<br>• `mercuryCategory`, `categoryId`, `order`<br>Returns `{transactions[], page}`. |
| `GET /account/{accountId}/transactions` | One account, offset pagination; also filters by `requestId`. Returns `{total, transactions[]}`. |
| `GET /transaction/{transactionId}` | One transaction with attachments, check images and related metadata. |
| `GET /account/{accountId}/transaction/{transactionId}` | Same object, scoped to the account. |
| `PATCH /transaction/{transactionId}` | Body `{note?, categoryId?}`:<br>• omit a field to keep it<br>• send `null` (or `""` for note) to clear it<br>• send a value to set it<br>Returns the Transaction. **This is our write-back hook.** |
| `POST /transaction/{transactionId}/attachments` | `multipart/form-data` upload (PDF, PNG, JPG, GIF, common document formats). |
| `GET/POST /categories`, `POST/DELETE /categories/{expenseCategoryId}` | Custom expense categories `{id, name, visibleForCardSpend, visibleForOther, visibleForReimbursements}`. **Edit uses POST**, not PATCH. |
| `GET /account/{accountId}/statements` | Monthly depository statements `{id, startDate, endDate, endingBalance, downloadUrl, transactions[{id, createdAt, postedAt}], accountNumber, routingNumber, companyLegalName/Address, ein}`. Filters `start`/`end` apply to the period start date. **Useful for reconciliation.** |
| `GET /statements/{statementId}/pdf` | Statement PDF (binary). |
| `GET /credit/{accountId}/statements` | Credit statements; `details.accountDetails.startingBalance` is the opening balance and `endingBalance` the closing balance. |
| `GET /treasury`, `GET /treasury/{id}/transactions` | Treasury rows `{id, type, amount, balance, canonicalDay, description, security, details}`. Treasury lives outside the main `Transaction` model. |
| `GET /recipients`, `GET /recipient/{id}` | Vendors and payees `{id, name, nickname, emails, status, isBusiness, defaultPaymentMethod, routing info, dateLastPaid, attachments(tax forms)}`. **The best vendor master** [INFERRED]. |
| `GET /ar/customers`, `/ar/invoices`, `/ar/invoices/{id}/payments`, `/ar/attachments/{id}` | Mercury Invoicing (AR). Invoice fields include `invoiceNumber`, `invoiceDate`, `dueDate`, `amount`, `status`, `customerId` and `destinationAccountId`. Each payment has a `type` of `transaction`, `cardCharge` or `manual`; the `transaction` type links to the bank transaction. |
| `GET /spend/receipts`, receipt upload and match | Receipt matching; `matchedTransactionId`. |
| `GET /organization` | Org `{id, kind, legalBusinessName, dbas[], ein, subscriptionTier: free\|plus\|premium\|pro\|enterprise, billingCadence}` |
| `GET /cards` | Cards `{id, accountId, lastFour, nameOnCard, userId, kind: debit\|credit, type, status, …}`. Maps `transaction.cardId` to a cardholder. |
| `GET /users` | Team members, used for cardholder attribution. |
| `GET /auto-transfer-rules` | Auto-sweep rules. These explain recurring internal transfers. |

### 3.6 Field reference

**Banking `Transaction`** [DOC]. Required fields are marked with \*.

| Field | Type and meaning |
|---|---|
| `id`\* | UUID (`TransactionMetadataId`) |
| `accountId`\* | UUID of the Mercury account that owns the transaction |
| `amount`\* | Number, 2 decimals. **Positive is a credit (money in), negative is a debit (money out).** |
| `status`\* | `pending` \| `sent` \| `cancelled` \| `failed` \| `reversed` \| `blocked` |
| `kind`\* | See the `TransactionKind` enum below |
| `createdAt`\* | When the transaction was initiated |
| `postedAt` | Nullable; when it settled |
| `estimatedDeliveryDate`\* | |
| `failedAt`, `reasonForFailure` | |
| `counterpartyId`\*, `counterpartyName`\*, `counterpartyNickname` | Counterparty identity |
| `bankDescription` | Raw description from the bank or network |
| `externalMemo` | Memo from the sender or external source |
| `note` | User's internal note (writable) |
| `categoryData` | `{id, name, visibleFor*}`: Mercury **custom** category (writable through `categoryId`) |
| `mercuryCategory` | Mercury auto "merchant type" enum (Advertising, Software, Restaurants and 36 more) |
| `merchant` | Card transactions only: `{id, categoryCode (MCC), category, amount (minor units, local currency), currency}` |
| `cardId` | Card used, for debit or credit payments and refunds. Supersedes `details.debitCardInfo.id` and `details.creditCardInfo.id`. |
| `details` | Payment-rail data: `address`, `electronicRoutingInfo` (ACH), `domesticWireRoutingInfo`, `internationalWireRoutingInfo`, `debitCardInfo`, `creditCardInfo` |
| `attachments`\* | `[{fileName, url, attachmentType: checkImage\|receipt\|other}]` |
| `relatedTransactions`\* | `[{id, accountId, amount, relationKind}]` (refund and fee links; see §4) |
| `glAllocations`\* | `[{glCodeName, amount, className, departmentName, description}]`, set by a connected QuickBooks, Xero or NetSuite integration. `generalLedgerCodeName` is deprecated. |
| `accountingStatus` | `{status: pending\|reviewed\|syncing\|synced\|errored\|excluded, reviewedAt, syncedAt, …}` for the connected general ledger (Books or an ERP). Null if there is none. |
| `currencyExchangeInfo` | `{convertedFrom/ToAmount, convertedFrom/ToCurrency, exchangeRate, feeAmount, feePercentage, feeTransactionId}` |
| `feeId` | |
| `checkNumber`, `trackingNumber` | |
| `requestId` | Links to a send-money request |
| `creditAccountPeriodId` | |
| `dashboardLink`\* | |
| `compliantWithReceiptPolicy`\*, `hasGeneratedReceipt`\* | |

`TransactionKind` values:
- Transfers: `externalTransfer`, `internalTransfer`, `treasuryTransfer`
- Payments and deposits: `outgoingPayment`, `incomingDomesticWire`, `incomingInternationalWire`, `checkDeposit`, `exogenousWireDrawdown`
- Card: `debitCardTransaction`, `debitCardCredit`, `creditCardTransaction`, `creditCardCredit`
- Card international fees: `cardInternationalTransactionFee`, plus its `…Rebate`, `…Reversal` and `…RebateReversal` variants
- Mercury fees: `wireFee`, `personalBankingSubscriptionFee`, `billingEngineSubscriptionFee`
- Other: `expenseReimbursement`, `interestPayment`, `currencyCloudReturn`, `other`

**Books `BooksAPITransaction`** (from `GET /books/transactions`) [DOC]
- **Always present:**
  - `id`, `sourceAccountId`, `datetime`
  - `amount` (signed, on the source account's `debitCredit` side)
  - `description` (up to 512 characters)
  - `reviewStatus`: `reviewed` \| `unreviewed`
  - `postedStatus`: `notPosted` \| `posted` \| `deleted`
  - `categorizationLines[{lineEntryId, ledgerId, ledgerName, amount (unsigned), debitCredit}]`
  - `personal` (bool)
- **When posted:** `journalEntryId`, `lineEntryId`, `ledgerId`.
- `categorizationMethod`: `ai` \| `rules` \| `similarity` \| `transferBetweenAccounts` \| `uncategorized` \| `user`.
- **Only with `enrich=true`:** `counterpartyName`, `note`, `customCategoryId`/`Name`, `merchantType`, `teamMemberId`/`Name`, `cardLastFourDigits`, `transactionMethodKind` (about 55 values, e.g. `outgoingDomesticWire`, `exogenousIncomingAch`, `internalTransfer`, `linkedMercuryAccountTransfer`), and `attachments[{id, fileName, downloadUrl}]` (presigned for 1 hour).
- **Link to the banking side:**
  - In the expanded form (`expand=lineEntriesTransactions`), the embedded `BooksTransaction` has `externalMetadataId`. That is the banking `TransactionMetadataId`, i.e. `Transaction.id` [DOC].
  - Whether the list endpoint's `id` equals the banking id is [UNDOCUMENTED]. Use `externalMetadataId`.

**`BooksJournalEntry`** [DOC]
- `id`, `datetime`, `creationDate`, `description`, `isOpeningBalance`
- `creationSource`: `manual` \| `transaction` \| `accrual` \| `paymentApplication` \| `legacy` \| `scheduledAccrual`
- `categorizationStatus`: `pending` \| `delayed` \| `completed` \| `notAttempted`
- `reviewStatus`, `reviewStatusSetAt`, `lineEntryIds[]`
- **Expandable:**
  - `lineEntries[]`: `{id, amount, debitCredit, ledgerId, ledgerName, description, tags, transactionId, relatedLineEntryId (other side of a transfer), paymentApplications, editable, sortOrder}`
  - `autocatResult{method: rule\|transactionKindDefaults\|similarity\|embedding\|llmClassifier\|transfersBetweenAccounts, confidence 0–1, ledgerId, ruleId}`
  - `transfer{fromEntry, toEntry}`
  - `accrualSource` (bill, invoice or payroll)

**`BooksAPILedger`** [DOC]
- `id` (base58), `name`, `sortCode` (account number), `parentId`, `openingBalance`
- `type`: asset \| liability \| equity \| revenue \| expense
- `subType`: currentAssets, nonCurrentAssets, transfersBetweenAccounts, uncategorizedAssets, currentLiabilities, nonCurrentLiabilities, equity, operatingRevenues, otherIncome, costOfGoodsSold, operatingExpenses, otherExpenses, retainedEarnings
- `debitCredit`
- `financialAccountType`: bankAccount, creditCard, payments, payroll, loan, prepaidCard, accountsReceivable, accountsPayable, investment, treasury
- `isRequired`, `requiredLedgerPurpose` (about 28 values, e.g. uncatInflow, uncatOutflow, accountTransfers, openingBalances, accountsReceivable, accountsPayable, retainedEarnings, currentYearEarnings, payroll clearing and payable ledgers)
- `editable`, `deletable`, `deleteBlockedReason`: required \| hasActivity \| linkedSource \| integrationMapped

**Rule conditions** [DOC]. Each is `{tag, contents}`:
- `amount{operator, amount}`: signed, so `lessThan -50` means outflows over $50
- `description{contains}`: case-insensitive match on the raw bank description
- `counterparty{name}`: exact match
- `debitCard{debitCardId}`, `creditCard{creditCardId}`
- `user{userId}`
- `customCategory{customCategoryId}`

### 3.7 Events and webhooks [DOC]

**Events API**
- `GET /events` (filters `resourceType`, `resourceId`; cursor pagination) and `GET /events/{id}`.
- Events are **retained 90 days**.
- Event shape: `{id, resourceType, resourceId, operationType: create|update|delete, resourceVersion (starts at 1, increments), occurredAt, changedPaths[], mergePatch (RFC 7396), previousValues}`.
- `resourceType`: `transaction`, `checkingAccount`, `savingsAccount`, `treasuryAccount`, `investmentAccount`, `creditAccount`.
- **Tracked transaction fields:** amount, bankDescription, categoryData (customCategory id and name, mercuryCategory), estimatedDeliveryDate, externalMemo, failedAt, note, postedAt, reasonForFailure, status.
- **Tracked account fields:** availableBalance, currentBalance, inFlightBalance.

**Webhooks**
- **Management endpoints:**
  - `POST /webhooks` with `{url, eventTypes?, filterPaths?}`. The response includes the signing `secret` **on create only**.
  - `GET /webhooks` (filter by status: active, paused, disabled, deleted) and `GET /webhooks/{id}`.
  - Update, `DELETE`, and `POST /webhooks/{id}/verify` (sends a test event; default `transaction.created`).
- **Limit:** 100 endpoints per organization.
- **Event types:** `transaction.created`, `transaction.updated`, and `checkingAccount`, `savingsAccount`, `treasuryAccount`, `creditAccount` and `investmentAccount` `.balance.updated`.
- **`filterPaths`:** for example `transaction.status`, `transaction.postedAt`, `transaction.note`, `transaction.categoryData`, `transaction.amount`, and `*.availableBalance`, `*.currentBalance`, `*.inFlightBalance`.
- **Payload:** the same structure as an Events API event.
- **Signature:** header `Mercury-Signature: t=<unix>,v1=<hex>`. `v1` is the HMAC-SHA256 of `"<t>.<raw body>"` keyed with the endpoint secret.
  - Use the raw body.
  - Use a constant-time compare.
  - Reject events whose timestamp is more than 5 minutes old.
- **Delivery:**
  - Respond 2xx within 5 seconds.
  - Mercury retries up to 10 times with exponential backoff over about 1 day.
  - A 4xx is not retried, except 429.
  - Delivery is at-least-once, so dedupe on event `id`.
- **Coverage gaps:**
  - There are no Books, journal-entry, attachment, category or recipient events.
  - The docs say to poll `GET /books/transactions` for new `unreviewed` transactions.

---

## 4. Data-model notes for bookkeeping

### 4.1 Mapping a bank transaction to a journal entry [INFERRED unless marked]
- Each settled Mercury transaction becomes one balanced entry:
  - One line on the **cash ledger** for its account (`accountId`). For **IO credit-card kinds only** (`creditCardTransaction`, `creditCardCredit`), this is the credit-card liability ledger instead. Debit-card transactions hit the checking cash ledger.
  - One or more **category** lines (splits) on the other side.
- **Direction from the banking API** [DOC]:
  - `amount > 0` (money in): **debit** cash, credit the category (revenue, AR, equity, and so on).
  - `amount < 0`: **credit** cash, debit the category (expense, asset, and so on).
- **Credit card (IO) transactions:**
  - The liability ledger is the source account, and `debitCredit=credit` [DOC, Books].
  - A charge raises the liability. The Books API reports it as a positive amount; the banking API sign for credit-card kinds should be checked in the sandbox [UNDOCUMENTED].
- **Dates:**
  - Use `postedAt` as the accounting date. `createdAt` is initiation.
  - `GET /transactions` `start`/`end` filter on `createdAt`; use `postedStart`/`postedEnd` for period pulls [DOC].
  - Books uses `datetime` (UTC). Normalize to the business's timezone when bucketing by day [INFERRED].
- **Memo and description:**
  - Use `counterpartyName` as the payee.
  - Use `bankDescription` as the raw text (rules match on it).
  - Keep `note` (internal) and `externalMemo` (sender's memo) as line or entry descriptions.
- **Category seed:**
  - `categoryData` (custom category, user-set) and `mercuryCategory`/`merchant.categoryCode` (MCC) are inputs to our categorizer, not GL accounts. Books treats them the same way: the `customCategory` rule condition and `merchantType` enrichment.
  - `glAllocations` show what a connected QuickBooks, Xero or NetSuite integration assigned.
- **Idempotency key for our ledger:** use the Mercury `Transaction.id` (UUID) [DOC: stable id]. Use `Event.resourceVersion` to apply updates in order.

### 4.2 Pending vs posted [DOC]
- Banking `status=pending` with `postedAt=null` means the transaction is not settled.
- `sent` with `postedAt` set means posted.
- The transition arrives as a `transaction.updated` event whose `changedPaths` include `status` and `postedAt`.
- In Books, `postedStatus=notPosted` means the transaction has no journal entry yet. Books only categorizes posted ones.
- **Recommendation** [INFERRED]:
  - Show pending transactions in the UI but don't post them to the GL.
  - Post when `postedAt` is set.
  - Void if the status becomes `cancelled`, `failed` or `blocked`.
- Balances: `currentBalance` is settled only; `availableBalance` is current minus pending debits; `inFlightBalance` is pending incoming internal transfers [DOC].

### 4.3 Transfers between own accounts
- **Banking kinds** [DOC]:
  - `internalTransfer` (between Mercury accounts) and `treasuryTransfer` (to or from Treasury).
  - Books' `transactionMethodKind` adds `linkedMercuryAccountTransfer`, `internalCreditAccountPayment` (paying the IO card from checking), `autoRoutingTransfer` and `investTransfer`.
- **Pairing** [INFERRED]:
  - An internal transfer appears as **two transactions**, one per account.
  - Pair them by the `counterpartyId` of one equalling the other's `accountId`, with opposite amounts and the same date.
  - Mercury doesn't state this explicitly. Verify in the sandbox.
- **Books behaviour** [DOC]:
  - Books auto-detects transfers: `categorizationMethod=transferBetweenAccounts`, plus `BooksTransfer{fromEntry,toEntry}` and `relatedLineEntryId`.
  - Books categorizes both sides to the required **`accountTransfers`** ledger (sub-type `transfersBetweenAccounts`, a clearing account). The live app shows two rows, each to "Transfers Between Accounts" (see `00-live-app-walkthrough.md`).
  - Matching and unmatching transfers is **not** available through API or MCP.
- `getCashflowSummary` (MCP) excludes own-account transfers [DOC], which confirms Mercury can identify them server-side.
- **External accounts:**
  - Plaid-linked accounts appear in Books as `origin=plaid` source accounts.
  - The banking API does **not** return their transactions. `GET /accounts` lists `type=external` accounts but carries no transaction data [INFERRED from the schema].

### 4.4 Refunds, reversals and returns [DOC enums; handling INFERRED]
- `status=reversed` means a transaction posted and was then reversed. Reverse its journal entry; don't delete it.
- `relatedTransactions[].relationKind` links pairs. Useful kinds:
  - `OriginalChargeToMerchantRefund` / `MerchantRefundToOriginalCharge`: card refunds. The refund is a separate `debitCardCredit` or `creditCardCredit` transaction. Book it to the same expense ledger as the original, as a contra entry.
  - `OriginalTransactionToReturn` / `ReturnToOriginalTransaction`: ACH or wire returns.
  - `FailedPaymentToPaymentRefund` / `PaymentRefundToFailedPayment`.
  - `FeePaymentToOriginalTransaction` / `OriginalTransactionToFeePayment`: wire fees and FX fees (also `currencyExchangeInfo.feeTransactionId`).
  - `ProvisionalCredit*`, `FraudulentChargeToMerchantRefund`: dispute flows.
  - `FeeAtmReimbursement*`: ATM fee rebates.
  - `TreasurySplitLiquidation`.
- **Books splits:** "a split with the opposite sign, such as a refund netted against a purchase, posts on the other side" [DOC]. Books allows negative split lines.

### 4.5 Card vs ACH vs wire vs check (enum values [DOC]; rail-to-kind mapping [INFERRED])

| Rail | How to tell |
|---|---|
| Debit card | `kind` is `debitCardTransaction` or `debitCardCredit`; `cardId` and `merchant` (MCC) are set |
| Credit card (IO) | `kind` is `creditCardTransaction` or `creditCardCredit`; `creditAccountPeriodId` links to the statement period |
| ACH | `kind=externalTransfer` (incoming or outgoing ACH) or `outgoingPayment` with `details.electronicRoutingInfo`; Books `transactionMethodKind` is `exogenousIncomingAch`, `exogenousOutgoingAch` or `endogenous*AchTransfer` |
| Wire | `incomingDomesticWire`, `incomingInternationalWire`, or outgoing with `details.domesticWireRoutingInfo`/`internationalWireRoutingInfo`; fees appear as `wireFee` |
| RTP | Books `realtimePayment` / `outgoingRealTimePayment`; a `trackingNumber` is present |
| Check | `checkDeposit` (incoming); outgoing via `outgoingPayment` with `checkNumber`; the check image is an attachment with `attachmentType=checkImage` |
| Interest, fees, cashback | `interestPayment`; fee kinds; Books `creditCashbackRewardsDeposit` (Books default revenue ledger "Credit Card Rewards and Cashback", per the walkthrough) |

- **Caveat:** the banking `kind` enum is coarser than Books' `transactionMethodKind`. For example, ACH vs RTP vs check payment out are all `outgoingPayment` and must be told apart through `details` [INFERRED].

---

## 5. Gaps: what Books shows that API or MCP don't give us

| Books UI feature (see `00-live-app-walkthrough.md`) | API/MCP status |
|---|---|
| Chart of accounts, journal entries, GL detail | **Exposed** through `/books/*`, while subscribed [DOC]. Without Books we build our own. |
| Write categories back to Mercury | **Partly.** The banking API sets the *custom category* and *note* (`PATCH /transaction`). The Books API sets *GL categorization* (`POST /books/transactions/categorize`), but only with Books. The custom category is visible in Mercury's banking UI and on webhooks. |
| P&L, balance sheet, cash flow | Exposed through Books reports, while subscribed. Without Books we compute them ourselves. There is no operating/investing/financing cash-flow statement anywhere [DOC]. |
| Home "Insights" (runway or coverage, net margin, expense ratio, weekly trends) | **Not exposed.** `getCashflowSummary` (MCP only) gives monthly in, out and net. Everything else is client-side. |
| Reconciliation (statement vs ledger, "last completed reconciliation") | **Not exposed** in the API or MCP [DOC: "reconcile" listed as not available]. We can rebuild it from `GET /account/{id}/statements` (endingBalance plus transaction ids) and `/statements/{id}/pdf`. |
| Period close and lock ("Pending close" badge) | **Not exposed** for writing [DOC]. Reports can read the latest close through `includeOnlyClosed=true`, but the close date itself is not returned [UNDOCUMENTED]. |
| Transfer matching and unmatching | **Not available** [DOC]. Read-only through `transfer` expansion and `relatedLineEntryId`. |
| Mark a bill or invoice paid without a bank transaction | **Not available** [DOC]. |
| Create tags or tag groups | **Not available**; read only [DOC]. |
| Edit a rule | **Not available**; delete and recreate [DOC]. Rules Books can't represent are silently omitted from `GET /books/rules`. |
| Plaid-linked external accounts and commerce feeds (Stripe or Shopify "Payment Processor Balances") | Read-only as Books source accounts. Connect and unlink are **not available** [DOC]. **No equivalent in the banking API.** Our app would need its own Plaid or Stripe integration. |
| Manual CSV "Import transactions" | **Not available** [UNDOCUMENTED; no endpoint]. Manual source accounts (`origin=manual`) are visible. |
| Payroll journal entries (Books ↔ Mercury Payroll) | Visible as `creationSource=accrual` or `scheduledAccrual` with `accrualSource.type=payroll` and payroll required ledgers. There is **no public payroll API** in the reference. |
| Bill Pay invoice files on bills | Read-only through `accrualSource.billPayInvoiceAttachment` in the JE expansion [DOC]. |
| AI auto-categorization ("Auto" badge, confidence) | Results are readable (`autocatResult`, `categorizationMethod`). The categorizer itself is not callable; we would run our own (LLM plus rules). |
| "Command" AI agent | Not part of the public API. Mercury MCP plus Claude is the documented equivalent. |
| Books comments and audit log | **Not exposed.** The use-cases page mentions passing `modifiedBy` on journal-entry creation for the audit log, but `modifiedBy` does **not** appear in the `POST /books/journal-entries` OpenAPI schema (a doc inconsistency) [DOC conflict]. |
| Opening balances | Settable through `PUT /books/ledgers/opening-balances`, except on Mercury-linked ledgers [DOC]. |
| Multi-org (accountant view) | One token or connection per organization; `relationship: client` instances exist but are acted on through their own tokens [DOC]. |

**What our app needs to own if it drops Books** [INFERRED]: chart of accounts, journal entries and line entries, categorization rules and AI suggestions, transfer pairing, AR/AP (or reuse Mercury Invoicing through `/ar/*` plus recipients as vendors), reconciliation against statements, period close, reports, and tags or classes.

**What Mercury still provides without Books:** transactions with rich metadata, custom categories and notes (read and write), attachments (read, plus upload), statements and PDFs, events and webhooks for incremental sync, AR invoices and payments, recipients, cards and users.

---

## 6. Source URLs (all fetched 2026-11-21)

**MCP**
- https://docs.mercury.com/reference/books-mcp-setup
- https://docs.mercury.com/docs/supported-tools-on-mercury-mcp
- https://docs.mercury.com/docs/what-is-mercury-mcp
- https://docs.mercury.com/docs/connecting-mercury-mcp
- https://docs.mercury.com/docs/security-best-practices

**API guides**
- https://docs.mercury.com/llms.txt (index)
- https://docs.mercury.com/docs/getting-started
- https://docs.mercury.com/docs/api-token-security-policies
- https://docs.mercury.com/docs/using-mercury-sandbox
- https://docs.mercury.com/docs/integrations-with-oauth2
- https://docs.mercury.com/reference/startoauth2flow
- https://docs.mercury.com/reference/obtainaccesstoken

**Banking reference**
- https://docs.mercury.com/reference/getaccounts
- https://docs.mercury.com/reference/listtransactions
- https://docs.mercury.com/reference/listaccounttransactions
- https://docs.mercury.com/reference/gettransaction
- https://docs.mercury.com/reference/gettransactionbyid
- https://docs.mercury.com/reference/updatetransaction
- https://docs.mercury.com/reference/uploadtransactionattachment
- https://docs.mercury.com/reference/listcategories
- https://docs.mercury.com/reference/createcategory
- https://docs.mercury.com/reference/editcategory
- https://docs.mercury.com/reference/deletecategory
- https://docs.mercury.com/reference/getaccountstatements
- https://docs.mercury.com/reference/getstatementpdf
- https://docs.mercury.com/reference/listcredit
- https://docs.mercury.com/reference/getcreditaccountstatements
- https://docs.mercury.com/reference/gettreasurytransactions
- https://docs.mercury.com/reference/getrecipients
- https://docs.mercury.com/reference/getorganization
- https://docs.mercury.com/reference/listcards
- https://docs.mercury.com/reference/getautotransferrules
- https://docs.mercury.com/reference/listreceipts
- https://docs.mercury.com/reference/accounts_receivable
- https://docs.mercury.com/reference/listcustomers
- https://docs.mercury.com/reference/listinvoices
- https://docs.mercury.com/reference/listinvoicepayments
- https://docs.mercury.com/reference/getattachment

**Events and webhooks**
- https://docs.mercury.com/reference/events
- https://docs.mercury.com/reference/getevents
- https://docs.mercury.com/reference/webhooks
- https://docs.mercury.com/reference/createwebhook
- https://docs.mercury.com/reference/getwebhooks
- https://docs.mercury.com/reference/verifywebhook

**Books reference**
- https://docs.mercury.com/reference/books
- https://docs.mercury.com/reference/books-api-use-cases
- https://docs.mercury.com/reference/getbooksinstances
- https://docs.mercury.com/reference/getbookssourceaccounts
- https://docs.mercury.com/reference/getbookstransactions
- https://docs.mercury.com/reference/getbookstransaction
- https://docs.mercury.com/reference/categorizebookstransactions
- https://docs.mercury.com/reference/getbookscategorizationrules
- https://docs.mercury.com/reference/createbookscategorizationrule
- https://docs.mercury.com/reference/deletebookscategorizationrule
- https://docs.mercury.com/reference/getbooksledgers
- https://docs.mercury.com/reference/getbooksledger
- https://docs.mercury.com/reference/createbooksledgers
- https://docs.mercury.com/reference/updatebooksledgers
- https://docs.mercury.com/reference/deletebooksledgers
- https://docs.mercury.com/reference/setbooksledgeropeningbalances
- https://docs.mercury.com/reference/getbooksledgerbalances
- https://docs.mercury.com/reference/getbookslineentries
- https://docs.mercury.com/reference/listbooksjournalentries
- https://docs.mercury.com/reference/retrievebooksjournalentry
- https://docs.mercury.com/reference/bulkcreatebooksjournalentries
- https://docs.mercury.com/reference/bulkupdatebooksjournalentries
- https://docs.mercury.com/reference/bulkdeletebooksjournalentries
- https://docs.mercury.com/reference/getbookstaggroups
- https://docs.mercury.com/reference/getbookstags
- https://docs.mercury.com/reference/getbooksbills
- https://docs.mercury.com/reference/getbooksbill
- https://docs.mercury.com/reference/createbooksbill
- https://docs.mercury.com/reference/updatebooksbill
- https://docs.mercury.com/reference/getbooksinvoices
- https://docs.mercury.com/reference/getbooksinvoice
- https://docs.mercury.com/reference/createbooksinvoice
- https://docs.mercury.com/reference/updatebooksinvoice
- https://docs.mercury.com/reference/createbookspaymentapplications
- https://docs.mercury.com/reference/deletebookspaymentapplications
- https://docs.mercury.com/reference/getbooksprofitandloss
- https://docs.mercury.com/reference/getbooksbalancesheet
- https://docs.mercury.com/reference/getbookscashflow

**Changelog**
- https://docs.mercury.com/changelog/categories-api-now-available
- https://docs.mercury.com/changelog/attachment-uploads-api-now-available
- https://docs.mercury.com/changelog/account-balance-events-via-webhooksevents-endpoints-now-available

Tip: append `.md` to any docs.mercury.com page URL to get raw markdown containing the full OpenAPI JSON for that operation.
