# Maslow Books: project history

Everything built from 2026-11-21 to 2026-11-30, in order: what shipped, where its record lives, what the owner
decided, and what is still open. It is written for the owner and for any new session. Agent rules are in
[`../CLAUDE.md`](../CLAUDE.md).

## Why this exists

Maslow Books is a local, double-entry bookkeeping app that replaces Mercury Books. Mercury Books is free until
2026-12-31 and then costs $35/month. The app runs on the owner's Mac (`npm start`, http://127.0.0.1:5180) against
the real books in `maslow-books/.data/`. It is also the base for the **AI CFO** idea: "the CFO habits, without the
CFO", for small-business owners who don't know or don't want to know bookkeeping.

## Timeline

Every milestone was merged into local `main` (there is no git remote) with `--no-ff` after the owner's OK. Each
milestone has a spec, a plan and an **outcome doc**, the record of what shipped, every ruling and the backlog. Spec
and plan files are in `docs/superpowers/specs/` and `docs/superpowers/plans/`.

| Date | Milestone | Merge | Record |
|---|---|---|---|
| 11-21 | **Plan 1**: ledger engine, Mercury export import, parity proof | f46f470 | `plan-1-outcome.md` |
| 11-22 | **Plan 2**: the local app and its screens | f46f470 | `plan-2-outcome.md` |
| 11-22 | "Taxes filed through" protection; Business details in Settings | adf8feb | git log |
| 11-22 | **Plan 3a**: Mercury refresh carry-overs | 6cba33c | `plan-3a-…` plan |
| 11-23 | **Plan 3**: onboarding, statement import, Mercury daily sync, AI providers, receipts, demo | 9ac7561 | `plan-3-outcome.md` |
| 11-24 | **Plan 4**: tax-ready books (Form 1120-S first), 1099s, year end, CPA package, tax money on Home | f7e604e | `plan-4-outcome.md` |
| 11-24 | AI CFO feasibility and product-market-fit research | 1c40861 | `docs/research/` |
| 11-25 | **Plan 5**: Mercury parity | 79c8cca | `plan-5-outcome.md` |
| 11-26 | Link straight to synced transactions waiting for review | ce4d89f | git log |
| 11-26 | **Ease-of-use review** (8 reviews) → 6 owner decisions and a 4-wave order | (docs) | `docs/ux-review/` |
| 11-26 | **Wave 0**: trust fixes | 1e97e5b | `wave-0-outcome.md` |
| 11-27 | **Wave 1**: one Sync button, "Needs you", categorize-for-you | e6a35ff | `wave-1-outcome.md` |
| 11-27 | **Sync fixes N2–N4** | ce4c503 | `sync-fixes-n2-n4-outcome.md` |
| 11-28 | **Wave 2**: plain words, Help and glossary, navigation regroup | 9b5d5ae | `wave-2-outcome.md` |
| 11-28 | **Coach Phase 1**: decide, map and tokens (docs, design-lab) | e865c97 | `specs/…coach-phase-1-design.md` |
| 11-30 | **Coach Phase 2 + 2b**: the Coach look everywhere, then polish (logo, Home charts, motion) | d756115 | `coach-phase-2-outcome.md` |
| 11-30 | **Coach Phase 3**: Tax money in the Coach look, your accountant's name | 22e8b69 | `coach-phase-3-outcome.md` |
| 11-30 | Owner's Tax money calls | 8dc02b0 | `coach-phase-3-outcome.md` › Owner calls |
| 12-19 | **Bank-file import**: the bank's QuickBooks or Quicken file (`.qbo`, `.qfx`, `.ofx`) | (pending) | `bank-file-import-ofx-outcome.md` |
| 12-19 | **Files for QuickBooks**: Desktop IIF and Online journal-entry CSVs, also in the CPA package | (not merged yet) | `quickbooks-export-outcome.md` |
| 12-19 | **Local models**: every AI task on Ollama or LM Studio, on this Mac | not merged yet (`feature/local-ai-models`) | `2026-12-19-local-ai-models-outcome.md` |
| 12-19 | **Classic style**: a second, user-chosen look (the 2026-11-27 Mercury-style original: flat sidebar, light dense look, dashboard Home) over the same screens; branch `feature/classic-style`, not merged yet | — | `classic-style-outcome.md` |

## What each milestone gave the owner

**Plan 1, the engine.** A double-entry ledger (PGlite, a Postgres that runs in-process, with Drizzle; money is
`bigint` cents), an importer for Mercury Books exports, the reports (P&L, balance sheet, cash flow, trial balance),
cleanup-task detectors and a `books` CLI. Proof: `books parity` on the real 2026-11-21 export found **0 mismatches
over 25,390 report cells** from Nov 2022 to Nov 2026. One database holds the read-only **Mercury mirror** and the
**working books**.

**Plan 2, the app.** Express API plus a React app on 127.0.0.1:5180: Home, Transactions (entry side panel and split
editor), Cleanup tasks (with prior-period corrections), Journal entries, Invoices (read-only), Chart of accounts,
Settings (month close and reopen), Balance sheet, P&L and Cash flow (drill-down and CSV export), General ledger and
Trial balance. Later plans added rules, reconciliation, the month lock flow and the rest.

**Plan 3, onboarding and import.** Welcome and a four-step setup, statement import (CSV and text PDFs) with a tie-out
rule and dedupe, transfers paired across statements, Mercury daily sync, receipts matched to charges, AI providers
(Claude Code, Codex, Anthropic, OpenAI and Gemini APIs; keys in the macOS Keychain) and an offline demo business.
Real-data copy check: migrations 0020–0024 were additive and every figure matched.

**Plan 4, tax-ready books.** Form 1120-S lines mapped from categories, a tax summary, 1099 contractors, a year-end
checklist and the CPA package download, and estimated-tax money on Home.

**Plan 5, Mercury parity.** The app's reports match Mercury's to the cent on the live data, with a Mercury comparison
screen. This is what lets the owner leave Mercury Books before Dec 31.

**Wave 0, trust fixes.** A full copy of the books is saved before any database update, along with other fixes so the
numbers can be trusted before anything new was added.

**Wave 1, one Sync and "Needs you".** One Sync button for every connection, a single "Needs you" list of everything
waiting on the owner, and suggested categories. Picking a category counts as reviewed.

**Sync fixes N2–N4.** "Needs you" reads the last good sync's unanswered questions; history loading isolates errors
per account; only Mercury's own closed status offers Archive.

**Wave 2, plain words, Help and navigation.** Jargon was replaced with plain words in place, with a glossary
(`src/help/glossary.ts`) and a guard test that fails if retired words return. "Fix in a later month" became a
pick-a-category form, with the debit/credit editor kept under "Accounting view". The sidebar was regrouped and every
web address was kept. **This is the last version of the "classic" look** (see below).

**Coach Phase 1, the decision.** In `design-lab/` the owner compared directions: **Aurora Glass** (Option A: gradient,
glassy, colourful), **Coach** (Option B) and two calmer directions, and chose **Coach**, "the AI CFO without a
chatbot": a letter with one thing to do, all clear or "can't tell yet", check-ins, and tax money set aside. The spec
maps every existing screen to a Coach area and sets the colours (navy and teal, amber for "Needs you", no pink outside
the logo). The 8 owner decisions are in the spec. Clickable preview: `design-lab/coach-preview/coach-preview.html`.

**Coach Phase 2, the Coach look in production.** Five areas: **Home** (a calm letter, figures, Coming up), **Questions**
(everything waiting on the owner), **Money** (overview with the old Home charts, transactions, reports, accounts,
invoices, and a folded "For your accountant" group), **Taxes** and **Settings**. A header with the Sync button, pills
for in-area navigation, and a bottom tab bar on phones (below 800px). Every old screen was restyled and kept at its
old web address. Rulings R1–R26.

**Coach Phase 2b, polish.** At the owner's request after walking through Phase 2 ("too minimalistic"): the real
Maslow logo with Books branding (navy mark, "MASLOW │ BOOKS"); Home charts back (Cash on hand area chart with
30D/90D/1Y, tiles with 6-month bars, a runway that names its basis); and 9 micro-animations (side panels slide in,
buttons respond, cards lift, help and dialogs pop up, toasts slide up with Undo, numbers count up, pages settle in,
tab markers glide, ticks fill when done). All CSS, reduced-motion aware, no new dependencies, no API change. Rulings B1–B16.

**Coach Phase 3, Tax money.** Migration 0032 (accountant name, estimated-tax paid marks). Settings › Your accountant;
words that use the accountant's name where the owner acts on it; a Coach Tax money screen with the next payment, a
dated list with **Mark paid**, and the set-aside plan. Every page opens at its top. Rulings T1–T25.

**Owner's Tax money calls (11-30).** The set-aside plan card was trimmed to the account and rate, with "Entered [day]"
on each date's row instead. Past dates with no amount no longer say "Needs you". A paid day outside this year shows
its year. Reference text stays generic.

**Bank-file import (12-19).** The bank's QuickBooks or Quicken download (`.qbo`, `.qfx`, `.ofx`; the OFX format) comes
in through the same Import screen, review, tie-out and Add steps as a CSV. A hand-written reader in `books-core`
(`src/import/ofx/`, no new dependency, no migration) reads both the old tag-style and the XML files, bank and card
statements, and files holding several accounts. The bank's own transaction ids stop a second or overlapping download
from adding anything twice. The ending balance comes from the file when its date fits, the beginning balance from the
books. The first file for an account asks the owner to check the account and then remembers it; a file already added
to another account is refused. Hosted H5 points at this reader instead of building its own. Rulings R1–R21.

**Files for QuickBooks (12-19).** Money › For your accountant offers "Files for QuickBooks" for a tax year, and the
CPA package carries the same files in `quickbooks/`: a QuickBooks Desktop IIF file and QuickBooks Online
journal-entry CSVs (one per month, under 1,000 lines each) with a chart-of-accounts CSV, an entry-number list and a
README with the import order. The accountant gets the categories already done, as balanced entries whose totals match
the trial balance. Tax IDs are never written. Rulings R1–R19.

**Local models (12-19).** A new provider, "Local model (Ollama or LM Studio)", runs every AI task (reading
statements, reading receipts, suggesting categories) on a model on this Mac instead of a Claude subscription or a
cloud key, so files stay on this computer and runs cost $0. Settings › AI providers has an "On this computer" group
with Ollama and LM Studio presets, the model list read from the server, and a separate model for receipt photos.
Addresses must be on this computer; PDFs are sent as their text (scans need another provider); the hosted app never
offers it. No migration. Rulings R1–R20 (see the outcome doc).

## Test suite growth

| After | core | ui | local | e2e |
|---|---|---|---|---|
| Plan 3 | 792 | 290 | 172 | 21 |
| Plan 5 | 1153 | 466 | 403 | 24 |
| Wave 0 | 1224 | 521 | 407 | 25 |
| Wave 1 | 1333 | 553 | 420 | 27 |
| Wave 2 | 1373 | 767 | 429 | 40 |
| Coach 2 + 2b | 1373 | 1054 | 429 | 126 |
| Coach 3 | 1381 | 1099 | 431 | 127 |
| Owner calls | 1381 | 1101 | 431 | 127 (98 re-run) |
| OFX import | 1652 (+2 skipped) | 1110 | 443 | 127 of 128 (workflows #8 also fails at the base) |
| QuickBooks files | 1454 (+2 skipped: parity, migrate without a direct URL) | 1107 | 441 | 128 |
| Local models | 1514 (2 skipped) | 1116 | 445 | 128 |
| Classic style (branch) | 1400 | 1233 | 431 | 129 |

The core count always has one skip: the real-export parity test, which needs a fresh Mercury export to run.

## The older interface: is it lost?

**No. Nothing built before Coach was thrown away.**

1. **Every feature and screen is still in the app.** Coach changed the shell (header, navigation, colours, motion) and
   restyled pages. It did not delete features, routes, the engine or the API. The Phase 2 merge did not change
   `books-core` or the server at all. The dense accountant views (journal entries, general ledger, trial balance,
   fixes in a later month, tax categories) are all still there, under Money › For your accountant and Taxes.
2. **The exact pre-Coach look is in git**, at tag **`classic-ui-2026-11-28`** (commit e865c97 in CodeVault, dd4d809 in this repo): the sidebar with
   groups (Home, Transactions, Month end, Reports, Invoices, For your accountant, Taxes & CPA, Setup, Help), the
   Wave 2 words, and the Home dashboard. Run it with
   `git worktree add $HOME/classic-ui classic-ui-2026-11-28` on a copy of the data and another port.
3. **The design explorations are kept** in `design-lab/`: Aurora Glass, Coach v1/v2, the two calmer directions, the
   research and the concept sets.
4. **The reasoning is kept** in the specs, plans and outcome docs listed above. The tokens spent produced code, tests
   and decisions that stay in the repository.

### A second interface for accountant-style users (built 2026-12-19 as Classic)

**Built on `feature/classic-style`, 2026-12-19** (not merged yet): Approach A below, as the **Classic** style.
Coach stays the default; Classic is picked per browser in Settings › Look, by the one-click switch in each shell, or
with `?style=classic` in any address. Record:
[`superpowers/plans/2026-12-19-classic-style-outcome.md`](superpowers/plans/2026-12-19-classic-style-outcome.md).
The original idea, as parked:

The owner's idea, 2026-11-30: keep **Coach** for entrepreneurs who don't want to do books, and offer a
**Classic / accountant view** for users moving over from tools like QuickBooks, Xero or Mercury Books, and for
bookkeepers and accountants who are comfortable with dense screens.

Why it's cheap to do: both would be **two shells over the same screens and engine**. The data, API and most page
bodies are shared. A Classic shell would bring back the sidebar (`NavGroup`, `MenuPanel` at the tag above), denser
tables by default, the accounting names first, and the accountant ledgers as top-level items. A setting in
Settings (and on the Welcome screen) would choose the view per user. Cost: the second shell and its navigation, a
density switch on shared components, words that flip between plain and accounting order, and e2e runs for both views.
Risk to manage: every new screen must then work in both shells. This needs its own brainstorm and spec before
anything is built.

**Parked by the owner on 2026-11-30.** The research, a fact-check of what still exists (onboarding and file
imports are in the app; user logins were never part of Maslow Books), the approaches and the open questions are in
[`superpowers/specs/2026-11-30-classic-view-parked.md`](superpowers/specs/2026-11-30-classic-view-parked.md).

## How the work was done

- **Brainstorm → spec → plan → build → outcome doc.** Each build was subagent-driven: one implementer and one reviewer
  per task, a pre-flight conflict scan, a whole-branch review on the most capable model, and one fix wave.
- **The owner walks through each change on a copy** (a copied `.data` on port 5191 or 5192) before saying "merge".
- **Rulings** (R, B, T and G series) record every decision a build made without asking. They are in the outcome docs.

### Lessons worth keeping

- e2e can't run from a worktree under `.claude/` (`res.sendFile` refuses dot paths). Run it from an rsync copy with the
  sandbox off, and never make a worktree the rsync destination.
- Heavy machine load makes timing tests fail. A timeout counts only if it also fails when run alone.
- An implementer once claimed a passing typecheck that hadn't run. Reports now quote saved gate logs.
- `letter.ts` and `Letter.tsx` collide on macOS's case-insensitive disk (ruling R18).
- A fixer once ran `pkill -f server/main.ts`, which can stop the owner's app. Stop processes by PID only.
- Ctrl+Z pauses the app but keeps the database lock. Stop it with Ctrl+C.
- Lint in the main checkout: `npx biome check packages apps scripts biome.json package.json`.

## Open items (2026-11-30)

| Item | Who | When |
|---|---|---|
| Real Mercury parity test with a fresh export (`parity.real.test.ts`) | owner's export, then an agent on a copy | before 2026-12-31 |
| Check the app in Safari | owner | any time |
| Home cash chart vertical scale | owner decision | any time |
| "Cash is growing" at zero net on Money but not on Home (B10) | owner decision | any time |
| Add `@axe-core/playwright` to e2e | owner OK | any time |
| Wave 3, run without a terminal (session and worktree `infallible-raman-204f39`, idle) | build | not started |
| Paper test with 5–8 owners before the letter and check-in engines | owner | before building them |
| Forecasts ("Ahead", "Check a purchase") | build | later |
| 2026 IRS catalogs | build | when the IRS publishes the forms |
| Classic style: walkthrough and merge (`classic-style-outcome.md`) | owner | any time |
| Backlogs in each outcome doc | build | as they come up |

`backfillFromMirror` (due before 2026-12-28) appears done: a4f6495 on 2026-11-24 fills the Mercury comparison from
the refreshed mirror.
