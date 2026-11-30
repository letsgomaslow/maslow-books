# Coach Phase 2, the Coach look in production: outcome

**Status:** built on `feature/coach-phase-2`, cut from main `e865c97`, with the Phase 2b polish on top (see "Phase 2b
(polish)" at the end). **Not merged.** It waits for your walkthrough on a copy and your OK to merge. **Spec:** `docs/superpowers/specs/2026-11-28-coach-phase-1-design.md` (§10.1).
**Plan:** `docs/superpowers/plans/2026-11-28-coach-phases-2-3.md` (Tasks 1 to 12 are this phase).

## What shipped against spec §10.1

| §10.1 item | What you get | Commits |
|---|---|---|
| §7 tokens through `theme/coach.css` | The Coach colours, type, radii and focus ring as tokens. The pink signal and the purple link are gone. Teal is the link colour. | Task 1: `d64e5f2` |
| Coach parts (§8) | Figure tile, CTA card, checklist, panel, fold and term parts, a large button size, a count badge. | Task 2: `471edc3`, `05afd34`, `da39070` |
| Where every screen lives | One table maps all 32 screens to the five areas (Home, Questions, Money, Taxes, Settings). | Task 3: `1d48e23` |
| The three new pages | `/questions` holds Needs you, To fix, receipts and Wrap up. `/money` is the Money overview. `/for-your-accountant` is the accountant landing page. | Task 7: `209b8ee`, `07134aa`. Task 8: `e288ff0`, `f18896e` |
| The `/taxes` redirect | `/taxes` now opens `/taxes/tax-money`. | Task 8: `e288ff0` |
| The §6 shell | Header tabs, phone bottom bar, Questions badge (shows nothing, never "0"). The sidebar and Menu button are gone. | Task 4: `e378357` |
| In-area pills, period picker in pages | Pills under the page title. The period picker sits inside the pages that use it. | Task 5: `ca37bfd` |
| Home (§6.1) | A letter, figures, a Questions card and "Coming up". It says "Can't tell yet" when data is missing and claims only what it checked. | Task 6: `186d91d`, `a07a6c6` |
| The §9 words (not the accountant's name) | "Wrap up [Month]", "Lock [Month]", "Locked", "Send to your accountant". "Send to my CPA" is retired. A new "Wrap up" glossary entry. | Task 9: `93b59dd`, `e454b11` |
| Every §5.1 route in the Coach look | Dialogs, side panel, toasts, the glossary **?**, Money, Questions, Taxes, Settings, Help, onboarding, Welcome and the 404. Report-kind switch on report pages. | Task 10: `bfacb8e`, `775f4d6`, `9bad578`, `3f64784`, `a428fbd`, `855080b`, `6b1bcad`, `8880545`, `c1abf01` |
| Phone layouts at 390px | One-row phone header, 44px touch targets, owner tables that stack, two-line rows in the transactions list and import review, a Filters fold on phone, `viewport-fit=cover`. A 64-run tour at 390 and 1440 checks fit, errors and tabs (70 runs since the fix wave). | Task 11: `2659e61`, `58a21d6`, `0dce73a`, `ebcea33`, `8b4f5ab`, `3ba34ab`, `b02a40d`, `b17b5d6` |
| Verification and this doc | Task 12: this doc and the screenshots. | Task 12: `682b901` |
| Final review fixes | Old Home's figures on Money › Overview with the period picker (R23); one Questions count (R24); Help points at Questions (R25); the bank-match all-clear needs a real comparison (R26); the dead Estimated tax card removed; the tour covers Welcome, setup and the 404. | `19a7c87`, `20bfe9a`, `e3c4f42`, `f324cf7`, `82b7c05`, `676456a`, and the commit that updates this doc |

Stays the same, as the spec says: data, the API, existing web addresses (only the `/taxes` target changed), engines,
and the glossary content apart from "Wrap up". `git diff --stat e865c97..HEAD -- packages/books-core` is empty: no core
code changed.

## Verification (after the final review's fix wave, at `676456a`, plus this docs commit)

Logs are in the git-ignored SDD folder: `final-fix-unit.log` and `final-fix-e2e.log` (each fix commit's gate is in
`final-fix-*-gate.log`). The Task 12 run (at `b17b5d6`) is in `task-12-unit.log` and `task-12-e2e.log`.

- **lint:** `Checked 715 files in 490ms. No fixes applied.` Exit 0.
- **typecheck:** clean in core, ui and local. Exit 0.
- **npm test (full, including books-core):**
  - core: 98 files passed, 1 skipped; 1373 tests passed, 1 skipped.
  - ui: 60 files passed; 950 tests passed.
  - local: 32 files passed; 429 tests passed.
  - Exit 0. **No failures, so no load re-runs were needed (R11)**, though the load average was about 35.
  - Against Task 12 (ui 61 files, 934 tests): the fix wave added 27 ui tests and removed the 11 tests of the deleted
    Estimated tax card (and its file). Core and local are unchanged.
  - The `e865c97` baseline, taken under load 80, had core 1367/1374 with 6 timing failures, ui 766/767 with 1 timeout,
    and local 429/429.
- **e2e (full, from a copy outside the dot-folder, via `e2e.sh`):** 123 passed, 0 failed (2.5 minutes). The baseline was
  40. The 123 are the old specs (updated only where nav labels or structure changed, R6) plus `coach-tour.spec.ts`,
  which now visits every route, the 404 page, Welcome and setup at 1440 and 390 (70 runs), and `/money` in the
  period-picker fit checks at 800 and 960.
- **axe:** axe not available. `@axe-core/playwright` is not a dependency, and it was not added without your OK. The
  tour checks fit, console errors and the right tabs. It does not check colour contrast or ARIA rules the way axe does.
  So the spec's "axe finds no new violations" is **not verified**.
- **Screenshots:** `docs/superpowers/plans/coach-phase-2-shots/`. Home, Questions, Money, Taxes and Settings, each at
  1440 and 390 (`home-1440.png`, `home-390.png`, and so on), plus `money-figures-1440.png` and `money-figures-390.png`
  scrolled to "How the business did". Home and Money were re-taken after the fix wave (the demo's Home now reads "10
  waiting for your OK" with "4 other questions are waiting", and the badge and the Questions card both say 5);
  Questions, Taxes and Settings are from Task 12. Taken from the demo business on a temporary copy (port 5191, its own
  empty data folder, then **Explore the demo business**). Viewport shots, not full page. (Home, Questions and Money
  were replaced in Phase 2b; see that section.)

## Final review and its fix wave

A whole-branch review (`e865c97..682b901`) returned "ready to merge, with fixes". What it found and what changed:

- **Old Home's figures had no home (critical).** Months of cash left, cash added per month, the change against the
  period before, net margin, expense ratio, the top categories with their general-ledger drill-downs, and the choice
  of period were all dropped with old Home. They now sit on Money › Overview under "How the business did", plain words
  first with the accounting name under each (ruling R23), read from the same dashboard call as the charts. `/money`
  shows the period picker (default last month). The month in progress is compared with the same days of the month
  before, and the section says which days ("Nov 1–27 vs Oct 1–27"). **Cash per account is Cash today's alone:** the
  old card listed each account's cash at the period's end, but `/money` already lists each account's balance today,
  and two cash totals on one page (from different account sets, and on "This month" both dated today) could disagree.
  The period-end cash still drives "Months of cash left", which says it assumes cash keeps going out as it did in the
  period; the period-end balances per account are on "What you own and owe" for the same period.
- **One count, named units.** The badge, Home's Questions card, the letter's lead and Questions' empty state now share
  one count: Needs you's count plus the receipts waiting (ruling R24). Questions no longer adds open tasks (the
  `toFix` items already count them). **The two numbers on the demo are two units:** the headline "10 waiting for your
  OK" counts the transactions inside one item, while the badge's 5 counts questions. The lead now names its unit:
  "This needs you first. 4 other questions are waiting." Questions shows one empty message, not two.
- **Help pointed at the old nav.** Help now says Questions, Wrap up a month and Money › Accounts, and the glossary calls
  Needs you "the list on Questions" (ruling R25). Anchors and meanings are unchanged.
- **The bank-match all-clear could be empty.** With nothing off and nothing missing, the dashboard's 0 / 0 can still
  mean nothing was compared. The claim now also needs a period in the window that was compared with its statement and
  matched, read from the existing reconciliation periods (ruling R26). No API change. A statement-date check was
  considered and dropped: it cannot tell a real October match from an idle October.
- **Smaller fixes.** The unused Estimated tax card, its tests and its CSS are gone (its helpers moved to
  `screens/home/estimatedTax.ts`). The tour now visits Welcome, setup and the 404 page too.

## Behaviour and wording changes to check on the walkthrough

Phase 2 was meant to change the look, not what things do. These are the places where it changed more than the look:

- **Locking a month.** The button on the Wrap up page now says "Lock [Month]" (it said "Lock through…"; that wording
  stays only when no single month is offered). Home's old one-click "Lock November" line is gone: locking happens on
  the Wrap up page only (R13).
- **Row checkboxes.** In the transactions list and import review, a click anywhere in the checkbox cell now selects
  the row. Before, a click beside the small box opened the row. This applies on desktop too (Task 11).
- **Filters on a phone.** On a phone the transaction filters are folded under "Filters", and open by themselves when
  a filter is on (R21). Desktop is unchanged.
- **The Questions count.** "Nothing waiting" on Questions now uses the badge's count (Needs you plus receipts). It no
  longer adds open "To fix" tasks separately, because Needs you already lists them (R24).
- **Period-end cash by account.** Old Home's "Cash by account / Total cash" for the chosen period is not on Money ›
  Overview, so the page shows one cash total ("Cash today"). The same balances are on "What you own and owe" for that
  period (R23).
- **Two pairs of similar labels on Money › Overview.** "Money in / Money out" are revenue and expenses; "Cash in / Cash
  out" are bank flows. Say if these read as the same thing to you.
- **Help and one glossary line.** Help's steps and the Needs you glossary line now point at Questions and Wrap up,
  not the old sidebar (R25). Meanings are unchanged.

## Deviations and controller rulings

Each ruling has its reason and what it costs if it turns out wrong. R2 was withdrawn (a miscount; the table has the 32
rows the plan says).

**Order and process**
- **R1.** The order was 1, 2, 3, 7, 8, 4+5, 6, 9, 10, 11, 12. Every tab and link target exists before the shell points
  at it, and the Needs-you tests move to Questions before Home drops the list. The spec leaves screen order to the
  builder. Cost if wrong: none; tasks kept their own text and commits.
- **R3.** Task 4 may edit `local/src/routes.tsx` and `ui/index.ts` to drop `BOOKS_NAV` (the plan's file list missed
  them). Cost: none.
- **R4.** Tasks 4 and 5 were built as one unit (two commits, one per task), and all e2e specs were updated for the new
  nav at the end of the unit, because the suite is red between them. Cost: a bigger review diff.
- **R6.** Any task that changes a nav label or heading that an e2e spec asserts updates that spec (labels and
  structure only). All 11 spec files count, not the "six" the plan names. Cost: none.
- **R10.** The machine load made the core suite time out, and Phase 2 changes no core code. So the per-commit gate
  skipped core, and the full `npm test` including core ran at baseline and here. Cost if wrong: a core break found
  only at Task 12. It was not: core passes.
- **R11.** A gate run counts as passing when every failure is a timeout or perf-budget failure and each failing file
  passes alone. Both runs are recorded. Cost if wrong: a real flake hides behind load. The Task 12 run had no
  failures.

**Product rulings**
- **R5.** When no month is ready, the Questions "Wrap up a month" mint panel still carries an "Open Wrap up" link to
  `/month-end/lock`, so locking and unlocking stay reachable. Cost: one extra link you may not want.
- **R7.** The shell unit adds any click path the sidebar gave that no tab, pill or in-page link replaces (for example
  "Add transactions" on Money › Transactions, "Check against the bank" on Money › Accounts). Cost: none.
- **R8.** Only links meant to land on the Needs-you list were repointed to `/questions`. The brand link and the 404's
  way home stay `/`. Cost: none.
- **R9.** e2e was searched for `/taxes` use, and `taxes.spec.ts` runs with the redirect task. Cost: none.
- **R12.** `/reports/balance-sheet` and `/reports/cash-flow` light the Reports pill and show the period picker.
  `/import` and `/import/:id` light the Transactions pill but show no period picker. Cost: none.
- **R13.** On `/questions` a month that is ready to lock shows once, as the Wrap up card in section 4, not also as a
  Needs-you line (spec §6.5, one way to do the job). Cost: the direct "Lock November" shortcut is gone now that Home
  drops its list; locking happens on the Wrap up page, which is the spec's intent.
- **R14.** The §8 card and batch-review look for Questions is done in CSS on the existing markup, with no change to
  behaviour or accessible names. Cost: markup may need a light class addition.
- **R15.** The "To fix" and "Receipts to match" link sections stay when nothing waits (spec §6.5). The mint panel is
  added, not a replacement. Cost: none. (Since R24 that mint panel is the Needs you list's own empty line, the page's
  one empty message, shown when the shared count is 0.)
- **R16.** The three report pages get a way to switch report kind (profit and loss, balance sheet, cash flow, in plain
  names) that keeps the period, and Money's report links keep the period. The old sidebar gave this. Cost: small.
- **R17.** The phone header is one row (compact switcher, long business name cut short with the full name still
  readable to assistive tech), and `viewport-fit=cover` is added to `apps/books-local/index.html`. Cost: none.
- **R18.** The plan's `letter.ts` and `Letter.tsx` collide on a case-insensitive Mac (TS1149 and TS1261). The pure
  module is `ui/screens/home/letterState.ts`; the component stays `Letter.tsx`. Cost: none.
- **R19.** The §8.15 popover content (the term, its meaning, and "Your accountant may say: <word>") is in Phase 2
  scope. The glossary already has the accountant's word. Cost: none.
- **R20.** The long owner grids (transactions, import review) get a narrow mode on phones: a taller fixed row,
  columns placed as main, second line, or hidden, and headers kept for the visible columns. Spec §6.3 and your
  decision 6 rule out sideways scrolling. Cost if wrong: a medium change to the data grid; a sort that lived only on a
  hidden column may be missing on a phone (Date sort moved into the Description header).
- **R21.** On phones only, the Transactions filters fold into a "Filters (N on)" control, open by default when any
  filter is on. Presentation only; no state or address change. Cost if wrong: one tap to reach the filters on a phone.
- **R22.** Table roles for screen readers go in the markup (the `Stack*` wrappers and role props, each with a scoped
  lint ignore and a reason), not in a script that patches the page after it renders. This covers panels that render
  outside the page. Cost: none.

**Final review rulings** (word for word from the controller's ledger)
- **R23.** Ruling: port the old Home dashboard figures into Money › Overview (UI-only, data already in useDashboard)
  and give /money the period picker (Overview pill usesPeriod + PERIOD_PAGES) — spec §2 Goal 1 "one home or explicitly
  parked"; Money answers "where does my money stand". — Cost if wrong: Money Overview gets busier; owner may prefer to
  park some figures.
- **R24.** Ruling: one shared Questions-count helper for badge, Home card, letter lead and Questions' empty state; the
  lead names its unit ("N other questions are waiting"); the §6.1 headline wording stays. — Cost: none.
- **R25.** Ruling: Help's directions and the glossary line "the list on Home" are corrected to Questions / Wrap up — a
  factual pointer, not a change of meaning; §10.1's "glossary unchanged" protects meanings. — Cost: owner may want the
  glossary line left; easy revert.
- **R26.** Ruling: the Task 6 park on the bank-match all-clear is overturned (spec §2 anti-goal names this case):
  tighten with a UI-only condition proven by a test (e.g. some live account's lastImport.periodEnd >= lastMonthEnd),
  or drop the check. — Cost: the all-clear lists one fewer check.

**Decisions to know about**
- **Focus ring (spec §7.1 note 2).** The double ring was kept, as built in Task 1: a 3px `#73C1AE` outline with a 1px
  navy inner ring. It passes the 3:1 rule that `#73C1AE` alone (about 2:1 on white) does not. The spec let the builder
  switch to a teal ring if the double ring looked wrong; it did not. Cost if wrong: a swap of one token.
- **R18 file rename.** See R18 above.
- **Accepted as built.** The page title, count and actions sit in the page, not in the header (this matches the
  preview, with §6.4 pills under the title). Money carries last month into Transactions, as the old Home to sidebar
  flow did. The read-only mirror shows no Questions badge, matching its Questions page. Home and the 404 light
  Home in the nav, as Task 3 specifies.
- **Purpose line size.** The page's purpose line is 16/24, not the §7.2 lead size of 19/31. A judgment call.

## Parked findings and backlog

**Parked with a ruling (real, not fixed in Phase 2)**
- **No `?` on Kept (§8.3).** There is no glossary entry for it, and the plan adds none beyond "Wrap up". Add the entry
  and the `?` together later.

**Not built, needs more than CSS or a small change**
- Per-entry batch rows on Questions (§8.7). Groups stay per payee.
- Accounts "Matches the bank through …". The API gives no matched-through date, and deriving one would claim
  matches nobody checked.
- Import review question and batch parts (§8.5, §8.7) need new components.
- No inline category picker in a phone transaction row; the side panel and the `c` shortcut do it.

**Gaps and rough edges, by area**
- *Home:* the "Coming up" list silently drops the Wrap up and Send lines if Needs you fails to load. The read-only
  copy says "read-only copy" twice. The Getting-started card sits between the letter and the figures (outside the
  §6.1 order). The 1099 "Coming up" line was skipped.
  The freshness line counts uploaded accounts under "synced" wording only where Mercury is connected (fixed for the
  split; check on a mixed business).
- *Questions:* the counts (To fix, receipts) stay silent if their load fails. Duplicate `.mb-needs-groups` rules in
  `app.css` (already there before Phase 2).
- *Money:* loan, cash and other accounts are in the table but not the total, with no note. Fold titles repeat their
  terms (as the brief said). Charts pop in while loading. The cards-hidden branch has no test.
- *Wrap up:* a mid-month `?date` titles "Wrap up September" though the dialog presets the 15th. The glossary id
  `send-to-my-cpa` keeps its old slug for anchors. Help does not show "see also". `windowStart` is not enforced if
  the books start after the date.
- *Words:* "Package for your CPA" and its id `package-for-your-cpa` are kept (the accountant-facing package name).
- *Shell and nav:* `PERIOD_PAGES` and `usesPeriod` are two sources of truth. `nav.ts` has a dead `p !== "/"` guard.
  No test that the Mercury page beats the Transactions prefix.
- *Look:* unused `--app-control-radius: 2px` and `--app-selected` purple in `app.css :root` (overridden). Unused
  icons (chart, receipt, rules, upload) kept on purpose. `DataGrid`'s `rowHeight` override does not reach the header.
  Duplicate dialog and panel focus rules. `.mb-tasks-table` has split blocks. A global `:focus-visible` box-shadow can
  override single-class inset bars; Task 10's sweep checked it.
- *Phone:* the Accounts "—" on desktop is CSS text (some screen readers may say "blank"). Import review rows are a
  fixed 128px.
- *Tests:* no tests for Fold Show/Hide words, Panel "later", FigureTile kept/help, or Checklist detail/term. The CTA
  card's verb pill is hidden from assistive tech, so the verb is not in the link's name. Badge's count tone has no
  comment saying it has no dot.

## What's left for Phase 3 (plan Tasks 13 to 17)

- **13** Core: the accountant's name and paid marks (migration `0032`, `setInstallmentPaid`).
- **14** API and client for the name and paid marks.
- **15** The naming helper (`ui/format/accountant.ts`) and Settings › Your accountant.
- **16** The Coach Tax money screen: hero, progress, weekly line, dated list with Mark paid, 1040-ES note.
- **17** Phase 3 verification and outcome.

Phase 2 hands these to Phase 3:
- **"Package for your CPA".** Left as is. Task 15's sweep (`grep -rn "your CPA\|tax professional\|your accountant"`)
  should run each of these through the naming helper.
- **Home "Coming up" accountant wording.** The line "Send to your accountant: N steps left" avoids the word CPA on
  purpose. Task 15 makes it name-aware.
- **Send to your accountant and the Taxes screens** use "your accountant" today, as plain words, until the name
  helper exists.
- **Tax money** still opens as today's settings-style form. Task 16 replaces it.
- **The 1099 "Coming up" line** was skipped in Task 6.

## Walk through it on a copy

Never point at `.data/` and never use port 5180. The app serves its files from a path with no dot-folder, so run it
from a copy of this worktree, not from inside `.claude/`. These commands use port 5191.

1. **Copy the code** (not `.data` or `.env`):

   ```sh
   rsync -a --exclude '.data' --exclude '.env' --exclude '.env.*' \
     /Users/kesh/Documents/CodeVault/maslow-books/.claude/worktrees/charming-shtern-843b03/maslow-books/ \
     "$HOME/coach-phase-2-copy/"
   mkdir -p "$HOME/coach-phase-2-data"
   ```

2. **Start it on its own empty data folder** (a fake AI, no Mercury, no keychain):

   ```sh
   cd "$HOME/coach-phase-2-copy"
   BOOKS_DATA_DIR="$HOME/coach-phase-2-data/books.db" \
   BOOKS_FILES_DIR="$HOME/coach-phase-2-data/files" \
   BOOKS_PORT=5191 \
   BOOKS_SECRET_STORE=memory \
   BOOKS_MERCURY_SCHEDULER=off \
   BOOKS_MERCURY_ENV_FILE="$HOME/coach-phase-2-data/no-env-file.env" \
   BOOKS_MERCURY_BASE_URL=http://127.0.0.1:9/api/v1 \
   BOOKS_AI_PROVIDERS=fake \
   BOOKS_AI_FAKE_DIR="$HOME/coach-phase-2-data/ai-answers" \
   npm start
   ```

   It builds the client first, then listens at `http://127.0.0.1:5191`.

3. **Open `http://127.0.0.1:5191`.** Choose **Explore the demo business** on Welcome (Riverbend Studio, built offline).
   To use a copy of your own books instead, stop the app, copy your data folder into `$HOME/coach-phase-2-data/`
   yourself (as `books.db` and `files`), and start it again with the same command.

4. **Things to look at,** at full width and in a 390px-wide window (or the browser's phone view):
   - The five tabs: Home, Questions, Money, Taxes, Settings. On a phone they are the bottom bar.
   - Home: the letter, "Open Questions", figures, "Coming up". On a business with no data it should say "Can't tell
     yet" and name what is missing.
   - Questions: Needs you, To fix, receipts, and the Wrap up card. Press through Wrap up and read "Lock [Month]".
   - Money: Overview, Transactions (on a phone, the Filters fold and two-line rows), Reports (the report switch keeps
     the period), Accounts.
   - Taxes: `/taxes` lands on Tax money. Send to your accountant, in the same pills.
   - Settings, Help, and a **?** beside a glossary word (term, meaning, "Your accountant may say").
   - Tab with the keyboard: the focus ring should show on every control.
   - Try **Reset demo** and the read-only copy if you have one: no control that writes should be live there.
   - Home's headline and the Questions badge count different things: on the demo, "10 waiting for your OK" is ten
     transactions in one question, and the badge's 5 is five questions. The lead under the headline says "4 other
     questions are waiting", so the two add up.
   - Money › Overview: pick a month in the period picker and read "How the business did" (months of cash left, the
     changes against the month before, the top categories, each opening its general ledger for that month).

5. **Stop and clean up** when done: press Ctrl+C, then `rm -rf "$HOME/coach-phase-2-copy" "$HOME/coach-phase-2-data"`.

When you are happy, say so and I will ask for your OK to merge. Merging needs that OK. There is no remote.

## Phase 2b (polish)

**Status:** built on the same branch, `feature/coach-phase-2`, after the Phase 2 docs (`d4e61f7`). **Not merged.** It
waits for your walkthrough on a copy. **Spec:** `docs/superpowers/specs/2026-11-29-coach-polish-design.md` (approved
Nov 29, with §10a). **Plan:** `docs/superpowers/plans/2026-11-29-coach-phase-2b-polish.md` (8 tasks). You picked logo
B, Home A and all nine motions.

### What shipped against the polish spec §11

| §11 item | What you get | Commits |
|---|---|---|
| The logo | The Maslow mark in navy, beside MASLOW, a thin rule, then BOOKS in IBM Plex Mono in the muted grey, on the white header. (The mark is drawn in the text colour, so it turns white only on a navy surface.) Its accessible name is "Maslow Books". On a phone the header shows only the mark. Welcome and onboarding have the large lockup, and the favicon is the mark. | Task 2: `fb141fa`. Onboarding: `caaa14a` |
| Home charts: Cash on hand | The cash figure counts up. A chip shows the change since last month end (▲/▼ in words). Beside the switch, a runway line: when cash is falling, how many months it lasts at the last 90 days' pace; when it grew, "Cash grew over the last 3 months"; nothing for no change (B10), or when cash is already below zero and still falling. The chart switches between 30D, 90D and 1Y; the choice lasts the session. The switch offers only ranges that draw different days: books under 90 days old get 30D and 90D, books of 30 days or fewer get no switch. While a new range loads, the old line stays dimmed with "Loading…". New books get "The chart starts once there are two weeks of data." and never $0. | Task 6: `c8cb506`, `b01b4bc`, `4fdbe51`. Final fix wave: `e2b1355`, `caaa14a` |
| Home charts: "[Month] so far" tiles | Money in, Money out and Kept for this month so far. Each has a change line against the same days last month, and six months of bars: gaps before the books start, a hairline for a real $0, and losses below a baseline, read "lost" in words. | Task 7: `b295aa4`, `88ce541`. Task 8 polish: `6cb108f` |
| Depth | Two shadow tokens. Owner-screen cards rest on the first; clickable cards rise to the second. The Fold cards on `/for-your-accountant` get the resting shadow too, and a closed Fold lifts on hover or keyboard focus (an open one stays put); only the dense tables and grids stay flat. | Task 1: `b4e616b`. Fold keyboard lift: `caaa14a` |
| The nine motions (§6) | 1. Side panel slides in and out. 2. Buttons respond. 3. Cards lift. 4. Help and dialogs pop up. 5. The toast slides up and away. 6. Numbers count up. 7. The page settles in. 8. Tabs, pills, the period picker and Home's range switch glide (on a phone the period presets wrap and don't glide, B14). 9. Ticks fill when an item is done. All are off under reduced motion. | #2, #3: Task 1 `b4e616b`. #1, #4, #5: Task 3 `5297c56`, `6e0e2e2`. #8: Task 4 `538cbe7`, `8732cb9` (Home's switch in Task 6). #6, #7, #9: Task 5 `cde8156`, `e34bcfe` |
| Tests pass, no core or API change | See Verification below, including the new motion-on e2e spec. | Task 8: `cba7ccc` |
| Screenshots | Home, Questions and Money at 1440 and 390 replace the Phase 2 ones in `coach-phase-2-shots/`, plus `home-motion-1440.png`. | Task 8: `8b2c2a2`. `home-motion-1440.png` retaken in the final fix wave |
| This section, and your walkthrough on a copy | This section. Walkthrough items are at its end. | Task 8: this docs commit |

**Task 8's Home polish** (`6cb108f`, from Task 7's review):

- A losing month's Kept still shows "-$40.00". A screen reader now hears "Lost $40.00" (B12). The change line never says
  "lost".
- The three change lines show only when your books cover all of last month's same days (B13). A business that started
  part-way through last month sees no change line until next month.
- While the six months load, each tile keeps an empty box where the bars will go, so the page does not jump when they
  arrive.
- If a month can't be read, each tile says "Couldn't load the last six months." where the bars go. The cash chart does
  the same.
- The bars grow in 600ms, 60ms apart, so the last one lands with the 900ms count-up. Under reduced motion they are
  simply there.
- Tidy-ups:
  - There is one shared counting helper.
  - `keptOf` is the one place Kept is worked out.
  - The bars' pure helpers live in `monthBars.ts`, which imports no component. `formatChange` moved to
    `periodText.ts` and `signedDollars` moved to `format/money.ts`.
  - `MiniBars` takes its text alternative as a prop, as `AreaChart` does.

### Verification (at `cba7ccc`, plus this docs commit)

Logs are in the git-ignored SDD folder `.superpowers/sdd/2026-11-29-coach-phase-2b-polish/`: `task-8-full.log` (lint,
typecheck, full `npm test`), `task-8-e2e.log` (full e2e), `task-8-e2e-motion.log` and each commit's `task-8-gate*.log`.

- **lint:** `Checked 733 files in 499ms. No fixes applied.` Exit 0.
- **typecheck:** clean in core, ui and local. Exit 0.
- **npm test (full, including books-core):** exit 0. No failures, so no load re-runs were needed (R11), though the load
  average was about 27 to 31.

  | Suite | Files | Tests |
  |---|---|---|
  | core | 98 passed, 1 skipped | 1373 passed, 1 skipped (unchanged from Phase 2) |
  | ui | 66 passed | 1042 passed (Phase 2 had 950) |
  | local | 32 passed | 429 passed |

- **e2e (full, from a copy outside the dot-folder, via `e2e.sh`):** 125 passed, 0 failed (2.5 minutes).
  - The 125 are Phase 2's 123 and the new `motion.spec.ts` (2 tests).
  - The tour's 70 runs (every route at 1440 and 390) are included.
  - Every spec except `motion.spec.ts` runs with reduced motion (B2).
- **The motion-on spec** (`apps/books-local/e2e/motion.spec.ts`) allows motion and records events before the app
  loads:
  - The side panel goes `open` → `closing` → removed, and so does the toast.
  - The cash figure counts through several values and lands on the exact amount that screen readers were given from
    the start.
  - A guard checks that the browser really allows motion.
  - Checked against a mutant: under reduced motion both tests fail (no `closing` state; no counting).
- **No core, API or contract change:** `git diff --stat e865c97..HEAD -- packages/books-core apps/books-local/server
  apps/books-local/contract` is empty. No dependency was added (no shadcn, Tailwind, Radix or `motion`).
- **No sideways scroll:** Home, Questions and Money measured scrollWidth equal to the window at 1440 and 390 when the
  shots were taken.
- **Screenshots** (`coach-phase-2-shots/`) are from the demo business on the e2e copy, with a throwaway spec that is
  not committed:
  - Replaced: `home-1440.png`, `home-390.png`, `questions-1440.png`, `questions-390.png`, `money-1440.png` and
    `money-390.png`. Home is the whole page, since its charts are below the fold. The others are the viewport, as in
    Phase 2.
  - New: `home-motion-1440.png`, Home at 1440 with motion on, taken after every animation had finished (the final
    fix wave retook it on Nov 30, after the line fix): the cash line reaches today's edge.
  - Taxes, Settings and the `money-figures-*` shots are Phase 2's, unchanged.

### Final review and its fix wave (2b)

The final whole-branch review (opus, `d4e61f7..2ab7d1d`) said "with fixes". One wave fixed all of it:

- **Critical: the cash line stopped about 10% short of today on desktop with motion on.** The draw-in left
  `stroke-dasharray: 1` on the line, and on a non-scaling stroke Chromium sizes that dash from the 600-unit viewBox,
  not the drawn width. The line now draws in under a clip rect that scales from 0 to full width (transform only, so
  B8's stroke-offset exception is no longer used), and rests with no dash. A new motion-on e2e test fails on the old
  code (`dash: "1px"`) and passes now. Commit `e2b1355`.
- **Cash below zero and still falling** gets no runway line (never negative months). `e2b1355`.
- **This walkthrough was wrong in places** (the logo's colour, which tiles count up, the chip and change-line wording,
  the accountant Folds). It is rewritten from what the demo shows on Nov 30.
- **Minors** (`caaa14a`):
  - Onboarding shows the large lockup.
  - A pill's label no longer vanishes for the glide when a screen changes.
  - The pills' focus ring is no longer clipped.
  - A closed Fold lifts for keyboard focus.
  - One `dayNumber` helper; panels and toasts read their exit time from `SHEET_MS`, which a test keeps equal to
    `--coach-dur-sheet`.
  - Books 30 to 90 days old no longer get a 1Y that redraws 90D.
- `home-motion-1440.png` was retaken after the draw finished. `home-1440.png` is unchanged: it was taken with reduced
  motion, where the line never had a dash.

**Verification at `caaa14a`, plus this docs commit** (logs `final-fix-unit.log`, `final-fix-e2e.log` and
`final-fix-*-gate.log` in the SDD folder): lint and typecheck clean; `npm test` exit 0 with core 98 files (1 skipped)
and 1373 tests (1 skipped), ui 66 files and 1054 tests, local 32 files and 429 tests; full e2e 126 passed (Phase 2b's
125 plus the new cash-line motion test). `git diff --stat e865c97..HEAD -- packages/books-core apps/books-local/server
apps/books-local/contract` is still empty.

### Rulings (B1 to B16)

Copied from the run's ledger. Each has what it costs if it turns out wrong.

- **B1.** `stubPhone()` (ui-test/helpers.tsx:314) also reports `(prefers-reduced-motion: reduce)` as matching, so unit
  tests run with motion off unless a test stubs motion on deliberately (motion tests use their own stub). Done in Task
  1. Cost: none.
- **B2.** Task 1 (not Task 8) sets `use.reducedMotion: "reduce"` in apps/books-local/playwright.config.ts, so every
  e2e run from Task 1 on is motion-free; Task 8 adds the motion-on spec. Cost: none. (Built as
  `use.contextOptions.reducedMotion`.)
- **B3.** Fix the e2e race in Task 3's dispatch (wait for the chosen category to register before clicking Apply, or
  whatever the trace shows) — label/structure-neutral, intent kept. Cost: none recorded in the ledger. (Context:
  onboarding.spec's "Apply to Summit Rewards" stuck disabled under load twice. Task 3 fixed it test-only, by waiting
  for the categories to load.)
- **B4.** Sliding markers may transition `width` (plan-mandated; absolutely positioned, no sibling reflow) despite
  spec §6 "transform/opacity only". Cost: negligible paint cost.
- **B5.** Settle = 6 steps × 48ms + 180ms fade = 420ms (the spec's 70ms × 6 conflicts with its own ≤420 cap). Cost: a
  slightly quicker cascade than mocked.
- **B6.** "The line greys" is a static (non-animated) colour on done items; the transform/opacity rule covers
  animations only. Cost: none.
- **B7.** CountUp's counted-memory is visit-scoped (pathname + figure id), not per instance, so remounts on the same
  route never recount. Cost: none; needed for Home tiles.
- **B8.** The chart line's draw-in may animate stroke-dashoffset (plan-mandated; spec §6 "transform/opacity only"
  targets layout-affecting props; SVG stroke offset is paint-only). Cost: negligible.
- **B9.** Short colour transitions on labels that move with a sliding marker are allowed (paint-only; same reasoning
  as B4/B8). Cost: none.
- **B10.** Home's runway line is omitted when the 90-day net is 0 (more honest than "Cash is growing"), though Money ›
  Overview still says "Cash is growing" for zero net. Cost: small inconsistency between Home and Money (backlog: align
  Money).
- **B11.** When the 90-day read is clipped to the books' start, Home computes the runway from the read (endingCents ÷
  (|net| × 30.4375 ÷ days)) and omits it under 30 days of data; unclipped keeps coverageMonths. Cost: Home and Money's
  months-of-cash can differ for young books.
- **B12.** Negative Kept stays "−$X" visibly (Phase 2 figure, no rewording); its screen-reader text says "Lost $X"
  (CountUp accessible format); the change line never says "lost" (it's a difference). Cost: none.
- **B13.** All three tile change lines are shown only when the prior same-days range is fully inside the books
  (priorRange non-null and not clipped), so a book that started mid-last-month never shows an inflated "+X%". Cost:
  young books see no change line for a month.
- **B14.** On a phone the period picker's presets don't glide (marker off when narrow, Task 4) — chips wrap there;
  deviation from §6 #8 accepted. Cost: no glide on phone presets.
- **B15.** Dialogs and the help popover animate in only (spec §6 row 4 + §10a.8 give exits only to panels and toasts).
  Cost: none. (Task 3 built it this way; the plan's line about "closing" them overstated it.)
- **B16.** The cash chart's range switch is offered only when the ranges differ: hidden for books 30 days old or
  younger, and 1Y hidden until the books are older than 90 days (refines Task 6's "under 30 days" boundary by one
  day). Cost: none.

The final review's fix wave replaced the line's dash draw-in with a clip that scales in from the left
(transform-only), so ruling B8's exception is no longer used.

One more call, recorded in the ledger without a number: Task 6 followed the spec's formula where the plan's worked
example had an arithmetic typo.

### Deferred minors (backlog)

None of these blocks the walkthrough.

**Logo (Task 2)**
- No test that the logo's name is read once, that the wordmark is `aria-hidden`, that the brand is not a link, or that
  all four favicon paths are right.
- The SVG key is fragile, and the `.mb-brand` wrapper is redundant.
- The header has 20px to spare at 1440, and may wrap by design.

**Depth and buttons (Task 1)**
- Fold cards have a 16px radius; §7 says 18 to 20.
- `.mb-money__share` rows don't lift. They are list rows, so this is OK.
- The Fold's shadow and lift also show on the accountant page `/for-your-accountant`. Borderline; OK.
- A comment in `coach.css` (line 123) needs rewording.

**Panels, dialogs, toasts (Task 3)**
- SidePanel's snapshot ref is written during render (a concurrent-render purity point).
- The deep-link test doesn't use `useSidePanelParam`.
- Esc and Tab during the closing state are untested.
- One toast test's name claims more than it checks.
- An exit is removed on a timeout only (the Task 1 API).

**Sliding markers (Task 4)**
- The marker memory is not cleared on a business switch, so the first glide after a switch is cosmetic.
- For about 300ms while gliding, the marker briefly covers the neighbouring pills.
- The month and preset strips don't remember their place across screens.

**Count-up, settle, ticks (Task 5)**
- PageSettle may replay a wrapper if the page's shape changes within 600ms.
- A remount mid-count counts again.
- The late-settle test is weaker than its title.
- The settle test hardcodes 180.

**Cash card (Task 6)**
- The chip-colour test only checks that a string is present.
- B10's follow-up: make Money › Overview match Home for a zero net.

**Tiles (Task 7 and Task 8)**
- "from [start]" is said even when the books start on the 1st (the demo's "Jul from Jul 1"). This follows §10a.5
  literally.
- One failed month leaves out all three tiles' bars, so the "Couldn't load the last six months." line shows three
  times, once per tile.
- That failure line can wrap to two lines on a narrow tile, so the tile grows a little, but only when a read failed.
- The motion spec's entry-animation check (the animation name) also holds under reduced motion, because reduced motion
  zeroes the durations and keeps the names. The recorded `closing` state is the real proof.

### Walk through Phase 2b on a copy

Use the steps in "Walk through it on a copy" above: the same copy, port 5191 and the demo business. Then look at the
items below. The demo strings quoted here were read off the demo on Nov 30, 2026 (the demo has no November activity
yet); on another day the dates in them move.

1. **The logo.**
   - At full width the white header shows the navy mark, then MASLOW | BOOKS, with BOOKS in the mono face and muted
     grey. The mark is drawn in the text colour: it is white only on a navy surface, never on this header.
   - On a phone (390px) the header shows only the mark.
   - Welcome and each onboarding step show the large lockup (navy on the page ground). Check the browser tab's icon
     too.
2. **Home's Cash on hand card.**
   - The figure counts up once and lands on the exact amount ($123,375.15 on the demo).
   - The chip shows the change since last month end. On the demo it reads "No change since Oct 31", in grey; a
     business whose cash moved sees "▲ $X since Oct 31" or "▼ $X since Oct 31".
   - The runway line sits beside the 30D / 90D / 1Y switch, which glides. On the demo, cash rose over the 90 days,
     so it reads "Cash grew over the last 3 months" (a business whose cash is falling sees "N months of cash at the
     last 3 months' pace"). On a phone the switch is under the figure. Books under 90 days old see only 30D and 90D.
   - Switch to 1Y and back: the old line dims with "Loading…" until the new one arrives (on a fast copy only
     briefly). Leave Home and come back:
     the range you picked is still chosen.
   - With motion on at full width, the line draws in from the left and ends at today's edge (Nov 30), where the fill
     ends.
   - **For you to judge:** the chart's vertical scale runs from the lowest to the highest balance shown, with no
     value labels, so a modest change fills the whole height (on the demo, $98,617.05 to $126,706.50). Say if you
     would rather have a zero baseline or labelled values.
   - **If you use Safari:** the tests run in Chromium only. Check that the cash line draws in and stays visible in
     Safari too.
3. **Home's "November so far" tiles.**
   - On the demo all three tiles read $0.00, because there is no November activity yet, so nothing visibly counts up
     here. See the count-up on Cash on hand (above) and on Money › Overview, whose default period is last month
     (October: Money in $22,362.94).
   - Each has six bars. June, before the books start, is an empty slot (never a $0 bar). This month's bar is a $0
     hairline at the baseline on the demo.
   - The change lines compare with the same days last month. On the demo, Money in and Money out each read "None this
     period, vs the same days in Oct", and Kept reads "-$7,894.39 vs the same days in Oct".
   - On a phone the tiles are one column, and nothing scrolls sideways.
4. **The nine motions:**
   1. Open a transaction: the side panel slides in from the right and slides out on close.
   2. Hover and press a button: it lifts, then presses in.
   3. Hover a clickable card (the Questions card on Home): it lifts. On Money › For your accountant, a closed Fold
      card lifts on hover, and also when you Tab to its heading.
   4. Open a **?** term or a dialog: it pops in.
   5. Save something with a toast (rename the business in Settings): the toast slides up, and away when dismissed.
   6. Figures count up the first time you open the page: Home's cash on hand, and Money › Overview's figures.
   7. Each page's sections settle in, top to bottom.
   8. Change tabs, pills or the period picker: the marker glides. Moving between Money's pills, the label of the pill
      you picked stays readable while the marker slides under it. On a phone the period presets wrap onto rows and
      don't glide (B14).
   9. A tick fills and its line greys only when an item turns done while you are looking at the list (Getting started
      on Home, or Wrap up). A list that opens with items already done shows them still, so this one is hard to see
      on the demo. The unit tests pin it.
5. **Reduced motion.** Turn on macOS **System Settings › Accessibility › Display › Reduce motion** and reload. Every
   motion above switches off:
   - Panels and toasts appear and vanish at once.
   - Figures show their final value straight away.
   - The bars and the cash line are simply there.

   Turn it off again afterwards.

When you are happy, say so and I will ask for your OK to merge. Merging needs that OK.
