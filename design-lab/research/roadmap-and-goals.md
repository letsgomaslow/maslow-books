# Maslow Books: product goals, roadmap and decisions

**As of 2026-11-23, 00:13 EST.** Branch `feature/plan-3-onboarding-import`, HEAD `6de7beb`.

**What this is for:** a full UX prototype has to show the features that are planned but not built yet, as well as the ones that exist today. This file gathers the product's intent, status, planned user flows and rules, decisions, open questions and vocabulary in one place, with a source for each point.

**Privacy:** no real balances, amounts, vendor names or personal names appear here. Every merchant or company name below is a **fictional** fixture or demo name taken from the plans (Bluebird Office Supply, Corner Bistro, Northwind Cloud, Riverbend Studio, Ada Contracting, Summit Rewards Card, Ledgerline Bank, Fernhill Labs and so on). Counts such as "74 card-payment tasks" are labels for real workload and can be used as-is.

**Sources read:**
- **Specs:** `docs/superpowers/specs/2026-11-21-maslow-books-local-design.md` ("base spec"); `docs/superpowers/specs/2026-11-22-onboarding-import-and-tax-ready-design.md` ("addendum").
- **Plans and outcomes:** `docs/superpowers/plans/` (Plans 1, 2, 3a, 3, 4, and the outcomes of Plans 1 and 2).
- **Mercury dossier:** `docs/mercury-books/{README,04,05,06}.md`.
- **SDD ledger:** `CodeVault/.superpowers/sdd/2026-11-22-plan-3-onboarding-and-import/progress.md`.
  - There is no `.sdd/` inside `maslow-books/`. The ledger sits at the CodeVault root.
- **Other:**
  - the auto-memory status note for the project;
  - `git log` (read-only);
  - the owner's own messages in past session transcripts (grepped, not read in full);
  - `design-lab/README.md`.
- **Unavailable:** claude-mem search returned errors ("chroma-mcp connection in backoff"), so this file doesn't draw on it.

---

## 1. Vision and users

### 1.1 The one-line pitch
A bookkeeping app that runs on the owner's Mac. It replaces Mercury Books (free until **Dec 31, 2026**, then a monthly fee) and matches or beats its UI/UX and accounting quality. Later it becomes a product for other small businesses: "AI-first" books that end in a tax-ready year.
Sources: base spec §1; addendum §1; owner messages of 2026-11-21 and 2026-11-22.

### 1.2 The long-term arc, in the owner's words (paraphrased)
1. **Now: my own books, locally.**
2. **Next: demo it** to fellow small-business owners and to the CPA.
3. **Later:**
   - **hosted** for other businesses (Clerk sign-in, Neon Postgres, CSV uploads per user, Mercury API connections);
   - and/or a **bookkeeping module inside Maslow-HQ**.
4. **Eventually: tax preparation**, possibly with filing.

The owner sees tax filing as "a pain point none of my fellow entrepreneurs … are excited to do".

### 1.3 Users and personas
| Persona | Situation | What they need |
|---|---|---|
| **The owner (today's only user)** | An S-corp that files Form 1120-S. Banks with Mercury. Has 4+ years of history exported from Mercury Books. 2024 and 2025 returns are filed. Not an accountant: "I am not an account or CPA". | Daily Mercury sync, cleanup of Mercury's mistakes, month close, and a tax-ready year for the CPA. |
| **New small-business owner (demo audience, future customer)** | Starts blank. May never have heard of Mercury. **Most will upload files**: CSV or PDF statements from a main bank, plus credit cards and other accounts. | Blank-slate onboarding, import from any bank, receipts, help categorizing, a Demo business to explore. |
| **The CPA / tax professional** | Receives the year's books. | Tax summary by form line, 1099 list, a CPA package (zip) with tax IDs masked, a prior-period corrections report. |
| **Future hosted user** | Multi-tenant. Can't use local subscription CLIs. | API-key AI providers only; per-user secrets and files. |

### 1.4 Goals
From base spec §2 and addendum §2.
1. **A correct engine.** Double-entry. Reports match Mercury's to the cent on the same entries. Money is always integer cents.
2. **Real data from day one.** History comes from the Mercury Books export; ongoing activity comes from the Mercury banking API and from files.
3. **A Mercury-level workflow:** review and categorize, rules, invoices matched to deposits, reconciliation, month close, reports, a dashboard.
4. **Better than Mercury:**
   - unmatched transfers and clearing balances ≠ 0 become tasks;
   - balance-sheet auto-categorizations are flagged;
   - an audit log;
   - undoable imports;
   - explainable categorization (method, confidence, evidence).
5. **Easy to run, data stays local:** one command starts it, and the data stays on the machine.
6. **Blank-slate onboarding.** Mercury is offered, never assumed.
7. **Any bank, by file, behind an accuracy gate:** nothing posts unless beginning balance + Σ transactions = ending balance.
8. **AI the user pays for their own way:** pluggable subscription CLIs or API keys.
9. **Multiple businesses and a safe demo.**
10. **Tax-ready books** (Plan 4).

### 1.5 Anti-goals (product principles the prototype must respect)
From base spec §4 and addendum §3.
- A report that doesn't tie out, or an unbalanced entry that gets saved.
- **Automation changing the books silently.** Every automated change goes through a review step and has a recorded "why".
- Any write to Mercury. The app is read-only toward Mercury.
- Tokens or keys in the database, logs, errors, audit rows or exports.
- Any import, rule or match that changes a closed period, or a period below "Taxes filed through".
- A demo that shows, or can switch to, real books without an explicit exit.
- Tax mappings presented as advice.
- A real statement, receipt or tax ID committed to git.

---

## 2. Status at a glance

| Plan | Scope | Status | Evidence |
|---|---|---|---|
| **Plan 1** | Ledger engine, Mercury export import, parity proof | **Built, merged to `main`** | `plans/2026-11-21-plan-1-outcome.md`: 0 mismatches over 25,390 report cells |
| **Plan 2** | Local app and screens | **Built, merged** | `plans/2026-11-21-plan-2-outcome.md` |
| Plan 2 follow-ups | "Taxes filed through" floor; Business details profile | **Built, merged** | commits `6b2a792`, `c7f0130`, `c6024af`, `4b032b0`, `ec78ddf`, `b2218fc`, `9f8b1cf`, `2f2800b`, `3abed9e` |
| **Plan 3a** | Making the Dec 28 Mercury refresh safe (mirror clears fields Mercury nulls; report of Mercury's 2026 recategorizations; rehearsal and runbook) | **Built, merged** (before `a8b26a7`) | commits `7020ce7`, `1d2a674`, `36717e8`, `bfbde50`, `65c0c75` |
| **Plan 3** | Onboarding, Mercury daily sync, CSV/PDF/receipt import, AI providers, demo | **In progress** on this branch | SDD ledger; see §4 |
| **Plan 4** | Tax-ready books (Form 1120-S first) | **Planned, not started** | `plans/2026-11-22-plan-4-tax-ready-books.md` |
| Later | Hosting, AI agent and MCP server, e-filing, etc. | **Ideas or deferred** | §5 |

> The memory note still says Phase C2 is "in progress". That is stale. The ledger shows Tasks 11–13 complete after two review-fix rounds, the controller's dry run on a copy passed, and the last line reads "Phase D (Tasks 14–16): BASE 6de7beb — dispatching." No Phase D commit exists yet.

---

## 3. What's built (Plans 1, 2, 3a and the follow-ups)

### 3.1 Engine (Plan 1)
- **Storage and invariants:**
  - PGlite: Postgres compiled to WASM, data in `.data/books.db`. Drizzle ORM.
  - Database triggers enforce that every entry balances and that nothing changes on or before the close date.
  - Every table carries `company_id`.
- **Two Mercury companies, made from the export:**
  - **"Mercury mirror"**: read-only, used to prove parity.
  - **"Working books"**: the owner's real books, closed through Dec 31, 2025.
- **Cleanup tasks, detected automatically** (112 open as of Nov 21):
  - `cardPaymentToCardPayable`: 74;
  - `automatedEquityCategorization`: 21;
  - `uncategorizedBalance`: 12;
  - `clearingBalanceNonZero`: 4;
  - `debtWithoutOrigination`: 1.
- **Prior-period corrections:** a locked entry is fixed with a correcting entry in an open period. It is flagged, references the original, and carries a note. Base spec §13.

### 3.2 Screens (Plan 2), served at `http://127.0.0.1:5180`
- **Home:**
  - Cash: net flow, runway/coverage, monthly build, weekly trend, cash by account.
  - Expenses and Revenue.
  - A **Needs attention** card.
- **Transactions:**
  - All / Bank / Credit card tabs, with filters for review status and method (Auto / Rule / Manual / Matched / Uncategorized).
  - A grid with staged edits ("N pending · Discard changes").
  - Inline category picker, splits, bulk review, keyboard shortcuts.
  - A modal **entry side panel** with Prev/Next (`j`/`k`) and Transaction and Journal Entry tabs.
- **Cleanup tasks:** with a **CorrectionDialog** (`/cleanup-tasks?correct=<id>`).
- **Journal entries:** saves only when balanced; the correcting entry's date is editable.
- **Invoices:** read-only; status tabs, with drafts, voids and cancellations shown only under All.
- **Chart of accounts:** add, edit, archive; system ledgers are protected.
- **Reports:**
  - Balance sheet, P&L, Cash flow (Mercury's direct "by category" view), each with drill-down and CSV export.
  - General ledger and Trial balance.
- **Settings:**
  - month close with a checklist that blocks while open-period tasks exist;
  - reopen;
  - **"Taxes filed through"**: a floor that reopening can't cross;
  - **Business details**: legal name, trade name (DBA), legal structure, tax classification, EIN (masked), formation state, date formed, registered states, 6-digit NAICS code, address;
  - **Rename business**.

### 3.3 Business-profile vocabulary
From `packages/books-core/src/profile/fields.ts`.
- **Legal structures:** `sole_proprietorship`, `llc_single_member`, `llc_multi_member`, `corporation`, `partnership`, `other`.
- **Tax classifications**, i.e. which return the business files: `schedule_c`, `partnership_1065`, `s_corp_1120s`, `c_corp_1120`, `unknown` ("Not sure yet").

---

## 4. In progress: Plan 3 (onboarding, Mercury sync, import, AI, demo)

Plan: `docs/superpowers/plans/2026-11-22-plan-3-onboarding-and-import.md`. Design: addendum §7.

**Goal:**
- The owner's working books sync from Mercury every day, in shadow comparison with Mercury Books until Dec 31.
- A brand-new user starts blank, then creates a business, adds accounts, and either connects Mercury or uploads CSV/PDF statements and receipts.
- That user ends up with correct, deduplicated, transfer-matched, rule-categorized books.
- Nothing from a file posts until it ties out.

### 4.1 Phases and status

| Phase | Tasks | What it delivers | Status |
|---|---|---|---|
| A | 1–3 | Starter chart (~60 ledgers with tax categories); create a business; any number of businesses; demo-mode plumbing; source accounts; Accounts screen | ✅ Done, reviewed (`30cdb58`, `f0ab66f`, `811387c`, `4401238`) |
| B | 4–7 | Staged import batches, accuracy gate, closed-period hold, post and undo; dedupe; transfers and card payments; categorization rules (core) | ✅ Done after 2 fix rounds (`bc8c681` … `9f0bc22`) |
| C1 | 8–10 | Keychain `SecretStore` and the Mercury token in Settings; Mercury API client; test connection; **Fill from Mercury**; account mapping; card-sign detection | ✅ Done, reviewed (`fafb335`, `3e0d657`, `3c89955`, fixes `a4f80f0`, `4de6963`). Keychain self-test passed with the owner's consent |
| C2 | 11–13 | Sync engine; daily scheduler, **Sync now** and status; **Mercury comparison** (shadow) | ✅ Done after 2 fix rounds (`36985e3` … `6de7beb`). Dry run on a copy passed: zero double-booked, second run posts 0. **Scheduler off by default** (`BOOKS_MERCURY_SCHEDULER=on`) until the owner approves |
| D | 14–16 | Synthetic statement, receipt and image generators; CSV import with auto-detect and saved profiles; local PDF extractor | ⏳ Being dispatched |
| E | 17–21 | AI provider framework; Claude Code and Codex CLI adapters; Anthropic and OpenAI API adapters; Settings → AI providers; "Read with AI" and AI category suggestions | ⏳ Not started |
| F | 22–25 | Import routes; **Import UI** (chooser, mapping, review, history); **Receipts** (inbox); **Rules screen** and "Create a rule" | ⏳ Not started |
| G | 26–28 (+29) | **Onboarding wizard**; **one-click Demo business**; end-to-end tests and README; Task 29 (stretch) is the Gemini API provider | ⏳ Not started |

**UI from Plan 3 that already exists in code:**
- Accounts screen and AccountForm;
- `CreateBusinessDialog`, the company switcher and demo banner plumbing;
- placeholder `/welcome` and `/onboarding/*` routes (`screens/onboarding/placeholders.tsx`);
- Settings → Mercury connection (token steps, Fill from Mercury, account mapping, sync status);
- `MercuryComparisonScreen`;
- `MakeRuleDialog`.

Everything else in Plan 3's UI is unbuilt and needs prototyping.

### 4.2 Businesses, switcher and demo mode (Task 2, built)
- **Opening rule:** the app opens on the stored company, else the first non-demo working company, else `/welcome`. Nothing keys on the name "Working books" any more.
- **Switcher:**
  - Lists businesses, then the mirror as "<name> (Mercury mirror, read-only)", then demos as "<name> (Demo)".
  - Ends with the actions **"Create a business…"** and **"Open the demo business"**.
  - With one business and no mirror or demo, it shows the name as text plus a "Businesses" menu button.
- **CreateBusinessDialog:** name, plus a books start date (default Jan 1 of the current year). On save it switches to the new business and goes to `/onboarding`.
- **Demo mode:**
  - Stored per browser. While it's on, the switcher lists demo businesses only.
  - The banner reads **"Demo business — sample data, not real books"** with an **"Exit demo mode"** button, the only way back.
- **Rename business:** Settings → Business details. Prefilled with the legal name; audited. The mirror can't be renamed. This is owner decision O3: rename "Working books" to the business's real name.

### 4.3 Onboarding wizard (Task 26, unbuilt; prototype this)
- **`/welcome`** (no businesses yet):
  - `h1` "Welcome to Maslow Books".
  - Two actions: **Set up your business** (primary) and **Explore the demo business**.
- **`/onboarding/:step`:**
  - Shows "Step n of 4" and a progress list. It renders without the left nav.
  - Every step has a Back button (except step 1); Enter submits; errors appear inline; focus moves to the step heading.

**The steps:**
1. **Business.**
   - Fields: name; books start date (help text "The first day you want these books to cover"); tax classification ("Not sure yet" allowed).
   - Creates the company and saves `legalName` and `taxClassification`.
2. **Details.**
   - The business-profile form, with "Skip for now".
   - **Fill from Mercury** once a token is saved. This was deferred from C1, so Task 26 must call the existing flow.
3. **Accounts.**
   - "Which accounts does the business use?"
   - Kind cards: Checking, Savings, Credit card, Loan, Cash. Each opens AccountForm: name, institution, last 4, optional opening balance (date and amount).
   - Continue needs at least one account, or "Skip — I'll add them later".
4. **Data.** "Bring in your transactions", with four cards:
   - **Upload bank statements**;
   - **Upload card statements**;
   - **Add receipts**. These three open the import and receipt flows with the account preselected and a "Back to setup" link.
   - **Connect Mercury**: "If you bank with Mercury, connect it to bring transactions in every day". It runs the token steps, then account mapping, then a first sync. Offered, never assumed.
   - **"Finish setup"** is always enabled.
5. **Done.** Marks onboarding complete (`onboarded_at`) and goes Home.

**Resuming and follow-up:**
- **Resume rule:** no business → step 1; no accounts → step 3; otherwise step 4. A step in the URL wins.
- **GettingStartedCard on Home** stays until it's dismissed (per company). It's a checklist with text states:
  - Business details
  - Accounts added
  - First statement imported
  - Transactions reviewed
  - Rules created
- **AI providers** are offered only after step 1. AI settings are refused with `NO_BUSINESS` until a business exists, because every settings change must be audited.

### 4.4 Source accounts (Task 3, built)
- **Kinds:** `checking | savings | creditCard | loan | cash | other`. Each class has its own ledger:
  - bank-class accounts go under 10000 Cash, codes 1101…;
  - cards go under 21000 Credit Cards Payable, codes 2101…;
  - loans go under 27050 Long Term Debt, codes 2701….
- **Opening balance:** optional, in statement terms (bank balance, or amount owed). It posts against 80100 Opening Balance Retained Earnings and is refused inside a closed period.
- **Accounts screen columns:** Name, Type, Institution, Account (`••1234`), Balance, Last import. Each row has an **Import history** with Undo.

### 4.5 Import flow (Tasks 4–7, 15–16, 21–23; core built, UI unbuilt)

**Pipeline:**
```
chooser (bank | card | receipts) → account → file(s)
  CSV → decode/sniff/map ─┐
  PDF → local extractor ──┼─► rows + statement balances → staged batch
         └ fails → "Read with AI" ┘
staged batch analyses: tie-out · dedupe · transfer match · closed-period hold · rules
review (user) → Post (one transaction, audited) → Undo (whole batch, while every entry is in an open period)
```

**`/import` chooser:** "What are you bringing in?", with three large choices:
- "Bank account statement — checking, savings or cash (CSV or PDF)"
- "Credit card statement (CSV or PDF)"
- "Receipts (photos or PDFs)"

Then an account picker filtered to that class, with "Add an account" inline. Then a file drop zone that is a real labelled `<input type=file>`, accepts `.csv,.pdf`, and treats several files as one batch each. The chooser sets the sign convention: a card file can't go onto a checking account (`ACCOUNT_KIND_MISMATCH`).

**MappingStep** (when a CSV needs mapping, or on "Change columns"):
- The first 8 rows, with a select above each column: Date, Description, Amount, Money out, Money in, Balance, Reference, Ignore.
- A date-format select with an example. When ambiguous it asks "Is 03/04/2026 March 4 or April 3?".
- A sign radio: "Money out is negative / Money out is positive".
- "Remember for this account" (on by default).

**ReviewScreen `/import/:batchId`**, top to bottom:
1. **Tie-out panel:**
   - "Beginning 1,000.00 + transactions 209.75 = 1,209.75 · Statement ending 1,209.75 · ✓ Ties out", or "✗ Off by 5.00 — first difference at row 12 (02/14/2026)". Balances are editable.
   - Card statements use "owed" wording.
   - A continuity line ("Connects to your last statement" / "Your books show 950.00 on Jan 31; this statement starts at 1,000.00"). It is shown but never blocks.
2. **Can't read it** (a scanned or unrecognized file):
   - the reason, plus **"Read with <provider>"**;
   - or "Turn on an AI provider in Settings → AI providers to read this file."
3. **Needs your decision:**
   - probable duplicates, shown side by side (**Post anyway / Skip**);
   - unconfirmed transfer proposals (**Confirm / Not a transfer**);
   - existing-entry repoints spelled out: "Also move <date> <description> from Credit Cards Payable to Credit Card Payments in Transit".
4. **Categorize:**
   - `GroupsPanel` lists payee groups with count and total, a ledger picker, and a "Save as a rule" checkbox.
   - **"Suggest categories"** appears when an AI provider is on. Suggestions prefill the pickers, marked "Suggested by <provider>".
5. **Rows grid:**
   - Statuses: "New", "Duplicate — skipped", "Possible duplicate", "Transfer ↔ Summit card", "Held: closed period".
   - Row actions: Edit, Exclude, Post/Skip.
6. **Held: closed period:** **Dismiss** or **"Post as correction"** (ledger, note, date).
7. **Footer:** counts, **Post N transactions** (disabled with the blocker text), **Discard**.

**After posting:**
- A summary such as "Posted 42 · skipped 3 duplicates · 2 transfers matched · 1 earlier payment moved to Credit Card Payments in Transit".
- A link to Transactions filtered by batch, plus "Post correcting entries (2)" when any are needed.

**Rules behind the screen:**
- **Accuracy gate:**
  - Bank: `beginning + Σ = ending`. Card: `beginningOwed − Σ = endingOwed`.
  - It posts only when the status is `tiesOut`. **There is no override.** The user fixes balances, edits, adds or excludes rows, and every change is recorded.
  - The blockers are `PARSE_FAILED`, `NEEDS_BALANCES`, `NOT_TIED_OUT` and `UNDECIDED_ROWS`.
- **Dedupe:**
  - An exact fingerprint (account, date, amount, normalized description) plus an occurrence index, so two identical same-day coffees stay two rows.
  - **Probable** duplicates (same amount, within ±3 days at ≥ 0.5 similarity, or within ±1 day at any similarity) need a decision.
  - Re-uploading a file shows "You uploaded this file on <date>".
  - A Mercury banking id beats fingerprints.
- **Transfers:**
  - Opposite sign, equal amount, 0–5 business days apart, between two of the company's accounts.
  - Card payments book to **19300 Credit Card Payments in Transit**; own transfers to **19000 Transfers Between Accounts**. A `transfer_matches` row pairs the legs, so clearing nets to zero.
  - The legs can arrive months apart and in either order.
  - Matching an existing entry booked straight to Credit Cards Payable (the **74 task shape**):
    - open period: the existing entry is repointed to 19300 on post (audited);
    - locked period: a prefilled prior-period correction is offered instead.
- **Closed period:** rows dated on or before the close date (or "Taxes filed through") are **held**. They count in the tie-out but never post. Each can be dismissed or turned into a prior-period correction.
- **Undo:** reverses the whole batch, including repoints. It is refused with `UNDO_LOCKED` once the period is closed.
- **PDF:**
  - Local text extraction (pdf.js plus layout heuristics) comes first.
  - "Read with AI" is offered when the file is a scan, the layout is unrecognized, or the tie-out fails.
  - AI output passes the **same gate**.
  - Targets: 100% of canonical fixtures tie out; ≥ 98% of noisy PDFs; 0 wrong rows ever posted.
- **Not supported:** OFX/QFX is deferred.

### 4.6 Rules (Task 7 core built; Task 25 UI unbuilt)
- **Match conditions:**
  - description contains (any of several terms, case-insensitive, normalized);
  - direction in/out;
  - account;
  - amount range.
- **Action:** a single "then category".
- **Priority:** ordered, with Move up / Move down.
- **Where rules apply:** on import, and to existing transactions on request (unreviewed, open-period, uncategorized ones only).
- **Rules screen `/rules`:**
  - Columns: Name, "If description contains …", Direction, Account, Amount range, "Then category", Hits, Last applied, Enabled switch, plus **New rule**.
  - **RuleForm** (side panel) shows a live preview: "Matches 14 unreviewed, uncategorized transactions". Buttons: **Save** and **"Save and apply to those 14"**.
- **From the Transactions grid:**
  - After a manual categorization, a toast offers "Create a rule for 'BLUEBIRD OFFICE SUPPLY' → Office Supplies".
  - The entry panel's **Why** tab shows "Rule: <name> (matched 'BLUEBIRD')".

### 4.7 Mercury connection and daily sync ("the maslow connection")
Tasks 8–13; built, but not yet run on the real books.
- **Settings → Mercury connection** (working companies only):
  - **TokenSteps:**
    1. "In Mercury, open Settings → API Tokens."
    2. "Create an API Token."
    3. Pick **Read Only** (no IP allowlist; "Maslow Books never moves money or changes anything in Mercury").
    4. Copy the token (it starts with `secret-token:`).
    5. Paste it here.
  - A note: "Mercury deletes a token that goes unused for 45 days. The daily sync keeps it in use."
  - **TokenDialog:** a password field that is never prefilled. Afterwards it shows `••••a1b2`.
  - "Import token from .env.local" is a one-time button.
  - Status: "Connected to <org> · token ••••a1b2" / "Not connected".
  - The token is stored in the **macOS Keychain** (`SecretStore`), never in the database.
- **Fill from Mercury:**
  - A dialog table: Field / Current / From Mercury, with a checkbox per row. The EIN is masked.
  - "Also rename this business to '<legal name>'".
  - Fields Mercury doesn't provide are listed under "Fill these yourself": legal structure, tax classification, formation state and date, NAICS code, registered states.
- **Account mapping:**
  - Columns: Mercury account, last 4, a "Maps to" select (existing account / Create new / Don't sync).
  - The status shows the card-sign result, e.g. "Amounts confirmed against 12 transactions already in your books".
  - Mapping is automatic when the transactions overlap; otherwise it is shown as "Suggested".
- **Card sign:**
  - Confirmed by overlap with known transactions and/or a closed credit statement's tie-out.
  - Without proof: **"Card sync paused: we couldn't confirm how Mercury signs this card's amounts. Nothing was posted for <name>."**, with **Check again**.
  - A checking account with an assumed sign stages its batches for review until its first statement check passes (ruling C2-4).
- **Sync behaviour:**
  - **Schedule:** at app start, then an hourly check that runs any company not synced in 24 h, plus **Sync now**.
  - **Pending and cancelled rows:** pending rows wait; cancelled rows never post.
  - **Changes after posting:** a change to an already-posted transaction raises the task `mercuryChangedAfterPost` with **"Apply Mercury's change"**, which posts a reversing entry in the first open month. Nothing is edited silently.
  - **Statement mismatches:** raise `mercuryStatementMismatch`.
  - **Where it runs:** never for the mirror or demo businesses.
- **Status displays:**
  - **SyncStatus** (Settings): "Last synced today at 9:02 AM · 3 new transactions", per-account statuses (Synced / Needs mapping / Paused: card sign / Error), and **Sync now** ("Syncing…").
  - **SyncIndicator** (header): "Synced 2 h ago" / "Sync paused — see Settings".
  - **Home → Needs attention** gets "Mercury sync" lines.
- **Mercury comparison screen** (Transactions → "Mercury comparison", shown while a connection or comparison data exists):
  - Headline: "We agree with Mercury Books on 84% of 212 transactions".
  - A by-method table (Mercury's method × our source: rule / user / transfer / uncategorized / ai).
  - A filterable list with per-row actions **Use Mercury's**, **Keep ours**, **Make a rule**, and a **Pull again** button.
  - After Dec 31: "Mercury Books ended on Dec 31, 2026; this comparison is final."
  - Purpose: "the comparison becomes product tuning".

### 4.8 AI providers (Tasks 17–21; unbuilt; prototype Settings → AI providers)
Owner direction:
> "something similar to what other agent harness do … Claude Code or Codex … along with API keys … so the user can decide which one to use based on their token economics. … a separate section in Setting".

- **Intro copy:** "Maslow Books can use an AI model to read PDF statements and receipts. Pick one you already pay for. Nothing is sent until you turn a provider on."
- **Two groups:**
  - **"On this Mac (your subscription)":**
    - Claude Code ("your Claude subscription");
    - Codex ("your ChatGPT plan"; reads images only, not PDFs);
    - Gemini CLI ("Detected — not supported yet").
    - Group note: "For your personal use on this Mac."
  - **"API keys":**
    - Anthropic (default model `claude-opus-5-5`, user-selectable);
    - OpenAI;
    - Gemini (a stretch).
- **ProviderRow:**
  - **Status text:** "Connected", "Installed — not signed in", "Not installed", "Key needed", "Key rejected", "Detected — not supported yet".
  - **Info shown:** version; the sign-in hint (e.g. "Run `claude` once in Terminal and sign in"); capabilities ("Reads PDFs · Reads images · Reports usage"); the data note **"Files are sent to Anthropic"**.
  - **Controls:**
    - an **on/off switch**, enabled only when connected; turning it on is the user's consent;
    - **Check again**;
    - Add / Replace / Remove key (KeyDialog: a password field; shows `••••3456` afterwards);
    - a model select.
- **TaskChoices:**
  - A default provider, plus overrides for "Reading statements", "Reading receipts" and "Suggesting categories".
  - A provider without the needed capability is listed but disabled with the reason ("can't read PDFs").
- **UsageSummary** (last 30 days, per provider):
  - runs, failures, tokens in/out;
  - cost "$0.42", "$0.42 est." or "not reported";
  - subscription CLIs say "included in your subscription".
- **AI features in this round:**
  1. **Read a statement with AI**: for scans, odd layouts, or a failed tie-out. The result still goes through the tie-out gate.
  2. **Read receipts**: merchant, date, total, tax, line items, a suggested category.
  3. **Suggest categories in import review**: on click only. Suggestions prefill and are never applied automatically. Balance-sheet ledgers are never suggested.
- **Not in this round:** automatic AI categorization; subscription sign-in through a web OAuth flow; the Gemini CLI adapter (Google says Gemini CLI was replaced by Antigravity CLI); OpenRouter.
- **Rules:**
  - Every run is logged in `ai_runs` (provider, task, model, tokens, cost, duration) with **no prompt, output, file name or key**.
  - Keys live in the Keychain and appear only as the last 4.
  - Subscription CLIs are for personal local use only. A hosted product must use API keys.

### 4.9 Receipts (Task 24; unbuilt)
- **`/receipts/upload`:**
  - Multiple files (PNG, JPEG, WebP, GIF, PDF).
  - A per-file text status: "Reading…", "Matched to Corner Bistro · Mar 3 · 42.18", "Needs a match".
  - With no provider on: "No AI provider is on for receipts; you'll enter the total and date yourself (Settings → AI providers)."
- **`/receipts` inbox:**
  - Tabs: Needs a match / Matched / Dismissed.
  - Each card shows the image or PDF, editable extracted fields, candidates with **Attach**, **Find a transaction** (by amount and date) and **Dismiss**.
  - The nav item "Receipts" shows the inbox count.
- **Entry panel:**
  - A "Receipts" section with thumbnails, Attach from inbox, and Detach.
  - **"Use suggested category: Meals"**, applied only on click and refused for locked entries.
- **Matching rules:**
  - Money-out entries only.
  - Amount: exact, or within 1% (≤ $1), or up to 25% above when the merchant matches (tips).
  - Date: posted 0–5 days after the receipt.
  - Auto-attach only when the best score ≥ 0.75 and it leads the next by ≥ 0.15. Otherwise the receipt goes to the inbox with the top 5 candidates.
  - **Attaching never changes the books.**

### 4.10 Demo business (Task 27; unbuilt)
- **"Riverbend Studio (Demo)"** (fictional):
  - S-corp profile with EIN `00-0000000` and a fictional address;
  - "Everyday Checking" (Ledgerline Bank ••1111) and "Summit Rewards Card" (••2222);
  - 4 months of synthetic activity, run through the real import pipeline, so card payments show as matched;
  - rules: Northwind Cloud → Software and Subscriptions; Corner Bistro → Meals; Bluebird Office Supply → Office Supplies;
  - the last month left unreviewed;
  - 6 receipts, 4 attached and 2 in the inbox.
- **Opening and resetting:**
  - A second click opens the existing demo. **"Reset demo"** rebuilds it and is refused for real businesses.
  - Entry points: the switcher and the Welcome screen.

---

## 5. Planned later

### 5.1 Plan 4: Tax-ready books
Planned, fully specified. Source: `plans/2026-11-22-plan-4-tax-ready-books.md`, addendum §7.11.

**Basics:**
- **Form priority:** **Form 1120-S first** (owner O1), then Schedule C, Form 1065 and Form 1120.
- **New nav group "Taxes":**
  - Tax summary `/taxes/summary`
  - Tax mapping `/taxes/mapping`
  - 1099 contractors `/taxes/1099`
  - Year end `/taxes/year-end`
- **Other new UI:** an **Estimated tax dates** card on Home and a **Prior-period corrections** report under Reports.
- **Disclaimer**, used verbatim wherever tax lines appear: **"Suggested mapping, not tax advice. Review it with your tax professional."**
- **Out of scope:**
  - computing tax;
  - filing returns or 1099s;
  - state forms;
  - K-1s, Schedule L and M-2;
  - depreciation schedules;
  - payroll forms.

**Flows and rules:**
- **TaxYearPicker:** defaults to last year until April 15, then the current year.
- **Tax summary:**
  - `h1` "Tax summary"; e.g. "Form 1120-S, 2026"; the disclaimer banner.
  - **"Based on the 2025 form"** when the IRS hasn't published that year's form.
  - Sections: income, COGS, deductions, Schedule K, M-1 (Line, Label, Amount, Deductible, Rule).
  - Meals show "400.00 · deductible 200.00 (50%)" with the rule text and an IRS link. On entity forms the non-deductible half lands on K16c (1120-S).
  - Clicking an amount opens the drill drawer.
  - **Export CSV**.
  - An "Unmapped" table linking to Tax mapping.
  - Empty state "No tax classification" linking to Settings → Business details.
- **Tax mapping:**
  - A table: Code, Name, Activity this year, a Tax line select grouped by section, Source ("Suggested" / "You chose").
  - Each change asks **"This year only / Every year"**.
  - Suggestions come from each ledger's **tax category** (starter chart). Edits are audited and allowed even in closed years.
- **1099 contractors:**
  - Header: "File Form 1099-NEC and send copies by Jan 31, 2027 for payments of $2,000 or more in 2026" (source link).
  - Table: Name, Entity type, TIN (masked), W-9, Reportable, Excluded (with reasons), Status ("Needs a 1099", "Below threshold", "Exempt: corporation", "Missing: TIN, W-9").
  - **Find contractors** lists payee candidates by total; **Mark as contractor** creates a payee.
  - **PayeePanel:**
    - the TIN is a password field ("Leave blank to keep ••-•••1234");
    - **Show TIN** calls an audited reveal and hides again on close;
    - an aliases list.
  - **Rules:**
    - threshold $600 for 2025 payments, $2,000 for 2026;
    - card and payment-app payments are excluded and shown with the reason;
    - corporations are exempt unless they provide legal services.
- **Year end `<year>` checklist**, with ✓/✗ text, counts and links:
  1. All transactions reviewed
  2. No uncategorized balance
  3. Transfers clear to zero
  4. 1099 contractors complete
  5. Business details complete (EIN required unless Schedule C)
  6. Books closed through Dec 31
  7. Every account with activity has a tax line

  When ready, the primary action is **Download CPA package**. Otherwise it reads "Download anyway (not ready)".
- **CPA package (zip):**
  - **Contents:**
    - README with the checklist;
    - business details;
    - P&L, balance sheet and trial balance CSVs;
    - tax summary CSV;
    - general ledger CSV;
    - 1099 CSV;
    - prior-period corrections;
    - optional receipts.
  - **Dialog:**
    - "Include receipts" (on by default);
    - the line "Tax ID numbers are shown masked (last 4 digits). Your tax professional will ask you for the full numbers directly.";
    - **no option to include tax IDs** (owner O2).
- **Estimated tax dates card:**
  - The four IRS due dates, with "Next: Jan 15, 2027".
  - For S-corps and partnerships: "The business itself usually doesn't pay estimated income tax; its owners do".
  - Always shows "These are IRS due dates only. Maslow Books doesn't calculate tax."

### 5.2 Tax product beyond Plan 4: ideas, not planned
Source: the assistant's scope answer of 2026-11-22, 18:00, which the owner accepted as "finish the books first".
- **Level 1, tax-ready books:** this is Plan 4.
- **Level 2, an AI tax assistant (months):**
  - Each season the AI reads current IRS rules.
  - It **drafts** the return's numbers with explanations, flags missed deductions and risky items.
  - The user or CPA reviews, then files.
  - Lower legal risk, because it drafts rather than files.
- **Level 3, the app files (6–18 months, regulated):**
  - IRS e-file provider authorization with yearly testing per form, or more realistically **a partner e-file API**.
  - Separate state processes.
  - **Extensions** (Form 7004 for the business, 4868 for personal) are the simplest first filing feature, but they still need a filing channel.
- **Suggested sequence:**
  1. Dec 28 final refresh.
  2. Close January in the app.
  3. Plan 4 in February–March.
  4. File the 2026 return with the CPA in April 2027 using the app's numbers.
  5. Then Levels 2 and 3, together with hosting, with fellow entrepreneurs as early testers.

### 5.3 AI beyond Plan 3
- **Automatic AI categorization** (deferred: addendum §3, §9).
  - Designed in base spec §10: rules → vendor memory → AI.
  - AI may choose income or expense ledgers only.
  - Auto-accept needs confidence ≥ 0.95 **and** agreement with memory or neighbours; otherwise it stays a suggestion.
  - Balance-sheet categories are never auto-accepted. Every result stores method, confidence and evidence (the **Why** panel).
  - The blueprint adds a weekly **eval harness** that replays reviewed transactions to measure accuracy and coverage (`docs/mercury-books/05-rebuild-blueprint.md` §4.4).
- **"Ask" agent / Command-style chat** (base spec §3, "planned next"; blueprint §4.10):
  - In-app chat over **our own MCP tools**.
  - Answers come as a table plus a narrative, with CSV export, and always link to the entries behind them.
- **Natural-language filters on Transactions:** the LLM fills a **typed filter schema** only, never SQL.
- **Our own MCP server:**
  - Uses Books-compatible tool names (`getBooksLedgers`, `getBooksProfitAndLoss`, `categorizeBooksTransactions`, `createBooksCategorizationRule`, …), so Mercury-era prompts keep working.
  - Writes default to **preview → confirm**.
- **Other deferred items:** OpenRouter and other providers; the Antigravity CLI (the Gemini CLI's successor); subscription sign-in through a web OAuth flow.

### 5.4 Specced but not in any current plan
These features are easy for a prototype to forget. They appeared in the base spec and in early roadmaps (Plan 1 listed "Plan 3: Data feeds … Reconciliation with the diff finder" and "Plan 4: Automation"). When the plans were renumbered, they stopped being scheduled.
- **Reconciliation screen** (base spec §11):
  - account picker; year and month pills;
  - statement vs ledger balance, difference, running-balance register;
  - Mercury accounts auto-reconcile from statements; CSV accounts take a typed or file balance;
  - a **diff finder**: the first day the balances diverge, duplicates, sign flips.
  - Plan 3 only adds the `mercuryStatementMismatch` task.
- **Invoices beyond read-only:**
  - syncing AR invoices and customers from the Mercury API;
  - **unmatched-deposit suggestions**;
  - payment applications on new deposits;
  - (blueprint) partial payments, A/R aging.
  - Sending invoices was a non-goal.
- **Vendor memory:** normalized merchant → category, auto-applied at ≥ 90% over ≥ 3 confirmed entries.
- **⌘K global search**, and later "search or ask".
- **Tags:** tags and tag groups in Settings, a **Tags column** on Transactions, a by-tag P&L.
- **Other:** **XLSX export**; receipt links from Mercury; a GAAP indirect cash-flow statement; comparison columns on reports (blueprint §4.8).
- **Home "Needs attention" additions:** unreconciled months; accounts not imported through month-end.
- **Close checklist additions** (blueprint §4.9): all accounts reconciled; a month can't close until every account is imported through month-end.

### 5.5 Explicit non-goals for now
Possible later; base spec §3 and blueprint §5/§7 P4.
- Bills/AP, payroll (Finch or a payroll CSV), and any kind of payment.
- Plaid; Stripe and other payment-processor feeds.
- Accrual basis, A/P aging, multi-currency.
- Writing categories back to Mercury.
- Mercury Treasury accounts; webhooks; **syncing while the app is closed** (launchd).
- OFX/QFX.

### 5.6 Multi-business and hosting
- **Today (Plan 3):** any number of businesses locally, plus the Demo business. Every table has `company_id`.
- **Hosting carry-overs** (addendum §9; Plan 2 outcome):
  - Clerk sign-in, mapping the user to an owner id (today a constant `local-owner`);
  - Neon Postgres, with services typed against a generic Drizzle Postgres database;
  - per-user secret storage (a KMS-backed `SecretStore`) and per-user file storage;
  - per-user "today" and time zone;
  - **API-key AI providers only**;
  - **masked EIN with reveal-on-demand** in `GET /business-profile` before hosting (C1 deferred).
- **Alternative path:** embed Books as a **Maslow-HQ bookkeeping module**. The architecture (Vite + Express + a shared engine package) was chosen for this.

### 5.7 UX direction ("Aurora Glass" concept)
Source: `design-lab/README.md`.
- **Chosen direction:**
  - **Today** brief: a one-sentence headline, Needs you (at most 3 items), Insights that explain movement.
  - **Inbox:** merges uncategorized transactions **and cleanup tasks** into one keyboard-triaged card deck (E accept, L later, C pick, 1–6, Z undo).
  - **Undo** instead of "Are you sure?".
  - **Close** as a moment: a live checklist plus **hold to close**.
  - Reports chart-first, with "What moved".
  - **⌘K "Search or ask"**.
  - Day and Night themes.
- **The owner's latest instruction** (2026-11-23):
  - Build a **full working prototype** with every feature: settings, AI setup, creating a new business, onboarding, tax preparation, and so on.
  - **Use Maslow AI colours and include the Maslow logo.** This reverses the concept's "branding set aside".
- **Open design questions** (design-lab README §9):
  - Dark-first, or follow the system setting?
  - How much celebration on close?
  - Should "Ask your books" ship in v1, or wait until answers always cite their entries?

---

## 6. Key decisions

| # | Decision | Who / where |
|---|---|---|
| 1 | Approach A: engine package + React UI package + local Vite/Express app; Postgres everywhere (PGlite locally, Neon later); Convex rejected for financial data | Owner; base spec §6 |
| 2 | Local only for now; hosting decided later | Owner |
| 3 | 2024 and 2025 returns are filed → working books closed through Dec 31, 2025; old mistakes are fixed with prior-period corrections, never edits | Owner; base spec §13 |
| 4 | **Reopen floor → "Taxes filed through"**: a setting below which reopening and imports can't go. **Decided and shipped.** The memory index still calls this decision open; it isn't | Owner, 2026-11-22; commits above |
| 5 | Mercury stops being the source of truth on the export date. Later exports (Dec 28) load **only into the mirror**; the working books get Nov 22 onward through the daily sync (ruling C2-1) | Claude / controller; owner O4 |
| 6 | S-corp → Form 1120-S first (O1); always mask EIN and TINs, no include option (O2); rename "Working books" to the business name, with Fill from Mercury (O3) | Owner |
| 7 | Mercury banking-API daily sync moved into Plan 3 at high priority, with a shadow comparison until Dec 31 (O5) | Owner |
| 8 | AI goes through a pluggable `AiProvider` layer: subscription CLIs and API keys, a default plus per-task overrides, usage tracking, keys in the Keychain; every provider off until the user turns it on | Owner |
| 9 | Staged-batch import with a hard tie-out gate and no override; local PDF parsing first, AI second; closed-period rows held, not refused; transfers through clearing ledgers | Planner; owner on PDF |
| 10 | Import chooser: Bank / Credit card / Receipts; the kind sets the sign | Owner |
| 11 | Receipts are read by AI or typed in, matched, attached; an inbox holds the rest | Owner |
| 12 | Create-a-business in the switcher; one-click synthetic Demo business; demos never show real books | Owner |
| 13 | Order: Plan 3a before Dec 28, then Plan 3, then Plan 4; finish the books and prove them through a January close and the April filing before going deeper on taxes | Owner |
| 14 | The daily scheduler stays **off** until the owner approves the dry run (ruling C2-2) | Controller |
| 15 | Dec 31 is a hard stop for Mercury Books, cancelled on time (default; the owner didn't object) | Base spec §14 |

---

## 7. Open questions

**Waiting on the owner:**
1. **The 74 card-payment tasks:** which card(s) were paid, and is each already one of the Mercury source accounts? This decides whether synced or uploaded card data resolves them. Addendum §10.1.
2. **Go-live of the daily sync on the real books.** The dry run on a copy against a mock passed. A real-API dry run needs consent, and so does flipping `BOOKS_MERCURY_SCHEDULER` on. Addendum §10.2; ledger.
3. **The business's actual name**, to replace "Working books". Memory note.
4. **Action, not a decision:** set "Taxes filed through" to Dec 31, 2025, and fill Business details as an S corporation. The dry run found `taxes_filed_through` still null on the working books, so 2025 isn't floored yet.
5. Consent for the manual checks that touch real systems: CLI and API provider test runs (Tasks 18, 19).

**Design-lab:** dark-first vs system theme; the amount of celebration on close; whether "Ask" ships in v1.

**Blueprint §10, still unresolved:**
- the auto-accept threshold τ, and whether AI-only suggestions ever auto-post;
- hosting (local polling vs VPS with webhooks);
- adding Plaid;
- writing categories back to Mercury.

**Product scope not yet decided:**
- when the unplanned items in §5.4 get a plan (reconciliation, invoice matching, vendor memory, ⌘K);
- the tax product's Levels 2 and 3 (e-file partner research was offered but not done).

**Deferred known limitations** (ledger; for the final Plan 3 review):
- a crashed sync run shows "Syncing…" forever;
- failed runs retry hourly with no back-off on auth failure;
- re-mapping strands staged sync batches;
- the discard UI should say a held row's correction stays in the books.

---

## 8. Terminology (use these words in the prototype)

| Term | Meaning |
|---|---|
| **Business / company** | A set of books. Kinds: `working` (real), `mirror` (read-only Mercury copy), demo (`isDemo`) |
| **Mercury mirror** | Read-only copy of Mercury Books' data, used to prove parity. Label "(Mercury mirror, read-only)" |
| **Working books** | The owner's real books. Legacy name, to be renamed to the business name |
| **Demo business / demo mode** | Synthetic business; banner "Demo business — sample data, not real books"; **Exit demo mode** |
| **Source account** | A bank, card, loan or cash account that feeds transactions; each has its own ledger |
| **Ledger** | An account in the chart of accounts (code + name) |
| **Starter chart** | About 60 ledgers seeded for a new business, each with a **tax category** |
| **Clearing ledger** | 19000 **Transfers Between Accounts**, 19300 **Credit Card Payments in Transit**; must net to zero |
| **Uncategorized** | 43600 Uncategorized Cash Inflow / 59900 Uncategorized Cash Outflow |
| **Review status** | unreviewed / reviewed ("To review" queue) |
| **Method badge** | Auto / Rule / Manual / Matched / Uncategorized |
| **Why panel** | Shows method, confidence and evidence for a categorization |
| **Cleanup task** | An auto-detected problem, e.g. `cardPaymentToCardPayable`, `clearingBalanceNonZero`, `uncategorizedBalance`, `automatedEquityCategorization`, `debtWithoutOrigination`, `mercuryChangedAfterPost`, `mercuryStatementMismatch` |
| **Close date / close the books / Reopen** | Entries on or before the close date are locked |
| **Taxes filed through** | A floor below which reopening and imports can never go |
| **Prior-period correction** | A correcting entry dated in an open period for a locked entry; listed for the accountant |
| **Import batch** | One uploaded or synced statement: staged → posted / discarded / undone |
| **Tie-out / accuracy gate** | Beginning + transactions = ending ("✓ Ties out" / "✗ Off by …") |
| **Continuity** | Whether a statement connects to the books' prior balance; shown, not blocking |
| **Held: closed period** | A statement row dated in a closed period; never posts |
| **Duplicate / Possible duplicate** | Exact vs probable dedupe matches |
| **Transfer ↔ <account>** | A matched transfer or card-payment pair |
| **Repoint** | Moving an existing entry's Credit Cards Payable line to the clearing ledger when a match is found |
| **Rule** | If description contains … then category; has priority, hits, last applied |
| **Receipts inbox** | Needs a match / Matched / Dismissed |
| **AI provider** | Subscription CLI ("On this Mac") or API key; a default plus overrides for statements, receipts, category suggestions |
| **Read with AI / Suggest categories** | The on-demand AI actions in import review |
| **Mercury connection / Sync now / Mercury comparison** | Token, daily sync, shadow agreement report |
| **Card sign / Paused: card sign** | Whether Mercury's card amounts are confirmed as-is or flipped |
| **Fill from Mercury** | Prefill business details from Mercury's API |
| **Tax classification / tax category / tax line** | The return the business files / a ledger's form-neutral category / a line on a specific form for a year |
| **Tax summary, Tax mapping, 1099 contractors, Year end, CPA package, Estimated tax dates** | The Plan 4 surfaces |
| **"Based on the 2025 form"** | Fallback label when the IRS hasn't published that year's form |
