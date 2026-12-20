# Classic style: outcome

**Status:** built on `feature/classic-style` (worktree `/Users/kesh/Documents/maslow-books-wt/classic`, cut from
`main` at 161ddb6). **Not merged.** It waits for the owner's walkthrough and OK.
**Spec:** `docs/superpowers/specs/2026-12-19-classic-style-design.md` (owner decisions D1–D2, rulings R1–R9)
**Plan:** `docs/superpowers/plans/2026-12-19-classic-style.md` (tasks C1–C6)
**Picks up:** `docs/superpowers/specs/2026-11-30-classic-view-parked.md` (Approach A)

The app now has two styles over the same screens, web addresses, API and engine. **Coach** stays the default, for
owners who don't want to do bookkeeping. **Classic** is for accountants, CPA firms and people coming from QuickBooks:
a grouped sidebar like the pre-Coach app (tag `classic-ui-2026-11-28`), accounting names first and denser tables.
The choice is per browser. No screen was restored from the tag, no route changed and no migration was added.

**Changed 2026-12-20 by owner decision D3:** Classic, for CPA firms, follows the Mercury-style original of 2026-11-27
(commit `91804db`) instead. D3 replaces R3 (sidebar), R8 (look) and the spec's "no Classic Home dashboard". The
sidebar below is the D3 one; the 2026-12-19 grouped sidebar is kept after it for the record.

## What is on the branch

| Task | What you get | Commits |
|---|---|---|
| Spec and plan | Owner decisions D1–D2, rulings R1–R9, the file design and six tasks | `8c8006f` |
| C1. Style store | `style.ts`: `useBooksStyle`, `setBooksStyle`, `useAccountingFirst`, saved in `localStorage["maslow.books.style"]`. Any address with `?style=classic` or `?style=coach` saves that choice and drops the param (other params and the hash stay). | `1e019b4` |
| C2. Sidebar table | `classicNav.ts`: the grouped sidebar as data. Tests check that every link is a real route and that every page Coach links to is in it. Coach's show/hide conditions are shared as `useNavConditions`. New icons. | `3691b3a`, `13e6d85` |
| C3. Classic shell | `ClassicShell.tsx` (sidebar, top bar), `NavGroup.tsx`, `MenuPanel.tsx` (below 800px), `classic.css`. A **Classic view** button in Coach's header (wide only) and a **Coach view** button in the sidebar footer. | `19c2cd7`, `b241daa`, `95ec63e` |
| C4. Accounting names first, dense tables | In Classic, `PageHeader`, `FigureTile`, `Fold` and the report switch lead with the accounting name, plain words underneath. `DataGrid` defaults to dense. | `95e041c`, `b7d2725` |
| C5. Settings › Look | Two radios, Coach and Classic, applied at once, for every business (mirror and demo too). The plain-words guard now sets Coach and checks it before each page. | `6c297c8`, `59d35c7` |
| C6. e2e | `e2e/classic-style.spec.ts`: switch in Settings, open General ledger, reload, switch back; and a `?style=classic` link. | `91cfac4`, `794e89d` |
| Final review fixes | Accountant pages take the sidebar's name as their heading in Classic; focus kept on a style switch; Menu panel is a named modal dialog with 44px targets; the page behind it is `inert`; the guard and `Root` param are proven by tests. | `612856e`, `528bff6`, `b60ec8a`, `f1b02a6` |

36 files changed, about 2,600 lines added, 48 removed.

## Classic sidebar (R3 as changed by D3)

Home · To review (with the waiting count; also lit on Lock a month) · Transactions · Mercury comparison (when
connected) · Accounts · Reconciliation · Import · Receipts ("N to match") · Cleanup tasks · Journal entries · Invoices
(when used) · **Reports**, always open (Balance sheet, Profit & loss, Cash flow, General ledger, Trial balance,
Prior-period corrections) · **Taxes**, always open (Tax money, Tax summary, Tax mapping, 1099 contractors, Year end) ·
Chart of accounts · Rules · Settings. Footer: Help, then **Coach view**. Icons on top-level items as on 2026-11-27. Money
overview is not listed (Classic Home becomes the dashboard); `/money` still works. Cleanup tasks has no "N open" badge
(2026-11-27 had one): open tasks are already counted in To review's badge (`useQuestionsSummary`), so F1 left it out on purpose.

Superseded 2026-12-19 version: Home · To review (with the waiting count) · **Transactions** (All transactions, Add transactions, Receipts, Mercury
comparison when connected) · **Month end** (Check against the bank, To fix, Lock a month) · **Reports** (Overview,
Profit & loss, Balance sheet, Cash flow) · **Accountant**, always open (Journal entries, General ledger, Trial balance,
Prior-period corrections, Tax categories) · **Taxes** (Tax money, Send to your accountant, 1099 contractors, Tax
summary) · Invoices (when used) · **Setup** (Bank & card accounts, Chart of accounts, Rules, Settings). Footer: Help,
then **Coach view**.

## Rulings

Owner decisions (2026-12-19, final):

- **D1.** Two styles, users choose. Coach is the default; Classic looks like the pre-Coach app.
- **D2.** Approach A: a second shell over the same screens. Only the shell pieces (`BOOKS_NAV`, `NavGroup`,
  `MenuPanel`) come from the tag.

Rulings in the spec (delegated by the owner):

- **R1.** The choice lives per browser in `localStorage["maslow.books.style"]`; anything else means Coach. `?style=`
  saves a valid value and is removed from the address; an unknown value is removed without saving.
- **R2.** Picked in **Settings › Look** (two radios, applied at once), plus one-click buttons: **Classic view** in
  Coach's header (wide only; phones switch in Settings), **Coach view** in the Classic sidebar and Menu panel.
- **R3.** *Replaced by D3 (2026-12-20); the D3 sidebar is above.* The sidebar above. `COACH_AREAS` is the source of truth for routes. The ruling's `/month-end` is not a
  route, so Lock a month links to `/month-end/lock`. `/for-your-accountant` is not in the sidebar: in Classic the
  Accountant group is that index (the address still works).
- **R4.** Where a component already has a plain title and an accounting term, Classic shows the term first. The
  browser tab title follows the visible heading. Coach is unchanged.
- **R5.** `DataGrid` is dense by default in Classic; an explicit `density` always wins.
- **R6.** Coach-only pages (Home letter, Questions, Money overview, Tax money) stay reachable from the sidebar. No
  redesign.
- **R7.** The plain-words guard checks Coach exactly as before; it is scoped to Coach, not loosened. Classic's labels
  ("Chart of accounts", "Journal entries") are retired words in Coach and are allowed only in Classic. A test shows
  the Classic sidebar would fail the scan.
- **R8.** *The "Coach tokens only" part is replaced by D3 (2026-12-20); see "The D3 look" below.* Coach tokens only (navy, teal; amber only for the "To review" count). New CSS in `theme/classic.css`,
  scoped under `.mb-app--classic`, imported before `coach.css`. Reduced motion respected. The current link has
  `aria-current="page"`, a bar and bold weight, not colour alone.
- **R9.** Unit tests for the store, the table, the shell, R4 and R5; one Playwright spec.

Rulings made while building:

- **B1. A Classic-only heading for accountant pages.** Some pages have no `term`, so a sidebar link opened a page
  headed in Coach's words (Chart of accounts opened "Categories"). `PageHeader` takes an optional `classicTitle`,
  used only in Classic: Chart of accounts, Bank reconciliation, Lock a month, Add transactions, Tax categories.
  Coach's headings are unchanged.
- **B2. One frame for both styles.** The first shell remounted `<main>` on a switch and lost the page's state and
  focus; one frame with fixed slots keeps the page mounted.
- **B3. Focus after a switch** moves to the new shell's own switch button (or the page), not to `body`.
- **B4. Menu panel** sits inside the sticky top bar; while open the bar rises to the dialogs' level so page popovers
  can't draw over it. The page behind it gets the `inert` attribute.
- **B5. `classicNav` takes an optional table** (default `CLASSIC_NAV`) so the "drop an empty group" rule is tested
  directly; on the real table no group can empty.
- **B6. `activeNavItem` is generic** so Classic links keep their own type; the longest match wins, so All
  transactions does not light on Mercury comparison.
- **B7. Mounted twice.** `StyleFromUrl` runs in `Root` (covers `/welcome`) and in `AppShell` (hosted app and tests);
  the second run finds no param.
- **B8. e2e ports.** `e2e/fixtures.ts` hard-codes 5199+ (shared 5299+) with no override. The fixture was left alone,
  so e2e ran on those ports (never 5180); the 5240+ preference could not be met without changing it.
- **B9. The Look section** shows for every business, including the Mercury mirror and the demo: it is a browser
  setting, not a change to the books.

## The D3 look: the original's light, dense style (2026-12-20)

Commits `53c2344`, `e53e731`. Classic now looks like the 2026-11-27 original (`91804db`, shots in
`maslow-books-wt/old-ui-shots/2026-11-27-flat/`): a pale grey `#F6F7F9` sidebar, 232px, with a hairline right edge
and the wordmark at the top; a white page; hairline borders; 2px corners; square flat cards with no shadow; 36px rows;
32px controls; flat grey-bordered secondary buttons; navy primary buttons; Manrope 14/20 with the original's sizes
(page title 20/28, card title 16/24, labels and table heads 12px). The current sidebar item is a thin teal bar plus
bold text on white (the original's pink bar is teal). Focus rings are Coach's.

- **How.** `theme/classic.css` restates Coach's tokens on `.mb-app--classic`. Coach's aliases
  (`--app-control-height: var(--coach-h-control)` and the like) are resolved on `:root` and inherited as finished
  values, so each alias is restated too. The motion durations are not restated, so coach.css's reduced-motion block
  still zeroes them. A few scoped rules cover what no token reaches: buttons, chips, field labels, grid and table
  heads, the report switch, in-page tabs, Settings sections (the original's 16px heading over a navy rule, not cards;
  added in review) and Transactions' filter row (kept on one line at 1440px).
- **Overlays.** Dialogs, side panels and the category picker are portalled to `<body>`, outside the frame.
  `useStyleScoped` (in `style.ts`) adds `mb-app--classic` to their overlay in Classic only. The white ground is
  painted on the frame (`.mb-app--classic.mb-app`), so a full-screen overlay keeps its scrim. Toasts render inside
  the frame and need nothing.
- **Coach unchanged.** Ten Coach pages shot at 1440x900 before and after are byte-identical; Coach's overlay classes
  are exactly as before (tested).
- **Left to other steps (structure, not look).** Classic Home became the dashboard in F4 (below). Reports keep R4's accounting term with
  plain words under it. The sidebar shows the Maslow wordmark, not the original's square and "Maslow Books".

## F3: the page header and period bar like the original (2026-12-20)

Beside the sidebar, Classic's top bar is now the 2026-11-27 header row and the period sits in its own bar under it,
outside the page's scroller, as in `91804db`.

- **Top bar.** Left: the page's h1 with its `meta` (dates, counts; Home's "…, compared with …" once the Classic Home
  dashboard passes it) inline in small grey text, then the page's `actions`. Right: Sync, the business, its note and
  **Businesses**, then `?`. Over a hairline.
- **How.** `AppShell` keeps a title-slot element (ref callback in `ClassicTopBar`) and provides it through
  `ClassicTitleSlot` (`PageHeader.tsx`) only when the sidebar shows. `PageHeader` then portals its h1, `meta` and
  `actions` into the slot, as `91804db`'s `PageTitleSlot` did. Coach, narrow Classic, onboarding and anything outside
  the shell get no slot, so their header renders on the page exactly as before (Coach's markup is unchanged).
- **R4 kept.** The plain words stay under the h1, in the top bar: `.mb-page-header__name` is `display: contents`
  there and the `Term` takes its own line, so the dates sit right after the h1. The `subtitle` (the purpose line)
  stays at the top of the page; a page with only a title leaves nothing there.
- **Period bar.** `ClassicPeriodBar` (in `ClassicShell.tsx`) renders `PeriodPicker` on the `showsPeriod` pages: the
  This month / Last month / This year / Custom chips, the month strip with the year above, the dates at the right.
  The chosen month is navy with white text and bold, the months in range in dark text over a navy underline; no pink.
  `PeriodPicker`'s logic is unchanged. The Custom popover overlays the page.
- **The note.** In Classic (wide), `CompanySwitcher` shows the original's words: "No closed periods", or "Closed
  through Mar 31, 2026". "Closed period(s)" is retired in Coach; the guard checks Coach only (R7). Coach keeps
  "Locked through …" once there is a lock date, and the compact switcher is unchanged.
- **Home's period.** Home (`/`) is not a `showsPeriod` page; F4 (below) gives Classic Home its period bar.
- **Tests.** `classic-shell.test.tsx` "Classic page header and period bar…" (8 tests): the h1, meta and buttons in the
  banner, the comparison meta, nothing left on a title-only page, the note both ways, one period bar outside `main`
  and the banner, none on Settings, narrow Classic and Coach keep the header and period in `main`.

## F4: Classic Home, the original dashboard (2026-12-20)

In Classic, Home (`/`) is the 2026-11-27 Home (`91804db`'s `HomeScreen.tsx`); Coach keeps its letter.

- **The switch.** `HomeScreen` (the Home route's screen, exported as before) reads `useBooksStyle()`: Coach renders
  the letter Home, unchanged (now the private `CoachHome`); Classic renders `ClassicHome`
  (`src/screens/home/ClassicHome.tsx`). Every caller of `HomeScreen` (the route, the hosted app, tests) follows the
  style with no route change.
- **What it shows, in order.** The h1 "Home" with "Nov 1, 2026 – Nov 30, 2026, compared with Oct 1, 2026 – Oct 31,
  2026" as its meta (in the top bar, F3); **Getting started** (if not dismissed); **Needs you** (today's
  `NeedsYouList`, the month to lock kept as a line as on 2026-11-27; not on the read-only mirror); then the **Cash**,
  **Expenses** and **Revenue** cards side by side; then **Estimated tax dates**.
  - Cash: net cash flow (signed) with its change, money in, money out, cash coverage ("Not burning" or months),
    monthly build, the weekly net cash flow line, cash by account and total cash.
  - Expenses: total with its change, net margin, expense ratio, the top 5 categories with share bars.
  - Revenue: total with its change, the weekly revenue line, the top 5 categories.
  - Each category opens the general ledger for that category and period (`withPeriod`, now exported from
    `PeriodFigures.tsx`). Figures are in the original's plain numbers (`formatCents`, no `$`).
- **Reused, not copied.** The dashboard API (`useDashboard`), `LineChart` (`charts.tsx`), `Card` (`HomeCard.tsx`),
  `NeedsYouList`, `GettingStartedCard`, `periodText.ts` (`formatChange`, `comparedWith`, `isWholeMonth`) and the tax
  pieces (`estimatedTax.ts`, `accountantWords`, `personalTaxNote`, `ARITHMETIC_ONLY`). New words live in the pure
  `classicHomeText.ts`.
- **Ruling F4-1: the comparison is Money › Overview's.** A whole month compares the same days of the month before
  (`compare: "sameDays"`) and a change reads "+5.8% vs October" (`formatChange` with `comparedWith`), not the
  original's equal-length prior and "vs prior", so `/` and `/money` never show different percentages for the same
  period. Other ranges compare the equal-length period before.
- **Period.** Default last month, written into the address (`useUrlPeriod`). `classicShowsPeriod` (in
  `classicNav.ts`) is Coach's `showsPeriod` plus `/`; `ClassicPeriodBar` and narrow Classic's `PageHeader` use it.
  Coach's `showsPeriod("/")` stays false (its test is unchanged).
- **Estimated tax dates** (`ClassicTaxDates.tsx`; `EstimatedTaxCard.tsx` is gone). The year's due dates with their
  periods; under each, "Paid Apr 14" (with the amount when there is one), "$1,200.00 from Priya (you entered it May
  2, 2026)", or a **No amount entered** link to Tax money. The next date reads "Next: …" and is bold. Then the plain
  arithmetic against the tax account (or that it is archived), the rate line, the 1040-ES note (owners), the core's
  note, Tax money's standing line and "Due dates from irs.gov". Not tracked (more than one owner): dates only, and
  why. A failed load keeps the card with a line and **Try again**.
- **Look.** `classic.css` ports the original's dashboard rules (grid of 300px-min columns, square hairline cards, 24px
  figures, hairline fact rows, share bars, date rows), scoped under `.mb-app--classic`. The share bars and chart lines
  are navy; a hovered category turns deep teal (the original's was pink). Its hover colour eases in only under
  `prefers-reduced-motion: no-preference`.
- **Tests.** `classic-home-text.test.ts` (9: coverage, margin, meta, each tax date line, progress, rate) and
  `classic-home.test.tsx` (19: order of the cards, each card's figures and links, the default period and the period
  bar (and on the page below 800px), the reads' `compare`, a failed dashboard, the mirror, every tax-dates case, Coach Home still the letter with no
  period, and `classicShowsPeriod`). `plain-words.test.tsx`'s one Classic test (R7) waited for the letter's text on
  Classic Home; it now waits for the Cash card. The guard's Coach scan is unchanged.
- **Checked.** ui 1,283 tests pass; typecheck and biome clean; `e2e/classic-style.spec.ts` (2) passes. In a browser
  on the demo business (1440px), Classic Home matches `old-ui-shots/2026-11-27-flat/01-home.png` card for card, and
  Coach Home is still the letter with no period bar.
- **Note.** Switching from Classic Home to Coach on `/` leaves Classic's `?from=…&to=…` in the address; Coach's letter
  ignores a period (as it did for old Home links), so the page is the same.

## Fidelity pass (2026-12-20)

Owner decision **D3** (2026-12-20, recorded in the spec): Classic follows the Mercury-style original of 2026-11-27
(`91804db`). This pass built D3 task by task, then put Classic next to the original screen by screen and fixed what
differed.

| Task | Change | Commits |
|---|---|---|
| F1. Sidebar | The 2026-11-27 flat list with Reports and Taxes always open, plus To review and Tax money; Help and **Coach view** in the footer | `a629008`, `f206d28`, `6f6cc5d`, `5e05475` |
| F2. Look | The original's light, dense style restated on Coach's tokens; overlays scoped; Settings sections as headings over a navy rule; the no-pink test covers every pink token | `53c2344`, `e53e731`, `1f4fa52`, `8653609`, `376cc40` |
| F3. Header and period bar | h1, meta and actions in the top bar; the period in its own bar under it; "No closed periods" note | `47eea8a` |
| F4. Classic Home | The 2026-11-27 dashboard (Getting started, Needs you, Cash / Expenses / Revenue, Estimated tax dates) | `54a1fd8`, `7085d0e`, `3160d9f` |
| Side-by-side fix 1 | Chart of accounts uses the original's words and shows codes | `c1daa69` |
| Side-by-side fix 2 | Reports show their own row names and leave the report switch to the sidebar | `1f43d66` |
| Side-by-side fix 3 | Header, sidebar footer and notes closer to the original | `e7a2f9f` |

**Counts at `e7a2f9f`** (2026-12-20): `npm test` core 1,400 passed (+2 skipped), ui 1,290 passed, local 431 passed, no
failures and no re-runs; `npm run typecheck` clean; `npx biome check packages apps scripts` clean (767 files);
`npm run e2e` (from an rsync copy in `$HOME`, deleted afterwards) 129 passed. Against the last verification
(`f1b02a6`): ui +57, the rest unchanged. No fixes were needed in this pass.

**Screenshots** (1440x900 and 390px, demo business): Classic now in
`/Users/kesh/Documents/maslow-books-wt/old-ui-shots/classic-now/`, the original in
`/Users/kesh/Documents/maslow-books-wt/old-ui-shots/2026-11-27-flat/` (same file names).

**Remaining differences** (from the Home, Transactions, Profit & loss, Chart of accounts and Settings pairs). Home
matches closely. The rest are deliberate unless the owner says otherwise:

- **Sidebar.** The Maslow wordmark, not the original's square and "Maslow Books"; extra **To review** (with its amber
  count) and **Tax money** lines; the Help / Coach view footer. **Invoices** is not listed on the demo (shown only when
  invoices are used; the original always listed it). Receipts' "2 to match" is an amber pill, not the
  original's grey monospace chip. The current item's bar is teal, not pink.
- **Top bar.** A **?** button at the right on every page; Transactions also shows **Add transactions** there.
- **R4 plain words** stay under the h1 ("What you earned and spent" on Profit & loss, "Categories" on Chart of
  accounts), which makes the header row about 7–10px taller than the original's on those pages.
- **Chart of accounts** has a "Show accounting details" checkbox beside **Add account** (the original had none).
- **Transactions** has no Tags column at 1440px, and a **?** beside the Category filter; categories show in full
  more often because the columns are spread differently.
- **Settings** opens with a row of section links (Your business, Look, Connections, Taxes, Your accountant, Tags,
  Your data); the first section is "Your business" (original: "Business details") and lists Books start, Accounting
  basis and Books locked through; Look follows it (Tax money came second in the original).

## Verification (at `f1b02a6`, 2026-12-19)

| Check | Result |
|---|---|
| `npm test` | core 1,400 passed, 2 skipped; ui 1,233 passed; local 431 passed. No failures, no re-runs needed |
| `npm run typecheck` | clean |
| `npx biome check packages apps scripts` | clean, 762 files |
| `npm run e2e` (full suite, from the worktree, ports 5199+ and 5299+) | 129 passed (127 before + 2 new), 2.5 min |

Against `main` at 161ddb6 (core 1,400 +2 skipped, ui 1,101, local 431, e2e 127): ui +132, e2e +2, the rest unchanged.
The two core skips are the real-Mercury parity test and the two-migrations-at-once test (needs a real Postgres
server). e2e ran straight from the worktree: its path has no dot-folder, so no rsync copy was needed.

## Known gap: Files for QuickBooks and local-model settings

`main` at 161ddb6 has neither the **Files for QuickBooks** screen nor the **local-model settings**; both are on other
branches (`feature/ofx-import` and its successors). Classic cannot link to what is not there yet. When those branches
and Classic meet in `main`, whichever merges second must:

1. Add **Accountant › Files for QuickBooks** to `CLASSIC_NAV` in
   `packages/books-ui/src/components/shell/classicNav.ts`, and its route to the "every link is a route" test in
   `packages/books-ui/test/classic-nav.test.ts` (the "every Coach page is in Classic" test will fail until it is
   added, if Coach links to it).
2. Nothing for the local-model settings: they live inside Settings, which Classic already links to. Check they read
   well in Classic (dense tables, accounting names first) on the walkthrough.

## Walk through it on a copy

Never point at `.data/` and never use port 5180. Earlier walkthrough copies may still hold 5191 and 5192, so this one
uses **5193** (any free port from 5191 up works) and its own folders.

1. **Copy the code** (not `.data` or `.env`):

   ```sh
   rsync -a --exclude '.data' --exclude '.env' --exclude '.env.*' --exclude node_modules \
     /Users/kesh/Documents/maslow-books-wt/classic/ "$HOME/classic-style-copy/"
   mkdir -p "$HOME/classic-style-data"
   cd "$HOME/classic-style-copy" && npm install
   ```

2. **Start it on its own empty data folder** (a fake AI, no Mercury, no keychain):

   ```sh
   cd "$HOME/classic-style-copy"
   BOOKS_DATA_DIR="$HOME/classic-style-data/books.db" \
   BOOKS_FILES_DIR="$HOME/classic-style-data/files" \
   BOOKS_PORT=5193 \
   BOOKS_SECRET_STORE=memory \
   BOOKS_MERCURY_SCHEDULER=off \
   BOOKS_MERCURY_ENV_FILE="$HOME/classic-style-data/no-env-file.env" \
   BOOKS_MERCURY_BASE_URL=http://127.0.0.1:9/api/v1 \
   BOOKS_AI_PROVIDERS=fake \
   BOOKS_AI_FAKE_DIR="$HOME/classic-style-data/ai-answers" \
   npm start
   ```

   It builds the client first, then listens at `http://127.0.0.1:5193`. Choose **Explore the demo business**. To try
   it on your own books, stop the app, copy your data folder into `$HOME/classic-style-data/` yourself (as
   `books.db` and `files`) and start it again with the same command.

3. **Things to look at,** at full width and in a 390px-wide window:
   - **Coach is unchanged** at first: the tabs, and a **Classic view** button in the header (wide only).
   - **Settings › Look:** pick **Classic**; the sidebar appears at once. Reload: it stays.
   - **The link:** open `http://127.0.0.1:5193/?style=classic` (or `?style=coach`) in a fresh window. The style
     follows and `style=` leaves the address. Try `/reports/profit-and-loss?from=2026-01-01&style=classic`: the
     period is kept.
   - **Sidebar:** every group and link; the current page is marked by a bar and bold text; To review shows the
     waiting count. Mercury comparison and Invoices appear only when they apply.
   - **Accounting names first:** Profit & loss, Balance sheet, Cash flow and the report switch; Chart of accounts and
     Reconciliation headings (since D3, each page's heading is its sidebar word); the figure tiles on Money › Overview. Tables are denser.
   - **Classic Home (F4):** the 2026-11-27 dashboard: Getting started, Needs you, Cash / Expenses / Revenue for last
     month with the period bar above, then Estimated tax dates. Pick another month: the cards and the "compared with"
     dates follow. A category opens the general ledger for that period.
   - **Phone width:** the sidebar folds into **Open menu**; the panel shows the same groups and **Coach view**; a link
     closes it.
   - **Coach view** in the sidebar footer takes you back; Coach looks exactly as before.

4. **Stop it** with Ctrl+C in its terminal (not Ctrl+Z), then delete `$HOME/classic-style-copy` and
   `$HOME/classic-style-data`.

## Owner decisions for the walkthrough

- Are the Classic labels right for an accountant? Since D3 they are the 2026-11-27 words; "To review" is the one
  addition.
- Should Welcome also offer the choice (the parked spec's idea), or is Settings › Look enough?
- Should phones get a one-click switch too (today: Settings › Look only, by R2)?

## Backlog

- Add **Accountant › Files for QuickBooks** when that branch and Classic meet (see Known gap).
- A second Playwright project that runs every spec in both styles (out of scope by the spec).
- Per-business or per-user choice (needs logins); a Classic glossary.
- New screens must work in both shells: give an accountant page a `term` or `classicTitle` when it is added.
