# Maslow Books: Mercury parity by Dec 31 (design addendum)

Date: 2026-11-24 · Status: scope owner-approved 2026-11-24; amended the same day with the owner's answers (§9) and the AI live-check findings.
Extends `2026-11-21-maslow-books-local-design.md` (the "base spec") and `2026-11-22-onboarding-import-and-tax-ready-design.md`
(the "onboarding spec"). Plan: `docs/superpowers/plans/2026-11-24-plan-5-mercury-parity.md`. Plans 1–4 are merged (f7e604e).

## 1. Intent

Mercury Books is free until **2026-12-31** and then costs $35/mo. The base spec's parity bar is its §11 screens and its §12
proof. After Plans 1–4, these are still missing:
- the **Reconciliation** screen;
- invoice **matching** (Invoices are read-only today);
- **tags** in the UI;
- **XLSX** export;
- **receipt links** from Mercury.

Also, §12.5's workflow proof lacks two steps: "reconcile a month" and "match an invoice payment".

The owner has also sent Mercury invoices since the Nov 21 export, which the app can't see; and the owner-consented AI live checks
of 2026-11-24 found the Claude Code, Codex and Gemini adapters broken on `main`.

Plan 5 closes those gaps. It also lands the two dated Plan 3 follow-ups, gives the owner a worksheet for the 74 old card-payment tasks,
adds the D-U-N-S Number to the business details, and fixes three small carried items on parity screens. No new subsystem is
introduced. Each piece sits on tables and services that already exist.

## 2. Scope

**In (owner-approved 2026-11-24):**
1. Reconciliation screen (§11), with:
   - the diff finder;
   - "Mark reconciled";
   - a Home "Needs attention" count;
   - a close-checklist line.
2. Invoices:
   - a read-only sync of invoices, customers and payments from Mercury Invoicing (`/ar/*`; owner, 2026-11-24);
   - unmatched-deposit suggestions;
   - match and unmatch, audited.
3. Tags:
   - a Transactions column and filter;
   - tags and tag groups managed in Settings.
4. XLSX export for the reports and Transactions.
5. Mercury receipt links on the transaction side panel.
6. The D-U-N-S Number in Business details and in the CPA package.
7. The card-payment worksheet.
8. The dated follow-ups:
   - `backfillFromMirror` in the Dec 28 refresh;
   - the Mercury-comparison e2e running after Dec 31.
9. Three carried fixes:
   - the close dialog's uncategorized link;
   - Tax mapping's Try again;
   - the "no tax line" wording.
10. AI provider adapters that work in a real run (live-check findings; approach H).
11. §12.5 e2e for the two missing steps, and the §12.6 side-by-side checklist. The controller runs the checklist with the owner; it is in the plan, not an implementer task.

**Out:**
- the UI/UX revamp (`design-lab/`);
- Coach items 2–5;
- AI CFO work;
- hosting;
- OFX/QFX;
- sync while the app is closed;
- multi-invoice deposits;
- tag reports.

**Controller step, not implementer work:** the real-Mercury go-live. The owner consented on 2026-11-24 to read-only calls, **copy first**:
- the daily sync, the statement history and the first invoice sync run against a copy of `.data`;
- the results are shown to the owner before anything touches the real `.data/`;
- then the same runs on the real books, and the daily sync is enabled.

## 3. What this changes in the earlier specs

| Earlier text | Now |
|---|---|
| Base §11 Reconciliation: "Mercury accounts auto-reconcile from statements via the API" | Mercury statements are **loaded on request**, then kept in `mercury_statements`. Nothing reconciles on its own; the owner marks each period. |
| Base §8 `reconciliations` | Implemented as one row per account and statement end date. It holds a typed balance and/or the reconciled mark. |
| Onboarding §7.12: statement checks only for months the sync owns | Unchanged for the cleanup detector. The stored statements now also cover history, for reconciliation only. |
| Base §11 Settings "tags & tag groups" | Built. Tags are labels: they can change on closed-period entries too (decision P5-7, owner). |
| Base §9.2 "AR invoices/customers" via the API (never built) | Built as a read-only invoice sync (approach G). |
| Onboarding §10 open item 1 (the 74 tasks) | It is answered row by row, through the worksheet (§6). |

## 4. Approaches considered

**A. Where a statement balance comes from (Mercury accounts first: all 18 source accounts are Mercury-native, base §13a).**

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A1 | **Mercury statements loaded on request into `mercury_statements` (`/account/{id}/statements` in ≤ 3-month windows back to the books start; `/credit/{id}/statements` whole), with the account's confirmed sign applied; then posted file batches (`import_batches.ending_cents`); then a balance the owner types** | ~17 read-only calls per depository account for 4 years. Needs the connection and a mapped account with a confirmed sign. The stored-statement code exists (`readStatementChecks`, `storeStatementChecks`) | **Chosen** |
| A2 | Only what exists today (`mercury_statements` from the daily sync) | The sync is off on the real books, and it stores only statements ending on or after `sync_start` (Nov 22), so history has none: 18 × 48 months to type by hand | Rejected |
| A3 | The Mercury mirror's bank-ledger balances as "statements" | Circular: the mirror's bank ledgers come from the same feed as the working books' bank lines, so they always agree and prove nothing about the bank | Rejected |
| A4 | Walk back from `/accounts` current balance through every transaction | Gives daily balances, but depends on complete Mercury transaction history (pending/failed/reversed). It is a diff-finder aid at best | Rejected for statements |

Precedence: Mercury statement > file batch > typed. The owner can type a balance for any period without a Mercury or file
statement. This covers closed Mercury accounts that `/accounts` no longer lists, and accounts whose sign isn't confirmed.

**B. What a "month" is.** Card statements close on a billing day, not at month end. A reconciliation period is
**(source account, statement end date)**, and the month pill is the end date's month. The ledger is compared **at the statement's end
date**. An account-month with no statement shows one period ending on the month's last day, waiting for a statement or a typed balance.

**C. XLSX library.**

| | Option | Facts (fetched 2026-11-24) | Decision |
|---|---|---|---|
| C1 | `xlsx` (SheetJS) on npm | `0.18.5` is the npm latest. Newer builds ship only from SheetJS's own CDN; 7 runtime dependencies | Rejected: stale on npm |
| C2 | `exceljs` | `4.4.0`; 9 runtime deps (archiver, unzipper, tmp, jszip, …), Node-stream oriented | Rejected: heavy in the browser bundle |
| C3 | **`write-excel-file@4.1.1`** | MIT; published 2026-06-08 (169 days old); 10 releases since 2026-04-22; **one dependency, `fflate ^0.8.2`**, which dedupes to the `fflate@0.8.3` already pinned in books-core; `./browser` export with `.toBlob()`; per-export `.d.ts` | **Chosen** |
| C4 | Minimal OOXML writer on `fflate` | About 150 lines of ours, plus Excel/Numbers strictness to own | Not needed: C3 is the same dependency plus a maintained writer |

The XLSX file is built **in books-ui** (client-side, like today's CSV), so books-ui gains `write-excel-file` and does not need
books-core. A spreadsheet cell is a double. The **only** float in the app is that cell, built as `Number(centsToDecimal(c))` (an exact decimal string,
parsed once), with the format `#,##0.00`. An amount whose cents exceed `Number.MAX_SAFE_INTEGER` is refused. Dates are ISO text cells, which
sort correctly and need no `Date` construction. Text cells are typed `String`, so no description can become a formula.

**D. How a matched invoice payment is booked.** Mercury books a matched deposit on a cash basis "split by invoice line straight to
revenue" (docs/mercury-books/04 §3.6). So matching **recategorizes the deposit's non-bank lines** to the invoice lines' ledgers
(`recategorizeEntry`, `method: 'matched'`). It records a `payment_applications` row on the deposit's **bank line** (as the export does:
the mini fixture's application points at E2's Checking line), and lowers `invoices.remaining_cents`. Unmatching restores the lines it
replaced. The alternative, an A/R leg (accrual), was rejected: the books are cash basis (base §3).

**E. Where a "paid card X" goes.** Onboarding spec C1 and decision 12 say both sides of a card payment go to **19300 Credit Card
Payments in Transit**, never twice against the liability. That holds only when the card's own "payment received" row exists. The mini
fixture shows it may not: E4 pays the books' own Card, which has no such row. So the worksheet chooses per payment:
- **19300** when the chosen card has a counterpart row (opposite, equal amount, within 5 business days), or when the card has no
  rows in the books yet (its statements will bring the payment row). The two sides then net in clearing.
- **The card's own ledger** when the card's charges are in the books but this payment has no counterpart row. Posting it to 19300
  would park it in a clearing account that never clears and leave the card liability overstated.

Rejected alternatives:
- 19300 always: wrong whenever the counterpart is missing.
- The card's own ledger always: doubles the payment when the counterpart exists.
- Leaving 21000 as is: hides which card was paid.

The chosen card is stored on the task. Whether real Mercury card accounts carry payment rows is **unverified**. The controller counts
counterparts on a copy of the real books before the owner records anything (plan "Done when").

**F. Running the comparison e2e after Dec 31.** The server's "today" can't be injected into a spawned production server without a
test-only seam in every `localToday()` call. Instead, `shadowComparison` takes an optional `today` (core tests pin both sides of the
end date). The e2e uses `localToday` and asserts whichever side of 2026-12-31 the calendar is on. After the end date it clicks "Pull
again", which works whatever the date, then asserts the frozen note.

**G. Getting the owner's new invoices in.**

| | Approach | Trade-off | Decision |
|---|---|---|---|
| G1 | **Read-only sync from Mercury Invoicing (`GET /ar/customers`, `/ar/invoices`, `/ar/invoices/{id}`, `/ar/invoices/{id}/payments`) into the existing `customers`, `invoices`, `invoice_lines` tables, with Mercury's payments kept beside the invoice** | Uses the existing token, client and sync. Mercury documents no token scopes for `/ar/*`, so a Read Only token may be refused; the sync then says so and changes nothing | **Chosen (owner: new invoices exist)** |
| G2 | Type new invoices in by hand | No API risk, but it duplicates Mercury Invoicing and invites typing errors | Rejected |
| G3 | A second Books export | Mercury Books ends Dec 31, and exports load only into the mirror (Plan 3 ruling 14) | Rejected |

Key points of G1:
- Mercury's own payment records **never** lower `remaining_cents` or post anything. Only the owner's match books a deposit. A
  Mercury payment of type `transaction` whose id equals a bank row's `ext_bank_id` makes that deposit the top suggestion.
- Every exported invoice also exists in Mercury Invoicing. One with the same number and amount is **adopted** (it gets the
  Mercury id), never copied. Whether Mercury Books' customer ids equal Invoicing's is unverified, so customers are adopted by id,
  else by name and email.
- Line amounts are `quantity × unitPrice` (the API has no per-line amount). The rest of the invoice amount is sales tax, which
  becomes one line with no ledger; the owner picks one when matching.
- A 401, 403 or 404 on `/ar/*` returns `unavailable` with a plain message and writes nothing (fail safe).

**H. What "Connected" means for an AI provider.**

| | Approach | Trade-off | Decision |
|---|---|---|---|
| H1 | The status probe sends a tiny real request | It would catch the row-1 breakage. But `runAiTask` probes status before **every** task, so every receipt or statement would cost two model calls (and subscription quota on the CLIs) and seconds of latency | Rejected |
| H2 | **The probe stays a cheap sign-in or key check. Settings shows the last run's outcome beside "Connected" (from `ai_runs`), and a "Test a run" button sends one tiny request on demand through the real argv and schema path** | A breakage shows after the first failed run, or at once when the owner clicks Test. It costs nothing until asked | **Chosen** |
| H3 | Leave it as is | Row 1 shows "Connected" while every run fails | Rejected |

## 5. Decisions

"Owner" marks the owner's decisions; "Planner" marks this plan's own, which the owner can correct.

| # | Decision | By |
|---|---|---|
| P5-1 | Scope as §2 | Owner |
| P5-2 | Statement balances per approach A1, keyed per approach B. The `mercuryStatementMismatch` cleanup detector stays limited to statements ending on or after the connection's `sync_start`, so loading 4 years of history raises no cleanup tasks | Planner |
| P5-3 | "Mark reconciled" needs a statement balance and a difference of exactly 0.00. There is no override, as with the import tie-out gate (onboarding decision 11). Unmarking is allowed. Both are audited | Planner |
| P5-4 | When a period is marked, its ledger and statement balances are stored. If either later changes (an undo, a late sync row, a correction dated inside it, a new typed balance), the period shows **Changed since reconciled** and counts as unreconciled again | Planner |
| P5-5 | Reconciling is metadata: it is allowed in closed periods (history) and refused on the mirror (`READ_ONLY_COMPANY`) | Planner |
| P5-6 | Home's count is **unreconciled account-periods after the close date through the end of last month**, for non-archived accounts with activity or a non-zero balance. With the close date at 2025-12-31 that is 2026 only, not 18 × 4 years. The close checklist shows an "Accounts reconciled" line for the closing window that **does not block** closing | Owner (2026-11-24: show, don't block) / Planner (count) |
| P5-7 | Tags live on lines. The Transactions column shows the distinct tags of an entry's non-bank lines. Tagging applies to every non-bank line of an entry. **Tags are labels:** they can be added, removed or changed on entries on or before the close date, including Mercury tags imported for closed years, and every change is audited. Only the tag path opens: it writes `line_tags` alone (no lock trigger covers that table) and never goes through the line-replacing code. Amounts, categories and dates stay locked, and the same request path refuses them (tested). No unique-name index is added (real data may hold duplicates); the engine refuses a new duplicate name in the same group | Owner (2026-11-24) / Planner (mechanism) |
| P5-8 | XLSX: `write-excel-file@4.1.1`, exact pin, in books-ui. Money is the float boundary above. Dates are ISO text. The Transactions export pages through the API 500 rows at a time (the working books have ~1.3k bank rows) | Planner |
| P5-9 | Invoice matching per approach D: one deposit pays one invoice, for at most its remaining amount. A partial payment is spread over the invoice lines pro rata (largest remainder, in bigint cents). An invoice with a zero or negative line can only be matched in full. A line with no ledger goes to the revenue ledger the owner picks in the dialog | Planner |
| P5-10 | A deposit with an invoice application can't be recategorized (`MATCHED_TO_INVOICE`): unmatch first. Closed-period deposits can't be matched or unmatched (`CLOSED_PERIOD`). An imported (Mercury) application in an open period can be unmatched; its deposit returns to Uncategorized Cash Inflow | Planner |
| P5-11 | Mercury receipt links are fetched **on request** (`GET /transaction/{id}`, its `attachments[].url`) and never stored. The URL is a time-limited file link, not an API token or key. It goes only to the owner's local browser, in a `no-store` response, and is never logged, stored, audited or put in an error message | Planner |
| P5-12 | D-U-N-S Number: optional. Input may contain dashes and spaces, which are removed; the result must be exactly 9 digits and is stored as text (leading zeros kept). No check digit (D&B documents none). It is not a tax ID: shown in full in Settings and in `business-details.txt`, and recorded in the profile audit row like the other non-tax fields. "Never logged" means server logs and error messages: a field error never echoes the value | Owner (fields) / Planner (audit reading) |
| P5-13 | Card-payment worksheet per approach E: 19300 when the card has a counterpart row or no rows yet, else the card's own ledger. The chosen card is a **card source account** (an existing one, or one added with "Add a card", which uses the existing `createSourceAccount`). The task is routed by date: closed → `postPriorPeriodCorrection`; open → `recategorizeEntry`. "Something else" opens the existing correction dialog or entry panel | Planner |
| P5-14 | `backfillFromMirror` runs from a new CLI command `books backfill`, run in the runbook right after the mirror import | Planner |
| P5-15 | Migrations are pre-numbered in task order: `0028_invoice_sync`, `0029_reconciliations`, `0030_payment_application_matches`, `0031_business_profile_duns`. The tasks that add them run one after another | Planner |
| P5-16 | AI adapters (approach H and the live checks): Claude Code's `--json-schema` drops the `$schema` line; Codex runs with `--ignore-user-config`; Claude Code's environment loses every Anthropic base-URL, auth-token, API-key and custom-header variable and every `CLAUDE_CODE_USE_*` switch (proxy and CA variables stay); a Gemini 400 with no readable reason is settled by one key check. "Connected" stays a cheap check; Settings shows the last run's failure and offers "Test a run" | Planner (from the live checks) |
| P5-17 | Invoice sync per approach G: idempotent (upsert by the Mercury id; only new, changed or unpaid invoices are re-read), audited per changed invoice and customer, refused on the mirror and the demo, called after each daily sync without ever failing it, and also from a button on Invoices. Its first real run is on a copy (owner consent, copy first) | Owner (scope) / Planner |

## 6. The 74 card-payment tasks, plainly

The detector is `cardPaymentToCardPayable` (`packages/books-core/src/cleanup/detectors.ts`). It raises one task per journal
entry that meets all of these conditions:
- the entry came from the bank feed (`creation_source = 'transaction'`, so every one is a Mercury-export transaction);
- it has not been corrected yet;
- it has a line on a **credit-card liability** (a ledger marked `creditCard`, or 21000 Credit Cards Payable);
- its bank line belongs to a **non-card account** (in practice Mercury checking).

In words: money left the business's checking account to pay a credit card, and Mercury Books booked the other side straight to
the card liability instead of to 19300 Credit Card Payments in Transit. The mini fixture's E4 ("Mercury Credit payment",
Checking → Credit Cards Payable, 2025-08-01) is one.

Why it matters depends on the card, which is why the owner has to say which card each payment paid:
- **The card is in the books and has its own "payment received" row:** the payment is counted twice, once by each row. The fix
  moves this side to 19300, where the two rows net.
- **The card is in the books with no such row:** the payment reduced the generic 21000 instead of that card's liability, so the
  card's liability is overstated. The fix moves it to the card's own ledger.
- **The card isn't in the books:** 21000 carries payments with no charges behind them. The fix moves it to 19300, and the open
  "Clearing balance not zero" task shows the card's charges are missing until its statements are imported.

Which of these is true on the real books is **unverified**; the controller checks it on a copy first (approach E). In every case
the amounts sit only on the balance sheet. A fix changes **no P&L line and no tax line**, so the filed 2024 and 2025 returns are
not affected by the fix itself. A card whose charges never reached the books is a separate finding for the CPA; the worksheet makes
it visible.

What the owner does: for each row, pick the card it paid. Rows are grouped by payee, so one pick can cover a group. The worksheet
shows each row's:
- date and amount;
- description;
- source account;
- Mercury counterparty, kind (`method_kind`), category and card last 4.

It exports a CSV. "Paid card X" posts through the existing Plan 2 flow:
- **2022–2025 (closed):** a prior-period correction dated 2026-01-01 (Dr the chosen target / Cr the card-liability ledger). It is
  flagged for the accountant and resolves the task.
- **2026 (open):** the entry's card-liability line is recategorized to the target in place.

The worksheet shows, per row, whether the card's own payment row was found, and the confirm names the ledger it will post to.

## 7. Facts verified on the web (2026-11-24)

| Fact | Source |
|---|---|
| "The Dun & Bradstreet D‑U‑N‑S Number is a unique nine-digit identifier used exclusively for businesses"; "assigned at an individual branch level". No dash format and no check digit documented | dnb.com/duns/what-is-a-DUNS-number.html, dnb.com/duns/duns-lookup.html |
| `write-excel-file` 4.1.1: published 2026-06-08T04:57Z, MIT, `dependencies: { fflate: ^0.8.2 }`, exports `./browser` `./node` `./universal` with `types`, `engines.node >=18`; `writeExcelFile(data).toBlob()` in the browser; cells `{ value, type: Number|String, format }` | registry.npmjs.org/write-excel-file, cdn.jsdelivr.net/npm/write-excel-file@4.1.1/package.json and README.md |
| `xlsx` npm latest 0.18.5; `exceljs` latest 4.4.0 with 9 runtime deps | registry.npmjs.org/xlsx/latest, /exceljs/latest |
| `GET /transaction/{transactionId}`: `attachments[]` of `{ fileName, url, attachmentType: checkImage\|receipt\|other }`. URL expiry is not stated there; the transactions list documents presigned download URLs valid for 1 hour (`docs/mercury-books/research/01` line 370) | docs.mercury.com/reference/gettransactionbyid |
| Depository statements filter by start date, ≤ 3 months per query; credit statements carry signed balances (owed negative) | onboarding spec §8 (verified 2026-11-22) |
| `GET /ar/invoices`: cursor paging (`limit` 1–1000, `order`, `start_after`/`end_before`), response `{ invoices[], page { nextPage, previousPage } }`; invoice `id`, `invoiceNumber`, `invoiceDate`, `dueDate`, `amount` ("line items plus taxes"), `currencyCode`, `status` (`Unpaid`, `Paid`, `Cancelled`, `Processing`), `customerId`, `destinationAccountId`, `createdAt`, `updatedAt`, `canceledAt`; no line items or payments in the list. Marked `x-business-only`; **no token scopes documented** | docs.mercury.com/reference/listinvoices |
| `GET /ar/invoices/{invoiceId}` adds `lineItems[]` of `{ name, unitPrice, quantity, salesTaxRate (nullable), productId (nullable) }`; no per-line amount, no embedded customer, no payments | docs.mercury.com/reference/getinvoice |
| `GET /ar/invoices/{invoiceId}/payments` → `{ payments[] }` (no paging): `id`, `amount`, `currencyCode`, `appliedDate`, `createdAt`, `type` (`transaction`, `cardCharge`, `manual`) with exactly one of `transaction { id, kind, status, counterpartyName, matchedBy }`, `cardCharge { brand, last4 }`, `manual { method }`. For a payment routed to the destination account, `transaction.id` is the routing transfer's id | docs.mercury.com/reference/listinvoicepayments |
| `GET /ar/customers`: cursor paging as invoices; customer `id`, `name`, `email`, `address` (nullable), `deletedAt` (soft delete) | docs.mercury.com/reference/listcustomers |
| Claude Code honours `ANTHROPIC_BASE_URL` and per-cloud `ANTHROPIC_{AWS,BEDROCK,BEDROCK_MANTLE,FOUNDRY,GOOGLE_CLOUD,VERTEX}_BASE_URL`, `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_FOUNDRY_AUTH_TOKEN` (first half of the page read; the pattern-based filter covers the rest) | code.claude.com/docs/en/env-vars |
| AI live checks: Claude Code rejects `--json-schema` with a `$schema` draft-2020-12 line (row 1); `STRIP_ENV` misses `ANTHROPIC_BASE_URL` (row 5); Codex loads `~/.codex/config.toml` → 400 `model_not_found` and the owner's MCP servers, fixed by `--ignore-user-config` (row 7; the owner's skills still load, ~16.5k input tokens); a Gemini run's 400 `API_KEY_INVALID` surfaces as `PROVIDER_ERROR` (row 9) | `docs/research/2026-11-ai-cfo-feasibility-and-pmf.md` §1.1 (branch `docs/ai-cfo-feasibility-pmf`), owner-consented runs of 2026-11-24 |

## 8. Left to the builder

- Component layout of the Reconciliation screen, within the existing tokens.
- The suggestion scoring weights beyond the tests' pinned cases.
- How the worksheet groups rows (the payee key is given).
- The SQL shape of the month-end balance query. It must be one query per account-year, not one per month.
- How write-excel-file's column widths are set.
- Whether `readStatementChecks` is split or parameterized for history.
- The exact text of the "Test a run" prompt (tiny, no file).
- How the invoice sync's mock routes are laid out in `test/support/mock-server.ts`.

## 9. Owner answers (2026-11-24)

1. **Invoices after Nov 21: yes.** The owner sent Mercury invoices after the export that will be paid in November or December. So
   Plan 5 adds the read-only invoice sync (approach G), ahead of matching and the §12.6 month. If Mercury refuses `/ar/*` to the
   Read Only token, the sync says so plainly and matching still works on exported invoices.
2. **Unreconciled months: show, don't block** (P5-6).
3. **Tags on closed periods: yes, tags are labels** (P5-7).
4. **Mercury API consent:** read-only calls for the statement history, and the first invoice sync, run on a **copy** first. The
   owner sees the results before anything touches the real `.data/`.

Still unverified, checked in the copy-first run:
- whether a Read Only token may read `/ar/*`;
- whether Mercury Books' invoice and customer ids equal Mercury Invoicing's;
- whether real Mercury card accounts carry "payment received" rows (approach E).
