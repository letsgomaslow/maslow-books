# Coach Phase 3, Tax money in the Coach look: outcome

**Status:** built on `feature/coach-phase-3`, cut from main `d756115` (Phase 2 and 2b merged). **Not merged.** It waits
for your walkthrough on a copy and your OK to merge.
**Spec:** `docs/superpowers/specs/2026-11-28-coach-phase-1-design.md` (§9 words, §10.2 Tax money).
**Plan:** `docs/superpowers/plans/2026-11-28-coach-phases-2-3.md` (Tasks 13 to 17 are this phase).

## What shipped against spec §10.2 and §9

| Item | What you get | Commits |
|---|---|---|
| The accountant's name, stored (decision 7) | One optional name per business, 1–60 characters, trimmed; empty clears it. Saved with the tax-money settings and audited. Never sent anywhere, never in the package or any export. | Task 13: `c682c38` |
| Paid marks (decision 8) | Each estimated-tax date can be marked paid on a date you choose, or cleared. Manual only: payments are never detected. Audited (`tax_money.paid`). Refused on the read-only Mercury mirror; allowed in closed years. | Task 13: `c682c38` |
| Migration `0032_tax_money_coach` | Adds `tax_money_settings.accountant_name` (empty) and the `estimated_tax_paid` table. The app backs your books up before applying it, as for every migration. | Task 13: `c682c38` |
| API and client | The settings save accepts the name (up to 60). New `PUT /tax/money/paid`. | Task 14: `f6d4249` |
| Settings › Your accountant | "Name (optional)", "For example, Priya", "Name only. The app never contacts your accountant; you send the package yourself.", and a live line: The app will say "Priya's estimate" and "a question for Priya". | Task 15: `35323c4`, `d0e1eae` |
| The name where the app speaks about them | Tax money, Send to your accountant (page, package dialog, the year-end questions heading), Taxes summary, Home's Coming up and Needs you. With no name: "your accountant". Page and tab names stay "Send to your accountant" and "For your accountant". | Task 15: `35323c4`, `d0e1eae`; final fixes: `13653b3`, `144fc8f` |
| The Tax money screen (`/taxes/tax-money`) | **Hero:** "Next payment · Friday, Jan 15, 2027", "Estimated tax: $4,200.00", "Priya's estimate, entered Nov 30". **Progress:** a bar plus "$1,192.50 set aside · $3,007.50 to go". **Weekly line:** "$3,007.50 over the 6 weeks left is about $501 a week." **Dates:** each date with its amount; past and next dates have **Mark paid**; paid dates show ✓ "Paid Apr 15" and **Change**. **Notes:** the Form 1040-ES note naming your accountant, and "Maslow does the arithmetic. It doesn't work out your tax, and it never moves money." **Change amounts** opens a side panel with the same fields and checks as before. | Task 16: `53fa250`, `86254db`; final fixes: `13653b3`, `144fc8f` |
| Pages open at their top | Going to a new page now starts at its top (it used to keep the last page's scroll, so Tax money opened below its hero when you came from Home). | Task 16: `86254db` |

Stays the same: the package and every export (no name in them), Tax money's numbers (core arithmetic unchanged apart
from no progress on a paid date), existing web addresses, and the app with AI off.

## Verification

| Check | Result |
|---|---|
| `npm run lint` | Clean, at `144fc8f` |
| `npm run typecheck` | Clean, at `144fc8f` |
| `npm test` (all packages) | Pass at `144fc8f`: core 1381 (1 skipped), UI 1099, local 431. Two timing tests (`main.test.ts` lock message, core `csv-limits`) failed once each under machine load during the tasks and passed when re-run alone |
| `npm run e2e` (full, incl. the Coach tour), from a copy outside `.claude/` | 127 passed at `144fc8f` (3.7 min), including the Coach tour, the 390px long-name check (now on Tax money, with a Mark paid form open) and Tax money's hero in view after the Home link |
| Migration on a copy of a real-shaped database | Pass (below) |
| Screenshots | `coach-phase-3-shots/` (below) |

### The migration, checked on a copy

The e2e fixture seed (`apps/books-local/e2e/seed.ts`) built a database with the code before this branch (`d756115`,
migrations 0000–0031) in the system temp folder, never `.data/`. A tax account, a 25% rate and a $4,200 amount were
added with the old code. A copy was then opened with this branch, which printed "saved a copy of your books … before
updating them" and applied 0032.

| | Before (0031) | After (0032) |
|---|---|---|
| Migrations applied | 32 | 33 |
| `tax_money_settings` columns | `company_id` text not null, `tax_account_id` text, `rate_basis_points` integer, `rate_entered_on` date, `updated_at` timestamptz not null | the same five, plus `accountant_name` text (nullable) |
| The tax-money row | account, 2500 bp, entered 2026-11-30 | unchanged; `accountant_name` empty |
| Amounts | 2026 #4 $4,200.00 | unchanged |
| `estimated_tax_paid` | — | `company_id`, `tax_year`, `installment` (1–4 only), `paid_on`; empty |

After migrating, saving "  Priya  " stored "Priya", marking the April date paid showed on that date, and an installment
of 5 was refused.

### Screenshots

In `docs/superpowers/plans/coach-phase-3-shots/`, the whole page of an S-corp on the e2e fixture books, Nov 30, 2026:
- `tax-money-empty-1440.png`, `tax-money-empty-390.png`: no name, no tax account, no amounts. The hero says "No amount
  entered" with "Add your accountant's amount"; no bar, no weekly line.
- `tax-money-filled-1440.png`, `tax-money-filled-390.png`: name "Priya", a tax account, $4,200 for each date, April
  marked paid. Hero, bar, weekly line, dates with Mark paid, the set-aside plan, and the notes.

## Final review and its fix wave

The whole-branch review (`d756115..86254db`) found no critical issues and two important ones, both fixed in `13653b3`, `144fc8f`:
1. After **Mark paid** on the next date, the hero still showed the bar, "to go" and "about $Z a week", and Home still
   gave the set-aside figure. Now a paid date has no progress: the hero shows ✓ "Paid [date]" and Home says it's paid.
2. Send to your accountant still headed its year-end questions "for your tax professional" (text from the package's
   README). The screen now says "Year-end questions for [name]"; the README stays generic.

Also fixed there: a wrong code comment about the scroll reset, a misplaced component, and the long-name phone test now
also opens a Mark paid form. A scoped re-review found all five addressed and nothing new.

## Things to check on the walkthrough (owner decisions)

1. **The "Set-aside plan" card** under the dates repeats each date's amount and the day you entered it. It was kept so
   nothing you could see before disappeared. Cut it down to the tax account and rate, or keep it?
2. **Words chosen by the builder:** the subtitle "Money for taxes, kept apart so the due dates aren't a surprise. The
   amounts come from [name].", "Nothing set aside yet", "Marked not paid" (the Undo toast), "then add it above", the
   panel title "Change amounts", the headline keeping cents ("$4,200.00"), and after a Mark paid on the next date,
   "✓ Paid Jan 10" in the hero and "Estimated tax, $4,200.00 Paid Jan 10." on Home (no year on that date).
3. **Past dates not marked paid** show the amber "!" with "Needs you", even when no amount was entered for them.
4. **"Change" and "Not paid" on a paid date** were added beyond the plan's "Undo clears it", so a mistaken tick can be
   fixed later (ruling T12).
5. **A paid next date stays "Next payment"** until its due date passes; the hero then moves to the following date
   (ruling T24).
6. **Every new page opens at its top,** including Back and Forward (nothing restored the old position before, either).
7. **Words left generic on purpose** (outside §9's list, or text that also goes into the package README): the tax
   disclaimer and the catalog's "no line" notes on Tax summary and Tax categories, Tax categories' "For your
   accountant.", Receipts, Reconciliation, the corrections dialog, Help and the glossary, the business profile's "Your CPA
   needs…" hint, and Settings' "Taxes & CPA" pointer. Say if any of these should use the name.

### Owner calls (2026-11-30)

1. **Trimmed.** The Set-aside plan card holds only the tax account and the rate. Each row on the dates list says the
   day its amount was entered ("Entered Oct 2", in grey, under the row's own line).
2. **The year on the paid day is decided** (see below). The other words stay as built; the owner was not asked about
   them one by one.
3. **Changed.** A past date not marked paid shows "Needs you" only when an amount was entered for it. With no amount,
   the row keeps the quiet "…" tick and "No amount entered", and Mark paid stays.
4–6. **Kept** as built.
7. **Kept generic.**

A paid or entered day in a year other than today's now shows its year everywhere it appears: Home ("Paid Jan 10,
2027."), the hero, and the dates list. This was the backlog's "no year" item.

## Deviations and controller rulings

The full ledger with every ruling is in the side-session notes folder
(`coach-phase-3-ledger.md`). In short:
- **T1–T6 (core):** `setInstallmentPaid` takes an `actor` like every audited write; a too-long name is the existing
  field error; the name is per business, returned for every tax form including partnerships; a mark is allowed on any
  date through the API (the screen offers it on past and next dates only); writes that change nothing write nothing; the
  migration test migrates a cut-down database.
- **T7–T11 (words):** a `useAccountantWords()` hook; the sweep's scope (above); the hero-wrap test moved to Task 16;
  the Settings preview line; the package and exports untouched.
- **T12–T14 (screen states):** Change / Not paid on paid dates and the Undo toast; "that covers it" and "$C more than
  this payment" when the account covers the amount (never "$0 to go"); "No more payments for [year]" when every date
  has passed.
- **T15–T17 (process):** e2e from a copy; read-only is the mirror (demo businesses stay writable sample books); git
  rules for every task.
- **T18:** the name wraps everywhere it appears; a button holding it may grow taller.
- **T19–T21:** the 1040-ES note uses §10.2's words; the weekly maths keeps the plan's signatures with UTC-day dates;
  partnerships keep their single note.
- **T22:** no weekly line when it would round to $0 (Review Focus 5 wins over the plan's formula).
- **T23:** every new page opens at its top.
- **T24, T25:** the final review's two fixes (above).

## Backlog (deferred minors)

- Core: the name is normalised twice in one save; one long comment line; an installment error reuses the field name
  `paidOn` (the API rejects it first); the paid-mark read selects every column.
- API: the 60-character check runs before trimming (the field already stops at 60); no UI test for the new hook (like
  its siblings).
- UI: the hero-wrap and preview-wrap unit tests read the CSS text (the phone e2e is the real check); the tax-money
  reads happen in a few components (shared by the query cache); a name ending in "s" is tested in the helper only;
  no test for a paid next date with no amount; Home's "Paid [date]" has no year when it differs from this year.

## Walk through it on a copy

Never point at `.data/` and never use port 5180. The Phase 2 walkthrough copy may still be running on port 5191, so this
one uses **5192** and its own folders.

1. **Copy the code** (not `.data` or `.env`):

   ```sh
   rsync -a --exclude '.data' --exclude '.env' --exclude '.env.*' \
     /Users/kesh/Documents/CodeVault/maslow-books/.claude/worktrees/distracted-bardeen-b82e25/maslow-books/ \
     "$HOME/coach-phase-3-copy/"
   mkdir -p "$HOME/coach-phase-3-data"
   ```

2. **Start it on its own empty data folder** (a fake AI, no Mercury, no keychain):

   ```sh
   cd "$HOME/coach-phase-3-copy"
   BOOKS_DATA_DIR="$HOME/coach-phase-3-data/books.db" \
   BOOKS_FILES_DIR="$HOME/coach-phase-3-data/files" \
   BOOKS_PORT=5192 \
   BOOKS_SECRET_STORE=memory \
   BOOKS_MERCURY_SCHEDULER=off \
   BOOKS_MERCURY_ENV_FILE="$HOME/coach-phase-3-data/no-env-file.env" \
   BOOKS_MERCURY_BASE_URL=http://127.0.0.1:9/api/v1 \
   BOOKS_AI_PROVIDERS=fake \
   BOOKS_AI_FAKE_DIR="$HOME/coach-phase-3-data/ai-answers" \
   npm start
   ```

   It builds the client first, then listens at `http://127.0.0.1:5192`.

3. **Open `http://127.0.0.1:5192`** and choose **Explore the demo business**. To try it on a copy of your own books
   (this is where the migration matters), stop the app, copy your data folder into `$HOME/coach-phase-3-data/`
   yourself (as `books.db` and `files`), and start it again with the same command. The app saves a backup of that copy
   before applying 0032.

4. **Things to look at,** at full width and in a 390px-wide window:
   - **Taxes › Tax money** with nothing entered: "No amount entered" and "Add your accountant's amount".
   - **Settings › Your accountant:** type a name and watch the preview line; save; then visit Tax money, Send to your
     accountant (and its package dialog) and Home's Coming up, which now use the name.
   - **Change amounts:** pick a tax account and enter the next date's amount. The hero, bar and weekly line appear.
   - **Mark paid** on a past date: the date defaults to the due date; change it and save; try **Undo** on the toast;
     then **Change** › **Not paid**.
   - **Mark paid** on the next date: the bar and weekly line give way to ✓ "Paid".
   - A long name (60 characters) on a phone-width window: nothing should scroll sideways.
   - The read-only Mercury copy, if you have one: Mark paid, Change amounts and the name field are disabled, with the
     read-only note.
   - Home › the "Estimated tax" link: Tax money should open at its top.
