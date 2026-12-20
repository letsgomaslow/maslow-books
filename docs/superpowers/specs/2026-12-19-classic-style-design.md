# Classic style: design (2026-12-19)

**Status: approved for building 2026-12-19** (owner decisions D1–D2; rulings R1–R9 delegated by the owner).
**Changed 2026-12-20 by owner decision D3**, which replaces R3, R8 and §5's "no Classic Home dashboard".
Picks up the parked idea in `2026-11-30-classic-view-parked.md` (Approach A). Plan:
`docs/superpowers/plans/2026-12-19-classic-style.md`. Branch `feature/classic-style`, cut from `main` at 161ddb6.

## 1. Owner decisions (2026-12-19, final)

- **D1. Two styles, users choose.** **Coach** stays the default: for entrepreneurs who don't want to do bookkeeping.
  **Classic** is for CPA firms, accountants and people switching from QuickBooks. It looks like the original
  pre-Coach version (sidebar navigation with groups), git tag `classic-ui-2026-11-28` (commit e865c97). For the
  sidebar and the look this is superseded by D3: the 2026-11-27 original.
- **D2. Approach A of the parked spec:** a second shell over the **same** screens, routes, API and engine. Only the
  shell pieces come from the tag (`nav.ts` `BOOKS_NAV`, `NavGroup.tsx`, `MenuPanel.tsx`). Old screens are never
  restored. (In this repo the tag's paths have no `maslow-books/` prefix:
  `git show classic-ui-2026-11-28:packages/books-ui/src/components/shell/NavGroup.tsx`.)
- **D3 (2026-12-20). Classic looks like the Mercury-style original of 2026-11-27** (commit `91804db`; screenshots in
  `maslow-books-wt/old-ui-shots/2026-11-27-flat/`, comparison in `maslow-books-wt/old-ui-shots/COMPARISON.md`),
  because Classic is for CPA firms. This **replaces R3** (the grouped sidebar: Classic now has the 11-27 flat list,
  below), **R8** (the look: Classic may leave Coach's tokens and radii to match the original, scoped under
  `.mb-app--classic`) and **§5's "no Classic Home dashboard"** (Classic Home becomes the original's dashboard).
  Unchanged: Coach does not change at all (its tests and the plain-words guard stay as they are); pink only inside
  the logo (teal marks the current item); state is never shown by colour alone; reduced motion is respected.

## 2. Rulings (defaults the owner delegated)

- **R1. Where the choice lives.** Per browser, in `localStorage` key `"maslow.books.style"`, values `"coach"` |
  `"classic"`; anything else (or no storage) means Coach. Opening any URL with `?style=classic` or `?style=coach`
  stores that choice and removes the param from the address (other params and the hash are kept), handy for a demo
  link. An unknown `?style=` value is ignored and also removed.
- **R2. How it is picked.** In Settings, a **Look** section with two radio choices and one-line descriptions:
  "Coach: plain words and guided steps, for business owners" / "Classic: sidebar and accounting names, for accountants
  and CPA firms". The choice applies at once (no Save button). Each shell also has a one-click switch: the Coach
  header's tools carry a **Classic view** button (wide layout only; below 800px the header has no room, so phone
  users switch in Settings › Look); the Classic sidebar footer carries a **Coach view** button (also in the narrow
  Menu panel, which shows the same sidebar).
- **R3. Classic sidebar.** *Replaced by D3 (2026-12-20).* The 2026-12-19 grouped list (Transactions, Month end,
  Reports, Accountant, Taxes, Setup groups) is gone. The sidebar is now the 2026-11-27 flat list
  (`git show 91804db:packages/books-ui/src/components/shell/nav.ts`, `BOOKS_NAV`), in Mercury's order and words,
  with an icon on every top-level item. `COACH_AREAS` in `components/shell/nav.ts` is the source of truth for which
  routes exist. In order:
  - **Home** `/`
  - **To review** `/questions`, with the Questions count badge (`useQuestionsCount()`). Not on 2026-11-27; kept right
    after Home so the owner's questions stay one click away. It also lights on `/month-end/lock` (Lock a month has no
    line of its own, as on 2026-11-27; Coach files it under Questions too; the To review page's Wrap up section always links to it, and Year end does while the year is not locked).
  - **Transactions** `/transactions`
  - **Mercury comparison** `/transactions/mercury-comparison` (`when: "mercuryComparison"`)
  - **Accounts** `/accounts`
  - **Reconciliation** `/reconciliation`
  - **Import** `/import`
  - **Receipts** `/receipts`, with the receipts-to-match badge ("2 to match", as on 2026-11-27)
  - **Cleanup tasks** `/cleanup-tasks`
  - **Journal entries** `/journal-entries`
  - **Invoices** `/invoices` (`when: "invoices"`)
  - **Reports** (a group, always open): Balance sheet, Profit & loss, Cash flow, General ledger, Trial balance,
    Prior-period corrections (`/reports/...`)
  - **Taxes** (a group, always open): Tax money `/taxes/tax-money`, Tax summary `/taxes/summary`, Tax mapping
    `/taxes/mapping`, 1099 contractors `/taxes/contractors`, Year end `/taxes/year-end`
  - **Chart of accounts** `/chart-of-accounts`
  - **Rules** `/rules`
  - **Settings** `/settings`
  - Footer (not a group): Help `/help`, then the **Coach view** button.

  The `when:` conditions are the ones Coach uses (`useNavConditions` in `AreaNav.tsx`). Groups are labels, not links
  (no `to`). Every Classic link is a route in `apps/books-local/src/routes.tsx` (a test checks it), and every page
  Coach links to is in the Classic sidebar except two, each still a working address: `/money` (Classic Home is the
  dashboard, D3) and `/for-your-accountant` (Coach's index of the accountant pages; Classic lists each of them). In
  Classic each page's `h1` is its sidebar word (R4's `classicTitle`: To review, Accounts, Reconciliation, Cleanup
  tasks, Year end, Chart of accounts; Lock a month for `/month-end/lock`). Cleanup tasks has no "N open" badge
  (2026-11-27 had one): open tasks already count in To review's badge.
- **R4. Accounting name first.** Where a component already carries a plain title plus accounting term
  (`PageHeader` `title`/`term`, `FigureTile` `label`/`term`, `Fold` `title`/`term`, and `ReportScreen` through
  `PageHeader` plus its report switch links), Classic shows the term as the heading and the plain words underneath
  (in the `Term` style). The document title follows the visible `h1`. Pages with no term (General ledger, Journal
  entries, …) are unchanged. Coach is unchanged.
- **R5. Dense tables in Classic.** `DataGrid`'s `density` defaults to `"dense"` in Classic and `"owner"` in Coach; an
  explicit `density` prop always wins.
- **R6. Coach-only pages** (Questions, Money overview, Tax money) stay reachable in Classic: Questions and Tax money
  from the sidebar (R3), Money overview by its address `/money`. No redesign. *Since D3 (F4):* the Home letter is
  Coach's alone; Classic Home (`/`) is the 2026-11-27 dashboard (§3.7).
- **R7. The plain-words guard** (`test/plain-words.test.tsx`) keeps checking Coach exactly as today. It is scoped to
  Coach (it sets Coach before each page and asserts it), not loosened. Classic's labels ("Chart of accounts",
  "Journal entries") are retired words in Coach and are allowed only in Classic.
- **R8. Colours and motion.** *The "Coach tokens only" part is replaced by D3 (2026-12-20); the rest stands.* Since
  D3, Classic restates Coach's tokens with the 2026-11-27 values under `.mb-app--classic` (white page, `#F6F7F9`
  sidebar, hairlines, 2px corners, square cards, 36px rows, 32px controls, Manrope 14/20), using the `--maslow-*`
  primitives; navy and teal stay, amber only for "needs you", no pink outside the logo. New CSS goes in
  `src/theme/classic.css`, imported in `src/theme/index.css` after `app.css` and **before** `coach.css` (a test
  requires `coach.css` to be last; Classic rules win by being scoped under `.mb-app--classic`). Respect reduced
  motion. Below 800px the sidebar folds into the tag's Menu button and `MenuPanel`. State is never shown by colour
  alone (the current link has `aria-current="page"`, a bar marker and bold weight).
- **R9. Tests.** Unit tests for the Classic nav table (every link is a route, groups, conditions, active item), the
  style store (default, `localStorage`, `?style=`), `AppShell` rendering each shell, R4 and R5. One Playwright spec
  `apps/books-local/e2e/classic-style.spec.ts`: switch to Classic in Settings, see the sidebar, open General ledger,
  reload (style kept), switch back. **Ports:** `e2e/fixtures.ts` hard-codes `BASE_PORT = 5199` (shared servers
  5299+) with no env override, so e2e runs on the default ports (5199 and up; never 5180). The 5240+ preference
  could not be met without changing the fixture, which this work leaves alone.

## 3. File-level design

All paths under `packages/books-ui/` unless noted.

### 3.1 Style store: `src/components/shell/style.ts` (new)

- `export type BooksStyle = "coach" | "classic"`; `export const STYLE_STORAGE_KEY = "maslow.books.style"`.
- `readStoredStyle(): BooksStyle`: reads `localStorage` in a `try` (no storage or a bad value: `"coach"`).
- `setBooksStyle(style)`: writes the key (ignoring storage errors) and notifies subscribers (a module-level `Set` of
  listeners plus the window `storage` event, so another tab follows).
- `useBooksStyle(): BooksStyle`: `useSyncExternalStore(subscribe, readStoredStyle, () => "coach")`. Reads storage
  on every snapshot; nothing is cached at module level (tests clear `localStorage` after each test). Works with no
  provider, so components rendered alone are Coach.
- `useAccountingFirst(): boolean` = `useBooksStyle() === "classic"` (used by R4 components).
- `styleFromSearch(search): BooksStyle | "invalid" | null` (pure) and `StyleFromUrl` (a component returning
  `null`): reads `useLocation()`; when `style` is in the query it calls `setBooksStyle` for a valid value, then
  `navigate({ pathname, search: <rest>, hash }, { replace: true })`. Mounted in `Root` in
  `apps/books-local/src/routes.tsx` (so `/welcome` is covered too) and in `AppShell` (so the hosted app and the
  tests get it; running twice is harmless because the first run removes the param).
- Exported from `src/index.ts`: `BooksStyle`, `STYLE_STORAGE_KEY`, `useBooksStyle`, `setBooksStyle`, `StyleFromUrl`.

### 3.2 Classic nav table: `src/components/shell/classicNav.ts` (new)

- `ClassicNavLink { label; to; icon?; when?: "mercuryComparison" | "invoices"; badge?: "questions"; matches? }`,
  `ClassicNavGroup { label; icon; children: ClassicNavLink[] }`, `ClassicNavEntry = ClassicNavLink | ClassicNavGroup`.
- `CLASSIC_NAV: ClassicNavEntry[]` per R3 as changed by D3; `CLASSIC_FOOTER_HELP = { label: "Help", to: "/help", icon: "help" }`.
- `classicNav(ctx: { mercuryComparison: boolean; invoices: boolean })`: drops links whose condition fails and groups
  left empty.
- `classicLinks(entries)`: every link (top-level and children), for tests and matching.
- `activeClassicLink(entries, pathname)`: reuses `activeNavItem` from `nav.ts` over `classicLinks` (longest match of
  `to` and `matches`), so `/import/b1` lights Import, `/receipts/upload` Receipts,
  `/cleanup-tasks/card-payments` Cleanup tasks. `matches`: Import has none needed (`/import/…` is under `/import`);
  To review has `["/month-end"]` (D3: Lock a month has no line); Transactions must not light for
  `/transactions/mercury-comparison` when that link is shown (longest match handles it).
- `src/components/icons.tsx`: add `menu`, `transactions`, `tasks`, `journal`, `invoice`, `reports` (paths from the
  tag's `icons.tsx`).
- `src/components/shell/AreaNav.tsx`: export `useMoneyConditions` (renamed `useNavConditions`) so both shells read
  the same conditions.

### 3.3 Classic shell

- `src/components/shell/NavGroup.tsx` (new, from the tag, trimmed): `NavList({ entries })` renders links and groups;
  a group's label is a `<span>` (not a link, no fold). `NavEntry` is a `NavLink` that keeps the period
  (`usePeriodSearch` from `./period`), `end` for `/`, `aria-current="page"` only on the active link from
  `activeClassicLink` (not `NavLink`'s own prefix rule, so `/transactions` doesn't light on
  `/transactions/mercury-comparison`). The questions badge uses `Badge tone="count"` and the link's `aria-label`
  "To review, N waiting", as Coach's tab does.
- `src/components/shell/MenuPanel.tsx` (new, from the tag, verbatim apart from props: it renders the same sidebar
  body, `ClassicNavBody`).
- `src/components/shell/ClassicShell.tsx` (new): `ClassicSidebar` (brand `MaslowLogo`, `nav aria-label="Books"`
  with `NavList`, footer with Help and the **Coach view** button), `ClassicTopBar` (narrow: Menu button
  `aria-label="Open menu"` that opens `MenuPanel`, then the logo mark; always: `CompanySwitcher`, `SyncButton`, the
  `?` Help link). `ClassicNavBody` is shared by the sidebar and the panel.
- `src/components/shell/AppShell.tsx`: keeps the shared frame for both styles (skip link, `UnreachableBanner`,
  mirror and demo banners, the `/welcome` redirect, `ToastProvider`, `PageNameContext`, `PageSettle`,
  `useTopOnNewPage`, `<main id="main">`) and branches only the chrome on `useBooksStyle()`: Coach renders
  `CoachHeader` + `BottomTabs` as today; Classic adds `mb-app--classic` and renders the sidebar (wide, not on
  onboarding) and `ClassicTopBar`. Onboarding stays bare in both. Mounts `<StyleFromUrl />`.
- `src/components/shell/CoachHeader.tsx`: a **Classic view** button in `mb-header__tools` (wide only) calling
  `setBooksStyle("classic")`.
- `src/components/shell/PageHeader.tsx`: in Classic, `AreaParts` skips `AreaNav` (the sidebar replaces the pills)
  and keeps the period picker (`showsPeriod` is path-based; in Classic `classicShowsPeriod`, which adds Home, F4). *Since D3 (F3, 2026-12-20):* beside the sidebar the h1,
  its meta and actions go into the top bar (`ClassicTitleSlot`) and the period picker into a period bar under it
  (`ClassicPeriodBar`), as on 2026-11-27; narrow Classic keeps the header and period on the page.
- `src/theme/classic.css` (new; its look changed by D3, see R8): sidebar (fixed width ~240px, white card on `--coach-page`, `--coach-line`
  border), group labels (`--coach-type-term`, `--coach-muted`), links (`--coach-ink`, current: teal bar marker +
  700 weight + `--coach-soft` background), top bar, Menu button and panel (port the tag's `.mb-sidebar`, `.mb-nav*`,
  `.mb-menu-button`, `.mb-navmenu*` rules from `git show classic-ui-2026-11-28:packages/books-ui/src/theme/app.css`,
  remapped to Coach tokens and radii), all scoped under `.mb-app--classic`. No transitions outside a
  `prefers-reduced-motion: no-preference` block.

### 3.4 Words and density (R4, R5)

- `src/components/shell/PageHeader.tsx`: with a `term` in Classic, the `h1` is the term and the `Term` line under it
  is the plain title; `usePageTitle` gets the `h1` text.
- `src/components/coach/FigureTile.tsx`: with a `term` in Classic, the label row shows the term (plus `help`) and the
  `Term` line under the figure shows the plain label.
- `src/components/coach/Fold.tsx`: with a `term` in Classic, `mb-fold__title` is the term and the `Term` is the
  plain title.
- `src/screens/reports/ReportScreen.tsx`: `ReportSwitch` links show `r.term` in Classic, `r.name` in Coach.
- `src/components/DataGrid.tsx`: `density = props.density ?? (classic ? "dense" : "owner")`.

### 3.5 Settings › Look

- `src/screens/settings/LookSection.tsx` (new): `Section title="Look" id="look"`, a `fieldset` with a visually
  hidden legend "Look", two radios named `books-style` with labels "Coach" and "Classic" and the R2 lines as
  descriptions (`aria-describedby`). Changing calls `setBooksStyle`. Works for the mirror and demo too (it is a
  browser setting, not a books change).
- `src/screens/settings/SettingsScreen.tsx`: add `{ id: "look", title: "Look", shown: always }` after Your business,
  render `<LookSection />` there.

### 3.6 Guard and e2e

- `test/plain-words.test.tsx`: `beforeEach` stores `"coach"`; a test asserts `readStoredStyle()` is `"coach"` in the
  guard's page loop. No word lists change.
- `apps/books-local/e2e/classic-style.spec.ts` (new): see R9. The worktree path has no dot-folder, so try running
  e2e straight from it; if `res.sendFile` refuses, use the rsync copy from `CLAUDE.md`.

### 3.7 Classic Home (D3, F4, 2026-12-20)

- `src/screens/home/HomeScreen.tsx`: `HomeScreen` switches on `useBooksStyle()`: Coach's letter (`CoachHome`,
  unchanged) or `ClassicHome`.
- `src/screens/home/ClassicHome.tsx` (new): the 2026-11-27 Home: `PageHeader` "Home" with the compared dates as
  `meta`, `GettingStartedCard`, `NeedsYouList` (not on the mirror), then the Cash, Expenses and Revenue cards over
  `useDashboard` for the URL period (default last month; a whole month compares the same days of the month before,
  as Money › Overview does), with `LineChart` and `Card`.
- `src/screens/home/ClassicTaxDates.tsx` (new): the estimated tax dates card over `useTaxMoney`, using
  `estimatedTax.ts`; `src/screens/home/classicHomeText.ts` (new): its pure words and the cards'.
- `src/components/shell/classicNav.ts`: `classicShowsPeriod` = `showsPeriod` plus `/`, used by `ClassicPeriodBar` and
  Classic's `PageHeader`. Coach's `showsPeriod` is unchanged.
- `src/theme/classic.css`: the original's dashboard rules, scoped under `.mb-app--classic`.

## 4. Known gap

`main` lacks the **Files for QuickBooks** screen and the **local-model settings** (both on other branches,
`feature/ofx-import` and its successors). When Classic merges with them, add sidebar entries: **Accountant › Files
for QuickBooks** (and the local-model settings live inside Settings, so no extra link), and add their routes to the
nav-table route test.

## 5. Out of scope

Per-business or per-user choice (needs logins), a Classic glossary, a second Playwright
project running every spec in both styles, any change to screens beyond R4/R5 (except Classic Home, D3/F4, §3.7).
