# 03 — Bookkeeping Engine Architecture

How to build a production-quality small-business bookkeeping engine (in the class of Mercury Books, QuickBooks Online and Digits) as a self-hosted TypeScript web app. Data comes from:

- **(a)** Mercury, through its REST API, webhooks and hosted MCP server.
- **(b)** CSV, OFX and QFX exports from any other bank or credit card.

Research date: 2026-11-21. Claims are cited inline. Anything not confirmed from a primary source is marked **[unverified]**.

> **Corrections after cross-checking with `01-mercury-mcp-and-api.md` and the live app (see `../README.md` §4):**
> - The Books API and Books MCP are **released** (Nov 18, 2026), but they require an active Books subscription. They are an export path, not a long-term data source.
> - Mercury `amount` is **positive for money in**. Filter by posting date with `postedStart`/`postedEnd` (`start`/`end` filter on `createdAt`).
>   Refunds, returns and reversals are linked through `relatedTransactions`.
> - Mercury Books already exposes period close (Settings → Close date) and per-account CSV sign conventions; mirror both.

---

## 0. TL;DR design decisions

| Decision | Choice | Why |
|---|---|---|
| Ledger model | Classic double-entry: `journal_entries` plus `journal_lines`, one signed `amount_minor` column (debit +, credit −) | Sums stay trivial. Same approach as Square Books ([Square](https://developer.squareup.com/blog/books-an-immutable-double-entry-accounting-database-service/)) |
| Source data vs ledger | Separate tables: `bank_transactions` (mutable source state) is linked to journal entries | Pending→posted changes, splits and transfer matches never mutate the ledger directly |
| Immutability | Draft/posted split. Entries are editable until reviewed or until their period locks. After that, only reversals. Full `audit_log` | Pure append-only turns every recategorization into a reversal storm ([Modern Treasury](https://www.moderntreasury.com/journal/enforcing-immutability-in-your-double-entry-ledger)) |
| Money | `bigint` minor units plus ISO-4217 currency plus an exponent table | No float drift. Handles JPY (exponent 0) and BHD (exponent 3) |
| DB | Postgres (primary). SQLite works for single-user with app-enforced invariants | Postgres gives deferred constraint triggers, row locks and job queues in the DB |
| Mercury ingestion | **REST API plus webhooks** in a server-side sync worker. **MCP** only for agent features and write-backs | MCP is hosted-only, uses OAuth with a browser consent step, and is a poor fit for deterministic backfill ([Mercury MCP docs](https://docs.mercury.com/docs/connecting-mercury-mcp)) |
| Transfers | Transfer Clearing account plus a matching job | Import order doesn't matter. A non-zero clearing balance is the "unmatched" signal |
| Categorization | Rules → vendor memory → LLM → human review queue, with calibrated gating | LLMs alone reach roughly 80–87% in vendor benchmarks. Rules and history carry most of the accuracy |
| Reports | Computed from `journal_lines` aggregates. Virtual year-end close (no closing entries) | Retained earnings is derived, so back-dated edits flow through automatically |

---

## 1. Double-entry data model

### 1.1 Core concepts

- **Account** (chart of accounts node). Has a `type` that fixes its normal balance and report placement:
  - Debit-normal: `asset`, `expense`, `cogs`, `other_expense`.
  - Credit-normal: `liability`, `equity`, `income`, `other_income`.
- **Journal entry.** One economic event, with a date, memo and status. Its lines **must sum to zero** (in functional currency).
- **Journal line (posting).** One account, one signed amount. Debit is positive and credit is negative, the same convention Square Books uses ([Square Books](https://developer.squareup.com/blog/books-an-immutable-double-entry-accounting-database-service/)). Display code flips the sign for credit-normal accounts.
- **Source document.** What caused the entry: a bank transaction, receipt, invoice, bill, or manual adjustment. It is kept separate from the ledger.
- **Period.** A month or year with a lock state. Locked periods reject inserts and updates.

### 1.2 Standard small-business chart of accounts template

No single authoritative default COA exists. QuickBooks Online ships defaults, but Intuit publishes no canonical list ([Intuit community](https://quickbooks.intuit.com/learn-support/en-us/talk-about-your-business/chart-of-accounts-to-match-schedule-c/00/171139)). The numbering ranges below follow common convention. Map tax lines with a `tax_line` attribute on each account; don't shape the COA around Schedule C. QuickBooks ties each account's "detail type" to a tax line ([Intuit](https://quickbooks.intuit.com/learn-support/en-us/help-article/tax-forms/learn-quickbooks-online-detail-types-appear-tax/L8cmkg8i9_US_en_US)). Practitioners note the COA rarely maps 1:1 to Schedule C ([Odoo Schedule C module](https://apps.odoo.com/apps/modules/19.0/us_schedule_c_small_business_tax_mapping)).

| Range | Type | Template accounts (code — name — `subtype` — `cash_flow_class` — `tax_line`) |
|---|---|---|
| 1000–1099 | asset | 1000 Mercury Checking — `bank` — `cash`; 1010 Mercury Savings — `bank` — `cash`; 1020 Other Bank (per imported account) — `bank` — `cash`; 1050 Undeposited Funds / Stripe Clearing — `clearing` — `cash` |
| 1100–1199 | asset | 1100 Accounts Receivable — `ar` — `operating_wc`; 1150 Transfer Clearing — `clearing` — `cash` (should net to 0) |
| 1200–1499 | asset | 1200 Inventory — `operating_wc`; 1300 Prepaid Expenses — `operating_wc`; 1400 Security Deposits — `investing` |
| 1500–1799 | asset | 1500 Equipment — `fixed_asset` — `investing`; 1510 Accumulated Depreciation (contra) — `non_cash_addback`; 1600 Software/Intangibles; 1610 Accumulated Amortization |
| 2000–2099 | liability | 2000 Accounts Payable — `operating_wc`; 2050 Accrued Liabilities — `operating_wc` |
| 2100–2199 | liability | 2100 Mercury Credit Card — `credit_card` — `operating_wc`*; 2110 Other Credit Card(s) |
| 2200–2399 | liability | 2200 Payroll Liabilities; 2300 Sales Tax Payable — `operating_wc` |
| 2500–2799 | liability | 2500 Loans Payable — `financing`; 2600 SAFE/Convertible Notes — `financing`; 2700 Shareholder Loan — `financing` |
| 3000–3999 | equity | 3000 Owner/Common Stock — `financing`; 3100 Additional Paid-in Capital — `financing`; 3200 Owner Draws / Distributions — `financing`; 3900 Retained Earnings (system); 3999 Opening Balance Equity (system) |
| 4000–4999 | income | 4000 Sales/Revenue — Sch C line 1; 4100 Services Revenue; 4900 Refunds & Discounts (contra) |
| 5000–5999 | cogs | 5000 COGS — Materials; 5100 Merchant/Payment Processing Fees; 5200 Hosting (if COGS); 5300 Contractors (direct) |
| 6000–7999 | expense | 6000 Advertising & Marketing — line 8; 6100 Car & Truck — line 9; 6150 Contractors — line 11; 6200 Insurance — line 15; 6250 Legal & Professional — line 17; 6300 Office Supplies — line 18; 6350 Rent — line 20b; 6400 Repairs — line 21; 6450 Software & Subscriptions — line 27a; 6500 Travel — line 24a; 6550 Meals (50%) — line 24b; 6600 Utilities/Phone — line 25; 6700 Payroll Wages — line 26; 6750 Payroll Taxes — line 23; 6800 Bank Fees; 6900 Depreciation & Amortization — line 13 — `non_cash_addback`; 7999 Uncategorized Expense (system) |
| 8000–8499 | other_income | 8000 Interest Income; 8100 Gain on Sale of Assets |
| 8500–8999 | other_expense | 8500 Interest Expense; 8600 Income Tax Expense; 8999 Uncategorized Income (system) |

\* Some practitioners classify credit-card balances under financing. Classifying them as operating working capital is more common and simpler for a small business. Expose the class as an editable attribute.

**System accounts** must exist and cannot be deleted: Retained Earnings, Opening Balance Equity, Transfer Clearing, Uncategorized Income/Expense, Suspense, and FX Gain/Loss.

### 1.3 Immutability, audit trail and period locking

Requirements:

- The industry baseline is double-entry, auditability and immutability ([Modern Treasury](https://www.moderntreasury.com/journal/enforcing-immutability-in-your-double-entry-ledger)).
- Stripe derives balances from an immutable event log ([Stripe Ledger](https://stripe.com/blog/ledger-stripe-system-for-tracking-and-validating-money-movement)).
- medici never deletes. It voids by writing an equal, opposite entry and flagging the original ([medici](https://github.com/flash-oss/medici)).

Bookkeeping UX tension: users recategorize all the time. The recommended policy:

1. **`draft`** — Machine-generated entries not yet reviewed. These are freely editable in place. Every edit is recorded in `audit_log` with before/after JSON, actor (user, rule, LLM, or sync) and reason.
2. **`posted`** — Reviewed by a human or auto-accepted above the confidence gate. Still editable while the period is open. Each edit is logged with before/after values; the entry is not reversed. This matches how QBO behaves.
3. **Period locked** (`periods.locked_at` set, e.g. after month-end close or a tax filing). A trigger rejects any INSERT, UPDATE or DELETE on lines dated in a locked period. Corrections become **reversal entries dated in the first open period**, linked by `reverses_entry_id`. This matches Modern Treasury's "fully reverse, then re-create" pattern.
4. **`void`** — Flag the entry and write an offsetting entry. Never hard-delete.

Hash-chain `audit_log` rows (`prev_hash`, `row_hash = sha256(prev_hash || payload)`) for tamper evidence. This is cheap and worth having.

### 1.4 Money as integer minor units and multi-currency basics

- Store `amount_minor BIGINT` and `currency CHAR(3)`, with a `currencies(code, exponent)` table. Say "minor units", not "cents": JPY has exponent 0 and BHD has exponent 3.
- Parse source strings straight to integers with a decimal library (`decimal.js` / `big.js`) using round-half-even. Never `parseFloat` then multiply. Medici's JS `Number` amounts are a cautionary example ([medici README](https://github.com/flash-oss/medici)).
- **Multi-currency:**
  - Each line stores the **transaction amount** (`amount_minor`, `currency`) and the **functional amount** (`func_amount_minor`, in the company's base currency), plus `fx_rate` (NUMERIC(20,10)) and the rate source and date.
  - The balance constraint applies to `func_amount_minor`.
  - Optionally require per-currency balance too, by inserting FX trading-account lines. pgledger's pattern uses per-currency liquidity accounts so each currency nets to zero ([pgledger](https://github.com/pgr0ss/pgledger)).
  - A bank account has exactly one currency.
  - Realized FX gain/loss is posted when a foreign-currency asset is converted.
  - Unrealized revaluation at period end is a later feature.
- Keep `rates(date, base, quote, rate, source)`. ECB daily reference rates are free.

### 1.5 Concrete Postgres schema sketch

```sql
-- ===== Tenancy & reference =====
CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  functional_currency char(3) NOT NULL DEFAULT 'USD',
  fiscal_year_start_month smallint NOT NULL DEFAULT 1,
  accounting_basis text NOT NULL DEFAULT 'cash' CHECK (accounting_basis IN ('cash','accrual'))
);

CREATE TABLE currencies (code char(3) PRIMARY KEY, exponent smallint NOT NULL);

-- ===== Chart of accounts =====
CREATE TYPE account_type AS ENUM
  ('asset','liability','equity','income','cogs','expense','other_income','other_expense');

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  code text,                                   -- '6450'
  name text NOT NULL,
  type account_type NOT NULL,
  subtype text,                                -- bank, credit_card, ar, ap, clearing, fixed_asset...
  parent_id uuid REFERENCES accounts(id),      -- sub-accounts; or use ltree path
  currency char(3) NOT NULL DEFAULT 'USD',
  cash_flow_class text NOT NULL DEFAULT 'operating'
     CHECK (cash_flow_class IN ('cash','operating','operating_wc','investing','financing','non_cash_addback')),
  tax_line text,                               -- 'sch_c_line_8'
  is_system boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  UNIQUE (company_id, code)
);

-- ===== Financial institutions / feeds =====
CREATE TABLE bank_connections (               -- one per Mercury org, or per CSV/OFX "source"
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  provider text NOT NULL,                      -- 'mercury_api','mercury_mcp','csv','ofx'
  credentials_ref text,                        -- pointer into secret store, never the token itself
  sync_cursor jsonb,                           -- e.g. {"last_end":"2026-11-20"}
  last_synced_at timestamptz
);

CREATE TABLE bank_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id),
  connection_id uuid REFERENCES bank_connections(id),
  ledger_account_id uuid NOT NULL REFERENCES accounts(id),  -- 1000 Mercury Checking
  external_id text,                            -- Mercury accountId / OFX ACCTID
  mask text,                                   -- last 4
  kind text NOT NULL,                          -- checking, savings, credit_card, treasury
  currency char(3) NOT NULL,
  sign_convention smallint NOT NULL DEFAULT 1, -- +1: source positive = inflow; -1: inverted (many card CSVs)
  csv_mapping_id uuid,                         -- saved column mapping
  opening_balance_date date,
  UNIQUE (company_id, connection_id, external_id)
);

-- ===== Source documents (mutable source-of-truth from the bank) =====
CREATE TABLE bank_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  bank_account_id uuid NOT NULL REFERENCES bank_accounts(id),
  source text NOT NULL,                        -- 'mercury_api','csv','ofx'
  external_id text,                            -- Mercury tx id / OFX FITID (may be NULL for CSV)
  dedup_key text NOT NULL,                     -- see §2.5
  import_batch_id uuid,
  status text NOT NULL,                        -- pending, posted, failed, cancelled, reversed, blocked
  posted_date date,                            -- business date used for the ledger
  authorized_at timestamptz,
  amount_minor bigint NOT NULL,                -- normalized: + inflow to the account, − outflow
  currency char(3) NOT NULL,
  raw_description text NOT NULL,
  counterparty_raw text,
  merchant_id uuid,                            -- FK to merchants(id) (§4.1); add FK after merchants is created
  source_category text,                        -- Mercury category / Plaid PFC etc. (a hint)
  source_kind text,                            -- Mercury 'kind'
  related_external_ids text[],                 -- Mercury relatedTransactions
  raw jsonb NOT NULL,                          -- original payload, verbatim
  review_state text NOT NULL DEFAULT 'unreviewed', -- unreviewed, needs_review, reviewed, excluded
  superseded_by uuid REFERENCES bank_transactions(id), -- pending row replaced by posted row
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bank_account_id, dedup_key)
);
CREATE UNIQUE INDEX ON bank_transactions (bank_account_id, source, external_id) WHERE external_id IS NOT NULL;

-- ===== Ledger =====
CREATE TABLE periods (
  company_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  locked_at timestamptz,
  locked_by uuid,
  PRIMARY KEY (company_id, period_start)
);

CREATE TABLE journal_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  entry_date date NOT NULL,                    -- accounting (effective) date
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','void')),
  memo text,
  source_type text NOT NULL,                   -- bank_txn, transfer, receipt, invoice, bill, manual, opening_balance, reversal, fx_reval
  reverses_entry_id uuid REFERENCES journal_entries(id),
  idempotency_key text,                        -- e.g. 'bank_txn:<id>:v1'
  created_by text NOT NULL,                    -- user:<id> | rule:<id> | llm | sync
  created_at timestamptz NOT NULL DEFAULT now(),
  posted_at timestamptz,
  UNIQUE (company_id, idempotency_key)
);

CREATE TABLE journal_lines (
  id bigserial PRIMARY KEY,
  entry_id uuid NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  company_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts(id),
  entry_date date NOT NULL,                    -- denormalized for range scans
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),   -- debit +, credit −
  currency char(3) NOT NULL,
  func_amount_minor bigint NOT NULL,           -- in company functional currency
  fx_rate numeric(20,10),
  description text,
  counterparty_id uuid,                        -- vendor/customer (for 1099s, AR/AP)
  class_id uuid, location_id uuid,             -- optional dimensions / tags
  tax_code text
);
CREATE INDEX ON journal_lines (company_id, account_id, entry_date);

-- Link between source docs and ledger: 1 bank txn -> 1 entry normally;
-- N lines for splits; 2 bank txns -> 1 transfer entry (or 2 entries via clearing).
CREATE TABLE entry_sources (
  entry_id uuid NOT NULL REFERENCES journal_entries(id),
  source_type text NOT NULL,                   -- bank_txn, receipt, invoice...
  source_id uuid NOT NULL,
  PRIMARY KEY (entry_id, source_type, source_id)
);

-- Balanced-entry invariant: checked at COMMIT so lines can be inserted one by one.
CREATE FUNCTION assert_entry_balanced() RETURNS trigger AS $$
DECLARE s bigint;
BEGIN
  SELECT COALESCE(SUM(func_amount_minor),0) INTO s
    FROM journal_lines WHERE entry_id = COALESCE(NEW.entry_id, OLD.entry_id);
  IF s <> 0 THEN RAISE EXCEPTION 'journal entry % unbalanced by %', COALESCE(NEW.entry_id, OLD.entry_id), s; END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER journal_balanced
  AFTER INSERT OR UPDATE OR DELETE ON journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_entry_balanced();

-- Period lock: reject writes into locked periods.
CREATE FUNCTION assert_period_open() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM periods p
             WHERE p.company_id = COALESCE(NEW.company_id, OLD.company_id)
               AND p.locked_at IS NOT NULL
               AND COALESCE(NEW.entry_date, OLD.entry_date) BETWEEN p.period_start AND p.period_end)
  THEN RAISE EXCEPTION 'period locked'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$ LANGUAGE plpgsql;
CREATE TRIGGER journal_lines_period_lock BEFORE INSERT OR UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION assert_period_open();
-- (same trigger on journal_entries; for UPDATE, also check OLD.entry_date)

-- ===== Audit =====
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  company_id uuid NOT NULL,
  table_name text NOT NULL, row_id text NOT NULL,
  action text NOT NULL,                        -- insert/update/delete/void/lock
  actor text NOT NULL,                         -- user:<id>, rule:<id>, llm:<model>, sync:<provider>
  reason text,
  before jsonb, after jsonb,
  prev_hash bytea, row_hash bytea,
  at timestamptz NOT NULL DEFAULT now()
);

-- ===== Categorization support (see §4) =====
CREATE TABLE merchants (id uuid PRIMARY KEY, company_id uuid, display_name text, normalized_key text, website text, mcc text, UNIQUE(company_id, normalized_key));
CREATE TABLE rules (id uuid PRIMARY KEY, company_id uuid, priority int, stage text /* pre|default|post */,
                    conditions jsonb, actions jsonb, enabled boolean, created_from_txn uuid, hits int DEFAULT 0);
CREATE TABLE vendor_memory (company_id uuid, merchant_id uuid, account_id uuid, count int, last_used date,
                            PRIMARY KEY (company_id, merchant_id, account_id));
CREATE TABLE categorization_suggestions (bank_transaction_id uuid, method text /* rule|memory|llm|source */,
                            account_id uuid, confidence real, rationale text, model text, created_at timestamptz);

-- ===== Reconciliation (see §5) =====
CREATE TABLE statements (id uuid PRIMARY KEY, bank_account_id uuid, period_start date, period_end date,
                         opening_balance_minor bigint, closing_balance_minor bigint, source text, file_id uuid);
CREATE TABLE reconciliations (id uuid PRIMARY KEY, bank_account_id uuid, statement_id uuid,
                         statement_end_date date, statement_end_balance_minor bigint,
                         cleared_balance_minor bigint, difference_minor bigint, status text, completed_at timestamptz);
CREATE TABLE reconciliation_items (reconciliation_id uuid, journal_line_id bigint, PRIMARY KEY (reconciliation_id, journal_line_id));

-- ===== Receipts (see §7) =====
CREATE TABLE documents (id uuid PRIMARY KEY, company_id uuid, kind text /* receipt|invoice|statement */,
                        storage_key text, sha256 bytea UNIQUE, mime text, uploaded_by text, extracted jsonb,
                        extraction_status text, matched_bank_transaction_id uuid, match_score real);
```

**Balances.** For a small business, plain `SUM(func_amount_minor) GROUP BY account_id` over an index is fast enough into the millions of lines. If not, add a `balance_snapshots(account_id, as_of_date, balance)` table, rebuilt when a back-dated write lands before the snapshot. That is medici's snapshot idea, done relationally ([medici](https://github.com/flash-oss/medici)). pgledger instead stores `previous_balance` and `current_balance` on each entry with an account `version` ([pgledger](https://github.com/pgr0ss/pgledger)). That design suits wallets, but **not** books with back-dated edits, so avoid it here.

**SQLite variant.** SQLite has no deferred constraint triggers, no `SELECT … FOR UPDATE` and no enums. Do this instead:

- Run all writes through one `postEntry(lines)` function that checks the sum before `COMMIT`.
- Use `CHECK` constraints and `BEFORE` triggers with `RAISE(ABORT, …)` for the period lock.
- Run a nightly invariant query: `SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING SUM(func_amount_minor) <> 0` must return nothing.
- Use `INTEGER` for money (64-bit).

Drizzle and Kysely both target both databases, so the code can stay portable.

---

## 2. Bank-feed ingestion

### 2.1 Normalization pipeline (every source)

```
fetch/parse → raw rows (kept verbatim) → normalize → dedup/upsert bank_transactions
  → pending/posted reconciliation → transfer matching (§3) → categorization (§4)
  → journal entry (draft or posted) → review queue
```

Normalized record:

```ts
type NormalizedTxn = {
  bankAccountId: string;
  source: 'mercury_api' | 'csv' | 'ofx';
  externalId: string | null;     // Mercury id, OFX FITID
  status: 'pending' | 'posted' | 'failed' | 'cancelled' | 'reversed' | 'blocked';
  postedDate: string;            // YYYY-MM-DD in the bank's local business date
  authorizedAt?: string;
  amountMinor: bigint;           // + = money INTO this account (for a card: + = payment/refund)
  currency: string;
  rawDescription: string;
  counterparty?: string;
  sourceCategory?: string;
  sourceKind?: string;
  relatedExternalIds?: string[];
  raw: unknown;
};
```

**Sign convention per source.** Each `bank_account` carries a `sign_convention`:

- Card CSVs often show purchases as positive.
- Some banks use separate debit and credit columns.
- Mercury's top-level `amount` sign is **[unverified]**. The docs only say `merchant.amount` is negative for debits ([Mercury list account transactions](https://docs.mercury.com/reference/listaccounttransactions)).

**Self-check on first sync:** the sum of normalized amounts over a window must equal `closing − opening` balance, taken from the Mercury balance endpoint or the statement. If it equals the negative, flip `sign_convention`. If neither matches, halt the import and flag it. This catches sign bugs that would otherwise corrupt every report.

**Dates:** Store the bank's posted **date** as a business date with no timezone. Mercury returns UTC timestamps (`createdAt`, `postedAt`). Convert to the company's timezone before truncating to a date, or late-evening transactions land on the wrong day and in the wrong month.

### 2.2 Mercury (REST API — primary path for sync)

Facts from Mercury docs:

- **Base URL and auth:** Base URL is `https://api.mercury.com/api/v1`. Auth is a bearer token with the `secret-token:` prefix ([docs](https://docs.mercury.com/reference/listaccounttransactions)). Basic auth with the token as username is also documented.
- **Token types:** A **read-only token** doesn't require an IP allowlist. Read-and-write tokens do ([API token security policies](https://docs.mercury.com/docs/api-token-security-policies), [Getting started](https://docs.mercury.com/reference/getting-started-with-your-api)). A bookkeeping sync needs read-only only.
- **Endpoints:**
  - `GET /accounts`
  - `GET /account/{id}/transactions`, with params `start`, `end`, `limit` (≤1000), `offset`, `status`, `order`, `search`, `categoryId`
  - `GET /transactions` across all accounts ([changelog](https://docs.mercury.com/changelog/apiv1transactions-now-avaliable))
  - Treasury transactions are separate ([treasury](https://docs.mercury.com/reference/gettreasurytransactions)).
- **Gotcha:** `start` **defaults to 30 days ago**. Backfill must pass explicit `start`/`end` and page by `offset` until `offset >= total`.
- **Transaction fields used:**
  - Identity and status: `id`, `amount`, `status` (`pending|sent|cancelled|failed|reversed|blocked`), `kind` (`externalTransfer`, `internalTransfer`, `debitCardTransaction`, `creditCardTransaction`, `checkDeposit`, `wireFee`, `other`, …).
  - Dates: `createdAt`, `postedAt` (nullable), `estimatedDeliveryDate`.
  - Description and counterparty: `counterpartyName`, `counterpartyId`, `bankDescription`, `note`, `externalMemo`.
  - Categories and links: `mercuryCategory`, `categoryData`, `cardId`, `merchant`, `relatedTransactions`, `attachments`, `glAllocations`, `accountingStatus`, `dashboardLink`.
- **Sandbox:** `https://api-sandbox.mercury.com/api/v1` ([Kestra plugin docs](https://kestra.io/plugins/plugin-mercury/transactions/io.kestra.plugin.mercury.transactions.list)).

**Webhooks** ([Mercury webhooks reference](https://docs.mercury.com/reference/webhooks)):

- **Events:** `transaction.created`, `transaction.updated`, and `{checking,savings,treasury,credit,investment}Account.balance.updated`.
- **Payload:** Events-API shape, with `id`, `resourceType`, `resourceId`, `operationType`, `resourceVersion`, `occurredAt`, `changedPaths`, `mergePatch` (RFC 7396) and `previousValues`.
- **Signature:** `Mercury-Signature: t=<ts>,v1=<hex>`, HMAC-SHA256 over `"<ts>.<rawBody>"`. Compare in constant time and reject timestamps older than about 5 minutes.
- **Retries:** Up to 10 retries over about 1 day. `filterPaths` (e.g. `["status","amount"]`) limits noise.
- **Sandbox:** Webhooks are not available in the sandbox ([Hookdeck guide](https://hookdeck.com/webhooks/platforms/guide-to-mercury-webhooks-features-and-best-practices)).

**Recommended sync algorithm:**

1. **Webhook handler:**
   - Verify the signature on the raw body.
   - `INSERT INTO webhook_events(id) ON CONFLICT DO NOTHING` (dedup on event id).
   - Enqueue `mercury.refreshTransaction(resourceId)`.
   - Return 200 within 5 seconds.
   - **Re-fetch** the transaction instead of applying `mergePatch`. This is simpler, self-healing and order-independent.
2. **Scheduled poll** (every 15–60 min, plus nightly), as a backstop for missed webhooks and for the sandbox:
   - Fetch `start = last_end − 10 days` (overlap window), `end = today`.
   - Upsert by Mercury `id`. The overlap catches late status changes on pending items.
3. **Initial backfill:** By month windows back to the books start date, paginated.
4. **Balance check:** After each sync, compare the ledger balance of the linked GL account (posted only) with Mercury's posted balance. **[unverified]** Which Mercury balance field (`currentBalance` vs `availableBalance`) includes pending items still needs confirming in the sandbox; otherwise the drift alert will fire falsely. Alert on drift.

**Status → ledger mapping:**

| Mercury status | Ledger action |
|---|---|
| `pending` | Store in `bank_transactions` and show in UI as pending. **Do not post** (or post as `draft` excluded from reports). |
| `sent` | Post (create or confirm the entry). |
| `failed`, `cancelled`, `blocked` | Never post. If an entry exists, void it. |
| `reversed` (after being `sent`), or `failed` after `sent` (ACH return) | **[unverified] How Mercury represents this:** a status change on the original, a new offsetting transaction, or both. **Guard against double-counting:** before writing a reversal entry, check `relatedTransactions` and look for an opposite-amount transaction in the same account. If one exists, link the two and let the offsetting transaction carry the ledger effect. Otherwise create a reversal entry dated at the reversal date. Never edit the original if its period is locked. |

Normalizer mapping:

- Mercury `sent` → normalized `posted`.
- Ledger entry date = `postedAt ?? createdAt`, converted to the company timezone, then truncated to a date.

**Mercury credit card:** `kind=creditCardTransaction` plus `creditAccount.balance.updated` means the card is a **liability** account (2100). Card payments from checking show up as transfers (§3).

### 2.3 Mercury MCP (where it fits)

Facts ([Mercury MCP setup](https://docs.mercury.com/docs/connecting-mercury-mcp), [mercury.com/mcp](https://www.mercury.com/mcp)):

- **Endpoint and transport:** `https://mcp.mercury.com/mcp`, Streamable HTTP. **Hosted only.** "Mercury does not offer a non-hosted MCP at this time."
- **Auth:** OAuth 2.0 with Dynamic Client Registration (RFC 7591) and PKCE S256. Initial consent happens **in a browser**. Request `offline_access` to get refresh tokens.
- **Scopes:**
  - `read` (accounts, balances, cards, transactions, recipients, statements, invoices)
  - `transactions:update` → `updateTransaction`
  - `categories:create|edit`
  - `receipts:manage` → `createReceiptUploadUrl`, `matchReceipt`
  - `transactions:request`, `transfers:request`: money movement still needs approval in the Mercury app
  - budgets, reimbursements
- Agent access can be narrower than the connecting user's permissions, never broader.

**Recommendation:**

- **Use REST plus webhooks for ledger sync.** It is deterministic, paginated, needs no LLM in the loop, and a read-only token avoids the IP allowlist.
- **Use the MCP client server-side for agent features:**
  - Writing categories and notes back to Mercury (`updateTransaction`) so Mercury's dashboard stays in sync.
  - Pushing receipts (`createReceiptUploadUrl` + `matchReceipt`).
  - A "chat with your books" agent that can also query live Mercury data.
- Use the official TypeScript MCP SDK (`@modelcontextprotocol/sdk`) `Client` with `StreamableHTTPClientTransport` and an OAuth provider:
  - Run the consent flow once from the web UI ("Connect Mercury (agent)").
  - Store the refresh token encrypted.
  - Refresh in the worker.
- The connector can also serve as a fallback data path when a user won't create an API token. It reads the same data, but pagination and determinism are the MCP tool's responsibility, so treat it as second-class.
- Mercury Books' own accounting API and MCP are described as **upcoming** ([Mercury Books launch](https://mercury.com/blog/introducing-mercury-books)). A self-hosted app therefore sits on the **banking** API, not on Mercury's GL.

### 2.4 CSV import

Model the import on hledger's CSV rules, the best-documented design ([hledger CSV manual](https://hledger.org/1.19/csv.html)). It covers `skip N`, a `fields` list (with `_` for ignored columns), `date-format`, `amount-in` and `amount-out` for separate debit/credit columns, `if <regex>` conditional blocks, and parenthesized negatives being sign-flipped.

**Saved mapping per bank account** (`csv_mappings` table, JSON):

```json
{
  "encoding": "auto",              // detect BOM; try utf-8, fall back to windows-1252
  "delimiter": "auto",             // , ; \t |
  "skipRows": 0, "headerRow": true, "skipTrailingMatching": "^Total|^Ending Balance",
  "columns": { "date": "Posting Date", "description": "Description", "amount": null,
               "debit": "Debit", "credit": "Credit", "balance": "Balance", "id": null,
               "memo": "Memo", "category": "Category" },
  "dateFormat": "MM/dd/yyyy",      // or auto-detect: try formats, choose one that parses all rows and never yields future dates
  "decimal": ".", "thousands": ",",
  "amountSign": "inflow_positive", // or "outflow_positive" (typical credit-card CSV)
  "debitColumnMeans": "outflow"
}
```

Practical rules:

- **Encoding:** Strip the UTF-8 BOM. Use `jschardet` or `chardet` to detect encoding. Many bank exports are Windows-1252.
- **Amount parsing:**
  - Handle `$1,234.56`, `(1,234.56)`, `-1234.56`, `1.234,56` (EU), trailing `CR`/`DR`, and `--5` (double minus cancels, per hledger).
  - With separate debit/credit columns, exactly one should be non-empty. Error if both are.
- **Date ambiguity:** `01/02/2026` is ambiguous. Pick the format under which the most rows parse, no dates fall in the future, and dates are monotonic.
- **Pending rows:** Some CSVs include pending rows with blank dates. Skip them.
- **Running balance:** If a balance column exists, use it as a **checksum**: `balance[i] − balance[i−1] == amount[i]` (in file order). This also detects sign convention automatically.
- **Preview:** Show the first 20 parsed rows and the inferred totals before committing. Make each import an `import_batch` that can be rolled back in full.
- **Library:** `papaparse` (JS) or `csv-parse`.

### 2.5 OFX / QFX parsing

OFX 1.x is SGML (unclosed tags). OFX 2.x is XML. QFX is OFX plus Intuit `<INTU.BID>` and related fields. The useful data is in `STMTTRN` records: `TRNTYPE`, `DTPOSTED`, `TRNAMT` (signed, + = credit to the account), `FITID`, `NAME`, `MEMO`, `CHECKNUM`. `LEDGERBAL` and `AVAILBAL` give the ending balance, which feeds reconciliation (§5). The spec is at [OFX 2.2 (FDX)](https://financialdataexchange.org/wp-content/uploads/2025/12/OFX-2.2.pdf).

| Lang | Library | Notes |
|---|---|---|
| TS/JS | [`ofx-data-extractor`](https://www.npmjs.com/package/ofx-data-extractor) (MIT) | TypeScript, Node and browser, strict or lenient mode, QFX in keywords. **Recommended.** |
| TS/JS | [`ofx-js`](https://www.github.com/bradenmacdonald/ofx-js), [`node-ofx-parser`](https://www.npmjs.com/package/node-ofx-parser), [`ofx`](https://github.com/chilts/node-ofx) | Older JS parsers. Fine as a fallback |
| Python | [`ofxtools`](https://pypi.org/project/ofxtools) | Spec-focused (OFX 1.6/2.03), stdlib-only, includes a direct-connect client |
| Python | [`ofxparse`](https://github.com/jseutter/ofxparse) | Simpler and tolerant. Less active |

Pre-process before parsing: normalize line endings, strip junk before `OFXHEADER`, and handle `&` that isn't escaped as `&amp;`. Parse `DTPOSTED` as `YYYYMMDD[HHMMSS[.XXX]][TZ]` and keep the date part only.

### 2.6 Idempotent dedup

Use a layered dedup key:

1. **Provider ID (strong).**
   - Mercury `id`, or OFX `FITID` scoped to `(bank_account_id, source)`.
   - The FITID is meant to be unique and persistent for the life of the transaction. Some banks violate this: they regenerate FITIDs on each download, restart at 1, or reuse IDs ([KDE/GnuCash reports](https://lists.gnucash.org/pipermail/gnucash-user/2019-February/083014.html), [KMyMoney](https://mail.kde.org/pipermail/kmymoney-devel/2019-March/022980.html)).
   - Per bank account, track a "FITID trust" flag. If a re-import of an overlapping range yields zero FITID matches but many hash matches, mark FITIDs untrusted and fall back to layer 2.
2. **Content hash (fallback for CSV and untrusted FITIDs).**
   ```
   dedup_key = sha256(bank_account_id | posted_date | amount_minor | normalize(description) | occurrence_index)
   ```
   `occurrence_index` is the 0-based index of this row among rows with identical `(date, amount, normalized description)` **within the same file**. Without it, two identical $5.00 coffees on the same day collapse into one. Beangulp users hit this exact problem with frequent identical charges ([beancount group](https://groups.google.com/g/beancount/c/zld4SXY3vcs/m/bOOPbm9rBwAJ)). When a later file overlaps the earlier one, the same two coffees get indexes 0 and 1 again, so the keys still match.
   `normalize()`: uppercase, collapse whitespace, strip trailing reference numbers and dates such as `#12345` and `11/20`. Keep it conservative so distinct merchants don't collide.
3. **Fuzzy cross-source overlap (review, not auto-merge).** This covers the same account imported via CSV and later via OFX, or a manual entry followed by a feed. Match on:
   - same bank account
   - identical `amount_minor`
   - `|date diff| ≤ 3 days`
   - description similarity (token Jaccard or trigram) above a threshold
   Candidates go to a "possible duplicate" queue with one-click merge. This is the same fuzzy-fallback idea Actual Budget uses when stable IDs are missing ([Actual reconciliation write-up](https://medium.com/actualbudget/how-transaction-reconciliation-works-8dc5749bbd21)).

Upserts are `INSERT … ON CONFLICT (bank_account_id, dedup_key) DO UPDATE SET status=…, raw=…, updated_at=now()`. Journal entries use `idempotency_key = 'bank_txn:' || id`, so re-running the pipeline never double-posts.

### 2.7 Pending → posted transitions

- **Mercury:** The same `id` moves from `pending` to `sent`. Update the row in place, and post the entry when the status becomes `sent`. The amount can change (tips, FX). Re-derive the entry if it is still `draft`. If it was already posted and the period is open, update it and log to `audit_log`.
- **CSV/OFX feeds that include pending rows:** The posted row arrives with a different ID or description. Match pending→posted on:
  - same account
  - amount within a tolerance (tips: up to +25% for restaurants; FX: ±3%)
  - posted date within 0–7 days after the pending date
  - merchant similarity
  Set `pending.superseded_by = posted.id` and carry over the category and receipts.
- **Pending rows that never post** (auth expired): drop them after N days (e.g. 14) without a match.
- **Default:** Exclude pending from all reports. Show it only in the transactions list.

### 2.8 Opening balances

When the books start on date D for an account:

- One journal entry dated `D − 1 day`, `source_type = 'opening_balance'`:
  - **Bank:** Dr Bank, Cr Opening Balance Equity (3999).
  - **Card:** Dr OBE, Cr Credit Card.
- Take the balance from:
  - a statement closing balance, or
  - the Mercury balance minus the sum of transactions after D, or
  - the user's input.
- After the accountant enters prior-year retained earnings and equity, reclassify OBE to Retained Earnings and Owner Equity. OBE should end at **zero**; show a warning while it isn't.
- **Lock** the period before D.

---

## 3. Transfers, credit-card payments, refunds and splits

### 3.1 Transfer Clearing pattern

Each side of a transfer posts independently against **1150 Transfer Clearing**:

```
Checking side (−500):  Dr Transfer Clearing 500 / Cr Checking 500
Savings side  (+500):  Dr Savings 500 / Cr Transfer Clearing 500
```

**Why use a clearing account:**

- Import order doesn't matter. Only one side may be in the system (e.g. the other account isn't connected yet).
- The **clearing balance by date is the list of unmatched transfers**.
- Matching becomes a link (`transfer_matches(a_txn, b_txn)`) rather than a rewrite.

**Alternative:** After matching, collapse into one entry (Dr Savings / Cr Checking). That is cleaner to read, but requires rewriting entries. Recommended: keep two entries, link them, and present them as one "transfer" in the UI.

### 3.2 Matching algorithm

Deterministic first:

1. **Mercury internal:** `kind = internalTransfer` with `relatedTransactions`. Pair by ID. Confidence 1.0.
2. **Mercury checking → Mercury credit card:** Same pattern via related IDs.

Then heuristic, for non-Mercury and cross-institution transfers:

```
candidates(t) = txns u where
  u.company = t.company AND u.bank_account ≠ t.bank_account
  AND u.amount_minor = −t.amount_minor             -- exact; allow FX tolerance only if currencies differ
  AND |u.posted_date − t.posted_date| ≤ window     -- 0–2 days internal, up to 5 business days for ACH, 1–3 for card payments
  AND u not already matched
score(t,u) =
    0.40 * (amount exact)
  + 0.20 * date_proximity (1 − days/window)
  + 0.20 * keyword hit (TRANSFER|XFER|ONLINE PMT|PAYMENT THANK YOU|AUTOPAY|ACH|ZELLE TO <own name>)
  + 0.15 * last-4 match (u's account mask appears in t's description or vice versa)
  + 0.05 * counterparty is own entity name
```

- Solve as **one-to-one assignment**: greedy by score descending with no reuse, or Hungarian for small batches. This avoids two $500 transfers both claiming the same counterpart.
- Auto-link when score ≥ 0.8 and there is a unique best. Otherwise send to review.
- Keyword lists for card payments: `"PAYMENT - THANK YOU"`, `"AUTOPAY"`, `"ONLINE PAYMENT"`, `"EPAY"`, plus the issuer's name on the checking side, e.g. `"AMEX EPAYMENT"` or `"CHASE CREDIT CRD"`.
- A one-sided transfer whose other account is untracked stays in clearing. The user can recategorize it to Owner Draw / Contribution (personal account), Loan, etc.

### 3.3 Credit-card payments

These are a transfer between an asset and a liability. **Not an expense.**

- Checking side: Dr Transfer Clearing / Cr Checking.
- Card side (payment received): Dr Credit Card (reduces liability) / Cr Transfer Clearing.
- If the card isn't connected: Dr Credit Card Liability / Cr Checking directly.

Misclassifying card payments as expenses double-counts spend. It is the most common bookkeeping error, so the default categorizer should **never** propose an expense account for a matched payment pattern.

### 3.4 Refunds

- A positive amount on a card or bank account from a merchant with prior spend should be categorized to the **same expense account** as the original purchase (a contra-expense, shown as a negative expense). Don't use income.
- Link it to the original purchase when the amount matches exactly or partially within 90 days. That gives a nicer UI and correct project or class tagging.
- Revenue refunds to customers go to `4900 Refunds & Discounts` (contra-revenue).

### 3.5 Splits

- One bank transaction maps to one journal entry with **N category lines**:
  - Bank line: −120.00
  - Expense lines: Office 70.00 / Meals 50.00
- Store the split as the entry's lines. `entry_sources` keeps the 1:1 link.
- UI invariant: split lines must sum to the bank amount. Show the remainder live.
- Typical uses:
  - Receipt line items (Amazon order with supplies plus equipment)
  - Payroll (net pay, taxes, fees)
  - Loan payments (principal → liability, interest → 8500)
  - Stripe payouts (gross revenue, fees, refunds) when there is no Stripe integration

---

## 4. Categorization pipeline

### 4.1 Merchant normalization

Raw descriptors look like `SQ *BLUE BOTTLE COF 4155551212 CA` and `TST* JOE'S PIZZA #0042`. Normalize in stages:

1. Strip processor prefixes: `SQ *`, `TST*`, `PP*`, `PAYPAL *`, `SP `, `AMZN Mktp US*…`, `GOOGLE *`, `APPLE.COM/BILL`.
2. Strip trailing store numbers, phone numbers, city/state, dates and reference IDs with regex.
3. Look up the result in an alias table (`merchant_aliases(pattern → merchant_id)`), seeded with the top few hundred SaaS and vendor names.
4. Fallback: an LLM call that returns `{display_name, website, likely_mcc}`. The result is cached per `normalized_key`, so each unique descriptor costs one call ever.
5. Use Mercury's `merchant` and `counterpartyName` directly when present. They're already clean.

### 4.2 Ordered pipeline

```
for each unreviewed bank_txn:
  0. structural: matched transfer / card payment / refund-of-known-purchase → fixed account (conf 1.0)
  1. user rules (priority order, first match wins per action)               → conf 0.99, auto-accept
  2. vendor memory: merchant → account history for this company            → conf from counts
  3. source hint (Mercury category / Plaid PFC) mapped to COA               → prior/feature only
  4. LLM classifier with COA + context                                     → model-reported + calibrated
  5. gate: auto-accept if calibrated_conf ≥ τ AND (agreement signal) else → review queue
```

**1. User rules**

- Firefly III and Actual Budget are the references:
  - Firefly III rules have triggers and actions, with a strict (AND) or non-strict (OR) mode, run on create or on demand ([Firefly III rules](https://docs.firefly-iii.org/how-to/firefly-iii/features/rules/)).
  - Actual runs rules in pre, default and post stages. Imported payee text is kept separate from the resolved payee, and matching is case-insensitive ([Actual rules](https://actualbudget.org/docs/budgeting/rules/)).
- Conditions: `description contains/regex`, `merchant =`, `amount between`, `account =`, `direction`, `day of month`.
- Actions: `set account`, `set merchant`, `split by %`, `set class/tag`, `mark transfer`, `exclude`.
- **Auto-suggest a rule** after a user recategorizes the same merchant twice ("Always categorize Blue Bottle as Meals?").

**2. Vendor memory**

- `P(account | merchant) = count(merchant, account) / count(merchant)`, with recency weighting.
- If the top share is ≥ 0.9 with ≥ 3 observations, use it (conf ≈ the share).
- This is effectively what beancount's [smart_importer](https://pypi.org/project/smart-importer) does: it trains a classifier (sklearn) on existing entries and predicts postings for new ones.
- Add amount bands for merchants used for two purposes. For example, Amazon under $50 → Office Supplies and over $500 → Equipment.

**3. Source categories** (Mercury `mercuryCategory`, Plaid `personal_finance_category` with `confidence_level` ([Plaid PFC](https://plaid.com/docs/transactions/pfc-migration/))) are consumer-oriented taxonomies. Use them as features in the LLM prompt and as a weak prior, never as the final GL account.

**4. LLM classification**

Prompt contents:

- The company's COA (codes, names and **descriptions**, including the business's own conventions)
- Business profile (industry, entity type)
- The normalized transaction
- The top-k most similar past categorized transactions (retrieval by merchant and embedding)
- Active rules in natural language

Require **structured output**: `{account_code, confidence, rationale, is_transfer, needs_receipt, split_suggestion?}`, validated against the COA enum. Use a mid-tier model (Haiku or Sonnet class) and batch 20–50 transactions per call.

**5. Gating and calibration**

- LLM self-reported confidence is poorly calibrated. Don't threshold on it alone.
- Auto-accept only when there is an **agreement signal**: rule hit, vendor-memory top-1 agrees with the LLM, or the LLM is consistent across 2 samples (self-consistency). Everything else goes to review.
- Calibrate τ on a held-out set of human-labeled transactions from this company. Pick τ to hit a target precision (e.g. 98%) and accept whatever coverage results.
- For cold start (new company with no history), send everything below rule or structural confidence to review for the first 1–2 months.

**Review queue UX:** Group by merchant, so one decision applies to N transactions and offers a rule. Sort by amount descending. Show the rationale and similar past transactions. Keyboard-first, the way Digits, Mercury Books and QBO "For review" work.

### 4.3 Evaluation metrics

Track these per company and globally, with a nightly job computing them over the trailing 90 days:

| Metric | Definition |
|---|---|
| Top-1 accuracy | Final account equals the suggested account, over reviewed transactions |
| Precision at τ | Accuracy among auto-accepted transactions (measured via later overrides plus periodic sampling audits) |
| Coverage (auto rate) | Auto-accepted ÷ total |
| Review rate | Transactions sent to the queue ÷ total. This is the cost driver |
| Override rate | Auto-accepted transactions later changed by a human. **The key quality signal** |
| Top-3 accuracy | For the review UI's suggestion chips |
| Per-method accuracy | Rule, memory and LLM separately, to find stale rules and weak spots |
| $-weighted error | Misclassified dollars ÷ total dollars. One $20k misfile matters more than fifty $5 misfiles |

**Benchmarks for context (vendor claims, treat with caution):**

- Digits reports frontier LLMs at about 81% baseline and 87% with history and rules context, versus about 79% for outsourced human accountants, and 97.8% for its own purpose-built model ([Digits blog](https://digits.com/blog/frontier-models-now-beat-human-accountants/)). The post's own figures are partly inconsistent: its "17-point" gap only holds against the 81% baseline.
- A benchmark reported by Accounting Today found tool-using harnesses rarely added more than 10 points, and errors clustered on business-specific recurring merchants ([Accounting Today](https://www.accountingtoday.com/news/ai-beats-human-accountants-at-monthly-close-transaction-categorization)).
- **Takeaway:** Company-specific history and rules carry most of the accuracy. The LLM handles the long tail.

---

## 5. Reconciliation

**Goal:** For each bank or card account and statement period, prove that **ledger balance (cleared lines) at statement end equals the statement ending balance**.

**Inputs:**

- Statement end date and end balance, from any of:
  - a Mercury statement or balance
  - OFX `LEDGERBAL`/`BALAMT` + `DTASOF`
  - a CSV running-balance column
  - user entry
- `opening_balance` equals the previous reconciliation's closing balance. If not, something in a reconciled period changed; flag it.

**Process:**

1. Auto-clear all posted lines on the bank's GL account dated ≤ end date whose source `bank_transaction` came from that bank's feed. For a feed-driven ledger, these are cleared by construction.
2. `difference = statement_end_balance − (opening + Σ cleared)`. If it is 0, mark complete and optionally lock the period.
3. If it isn't zero, run discrepancy finding:
   - **Running-balance diff:** If the source provides daily balances (Mercury balance webhooks or history, CSV balance column, or statements), compute the ledger's end-of-day balance series. Find the **first date where the diff appears or changes**. The culprit is usually on that date.
   - **Heuristics on `d = difference`:**
     - `d` equals the amount of some transaction → missing or duplicated transaction
     - `d` = 2 × some amount → sign flip
     - `d` divisible by 9 → digit transposition
     - `d` = amount of a pending transaction → a pending row was included or excluded incorrectly
     - `d` = a transfer amount → one side was posted to the wrong account
   - Manual (non-feed) lines on the bank account are prime suspects, as are deleted bank transactions and entries with backdated edits since the last reconciliation (check `audit_log`).
   - Possible duplicates from §2.6 step 3.
4. After completion, lines in a reconciled range are flagged `reconciled`. Editing them requires an explicit "unreconcile" with an audit log entry (QBO behavior).

**Continuous mode** (Mercury): a daily job compares the GL balance with Mercury's posted balance (which field includes pending is **[unverified]**, see §2.2) and alerts on drift before month end. Actual Budget's write-up covers the UX of "cleared vs reconciled" ([Actual](https://medium.com/actualbudget/how-transaction-reconciliation-works-8dc5749bbd21)).

---

## 6. Reports

All reports aggregate `journal_lines` filtered by `entry_date`, `status = 'posted'` and company. The core primitive:

```sql
-- balance by account over [from, to]
SELECT a.id, a.code, a.name, a.type, a.cash_flow_class,
       SUM(l.func_amount_minor) AS net_minor          -- debit-positive
FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
JOIN accounts a ON a.id = l.account_id
WHERE l.company_id = $1 AND e.status = 'posted'
  AND l.entry_date BETWEEN $2 AND $3
GROUP BY a.id;
```

### 6.1 P&L (income statement) for [from, to]

- `Revenue = −Σ income`
- `COGS = Σ cogs`
- `Gross profit = Revenue − COGS`
- `Opex = Σ expense`
- `Operating income = GP − Opex`
- `Other = −Σ other_income − Σ other_expense`
- `Net income = Operating income + Other`

Flip signs for display, since credit-normal accounts are negative in storage. Roll up by `parent_id`. Show `Uncategorized` explicitly so the user sees what's left.

### 6.2 Balance sheet as of D

- Assets, Liabilities and Equity are cumulative sums `entry_date ≤ D` over balance-sheet account types.
- **Virtual close (no closing entries):**
  - `Retained Earnings(D)` = stored RE account balance + Σ net income for all fiscal years **ending before** the fiscal year containing D.
  - `Current Year Earnings(D)` = net income from the fiscal-year start to D, shown as a separate equity line.
  - This is how QBO and most modern systems present it. Back-dated edits to prior years flow through automatically, and there is no closing-entry bookkeeping.
  - If you want a hard close for audit, generate closing entries at year-end lock time. The virtual approach still gives identical numbers.
- **Check:** `Assets − Liabilities − Equity − RE − CYE = 0`, i.e. Σ all lines ≤ D = 0. This always holds if every entry balances. Assert it in tests.

### 6.3 Cash flow statement (indirect method) for [from, to]

Driven by the `cash_flow_class` attribute on each account:

```
Operating:
  Net income [from,to]
  + Σ non_cash_addback accounts (depreciation/amortization expense, or Δ accumulated depreciation)
  − Δ operating_wc assets   (AR, inventory, prepaid: increase uses cash)
  + Δ operating_wc liabilities (AP, accrued, credit cards, sales tax payable: increase provides cash)
Investing:   − Δ investing assets (fixed assets at cost, deposits)
Financing:   + Δ financing liabilities & equity (loans, SAFEs, contributions) − draws/distributions
Net change in cash = Operating + Investing + Financing
```

- Δ = balance(to) − balance(from − 1 day), sign-adjusted. Standard textbook method ([OpenStax](https://openstax.org/books/principles-financial-accounting/pages/16-3-prepare-the-statement-of-cash-flows-using-the-indirect-method), [ACCA](https://www.accaglobal.com/gb/en/student/exam-support-resources/fundamentals-exams-study-resources/f3/technical-articles/cashflow-statements2.html)).
- **Built-in proof:** Net change in cash must equal Σ Δ `cash`-class accounts (bank plus clearing). Any non-zero residual means an account has the wrong `cash_flow_class`. Show the residual as "Unclassified", never hide it.
- The Yale note warns that balance-sheet-diff cash flows can misstate operating cash flow when investing or financing transactions flow through working-capital accounts ([Yale](https://learning-accounting.yale.edu/sites/default/files/files/For-profit/Documents/20190724-Construction-of-Cash-Flow-Statements-DRAFT.pdf)). For a small business this is acceptable.
- **Direct-method alternative:** Classify each cash-account line by its counter-account. This is easy here because nearly every entry has a bank line, and it is a nice second view.

### 6.4 Cash vs accrual

- **Bank-feed-only books are cash basis by construction.** Every entry is Dr/Cr Bank against an income or expense account.
- Accrual only matters once AR/AP exist: invoices create Dr AR / Cr Revenue on invoice date, then payment clears AR. Bills work the same through AP.
- To support both bases from one ledger, the "cash basis" report view must re-time AR/AP-linked revenue and expense to the payment date. QBO does this by following the payment links (`entry_sources` / settlement table) and moving the income or expense lines to the settlement date, prorated for partial payments.
- **Recommendation:** v1 runs cash basis only, with an `accounting_basis` setting reserved. Add invoices, bills, AR/AP and the cash-basis transform in v2. Mercury Books supports both bases ([Mercury Books](https://www.mercury.com/books)).
- Prepaids and depreciation (manual or recurring journal entries) are the only accrual-ish items most cash-basis small businesses need.

### 6.5 Comparison periods and other reports

- **Comparisons:** Run the primitive query once per column (this month / last month / same month last year / YTD / prior YTD), or once with `GROUP BY date_trunc('month', entry_date)` and pivot in TypeScript. Add $ Δ and % Δ columns, and avoid divide-by-zero.
- **Other must-haves:**
  - General Ledger detail
  - Trial Balance (Σ debits = Σ credits proof)
  - Transactions by Vendor (1099 prep)
  - Expenses by Category over time
  - Account register with running balance (window function `SUM() OVER (ORDER BY entry_date, id)`)
- **Export:** CSV/XLSX, plus PDF for the accountant.

---

## 7. Receipts: OCR/LLM extraction and matching

**Ingest channels:** Upload (web or mobile camera), an email-forwarding address (`receipts+<company>@…` via an inbound-mail webhook such as Postmark, SES or Mailgun), and drag-drop onto a transaction. Store originals in S3-compatible storage (MinIO when self-hosting), deduped by `sha256`.

**Extraction options:**

| Option | Pros | Cons |
|---|---|---|
| Vision LLM (Claude / GPT-class) with a JSON schema | Handles any layout, line items, handwriting. One vendor for categorization too | Per-call cost. Must validate totals |
| AWS Textract `AnalyzeExpense` | Summary fields plus line items with confidence and geometry | AWS-only. Known failure modes ([arXiv 2512.19958](https://arxiv.org/html/2512.19958v1)) |
| Azure Document Intelligence prebuilt receipt | Strong general OCR, about $10 per 1k pages **[unverified, secondary source]** | Azure-only |
| Mindee receipt API | Receipt-focused SaaS | Less public benchmark data |
| Self-hosted: Tesseract/PaddleOCR + LLM | No data leaves the box | Lower accuracy on crumpled thermal receipts |

No neutral head-to-head receipt benchmark was found. Test on your own sample. Recommended: **vision LLM first**, because it simplifies the stack. Use this schema:

```json
{ "merchant_name": "", "merchant_address": "", "date": "YYYY-MM-DD", "currency": "USD",
  "subtotal": 0, "tax": 0, "tip": 0, "total": 0, "payment_last4": "", "line_items":[{"desc":"","qty":1,"amount":0}],
  "document_type": "receipt|invoice|other", "confidence": 0.0 }
```

Then validate: `subtotal + tax + tip ≈ total`, the date is not in the future, and the currency is known. Re-ask or route to review on failure.

**Matching receipt ↔ bank transaction** (score each candidate):

- **Amount (weight 0.45):** Exact match to `total`. Also accept total + 15–25% (tip added after the receipt was printed, restaurants) and the FX-converted total ±3%.
- **Date (0.25):** Transaction posted date within [receipt date − 1, receipt date + 5] days (card settlement lag).
- **Merchant (0.20):** Normalized-merchant similarity (trigram, or embedding cosine).
- **Card last 4 (0.10):** `payment_last4` matches the card or account mask (Mercury `cardId` → last 4).

Auto-attach when the top score is ≥ 0.85 and the margin over #2 is ≥ 0.15. Otherwise suggest the top 3. Unmatched receipts stay in an inbox and are re-run when new transactions sync. Line items can propose a **split** (§3.5). With the MCP `receipts:manage` scope, also push the receipt to Mercury (`createReceiptUploadUrl` → `matchReceipt`) so the bank's record has it ([Mercury MCP](https://docs.mercury.com/docs/connecting-mercury-mcp)).

---

## 8. Open-source references: study vs reuse

Copyleft licenses (GPL, AGPL) mean **study only** unless the app adopts a compatible license. MIT, BSD and Apache code can be borrowed with attribution.

| Project | Lang | License | Borrow / study |
|---|---|---|---|
| [Beancount](https://github.com/beancount/beancount) | Python | GPL-2 (per mailing list, [thread](https://groups.google.com/g/beancount/c/2XzGcaOFQfc/m/dKUnvOmdAgAJ)) **[verify]** | **Study:** a clear data model (directives, postings, balance assertions, pad), booking methods, the plugin architecture, and the importer/dedup design (beangulp). Balance assertions are a great reconciliation primitive |
| [Fava](https://github.com/beancount/fava) | Python + Svelte | MIT ([docs](https://beancount.github.io/fava/development.html)) | **Borrow:** report UI ideas (tree tables, interval charts, query shell) |
| [smart_importer](https://pypi.org/project/smart-importer) | Python | MIT | **Borrow:** history-trained classifier for postings (§4.2 step 2) |
| [hledger](https://github.com/simonmichael/hledger) | Haskell | GPL-3+ | **Study:** CSV rules language (§2.4), which is the best-documented bank-CSV mapping design. Also report semantics (`bs`, `is`, `cf`, `--value`) |
| [ledger-cli](https://github.com/ledger/ledger) | C++ | BSD-3 ([Wikipedia](https://en.wikipedia.org/wiki/Ledger_(software))) | **Study/borrow:** automated transactions, periodic transactions, valuation expressions |
| [Bigcapital](https://github.com/bigcapitalhq/bigcapital) | TypeScript (Node + React) | AGPL-3.0 | **Study:** closest analog in stack. A full SMB accounting app with COA, journals, invoices/bills, bank rules, financial reports and cash-flow statement. Read its report builders and bank-rule matching. Don't copy code into a non-AGPL app |
| [Akaunting](https://github.com/akaunting/akaunting) | PHP/Laravel | **BSL 1.1 (source-available, not OSS)** since Oct 2023 ([license](https://akaunting.com/license), [analysis](https://isitreallyfoss.com/projects/akaunting)) | **Study UX only** |
| [Firefly III](https://github.com/firefly-iii/firefly-iii) | PHP/Laravel | AGPL-3.0-or-later ([docs](https://docs.firefly-iii.org/explanation/more-information/license/)) | **Study:** rule engine (triggers, actions, strict mode), webhooks, Data Importer (CSV mapping UX, dedup) |
| [Actual Budget](https://github.com/actualbudget/actual) | TypeScript | MIT (per [ecosyste.ms](https://awesome.ecosyste.ms/projects/github.com%2Factualbudget%2Factual)) **[verify LICENSE.txt]** | **Borrow:** rules engine (stages, conditions, actions), payee normalization, import and reconciliation UX, transfer-via-payee model. Same language and highly reusable |
| [medici](https://github.com/flash-oss/medici) | TypeScript / Mongoose | MIT | **Borrow ideas:** book/journal API (`entry.debit().credit().commit()`), void-by-reversal, balance snapshots. Mongo-specific, so don't adopt directly |
| [pgledger](https://github.com/pgr0ss/pgledger) | Pure PostgreSQL | MIT | **Borrow:** idempotency keys on transfers, prefixed ULIDs, per-currency liquidity accounts, Postgres-native invariants. Note: its running-balance-per-entry model suits wallets more than back-dated books |
| [Formance Ledger](https://github.com/formancehq/ledger) | Go | MIT **[unverified, third-party listing]** | **Study:** Numscript DSL for programmable postings, plus its ledger API design |
| Square Books ([blog](https://developer.squareup.com/blog/books-an-immutable-double-entry-accounting-database-service/)), Stripe Ledger ([blog](https://stripe.com/blog/ledger-stripe-system-for-tracking-and-validating-money-movement)), Modern Treasury ([immutability](https://www.moderntreasury.com/journal/enforcing-immutability-in-your-double-entry-ledger), [scaling series](https://moderntreasury.com/journal/how-to-scale-a-ledger-part-i), [homegrown ledgers break](https://www.moderntreasury.com/journal/how-and-why-homegrown-ledgers-break)) | Articles | n/a | **Study:** signed amounts, append-only plus corrections, pending/posted states, balance verification |

---

## 9. Recommended stack (TypeScript, self-hosted)

```
┌──────────── Next.js (App Router) web app ────────────┐
│ React + TanStack Table (registers, review queue)     │
│ Server Actions / tRPC or route handlers (API)        │
│ Auth: Better Auth / Auth.js (email+passkey), RBAC    │
└───────────────┬──────────────────────────────────────┘
                │ Drizzle ORM (or Kysely) — typed SQL, migrations
┌───────────────▼──────────────┐    ┌──────────────────────────────┐
│ PostgreSQL 16                │◄───┤ Worker process (Node)        │
│  ledger, source docs, audit  │    │  pg-boss or graphile-worker  │
│  job queue tables            │    │  ─ mercury.sync (REST)       │
│  (pgvector for merchant/txn  │    │  ─ mercury.webhook.refresh   │
│   similarity, optional)      │    │  ─ import.csv / import.ofx   │
└──────────────────────────────┘    │  ─ match.transfers           │
        ▲                           │  ─ categorize (rules→LLM)    │
        │                           │  ─ receipts.extract/match    │
┌───────┴────────┐                  │  ─ reconcile.daily           │
│ MinIO / S3     │◄─────────────────┤  ─ mcp.mercury (agent tools) │
│ receipts, CSVs │                  └──────┬──────────────┬────────┘
└────────────────┘                         │              │
                               Mercury REST/webhooks   Mercury MCP (OAuth, Streamable HTTP)
                               (read-only token)       + Anthropic API (LLM)
```

- **Framework:** Next.js (App Router) for UI and API, deployed with Docker Compose (app, worker, Postgres, MinIO, Caddy for TLS). Webhooks need a public HTTPS endpoint. Use a tunnel (Cloudflare Tunnel or Tailscale Funnel) for home self-hosting, or rely on polling only.
- **DB/ORM:**
  - Postgres plus **Drizzle** (schema-as-TS, SQL-first, good for raw report SQL), or **Kysely** for pure query building.
  - Put the balance and period-lock triggers in raw SQL migrations.
- **Money:**
  - `bigint` in the DB.
  - In TS, use `bigint` or a `Money` value object (`{minor: bigint, currency}`) with `dinero.js` v2 or a small in-house module. Never use `number` for amounts.
  - Configure the `pg` driver to return `int8` as `bigint`/string. By default it returns a string.
- **Jobs:**
  - **pg-boss** (queue semantics, retries, DLQ, cron, built-in TS types) or **graphile-worker** (enqueue from SQL triggers). Both use Postgres `SKIP LOCKED`, so there is no Redis ([comparison](https://kvet.github.io/queuert/comparison/pg-boss/), [graphile-worker](https://worker.graphile.org/)).
  - Enqueue jobs in the **same transaction** as the write that triggers them.
- **Validation:** `zod` for import mappings, LLM structured outputs and API inputs.
- **Parsing:** `papaparse`, `ofx-data-extractor`, `jschardet`, `date-fns`.
- **LLM:** Anthropic SDK with tool or JSON-schema structured output for categorization and receipt extraction. Cache by merchant key. Log prompts and outputs to `categorization_suggestions` for evals.
- **MCP client:** `@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport` to `https://mcp.mercury.com/mcp`.
  - It lives **only in the worker** (server-side). Tokens never reach the browser.
  - OAuth (DCR + PKCE) consent runs once via a redirect route in the Next.js app. The refresh token (`offline_access`) is stored encrypted (libsodium sealed box, key from env/KMS).
  - Expose a narrow internal interface: `pushCategory(txnId, category)`, `attachReceipt(txnId, file)` and `askMercury(question)` for an in-app agent.
  - **Don't make MCP the sync dependency.**
- **Secrets:** Store the Mercury API token and MCP refresh token encrypted at rest. `bank_connections.credentials_ref` points to them, never the plaintext.
- **Testing:**
  - Property tests (fast-check): random balanced entries produce a balanced trial balance, BS = 0, and CF residual = 0.
  - Golden-file tests for CSV/OFX fixtures from several banks.
  - Contract tests against Mercury sandbox.
  - A labeled categorization eval set.
- **Multi-tenant:** `company_id` on every table, plus Postgres RLS if hosting several companies.

**Build order (suggested):**

1. Schema, COA template, `postEntry()` invariants, and reports (P&L, BS, TB) with tests
2. Mercury REST sync, opening balances, pending/posted handling
3. CSV and OFX import with mappings and dedup
4. Transfer matching and card payments
5. Rules, vendor memory and review queue
6. LLM categorization and evals
7. Reconciliation
8. Receipts
9. MCP agent features
10. Accrual (AR/AP)

---

## Open questions / to verify

- Mercury top-level `amount` sign convention: verify in the sandbox; the normalizer self-check (§2.1) guards against it either way.
- Mercury API rate limits: not documented in the sources found.
- How Mercury represents reversals and ACH returns: a status flip on the original or a new offsetting transaction (§2.2 guard).
- Which Mercury balance field includes pending items.
- Which endpoint returns Mercury credit-card transactions, and whether `/accounts` lists the credit account.
- Tables referenced but not in the schema sketch: `webhook_events(id pk, received_at)`, `transfer_matches(a_txn, b_txn, score, method)`, `csv_mappings(id, bank_account_id, config jsonb)`, `import_batches(id, file_id, status)`.
- Whether Mercury `relatedTransactions` reliably pairs both legs of checking→credit-card payments.
- Beancount and Actual Budget license confirmation from their LICENSE files.
- Whether Mercury Books' upcoming accounting API/MCP will expose GL data, which could replace parts of this engine for Mercury-only users ([launch post](https://mercury.com/blog/introducing-mercury-books)).
