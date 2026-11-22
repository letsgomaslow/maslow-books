# Maslow Books: onboarding, import and tax-ready books (design addendum)

Date: 2026-11-22 · Status: ready for owner review · Extends `2026-11-21-maslow-books-local-design.md` (the "base spec").
Incorporates the owner's two updates of 2026-11-22: Mercury connection deferred; receipts; import chooser; demo-readiness;
and AI as a pluggable provider layer (local subscription CLIs and API keys).

Plans: `plans/2026-11-22-plan-3a-mercury-refresh-carryovers.md` (before Dec 28), `plans/2026-11-22-plan-3-onboarding-and-import.md`
(ships first), `plans/2026-11-22-plan-4-tax-ready-books.md` (after Plan 3).

## 1. Intent

Maslow Books replaces Mercury Books for one owner today. The owner now wants to show it to other small-business owners and to
their CPA, and later turn it into a product. Two things stand in the way:

1. **The app only works for someone who came from Mercury Books.** It opens on a company named "Working books", assumes a
   "Mercury mirror" next to it, and its only way to get data in is the Mercury export importer. A new user starts with nothing.
2. **The books stop at reports.** A small-business owner's real deliverable is a tax return. Today nothing connects the ledger
   to the lines of a tax form, tracks contractors who need a 1099, or packages the year for a CPA.

Why now: the owner will demo soon. A demo needs a blank-slate onboarding that works for someone who has never heard of
Mercury, a safe "Demo business" that never shows real books, and an import path that is accurate enough to trust in front of
a CPA. Mercury Books ends Dec 31, 2026, so the mirror's final refresh (Dec 28) must not regress.

## 2. Goals

1. **Blank-slate onboarding:** create a business → business details → add accounts → bring in data. Mercury is offered
   ("Connect Mercury — coming soon"), never assumed. Most users upload files.
2. **Any bank, by file:** CSV and PDF bank and card statements, with an **accuracy gate**: a statement posts only when
   beginning balance + Σ transactions = ending balance.
3. **Correct accounting across sources:** dedupe overlapping uploads; match a card payment seen in the checking file and in the
   card file as **one transfer**; never double-post, never silently drop; never bypass a closed period.
4. **Help, not hundreds of blank rows:** categorization rules applied on import, "create a rule from this", grouped
   categorization in the import review.
5. **Receipts:** upload images/PDFs; the chosen AI provider reads them (or the user types the total); the app matches each to a transaction and attaches it.
6. **AI the user pays for their own way:** a pluggable provider layer. Local subscription CLIs the user already pays for
   (Claude Code, Codex; Gemini CLI listed) or API keys (Anthropic, OpenAI; Gemini as a stretch). A default provider, per-task
   overrides, usage per run, and keys kept in the macOS Keychain.
7. **Multi-business and demo:** "Create a business" in the switcher; a one-click synthetic "Demo business"; demo mode hides
   real books.
8. **Tax-ready (Plan 4):** ledger → tax-form-line mapping for Schedule C, 1065, 1120-S and 1120; tax summary; year-end
   checklist; 1099 tracking; CPA package; estimated-tax dates.

## 3. Non-goals and anti-goals

**Non-goals (this round):** the Mercury API connection (deferred, §9); OFX/QFX (deferred, §9); OCR as its own engine (an AI
provider reads scanned pages instead); signing in to a subscription through a web OAuth flow (Later); automatic AI
categorization (suggestions only, on request); tax calculation, tax filing or e-filing 1099s; hosting, sign-in, Clerk, Neon.

**Anti-goals (failure even if it "works"):**
- An import that posts without tying out, or posts a row twice, or drops a row without a visible decision.
- Any AI provider's output posted without passing the same gate as the local parser, or a receipt attached without the
  match review rules.
- An API key in the database, a log line, an error payload, an audit row or an export.
- Any import, rule or match that changes an entry in a closed period, or below `taxesFiledThrough`.
- A demo that shows, or can switch to, the owner's real books without an explicit exit.
- Any automation changing an existing entry without the user confirming it in a review step (base spec §4).
- Tax mappings presented as advice. They are editable suggestions with a "not tax advice" note.
- A real statement, receipt or tax ID committed to git. Fixtures are generated.

## 4. What this changes in the base spec

| Base spec | Now |
|---|---|
| §3 "AI chat… planned next"; §10.4 AI needs an Anthropic key in `.env.local` | AI reads files through a pluggable `AiProvider` layer (§7.8): local subscription CLIs or API keys, chosen by the user. |
| §5 secrets in `.env.local` | AI keys live in a `SecretStore` (macOS Keychain). `.env.local` stays only for the existing export script until the final Dec 28 run; the Mercury token moves to the `SecretStore` when the connection is built. |
| §9.2 Mercury banking API sync | **Deferred** (§9). The export importer and mirror/working pair keep working. |
| §9.3 CSV / OFX / QFX | CSV and PDF now; **OFX/QFX deferred**. |
| §11 Accounts screen | Built in Plan 3 (source accounts, import history, undo). |
| §12.4 CSV fixtures "from two banks" | Synthetic generator, ≥ 4 statement layouts, measured pass rate (§7.10). |
| §14 side-by-side month (Nov 22–30 via API by Dec 10) | No API this round: open owner decision 1 (§10). |

## 5. Approaches considered

**A. Where imports land.**

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A1 | **Staged batches: parse → stage rows → review (tie-out, dupes, transfers, locked rows, categories) → post in one transaction** | More tables (batches, rows); every format shares one gate and one review | **Recommended, chosen** |
| A2 | Post on upload to Uncategorized, fix afterwards (Mercury's feed model) | Simple, but an un-tied statement is already in the books before anyone looks | Rejected: violates the accuracy gate |

**B. PDF extraction.**

| | Approach | Trade-off | Decision |
|---|---|---|---|
| B1 | **Local pdf.js text + layout heuristics first; "Read with AI" on demand when it fails** | Free and instant for common layouts; the chosen provider covers odd layouts and scans; both through the gate | **Chosen (owner, 2026-11-22)** |
| B2 | AI for every PDF | Simplest code; every statement leaves the machine and costs usage | Rejected |
| B3 | Local only, OCR for scans | No data leaves; OCR is a large, weaker subsystem | Rejected (owner update replaces OCR) |

**C. How a transfer between two of the user's accounts is booked.**

| | Approach | Trade-off | Decision |
|---|---|---|---|
| C1 | **Each bank row keeps its own entry; both sides post to a clearing ledger (19000 Transfers Between Accounts, 19300 Credit Card Payments in Transit); a `transfer_matches` row pairs them** | Order-independent (checking can arrive months before the card); clearing ≠ 0 is already a cleanup task; same as Mercury and base spec §10.1 | **Recommended, chosen** |
| C2 | Merge the two rows into one entry with two bank lines | Cleaner single entry, but needs entry merge/split on late arrival and undo | Rejected |

**D. How the app reaches an AI model.**

| | Approach | Trade-off | Decision |
|---|---|---|---|
| D1 | Only the owner's `claude -p` login | No key, no new bill; but one vendor, and useless when hosted | Superseded by D2 (owner, second update) |
| D2 | **One `AiProvider` interface; local subscription CLIs (Claude Code, Codex, Gemini CLI) and API-key providers (Anthropic, OpenAI, Gemini); the user picks a default and per-task overrides** | More adapters to keep current; each declares its capabilities so nothing is faked | **Chosen (owner)** |
| D3 | Agent SDK with subscription login inside a product for others | Not allowed for third-party products unless approved (§8) | Rejected; a hosted product uses API keys only |

**E. Rows dated in a closed period.**

| | Approach | Trade-off | Decision |
|---|---|---|---|
| E1 | Refuse the whole file | Safe, but a statement straddling the close date can't be imported at all | Rejected |
| E2 | **Post the open-period rows; hold closed-period rows in a "Held: closed period" list; the user dismisses them or turns one into a prior-period correction (dated in the open period, flagged for the accountant)** | Nothing bypasses the lock; nothing is silently dropped; matches base spec §13's correction model | **Recommended, chosen** |

## 6. Decisions

"Owner" marks the owner's decisions, "Controller" the controller's, "Planner" the planner's own (correct any of them).

| # | Decision | By |
|---|---|---|
| 1 | Mercury API connection, token flow and `SecretStore` are deferred to "Later"; onboarding shows "Connect Mercury (coming soon)" | Owner |
| 2 | The app has no LLM integration today; AI arrives only through `AiProvider`, every provider off until the user turns it on. Turning a provider on is the user's consent; each shows where files go ("Files are sent to Anthropic") | Owner / Controller |
| 2a | Providers: local subscription CLIs (Claude Code `claude`, Codex `codex`, Gemini CLI `gemini`) detected on PATH and shown as "Connected", "Installed — not signed in" or "Not installed", each with a one-line sign-in instruction; API-key providers (Anthropic `@anthropic-ai/sdk`, default model `claude-opus-5-5`, user-selectable; OpenAI; Gemini). Each declares capabilities: PDF input, image input, structured JSON, usage reporting. An input a provider can't take headlessly is marked unsupported, never faked | Owner |
| 2b | A default provider plus optional overrides for statement reading, receipt reading and category suggestions; usage (tokens, cost when known) recorded per run and summarized per provider in Settings | Owner |
| 2c | Fully working adapters this round: Claude Code CLI, Codex CLI, Anthropic API, OpenAI API. Gemini CLI is detected and listed only (headless file input not verified, §8); Gemini API is a stretch task | Owner (scope) / Planner (Gemini placement) |
| 2d | API keys live in a `SecretStore` (macOS Keychain via `security`; in-memory for tests); never in the database, logs, errors, audit rows or exports; shown masked (last 4). The same store will hold the Mercury token later | Owner |
| 3 | Subscription CLIs are for the owner's **personal local use**. A hosted product for other users must use API keys (bring your own key, or the product's own). Hosting carry-over | Owner |
| 4 | Local PDF parser first; "Read with AI" (the statement provider) when it fails tie-out, can't recognize the layout, or the PDF is image-only. Every path passes the same gate; provider output is never trusted on its own | Owner |
| 5 | Import starts with a chooser: Bank account statement / Credit card statement / Receipts. The kind sets the sign convention and the ledger | Owner |
| 6 | Receipts: the receipt provider extracts merchant, date, total, tax, line items; the app matches, attaches and suggests a category; unmatched receipts wait in a Receipts inbox. Files live in the data area, never in git | Owner |
| 7 | "Create a business" in the switcher; one-click synthetic Demo business; demos never show the owner's real books | Owner |
| 8 | Plan 3 ships before Plan 4; Plan 3a lands before Dec 28 | Owner |
| 9 | Fixtures are synthetic only, generated by code; no real statements ever committed | Controller |
| 10 | Locked periods and the `TAXES_FILED` floor are never bypassed by import | Controller |
| 11 | Staged-batch import (approach A1); a statement that doesn't tie out cannot post. No "accept difference" override | Planner |
| 12 | Clearing-ledger transfers (C1). Matching an upload to an **existing** entry (e.g. one of the 74 `cardPaymentToCardPayable` entries) proposes "move this entry's Credit Cards Payable line to Credit Card Payments in Transit"; it happens only when the user posts the reviewed batch, audited. A locked entry gets a prefilled prior-period correction instead | Planner |
| 13 | Closed-period rows are held, not refused (E2) | Planner |
| 14 | Uploaded rows post as `creation_source='transaction'` (bank-feed semantics, so cleanup detectors apply), linked to their batch; undo removes a batch's entries if all are still in an open period | Planner |
| 15 | Starter chart for new businesses (~60 ledgers from Mercury's template, same codes), each with a form-neutral **tax category** hint. Mercury-import companies keep today's seeding (earnings ledgers only) | Planner |
| 16 | Tax-line maps are keyed by **tax year and form**. Shipped: 2025 for all four forms, 2026 for Schedule C (published). A year without a published map uses the latest earlier year, labelled "based on the <year> form" | Planner |
| 17 | 1099 thresholds are data by tax year: $600 for 2025 payments, $2,000 for 2026 payments; card and payment-app payments are excluded | Planner (from IRS, §8) |
| 18 | CPA package masks EIN and TINs by default; an explicit per-download checkbox includes them in full | Planner |
| 19 | Uploads use `express.raw` on the upload routes (no multipart dependency); originals and receipts are stored by content hash under `BOOKS_FILES_DIR` (default `.data/files/`) | Planner |
| 20 | Local CLIs run without a shell, in an empty temp directory holding only a copy of the file, read-only, with a timeout; API-key variables are removed from their environment so they use the subscription login. `claude -p` runs without `--bare` (bare mode doesn't use subscription login) with `--tools Read`, no MCP, no slash commands, no session persistence and a turn cap. `codex exec` runs with `--sandbox read-only`, `--ephemeral`, `--skip-git-repo-check`, `--output-schema` and `--image` (images only: Codex's docs document no PDF input, so Codex is unsupported for PDF statements) | Planner (from docs, §8) |
| 21 | Output schemas are written once in zod and converted to JSON Schema in the strict style (every property required, nullable by type union, no extra properties), so one schema serves Claude, Codex and OpenAI strict mode | Planner |
| 22 | Cost is stored as integer micro-dollars (`costMicroUsd`, string in JSON), marked `provider` (reported by the tool) or `estimate` (tokens × a dated price table), else unknown. Subscription CLI costs are labelled "estimate — included in your subscription" | Planner |

## 7. Design

### 7.1 Businesses and the company model
- `companies` gains `is_demo boolean` and `onboarded_at timestamptz`. `kind` stays `working | mirror`.
- The app opens on the stored company, else the first non-demo working company, else `/welcome`. Nothing keys on the name
  "Working books". The mirror banner and read-only rules key on `kind='mirror'` only.
- The switcher lists businesses, marks the mirror "(Mercury mirror, read-only)" and demos "(Demo)", and ends with
  "Create a business…" and "Open the demo business".
- **Demo mode:** opening a demo turns it on (stored per browser). While on, the switcher lists demo businesses only, a banner
  reads "Demo business — sample data, not real books", and "Exit demo mode" is the only way back.

### 7.2 Starter chart
`createCompany(db, { …, chart: 'starter' | 'system' })`. `'starter'` (new businesses, demo) seeds the starter chart, including
the system ledgers: 80100 Opening Balance Retained Earnings, 80200 Retained Earnings, 80300 Current Year Earnings,
43600 Uncategorized Cash Inflow, 59900 Uncategorized Cash Outflow, 19000 Transfers Between Accounts, 19300 Credit Card Payments
in Transit. `'system'` (the Mercury importer and CLI) seeds only today's two earnings ledgers. Every ledger carries
`tax_category` (e.g. `advertising`, `meals`, `contractLabor`); Plan 4 maps categories to form lines per tax year.

### 7.3 Source accounts
Each account the user adds is a source account linked to its own ledger: checking/savings/cash under 10000 Cash (asset,
`report_cash_flow`), credit card under 21000 Credit Cards Payable (`financial_account_type='creditCard'`), loan under
24500/27050. Kind, institution name and last 4 digits (display only). Optional opening balance posts an opening entry against
80100. Every import batch belongs to exactly one source account.

### 7.4 Import pipeline
```
chooser (bank | card | receipts) → account → file(s)
  CSV ──► decode/sniff/map ─┐
  PDF ──► local extractor ──┼─► NormalizedRow[] + StatementBalances ─► stage batch
           └─(fails)─► "Read with AI" ─┘
stage: tie-out · dedupe · transfer match · closed-period hold · rule categories
review (UI): fix balances/rows, decide dupes, confirm matches, categorize groups
post: one transaction → bank_transactions + journal entries (+ clearing/match updates) + audit
undo: whole batch, while every entry is in an open period
```
**Sign convention:** `NormalizedRow.amountCents` is positive for money into the account's side (deposit; card payment or
credit), negative for money out (withdrawal; card charge). Card files usually print charges as positive; the card kind flips
them. **Balances** are in statement terms: a bank balance, or a card's amount owed.

### 7.5 The accuracy gate
- Bank: `beginning + Σ amountCents = ending`. Card: `beginningOwed − Σ amountCents = endingOwed`.
- Balances come from the file where found (summary section, first/last running balance), otherwise the user types them.
- Running balances, when present, locate the first row where the stated and computed balance diverge.
- A batch posts only with status `tiesOut`. The user resolves a difference by fixing balances, editing or adding a row, or
  excluding a row (each recorded). There is no override.
- Continuity (ledger balance at the statement end after posting = ending balance) is shown, not blocking: an earlier statement
  may simply not be imported yet.

### 7.6 Dedupe
- **Exact:** fingerprint `sha256(sourceAccountId | date | amountCents | normalized description)` plus an occurrence index, so
  two identical coffees on one day are two rows. Exact matches default to "Skip", shown and reversible.
- **Probable:** same account and amount, dates within 3 days, and description similarity ≥ 0.5 (token Jaccard), or within
  1 day at any similarity (CSV vs PDF of the same month word things differently). Probable rows need a decision.
- A file whose SHA-256 was already imported shows "You uploaded this file on <date>".
- Mercury-export rows of the same account are candidates too.

### 7.7 Transfers and the 74 card-payment tasks
- Candidates: another source account of the company, opposite sign, equal absolute amount, 0–5 business days apart; posted
  rows or rows staged in another open batch. Kind `cardPayment` if either side is a card, else `ownTransfer`.
- A confirmed match posts both sides to the clearing ledger and records `transfer_matches`; clearing nets to zero. An unmatched
  one-sided transfer may still be booked to clearing, and the existing `clearingBalanceNonZero` task flags it until the other
  side arrives.
- **Existing entries:** the owner's 74 open `cardPaymentToCardPayable` tasks are checking payments booked straight to the card
  liability. A card-statement payment row matching one of those entries is offered as "Match to existing payment":
  - open period: on post, the existing entry's card-liability line moves to 19300 (audited recategorize), the card row posts to
    19300, clearing nets to zero and the task auto-resolves;
  - closed period: the card row is held or posted to 19300 by its own date, and the review links a prefilled prior-period
    correction for the existing entry (the user posts it).
  - Never both posted against the liability (that would double the payment).
- Assumption to confirm: those payments went to a card whose purchases are not already a Mercury source account (owner
  decision 2). If the card is already a Mercury source, its payments already pair through Mercury data and uploads don't apply.

### 7.8 AI providers
```ts
interface AiProvider {
  readonly descriptor: ProviderDescriptor;  // id, kind 'cli'|'api', vendor, "Files are sent to <vendor>", capabilities, sign-in hint
  status(): Promise<ProviderStatus>;        // connected | installedNotSignedIn | notInstalled | keyMissing | keyInvalid | unsupported
  run<T>(req: AiRequest<T>): Promise<AiRunResult<T>>;  // value or a typed error code, plus usage when reported
}
```
- **Capabilities** per provider: PDF input, image input, structured JSON, usage reporting, cost reporting. `runAiTask` refuses
  an input the chosen provider can't take (`UNSUPPORTED_INPUT`, "Codex can't read PDFs; pick another provider for statements").
- **Local CLIs** (personal use, subscription login): Claude Code (`claude -p … --output-format json --json-schema`, file read
  through its Read tool; PDFs over 10 pages need poppler) and Codex (`codex exec --json --output-schema --sandbox read-only
  --image`, images only). Status from `claude auth status` / `codex login status`. Gemini CLI is detected and listed as
  "Detected — not supported yet" until its headless file input is verified.
- **API keys:** Anthropic (`@anthropic-ai/sdk`, default `claude-opus-5-5`, PDF as a base64 `document` block, images as `image`
  blocks, structured output through `output_config.format`, refusal handled) and OpenAI (`openai`, Responses API, PDF as
  `input_file`, images as `input_image`, `text.format` JSON Schema). Keys come from the `SecretStore`.
- **Choosing:** a default provider plus overrides for `statement`, `receipt` and `categorySuggestion`. Every run is recorded in
  `ai_runs` (provider, task, model, outcome, tokens, cost, duration; never content or keys) and summarized per provider.
- **Safety net:** provider output is validated with zod, then goes through the tie-out gate (statements) or the match rules
  and review (receipts); category suggestions are only suggestions.
- **Tests** use fake providers and recorded response fixtures; they never run a real CLI, call a real API or touch the real
  Keychain (the real implementations refuse to construct under Vitest without an injected runner or `fetch`).

### 7.9 Receipts
- Upload one or many PNG/JPEG/WebP/GIF/PDF files. Stored by content hash; duplicates are recognized.
- With a receipt provider on: extract `{merchant, date, totalCents, taxCents, currency, lineItems[], suggestedCategory}`;
  with none, the user types merchant, date and total.
- Match: money-out bank entries; amount exact or within 1% (max $1), or up to 25% above the total when the merchant matches
  (tips); posted 0–5 days after the receipt date; merchant similarity. Auto-attach only when the best score ≥ 0.75 and leads the
  next by ≥ 0.15; otherwise the Receipts inbox shows the candidates. Attaching never changes the books; a category is suggested,
  not applied.

### 7.10 Synthetic fixtures and accuracy
A seeded generator (`books-core/src/synth/`) produces fictional banks' CSVs and PDFs and receipt images: ≥ 4 statement layouts
including a card statement; multi-page; repeated headers; wrapped descriptions; parenthesized negatives; thousands separators;
BOMs and Windows-1252; junk preamble rows; MM/DD and DD/MM; an image-only PDF. Target: **100%** of canonical fixtures tie
out; **≥ 98%** of 200 seeded noisy PDF variants tie out with the local parser; **0** wrong rows ever posted (every miss is
stopped by the gate); image-only detected 100%. The same generator seeds the Demo business.

### 7.11 Tax-ready books (Plan 4)
- Line catalog per form and tax year (§8 citations); ledger → line mapping, suggested from `tax_category`, editable, audited.
- Tax summary per tax year and classification: totals per line, drill-down, CSV; meals at 50% show full and deductible
  amounts with the cited rule.
- Year-end checklist: all reviewed, no uncategorized balance, clearing at zero, 1099 contractors complete, business details
  complete, books closed through Dec 31 (plus "every P&L ledger with activity is mapped").
- 1099: payees marked contractor, TIN masked like the EIN, totals per tax year against that year's threshold, card payments
  excluded, a "file by Jan 31" list.
- CPA package (zip): P&L, balance sheet, trial balance, tax summary, GL CSV, 1099 list, business details, prior-period
  corrections, optional receipts, README.
- Estimated tax card: IRS due dates for the year, by classification; no calculation.

## 8. Facts verified on the web (2026-11-22)

| Fact | Source |
|---|---|
| Read Only Mercury tokens need no IP allowlist; Read and Write tokens need one; tokens unused for 45 days are deleted | docs.mercury.com/docs/getting-started, docs.mercury.com/docs/api-token-security-policies |
| Banking API: `GET /api/v1/accounts`, `/credit`, `/transactions` (`postedStart`/`postedEnd`, cursor paging); `/account/{id}/statements` has `endingBalance`, no starting balance; credit statements are separate. The credit-card `amount` sign and the card-to-`/credit` link are **not documented** | docs.mercury.com/reference/getaccounts.md, /reference/listcredit.md, /reference/listtransactions, /reference/getaccountstatements.md |
| Books MCP requires "an active Books subscription"; the Books API reference names only user permissions | docs.mercury.com/reference/books-mcp-setup.md, /reference/books.md |
| `claude -p --output-format json --json-schema` returns `structured_output`; `--tools`, `--strict-mcp-config`, `--no-session-persistence`, `--max-turns`, `--permission-prompts none`; `--bare` does not use subscription login; `claude auth status` gives JSON with `authMethod` | code.claude.com/docs/en/headless, code.claude.com/docs/en/cli-reference.md |
| "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products" | code.claude.com/docs/en/agent-sdk/overview.md |
| `codex exec`: `--json` (JSONL; `turn.completed` carries `usage` with input/cached/output/reasoning tokens), `--output-schema <file>`, `--sandbox read-only|workspace-write|danger-full-access` (exec defaults to read-only), `--image/-i` (images; no PDF input documented), `--ephemeral`, `--skip-git-repo-check`, `-C/--cd`, `-m/--model`; reuses saved CLI auth, `CODEX_API_KEY` switches to key auth; `codex login status` exits 0 when logged in | learn.chatgpt.com/docs/non-interactive-mode, learn.chatgpt.com/docs/developer-commands?surface=cli (redirected from developers.openai.com/codex/…) |
| Gemini CLI: headless via `-p` or a non-TTY run, `--output-format json` (`response`, `stats`, `error`); no documented headless file (PDF/image) input and no auth-status command. geminicli.com also notes Gemini CLI was replaced by Antigravity CLI on June 18, 2026 | google-gemini.github.io/gemini-cli/docs/cli/headless.html, geminicli.com/docs/cli/headless/ |
| OpenAI Responses API: PDF as `input_file` (`file_data` base64 data URL or `file_id`), under 50 MB per request; images as `input_image` with a data URL (PNG, JPEG, WebP, non-animated GIF); structured output via `text.format` `json_schema` with `strict: true` or `responses.parse` + `zodTextFormat`; check `status` and `refusal` parts | developers.openai.com/api/docs/guides/pdf-files, …/images-vision, …/structured-outputs |
| Gemini API docs now show PDFs through the Interactions API (`document` block, ≤ 50 MB, ≤ 1,000 pages); the `generateContent` structured-output path was not confirmed | aistudio.google.com/docs/document-processing (redirected from ai.google.dev) |
| Anthropic API (not web-fetched): `@anthropic-ai/sdk`, `claude-opus-5-5` ($4 / $20 per MTok input/output), PDF `document` blocks (base64, ≤ 32 MB request), `image` blocks, `messages.parse` + `output_config.format` (`zodOutputFormat`), `stop_reason: "refusal"` | Model named by the controller; Anthropic SDK reference bundled with Claude Code 2.1.330 (cached 2026-11-03). Re-check against the live SDK docs when implementing |
| Claude Code's Read tool reads PNG/JPEG/GIF/WebP and PDFs; PDFs over 10 pages need `pdftoppm` (poppler) | code.claude.com/docs/en/tools-reference.md |
| Schedule C (2026, final, created 5/15/26): line 16 is now 16a Mortgage, 16b Vehicle loan, 16c Other; 2025 instructions: 16a Mortgage, 16b Other; 24b deductible meals generally 50% | irs.gov/pub/irs-pdf/f1040sc.pdf, irs.gov/instructions/i1040sc (2025) |
| 1065, 1120-S and 1120 current forms are tax year 2025 (line numbers in Plan 4) | irs.gov/pub/irs-pdf/f1065.pdf, f1120s.pdf, f1120.pdf |
| 1099-NEC: $600 for payments before 2026, $2,000 after Dec 31, 2025 (inflation-adjusted from 2027); card / payment-network payments go on 1099-K, not 1099-NEC/MISC; file and furnish by Jan 31 | irs.gov/instructions/i1099mec (Rev. 12/2026), irs.gov FAQ "Form 1099-NEC & independent contractors" |
| 2026 Form 1040-ES due dates: Apr 15, 2026; Jun 15, 2026; Sep 15, 2026; Jan 15, 2027. Corporations: 15th of the 4th, 6th, 9th and 12th months | irs.gov/pub/irs-pdf/f1040es.pdf, irs.gov/instructions/i1120 (2025) |
| Business meals: generally 50% deductible | irs.gov/publications/p463 (2025) |

## 9. Later (deferred, with hosting carry-overs)
- **Mercury API connection:** guided Read Only token creation (no allowlist), test connection, account mapping, sync of
  accounts and transactions from the banking API (not `/books/*`, which needs a Books subscription that ends Dec 31), through
  the same staged batches and gate; the token stored in the `SecretStore`. Plan a sandbox probe for the credit-card sign
  before relying on it.
- **Subscription sign-in through a web UI (OAuth)** instead of the CLIs' own login.
- **Gemini CLI adapter** (once headless PDF/image input is verified; Google's docs say Gemini CLI was replaced by
  Antigravity CLI on 2026-06-18, so the successor CLI should be evaluated instead) and the Gemini API adapter if the Plan 3
  stretch task doesn't land; OpenRouter and other API providers.
- **Hosting carry-overs:** subscription CLIs are local-only, so a hosted product uses API-key providers only (each user's own
  key or the product's); Clerk user → owner id (today a constant `local-owner` names Keychain entries); per-user secret
  storage (a KMS-backed `SecretStore`); per-user file storage; per-user "today" and time zone (Plan 2 carry-over); services
  typed against a generic Drizzle Postgres database (Neon).
- OFX/QFX import; automatic AI categorization; vendor memory; XLSX export, a Tags column and receipt links from Mercury
  (Plan 2 carry-overs).

## 10. Open owner decisions
1. **November side-by-side:** with the API deferred, should Nov 22–Dec 31 Mercury activity enter the working books by uploading
   Mercury's CSV/PDF statements (Plan 3 supports it), or wait for the API? Base spec §14's Dec 10 target depends on this.
2. **The 74 card-payment tasks:** which card(s) were paid, and is each already one of the 18 Mercury source accounts? This
   decides whether uploading card statements resolves them (§7.7).
3. **Full tax IDs in the CPA package:** keep masked-by-default with a per-download opt-in, or always mask?
4. **Tax classification** of the owner's business (Settings → Business details), needed to pick the tax-line map.
5. **Real company name:** rename "Working books" to the business's name before demos? (Cosmetic; the app no longer depends on
   the name.)
