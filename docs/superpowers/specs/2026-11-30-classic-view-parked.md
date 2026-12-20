# Classic / accountant view: parked idea (2026-11-30)

**Status: Picked up 2026-12-19: see 2026-12-19-classic-style-design.md.** (Parked by the owner on 2026-11-30.) This file records the idea,
what exists, what was checked and the questions still open, so the work can start again later without redoing the
research. To pick it up, reopen a brainstorm with §8 and get a full spec approved before writing any code.

## 1. The idea, in the owner's words

Keep **Coach** for entrepreneurs who don't want to do bookkeeping. Offer a **Classic view** for people used to
accounting software: users moving from QuickBooks, Xero or Mercury Books, and bookkeepers or accountants who like
dense screens. Both views run over the same books, engine and screens.

On 2026-11-30 the owner chose to park it. It's extra work, and Coach is what appeals to the customers they're aiming at
now. The bigger near-term need is **packaging Coach for customers**: onboarding and guidance that make it easy to start
(§4).

## 2. Nothing was lost

The owner worried that the classic UI/UX had been lost with Coach. Checked against the code on 2026-11-30:

| What the owner remembered | Where it is today |
|---|---|
| Sidebar navigation with groups, Wave 2 words, the old Home dashboard | **In git only**, at tag `classic-ui-2026-11-28` (commit e865c97). Not in the running app |
| Onboarding flow (`/welcome`, `/onboarding`: Business, Details, Accounts, Bring data, Done; Getting started card) | **In the app.** Coach changed only a few lines per file (light restyle) |
| Import from files: CSV, PDF bank statements, Mercury export | **In the app.** `books-core/src/import/` (`csv/`, `pdf/`, `mercury-export/`), screens in `books-ui/src/screens/imports/` |
| Mercury connection | **In the app**, for the owner's own books |
| Accountant ledgers (journal entries, general ledger, trial balance, fixes in a later month, tax categories) | **In the app**, under Money › For your accountant and Taxes, with dense tables |
| User logins | **Never part of Maslow Books.** No login, password or session code exists in this repo, before or after Coach. `maslow-cloud` has login-related code; that is probably the one the owner remembers (not checked further) |
| Plaid bank connections | **Never built.** Future work (§4) |

Coach changed the shell (header, area tabs, bottom tabs on phones), the colours and some page layouts. It did not
remove routes, features, the API or the engine. The full route-by-route map of where each old screen went is in
`2026-11-28-coach-phase-1-design.md` §5.1.

## 3. How the old Classic shell was organised

From `packages/books-ui/src/components/shell/nav.ts` at the tag (`git show classic-ui-2026-11-28:maslow-books/packages/books-ui/src/components/shell/nav.ts`):

- Home
- Transactions: All transactions, Add transactions, Receipts (badge), Mercury comparison (conditional)
- Month end: Check against the bank, To fix (badge), Lock a month
- Reports: Profit & loss, Balance sheet, Cash flow
- Taxes & CPA: Send to my CPA, Tax money, 1099 contractors, Tax summary
- Invoices (conditional)
- Setup: Bank & card accounts, Categories, Rules, Settings
- For your accountant (folds away, remembered): Journal entries, General ledger, Trial balance, Fixes in a later
  month, Tax categories
- Help

The tag also has `NavGroup.tsx` and `MenuPanel.tsx` (the narrow-screen menu), which Coach retired.

To see it running: `git worktree add $HOME/classic-ui classic-ui-2026-11-28`, `npm install`, then run it on a
**copy** of `.data` on a port of 5191 or above (never 5180, never the real `.data`).

## 4. Product direction around it (owner, 2026-11-30)

These are **separate projects**, not parts of the Classic view. A customer product needs them whichever view people use:

1. **Package Coach for customers.** Make onboarding and guidance easy enough that a new owner can start alone. The
   onboarding flow and file imports above are the base.
2. **User logins and accounts.** Needed once more than one person, or a hosted copy, uses the app. Today the app is
   single-user and local, with no logins.
3. **Plaid** to connect customers' bank accounts. Mercury's connection stays for the owner's own books.

The Classic view's "per user" setting (§6) depends on item 2. Until logins exist, "per user" can only mean per browser.

## 5. What the code already offers (checked 2026-11-30)

- **Navigation is data.** Coach's areas are `COACH_AREAS` in `shell/nav.ts`. The old `BOOKS_NAV` at the tag used the
  same `NavItem` shape plus `children`, `badge` and `collapsible`. A Classic shell would be a second nav table and
  renderer.
- **The shell is one component.** `shell/AppShell.tsx` renders `CoachHeader`, the page and `BottomTabs`. A second shell
  would branch here and keep the banners, skip link, `PageNameContext` and `PageSettle`.
- **Page names already come in pairs.** `PageHeader` takes `title` (plain) and `term` (accounting name). `FigureTile`,
  `Fold` and `ReportScreen` do the same, at about 20 call sites in `screens/`. Flipping to accounting-name-first is
  mostly a change in those few components.
- **Density already exists.** `DataGrid` takes `density="owner" | "dense"` (44px and 36px rows; tokens `--coach-row`
  and `--coach-row-dense` in `theme/coach.css`). The accountant screens already use dense.
- **The word guard.** `test/plain-words.test.tsx` fails if retired jargon comes back. A Classic view that puts
  accounting words first needs the guard to know which view it is checking.
- **Some pages exist only in Coach:** Home's letter (`home/Letter.tsx`), Questions (`/questions`), Money overview
  (`/money`), the Tax money hero and `/for-your-accountant`. Classic needs a decision for each one: keep, replace
  (for example the old Home dashboard) or hide.
- **e2e:** 19 Playwright files in `apps/books-local/e2e/`. Testing both shells means running the shell-sensitive
  specs once per view (for example two Playwright projects).
- **About 125 UI files changed** between the tag and `main`. Rolling back to the tag isn't an option. The tag is a
  reference for the shell and words only.

## 6. Approaches considered (not chosen)

| | Approach | Trade-off |
|---|---|---|
| A | **Second shell over the same screens.** Bring back the sidebar (rebuilt from the tag's nav), accounting names first, dense tables by default, ledgers top-level. A setting picks the view | Matches the original idea. Costs a second shell, a word flip, a density default, Classic answers for the Coach-only pages, and both views in e2e. Every new screen must then work in both |
| B | **Coach shell with a "Classic preferences" switch.** Same tabs, but accounting names first, dense tables, and the ledgers promoted inside Money | Much cheaper, with one shell to test. It doesn't give switchers the sidebar they know |
| C | **Revive the tag as a separate app** | Rejected. It forks the product and loses everything Coach added (Tax money, accountant name, Questions, motion, fixes) |

The leaning when parked was **A, possibly starting as B**: ship the word and density switch first, then add the
sidebar if switchers ask for it. Decide this when the work restarts.

## 7. Risks to plan for

- **Every new screen in two shells** is a lasting cost. Keep page bodies shared and the views different only in the
  shell, the word order and the density.
- **The word guard and glossary** must keep plain words in Coach while Classic leads with accounting terms.
- **Where the choice is saved.** Per browser (`localStorage`, like the selected business in `api/provider.tsx`) needs
  nothing new. Per business needs a migration. Per user needs logins (§4).

## 8. Open questions for when this restarts

1. Who opens Classic first, and to do what? (The owner on a busy day, the owner's accountant, or a customer switching
   from QuickBooks.) This decides between A and B.
2. How does someone pick a view: on Welcome, in Settings, or both? Is it saved per browser, per business or (after
   logins) per user?
3. Which words flip to accounting-first, and does the glossary flip too?
4. Table density: dense everywhere in Classic, or only on the ledgers and reports?
5. Which screens are top-level in Classic? Does it use the tag's groups or a QuickBooks/Xero-style set?
6. What does Classic show for Coach-only pages (Home letter, Questions, Money overview, Tax money)?
7. How are both shells tested (e2e per view, plus unit tests for both nav tables)?

## 9. Pointers

- Coach route map: `docs/superpowers/specs/2026-11-28-coach-phase-1-design.md` §5
- History and the original idea sketch: `docs/project-history.md`, "The older interface: is it lost?"
- Old shell: tag `classic-ui-2026-11-28` (e865c97)
- Coach shell today: `packages/books-ui/src/components/shell/` (`AppShell`, `CoachHeader`, `AreaNav`, `BottomTabs`,
  `nav.ts`)
