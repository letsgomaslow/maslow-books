# Classic style: implementation plan (2026-12-19)

> **For agentic workers:** use superpowers:subagent-driven-development (one implementer and one reviewer per task,
> then a whole-branch review). Steps use checkbox (`- [ ]`) syntax. Work test-first: write the failing test, see it
> fail, make it pass.

**Spec:** `docs/superpowers/specs/2026-12-19-classic-style-design.md` (owner decisions D1–D2, rulings R1–R9, file
design §3). Read it before your task.

**Goal:** a second, user-chosen "Classic" shell (grouped sidebar, accounting names first, dense tables) over the same
screens, routes, API and engine as Coach, which stays the default.

## Rules for every task

- **Work only in** `/Users/kesh/Documents/maslow-books-wt/classic` (branch `feature/classic-style`). Use absolute
  paths. Do not push, merge or switch branches.
- **Never** touch any `.data/` folder or `.env` file; never use port 5180; no real AI or Mercury calls; never edit
  `packages/books-ui/src/theme/maslow/`; never commit `packages/books-core/src/cli.ts` (unrelated mode-bit change);
  stop processes only by the PID you started. Never restore old screens from the tag: only the shell pieces.
- **Bash sandbox:** the worktree is outside the sandbox's writable folders; run writing commands (npm, vitest,
  git commit, biome --write) with `dangerouslyDisableSandbox: true`.
- **Commits:** Conventional Commits, `git add <explicit paths>` (never `-A`), message ends with a blank line then
  `Authored-By: Rakesh David <rakesh@maslow.ai>`. One commit per task (more is fine).
- **Checks** (every task, before committing):
  - One UI test file: `cd /Users/kesh/Documents/maslow-books-wt/classic/packages/books-ui && TZ=America/Los_Angeles npx vitest run test/<file>`
  - Whole UI suite: `cd /Users/kesh/Documents/maslow-books-wt/classic/packages/books-ui && TZ=America/Los_Angeles npx vitest run`
  - Typecheck: `cd /Users/kesh/Documents/maslow-books-wt/classic && npm run typecheck`
  - Lint: `cd /Users/kesh/Documents/maslow-books-wt/classic && npx biome check packages apps scripts` (`--write` to
    format)
  - Machine load is high: a timeout failure counts only if it also fails when re-run alone.
- No `any`; functions under ~50 lines; no TODOs left for the owner.
- The tag's shell files: `git -C /Users/kesh/Documents/maslow-books-wt/classic show classic-ui-2026-11-28:packages/books-ui/src/components/shell/<file>`
  (no `maslow-books/` prefix in this repo).

## Task order

C1 → C2 → C3 → C4 → C5 → C6. Each builds on the one before.

---

## C1. Style store and the `?style=` param (R1)

**Files**
- Create `packages/books-ui/src/components/shell/style.ts`
- Create `packages/books-ui/test/books-style.test.tsx`
- Modify `packages/books-ui/src/index.ts` (exports)
- Modify `apps/books-local/src/routes.tsx` (mount `<StyleFromUrl />` in `Root`)

**Design** (spec §3.1): `BooksStyle = "coach" | "classic"`, `STYLE_STORAGE_KEY = "maslow.books.style"`,
`readStoredStyle()`, `setBooksStyle()`, `useBooksStyle()` (`useSyncExternalStore`, server snapshot `"coach"`),
`useAccountingFirst()`, `styleFromSearch(search)`, and the `StyleFromUrl` component. Read `localStorage` on every
snapshot; never cache at module level. Wrap storage calls in `try` (as `api/provider.tsx` does). Notify listeners on
`setBooksStyle` and on the window `storage` event for the key. `StyleFromUrl` uses `useLocation` + `useNavigate`
(the tests use a memory router, so never `window.location`), stores a valid value, and replaces the address with
the same pathname, the other params (e.g. `from`, `to`) and the hash; an unknown value is removed without storing.

- [ ] Write `test/books-style.test.tsx`:
  - default is `"coach"` with empty storage; `"classic"` when stored; `"coach"` for a junk stored value;
  - `readStoredStyle()` returns `"coach"` when `localStorage.getItem` throws (spy with `vi.spyOn(Storage.prototype, "getItem")`);
  - a component using `useBooksStyle()` re-renders after `setBooksStyle("classic")` (inside `act`);
  - `styleFromSearch`: `"?style=classic"` → classic, `"?from=2026-01-01&style=coach"` → coach, `"?style=x"` →
    invalid, `""` → null;
  - `StyleFromUrl` under `MemoryRouter` at `/reports/profit-and-loss?from=2026-01-01&style=classic#top` stores
    classic and leaves `LocationProbe` (from `test/helpers.tsx`) showing `/reports/profit-and-loss?from=2026-01-01`
    (and the hash kept: check `router.state.location.hash` with `createMemoryRouter`); `?style=bogus` is removed and
    storage stays empty.
- [ ] Run it: fails (module missing). Implement `style.ts`; run until green.
- [ ] Export from `src/index.ts`: `type BooksStyle`, `STYLE_STORAGE_KEY`, `useBooksStyle`, `setBooksStyle`,
  `StyleFromUrl`.
- [ ] Mount `<StyleFromUrl />` in `Root` in `apps/books-local/src/routes.tsx` (inside `BooksApiProvider`, before
  `<Outlet />`).
- [ ] Whole UI suite, typecheck, lint. Commit `feat(classic): style store and ?style= link param` with
  `git add packages/books-ui/src/components/shell/style.ts packages/books-ui/test/books-style.test.tsx packages/books-ui/src/index.ts apps/books-local/src/routes.tsx`.

---

## C2. Classic nav table, icons and shared conditions (R3)

**Files**
- Create `packages/books-ui/src/components/shell/classicNav.ts`
- Create `packages/books-ui/test/classic-nav.test.ts`
- Modify `packages/books-ui/src/components/icons.tsx` (add `menu`, `transactions`, `tasks`, `journal`, `invoice`,
  `reports`; paths from `git show classic-ui-2026-11-28:packages/books-ui/src/components/icons.tsx`)
- Modify `packages/books-ui/src/components/shell/AreaNav.tsx` (export the conditions hook as `useNavConditions`;
  keep Coach's behaviour)

**Design** (spec §3.2): types `ClassicNavLink`, `ClassicNavGroup` (no `to`; groups are labels), `CLASSIC_NAV` in the
exact order and labels of spec R3, `CLASSIC_FOOTER_HELP`, `classicNav(ctx)`, `classicLinks(entries)`,
`activeClassicLink(entries, pathname)` (reuse `activeNavItem` from `nav.ts`). Lock a month is `/month-end/lock`.
Only "To review" has a badge (`badge: "questions"`). Group icons: Transactions `transactions`, Month end `tasks`,
Reports `reports`, Accountant `journal`, Taxes `calendar`, Setup `settings`; top-level links: Home `home`, To review
`help` (Coach's Questions icon), Invoices `invoice`; the footer Help link has no icon.

- [ ] Write `test/classic-nav.test.ts`:
  - top-level labels in order: Home, To review, Transactions, Month end, Reports, Accountant, Taxes, Invoices, Setup;
    each group's child labels and paths exactly as spec R3;
  - **every link is a route:** for each `classicLinks(CLASSIC_NAV)` plus `CLASSIC_FOOTER_HELP`,
    `matchRoutes(appRoutes, to)?.at(-1)?.route` exists and its `path` is not `"*"` (import
    `routes as appRoutes` from `"../../../apps/books-local/src/routes"` exactly as `test/shell.test.tsx` does);
  - **Coach is the source of truth:** every `to` in `COACH_AREAS` (area `to` and every page `to`) appears among the
    Classic links, except `/for-your-accountant` (listed in the test with the reason);
  - `classicNav({ mercuryComparison: false, invoices: false })` has no Mercury comparison and no Invoices entry;
    with both true it has both;
  - `activeClassicLink`: `/import/b1` → Add transactions; `/receipts/upload` → Receipts;
    `/cleanup-tasks/card-payments` → To fix; `/transactions/mercury-comparison` → Mercury comparison;
    `/transactions` → All transactions; `/reports/general-ledger` → General ledger; `/` → Home; `/help` → undefined
    (Help is the footer, not in the table) or Help if you pass the footer in;
  - the Accountant group has no fold (no `collapsible` field exists on the type).
- [ ] Run: fails. Implement; add the icons; export `useNavConditions` from `AreaNav.tsx` (Coach's `MoneyPills`
  uses it unchanged).
- [ ] `test/coach-nav.test.ts` and `test/shell.test.tsx` still pass. Whole UI suite, typecheck, lint.
- [ ] Commit `feat(classic): sidebar nav table over today's routes` with explicit paths of the four files.

---

## C3. Classic shell, the switch buttons and classic.css (R2 buttons, R3, R6, R8)

**Files**
- Create `packages/books-ui/src/components/shell/NavGroup.tsx` (from the tag, trimmed: no fold, no
  `useRememberedOpen`, no tag badges)
- Create `packages/books-ui/src/components/shell/MenuPanel.tsx` (from the tag; renders `ClassicNavBody`)
- Create `packages/books-ui/src/components/shell/ClassicShell.tsx` (`ClassicSidebar`, `ClassicTopBar`,
  `ClassicNavBody`)
- Create `packages/books-ui/src/theme/classic.css`
- Create `packages/books-ui/test/classic-shell.test.tsx`
- Modify `packages/books-ui/src/components/shell/AppShell.tsx`, `CoachHeader.tsx`, `PageHeader.tsx`
- Modify `packages/books-ui/src/theme/index.css` (import `./classic.css` after `./app.css`, **before**
  `./coach.css`; `test/coach-tokens.test.ts` requires coach.css last)

**Design** (spec §3.3):
- `AppShell` keeps the shared frame for both styles (skip link, `UnreachableBanner`, mirror and demo banners,
  `/welcome` redirect, `ToastProvider`, `PageNameContext`, `PageSettle`, `useTopOnNewPage`, `<main id="main"
  className="mb-content">`), mounts `<StyleFromUrl />`, and branches only the chrome on `useBooksStyle()`. Classic:
  root class `mb-app mb-app--classic` (+ `mb-app--narrow`), sidebar when wide and not onboarding, `ClassicTopBar`
  (Menu button below 800px, never on onboarding). Coach: exactly today's markup. Don't revive the tag's
  `PageTitleSlot`, `PeriodPicker`-in-header or `useBrandFollowsHeader`. Split into small components to keep
  functions under ~50 lines.
- `NavEntry` marks `aria-current="page"` only on `activeClassicLink(...)` (pass `className` without relying on
  `NavLink`'s active class), keeps the period with `usePeriodSearch` from `./period`. To review shows
  `<Badge tone="count">` with `useQuestionsCount()` and `aria-label="To review, N waiting"` when N > 0.
- Conditions from `useNavConditions()` (C2). Sidebar footer: Help link, then a `button` "Coach view" →
  `setBooksStyle("coach")`.
- `CoachHeader`: a `button` "Classic view" (class `mb-header__style`) in `mb-header__tools`, wide only →
  `setBooksStyle("classic")`. Check the words with `findRetiredWords` (it's scanned by the guard on every page).
- `PageHeader`'s `AreaParts`: in Classic render no `AreaNav`, keep the period picker.
- `classic.css`: spec §3.3 and R8 (Coach tokens only, scoped under `.mb-app--classic`, current link = bar + bold
  + `aria-current`, reduced motion respected, sidebar → Menu below 800px). Port the tag's `.mb-sidebar`,
  `.mb-nav*`, `.mb-menu-button`, `.mb-navmenu*` rules
  (`git show classic-ui-2026-11-28:packages/books-ui/src/theme/app.css`, lines ~136–290 and ~3238–3290) and remap
  colours/radii to `--coach-*` tokens. Main column scrolls as in Coach.

- [ ] Write `test/classic-shell.test.tsx` (use `renderInShell`, `defaultRoutes`, `stubLayout`/narrow `matchMedia`
  helpers from `test/helpers.tsx`; screens can be simple elements with a `PageHeader`):
  - default (no storage): `navigation` "Main" (Coach tabs) present, `navigation` "Books" absent, a "Classic view"
    button in the banner;
  - with `localStorage.setItem("maslow.books.style", "classic")`: `navigation` "Books" present with group labels
    and links (e.g. "General ledger", "Chart of accounts"), no "Main" tabs, no "In this section" pills on a Money
    page, and the period picker still shows on `/reports/profit-and-loss`;
  - on `/reports/general-ledger` in Classic the General ledger link has `aria-current="page"` and All transactions
    doesn't; on `/transactions/mercury-comparison` (conditions on) only Mercury comparison is current;
  - Invoices and Mercury comparison hidden when their conditions fail (default routes) and shown when the mocked
    Mercury connection/invoices make them true (see how `test/shell.test.tsx`/`coach-nav.test.ts` mock them);
  - To review shows the count badge when the needs-you route returns items;
  - clicking "Coach view" switches to the tabs and stores `"coach"`; clicking "Classic view" in Coach stores
    `"classic"` and shows the sidebar;
  - opening `/settings?style=classic` renders Classic and the location probe shows `/settings`;
  - narrow (stub `matchMedia` narrow): Classic shows "Open menu", no sidebar; opening it shows the panel with the
    groups and the Coach view button; a link click closes it;
  - `/onboarding` in Classic: no sidebar, no Menu button.
  - CSS text checks (like `test/coach-sweep.test.ts`): `index.css` imports `./classic.css` before `./coach.css`;
    `classic.css` has no hex colours (only `var(--coach-*)`/`var(--app-*)`/`var(--maslow-*)`) and every
    `transition`/`animation` sits inside a `prefers-reduced-motion: no-preference` block or is zeroed under
    `reduce`.
- [ ] Run: fails. Implement. Then run `test/shell.test.tsx`, `test/header-layout.test.ts`, `test/coach-nav.test.ts`,
  `test/coach-tokens.test.ts`, `test/plain-words.test.tsx` (the new Coach button is scanned), then the whole UI suite;
  typecheck; lint.
- [ ] Commit `feat(classic): Classic sidebar shell and style switch buttons` with explicit paths of every file above.

---

## C4. Accounting name first and dense tables (R4, R5)

**Files**
- Modify `packages/books-ui/src/components/shell/PageHeader.tsx`, `src/components/coach/FigureTile.tsx`,
  `src/components/coach/Fold.tsx`, `src/screens/reports/ReportScreen.tsx`, `src/components/DataGrid.tsx`
- Create `packages/books-ui/test/classic-words.test.tsx`

**Design** (spec §3.4): use `useAccountingFirst()` from `style.ts`.
- `PageHeader`: with `term` and Classic, `h1` = term, `<Term>` under it = title; `usePageTitle` receives the `h1`
  text (document title follows the visible heading). Without `term`, unchanged. Coach unchanged.
- `FigureTile`: with `term` and Classic, `.mb-figure__label` shows the term (then `help`), and `<Term>` under the
  value shows `label`.
- `Fold`: with `term` and Classic, `.mb-fold__title` = term, `<Term>` = title.
- `ReportScreen`'s `ReportSwitch`: link text `r.term` in Classic, `r.name` in Coach. Error/export text already use
  the term; leave them.
- `DataGrid`: `const density = props.density ?? (classic ? "dense" : "owner")` (replace the destructured default).

- [ ] Write `test/classic-words.test.tsx`:
  - `PageHeader title="What you earned and spent" term="Profit & loss"`: Coach → `h1` "What you earned and spent",
    term text "Profit & loss" in `.mb-term`; Classic → `h1` "Profit & loss", `.mb-term` "What you earned and
    spent"; `document.title` starts with the `h1` text in each;
  - `PageHeader` without `term` is identical in both styles;
  - `FigureTile label="Money in" term="Revenue"` and `Fold title="…" term="…"`: same swap checks;
  - `ReportScreen kind="profit-and-loss"` in Classic (render with `TestProviders`/`renderInShell` and the report
    routes used by `test/reports.test.tsx`): `h1` "Profit & loss" and the switch links read "Profit & loss",
    "Balance sheet", "Cash flow"; in Coach they read the plain names;
  - `DataGrid` (see `test/data-grid.test.tsx` for a minimal render): Coach → root has `mb-grid--owner`; Classic →
    `mb-grid--dense`; Classic with `density="owner"` → `mb-grid--owner`; Coach with `density="dense"` →
    `mb-grid--dense`.
- [ ] Run: fails. Implement. Run `test/reports.test.tsx`, `test/coach-parts.test.tsx`, `test/data-grid.test.tsx`,
  `test/money-overview.test.tsx`, then the whole UI suite; typecheck; lint.
- [ ] Commit `feat(classic): accounting names first and dense tables in Classic` with explicit paths.

---

## C5. Settings › Look, and the guard scoped to Coach (R2, R7)

**Files**
- Create `packages/books-ui/src/screens/settings/LookSection.tsx`
- Modify `packages/books-ui/src/screens/settings/SettingsScreen.tsx`
- Modify `packages/books-ui/test/settings.test.tsx` (its contents-list assertion at ~line 118 lists the sections:
  add "Look" after "Your business"; add Look tests)
- Modify `packages/books-ui/test/plain-words.test.tsx`

**Design** (spec §3.5, §3.6): `Section title="Look" id="look"` with a `fieldset` (legend "Look" with the existing
`mb-sr-only` class from `app.css`),
two radios `name="books-style"`, labels "Coach" and "Classic", descriptions exactly:
"Coach: plain words and guided steps, for business owners" / "Classic: sidebar and accounting names, for
accountants and CPA firms" (wire them with `aria-describedby`; the visible description can repeat the label prefix
as written). `checked` from `useBooksStyle()`; `onChange` → `setBooksStyle`. Shown for every business (and with
none). In `SECTIONS` add `{ id: "look", title: "Look", shown: always }` right after Your business and render
`<LookSection />` in the same place.

- [ ] Before writing copy: `findRetiredWords` (`src/help/retired.ts`) on both description lines and "Look", "Coach",
  "Classic" must return `[]` (add that as a test in `settings.test.tsx`).
- [ ] Tests in `settings.test.tsx`: the Look section lists both radios with their descriptions; Coach is checked by
  default; choosing Classic stores `"classic"` in `localStorage["maslow.books.style"]` and (rendered in the shell
  via `renderInShell`) the Books sidebar appears; choosing Coach again brings the tabs back; the contents list
  includes Look.
- [ ] `plain-words.test.tsx`: add `beforeEach(() => localStorage.setItem(STYLE_STORAGE_KEY, "coach"))` for the
  page loop and, inside each page test, `expect(readStoredStyle()).toBe("coach")` before scanning; add a
  describe-level test "checks Coach only" documenting R7. Do not change `STILL_TO_FIX`, `ACCOUNTANT`, `SKIP` or
  the glossary.
- [ ] Run both files, then the whole UI suite; typecheck; lint.
- [ ] Commit `feat(classic): pick the look in Settings; word guard checks Coach` with explicit paths.

---

## C6. End-to-end spec and whole-branch checks (R9)

**Files**
- Create `apps/books-local/e2e/classic-style.spec.ts`

**Design:** follow `apps/books-local/e2e/narrow.spec.ts` (imports `test`, `expect` from `./fixtures.ts`; seeded
"mini" business by default). Ports: `e2e/fixtures.ts` hard-codes `BASE_PORT = 5199` (shared 5299+) with no env
override; **do not edit fixtures**; run on the default ports (never 5180) and say so in the report.

- [ ] Write the spec (desktop viewport 1280×900):
  1. `page.goto("/settings")`; the Coach tabs (`navigation` "Main") are visible.
  2. In the Look section check the "Classic" radio; the `navigation` "Books" sidebar becomes visible and "Main" is
     gone.
  3. Click the sidebar link "General ledger"; URL matches `/reports/general-ledger`; the `h1` is visible; the link
     has `aria-current="page"`.
  4. `page.reload()`; the sidebar is still there and General ledger still current (style kept).
  5. Click "Coach view" in the sidebar; the "Main" tabs return; reload; still Coach.
  6. A second test: `page.goto("/?style=classic")` shows the sidebar and the URL no longer contains `style=`.
- [ ] Run. The worktree path has no dot-folder, so first try directly:
  `cd /Users/kesh/Documents/maslow-books-wt/classic && npm run e2e -- classic-style.spec.ts` (sandbox off). If the
  server refuses files (`res.sendFile` and a dot-folder), copy per `CLAUDE.md`:
  `rsync -a --delete --exclude .data --exclude .env --exclude '.env.*' /Users/kesh/Documents/maslow-books-wt/classic/ $HOME/classic-style-e2e/`
  then run there and delete the copy afterwards (never rsync **into** a worktree).
- [ ] Also run the shell-sensitive specs: `narrow.spec.ts`, `coach-tour.spec.ts`, `motion.spec.ts`,
  `workflows.spec.ts`; then the full e2e suite if time allows. A timeout counts only if it fails again alone.
- [ ] Whole-branch checks: `npm test` (all workspaces), `npm run typecheck`, `npx biome check packages apps scripts`.
  Record counts in the commit body (typical on main: core 1381 +1 skipped, ui 1101, local 431, e2e 127).
- [ ] Commit `test(classic): e2e switch to Classic and back` with
  `git add apps/books-local/e2e/classic-style.spec.ts`.

## Known gap (record in the outcome doc)

`main` lacks the Files for QuickBooks screen and the local-model settings (other branches). When Classic merges with
them, add **Accountant › Files for QuickBooks** to `CLASSIC_NAV` and its route to the C2 route test.
