# Coach Phases 2–3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** plan APPROVED by the owner on 2026-11-28 ("Approve the plan"). Execution method: **subagent-driven**, in its own session and branch.

**Goal:**
- **Phase 2:** give production the Coach look and navigation on desktop and phone, with no data changes.
- **Phase 3:** rebuild Tax money as the Coach screen, with the accountant's name and "Mark paid".

**Architecture:**
- **Tokens:** a new CSS layer, `theme/coach.css`, loaded after `app.css`, re-points the existing aliases and adds `--coach-*` tokens. The vendored `theme/maslow/` stays byte-for-byte.
- **Nav:** the 9-group sidebar becomes 5 areas, driven by a new `COACH_AREAS` table in `nav.ts`. On wide screens they are header tabs; on narrow screens, a bottom tab bar. Each area's pages are shown as in-area pills.
- **New pages:** three landing pages (`/questions`, `/money`, `/for-your-accountant`).
- **Coach parts:** the new parts live in `components/coach/`.
- **Phase 3:** adds one migration (the accountant's name and paid marks) and rebuilds `/taxes/tax-money` on the existing `TaxMoney` data.

**Tech Stack:**
- React 19, React Router 7, TanStack Query (existing hooks in `ui/api/hooks.ts`);
- Vitest with Testing Library (jsdom), Playwright e2e;
- Express 5 with zod (`local/server`), PGlite with Drizzle (`core`);
- Biome.

**Spec:** `docs/superpowers/specs/2026-11-28-coach-phase-1-design.md` (approved 2026-11-28). Read §5 (map), §6 (shell, Home, Questions), §7 (tokens), §8 (components), §9 (words) and §10 (phases) before any task. The visual reference is `design-lab/coach-preview/coach-preview.html`; open it in a browser. It is a reference, not code to copy.

Paths are relative to the repo root `maslow-books/`. The short forms are:
- `ui/` = `packages/books-ui/src/`;
- `ui-test/` = `packages/books-ui/test/`;
- `core/` = `packages/books-core/src/`;
- `core-test/` = `packages/books-core/test/`;
- `local/` = `apps/books-local/`.

## Global Constraints

- Never read, write or point a server at `.data/` or `.env`. Verify on a copy only (`local/scripts` and the e2e fixtures make their own). No real Mercury API and no real AI providers. **Never use port 5180.**
- Work on a feature branch in a worktree, never on `main`. Use Conventional Commits with explicit paths, each ending with the line `Authored-By: Rakesh David <rakesh@maslow.ai>`. **Merging needs the owner's OK.** There is no remote.
- Don't edit any file under `ui/theme/maslow/` (`SOURCE.md` pins their SHA-256).
- **Existing web addresses keep working.** The only routing changes are:
  - three new routes: `/questions`, `/money`, `/for-your-accountant`;
  - `/taxes` redirects to `/taxes/tax-money` (it used to redirect to `/taxes/year-end`).
- **Phase 2 changes no data, API or contract.** Phase 3 adds one migration (`core/../drizzle/0032_*.sql`) and two API changes (Task 14).
- **The app works with AI off.** Nothing new calls a model.
- **No pink in the app.** Links are `--coach-teal` `#2E7D6B`. `#73C1AE` is used only as the focus ring and as Undo text on navy.
- **Words:**
  - The monthly job is "Wrap up [Month]"; the button is "Lock [Month]"; the state is "Locked".
  - The nav says "Send to your accountant", not "Send to my CPA".
  - The tabs are exactly `Home`, `Questions`, `Money`, `Taxes`, `Settings`.
  - The accounting name sits under the plain one in the `type-term` style. No new accounting words appear on owner screens.
- **Breakpoint:** keep `NARROW_QUERY` `(max-width: 799px)` in `ui/components/shell/useNarrow.ts`.
- **Accessibility:**
  - focus is visible everywhere;
  - a status always has a word or mark, never colour alone;
  - `aria-current="page"` is on the current tab and pill;
  - touch targets are at least 44px on narrow screens;
  - the page body never scrolls sideways at 390px.
- **Before every commit**, run `npm run lint`, `npm run typecheck` and `npm test` from the repo root (they must pass). For e2e, run `npm run e2e`.
- **Where e2e can run:**
  - e2e fails from any worktree under a dot-folder such as `.claude/`, because `res.sendFile` refuses dot-folder paths. Run it from a copy at a path without a dot-folder.
  - Chromium needs its sandbox off.
  - `npm ci` needs a private `--cache`.

## Review Focus

1. **A business with no Mercury connection (file uploads only), or no data at all.**
   - Home shows "Can't tell yet" naming what's missing.
   - The badge shows nothing, never "0".
   - Sync is absent, as today.
   - Pinned in Task 6 and Task 4.
2. **The read-only mirror and demo businesses.** Every new page and control respects read-only:
   - "Mark paid" and "Your accountant" are disabled, with the existing read-only note;
   - Questions shows no action that would write.
   - Pinned in Task 7 and Task 16.
3. **Long text at 390px.** A 60-character accountant name, a long business name or a long payee must not make the page scroll sideways. Pinned in Task 11 (e2e) and Task 15.
4. **Switching business while on a new page.** Switching while on `/questions`, `/money` or `/for-your-accountant` keeps you on that page. Pinned in Task 4.
5. **Tax money with no tax account, no amount, or a due date today or past.**
   - The hero falls back to "No amount entered".
   - The progress bar and the weekly line are omitted, never `$0`, `NaN` or `Infinity`.
   - Pinned in Task 16.

---

# Phase 2: the Coach look in production

### Task 1: Coach tokens layer

**Files:**
- Create: `ui/theme/coach.css`
- Modify: `ui/theme/index.css` (import `./coach.css` after `./app.css`)
- Modify: `ui/theme/app.css`:
  - lines 1–6, the header comment, to match spec §7;
  - line 215, the `--action-signal` use, to a teal underline.
- Test: `ui-test/coach-tokens.test.ts`

**Interfaces:**
- Produces:
  - **CSS custom properties.** Every `--coach-*` name in spec §7.1–7.3, with the values given there. That includes `--coach-control-border: #7F8999`, and the colour and shape tokens.
  - **Re-pointed aliases:**
    - `--action-link: var(--coach-teal)`;
    - `--action-link-hover: var(--coach-teal-deep)`;
    - `--focus-ring: var(--maslow-accent-teal)`;
    - `--app-control-radius: var(--coach-radius-control)`;
    - `--app-control-border: var(--coach-control-border)`;
    - `--app-control-height: var(--coach-h-control)`;
    - `--surface-page: var(--coach-page)`;
    - `--text-body: var(--coach-ink)`;
    - `--text-secondary: var(--coach-muted)`;
    - `--border-hairline: var(--coach-line)`.
  - **The focus rule:** `:focus-visible { outline: 3px solid var(--focus-ring); outline-offset: 2px; box-shadow: 0 0 0 1px var(--coach-navy); }`.
  - **The body rule:** `font: 500 15px / 23px var(--font-primary); background: var(--coach-page)`.

- [ ] **Step 1: Write the failing test** `ui-test/coach-tokens.test.ts`. Use the `rule()` helper pattern from `ui-test/header-layout.test.ts`, run on `coach.css`:
  - `test("index.css imports coach.css last")`: `index.css`'s last `@import` is `"./coach.css"`.
  - `test("coach tokens have the spec's values")`: `:root` in `coach.css` contains `--coach-navy: #192332`, `--coach-ink: #33404F`, `--coach-muted: #545F70`, `--coach-teal: #2E7D6B`, `--coach-teal-deep: #1F5A4D`, `--coach-mint: #E9F5F1`, `--coach-control-border: #7F8999`, `--coach-radius-control: 10px`, `--coach-radius-button: 14px`, `--coach-radius-card: 16px`, `--coach-radius-panel: 20px`, `--coach-h-button: 48px` and `--coach-h-control: 42px`.
  - `test("links are teal and the focus ring is the Maslow teal with a navy inner line")`: `--action-link: var(--coach-teal)`. The `:focus-visible` rule has `outline: 3px solid var(--focus-ring)` and `box-shadow: 0 0 0 1px var(--coach-navy)`.
  - `test("no pink signal remains in the app layer")`: `app.css` and `coach.css` contain neither `--action-signal` nor `hot-pink`.
  - `test("vendored Maslow files are untouched")`: hash each file listed in `ui/theme/maslow/SOURCE.md` with `node:crypto` `createHash("sha256")`. Each must equal the SHA-256 printed there.
- [ ] **Step 2: Run** `npm test -w @maslow/books-ui -- test/coach-tokens.test.ts`. Expected: FAIL (`coach.css` is missing).
- [ ] **Step 3: Create `coach.css`** with the §7 tables as custom properties, the alias re-points and the focus and body rules. In `app.css`, replace the `--action-signal` background at line 215 (the active nav marker) with `box-shadow: inset 0 -3px 0 var(--coach-teal)`, and rewrite the header comment to say:
  - Coach tokens;
  - 10/14/16/20 radii;
  - teal links and current marker;
  - no pink.
- [ ] **Step 4: Run** the test and then the whole UI suite with `npm test -w @maslow/books-ui`. Expected: the new test passes. Existing tests pass, except ones that assert on pink or old radii; update those assertions to the new values in this task.
- [ ] **Step 5: Commit** `feat(ui): add the Coach token layer and retire the pink signal`.

### Task 2: Coach parts

**Files:**
- Create in `ui/components/coach/`:
  - `FigureTile.tsx`, `CtaCard.tsx`, `Checklist.tsx`, `Panel.tsx`, `Fold.tsx`, `Term.tsx`;
  - `coach-parts.css`, imported from `coach.css`.
- Modify:
  - `ui/components/Button.tsx` (add `size: "lg"`, the Coach default height);
  - `ui/components/Badge.tsx` (add `tone: "count"`).
- Test: `ui-test/coach-parts.test.tsx`

**Interfaces:**
- Produces:
  - `FigureTile(props: { label: string; value: string; term?: string; kept?: boolean; help?: ReactNode })`, which renders `<div class="mb-figure">`.
  - `CtaCard(props: { to: string; title: string; text: string; go: string })`, which renders one `<Link>` wrapping it all.
  - `Checklist(props: { items: { state: "done" | "needsYou" | "notYet"; title: ReactNode; detail?: ReactNode; term?: string }[] })`, which renders a `<ul>`. Each tick's text is `✓`, `!` or `…`, and each tick has a visually hidden word: "Done", "Needs you" or "Not yet".
  - `Panel(props: { tone: "mint" | "amber" | "later"; children: ReactNode; label?: string })`. The `later` tone has a dashed border.
  - `Fold(props: { title: string; term?: string; children: ReactNode; defaultOpen?: boolean })`, built on `<details>`/`<summary>`.
  - `Term(props: { children: string })`, which renders `<span class="mb-term">`.
  - `ButtonProps.size` becomes `"sm" | "md" | "lg"`. `lg` is 48px high with radius 14. `sm` is 38px with radius 12.
  - `BadgeTone` gains `"count"`: teal with white 12px 800 text.

- [ ] **Step 1: Write failing tests** in `coach-parts.test.tsx`:
  - `test("a checklist tick always carries a word")`: render `Checklist` with one of each state. Expect visible `✓`, `!` and `…`, and the accessible names "Done", "Needs you" and "Not yet".
  - `test("a CTA card is one link to its target")`: `getAllByRole("link")` has length 1 and its `href` ends with the `to` value.
  - `test("Fold starts closed and opens on its summary")`: `details` has no `open`. Clicking the summary sets `open`.
  - `test("FigureTile shows the plain label first and the term under it")`: the text order is label, value, term.
  - `test("Button lg and Badge count get their classes")`: they get `mb-button--lg` and `mb-badge--count`.
- [ ] **Step 2: Run** `npm test -w @maslow/books-ui -- test/coach-parts.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the parts with the spec §8 styles in `coach-parts.css`. All colours come from `--coach-*` tokens; there are no literal colours.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): add the Coach parts (figure, CTA card, checklist, panel, fold, term)`.

### Task 3: Coach navigation data

**Files:**
- Modify: `ui/components/shell/nav.ts`. **Add** `COACH_AREAS` beside `BOOKS_NAV`, so the old shell keeps building. Task 4 deletes `BOOKS_NAV`. Keep `activeNavItem` working on pages.
- Test: `ui-test/coach-nav.test.ts` (new).

**Interfaces:**
- Produces, in `nav.ts`:
  ```ts
  export type AreaId = "home" | "questions" | "money" | "taxes" | "settings";
  export interface CoachArea {
    id: AreaId; label: "Home" | "Questions" | "Money" | "Taxes" | "Settings";
    to: string;                 // the tab's target
    icon: IconName;
    pages: NavItem[];           // the in-area pills, in order; [] for Home and Questions
    owns: string[];             // path prefixes that make this area current (beyond `pages`)
  }
  export const COACH_AREAS: CoachArea[];
  export function activeArea(pathname: string): AreaId;           // longest matching prefix wins; "/" only for "/"
  export function areaPages(area: AreaId, ctx: { mercuryComparison: boolean; invoices: boolean }): NavItem[]; // applies `when`
  ```
- `NavItem` gains an optional `matches?: string[]`. Its `badge`, `collapsible` and `children` fields stay until Task 4 removes them with `BOOKS_NAV`.
- The values, from spec §5.1 and §6.4:
  - **home:** `to: "/"`, `owns: []`.
  - **questions:** `to: "/questions"`, `owns: ["/questions", "/cleanup-tasks", "/receipts", "/reconciliation", "/month-end"]`.
  - **money:** `to: "/money"`. Its pages, in order:
    1. `Overview /money`
    2. `Transactions /transactions` (usesPeriod)
    3. `Reports /reports/profit-and-loss` (usesPeriod)
    4. `Accounts /accounts`
    5. `Invoices /invoices` (when `invoices`)
    6. `Mercury comparison /transactions/mercury-comparison` (when `mercuryComparison`)
    7. `For your accountant /for-your-accountant`

    Its `owns` is `["/money", "/transactions", "/import", "/reports", "/accounts", "/invoices", "/journal-entries", "/for-your-accountant"]`.
  - **taxes:** `to: "/taxes/tax-money"`. Its pages are `Tax money`, `Send to your accountant /taxes/year-end`, `1099 contractors`, `Tax summary`, `Tax categories /taxes/mapping`. Its `owns` is `["/taxes"]`.
  - **settings:** `to: "/settings"`. Its pages are `Settings /settings`, `Categories /chart-of-accounts`, `Rules /rules`. Its `owns` is `["/settings", "/chart-of-accounts", "/rules"]`.

- [ ] **Step 1: Write failing tests** in `coach-nav.test.ts`:
  - `test("five areas in the owner's order")`: the labels equal `["Home","Questions","Money","Taxes","Settings"]`.
  - `test.each` over this exact table: each path's `activeArea(path)` equals the expected area.

    | Path | Area |
    |---|---|
    | `/` | home |
    | `/questions` | questions |
    | `/cleanup-tasks` | questions |
    | `/cleanup-tasks/card-payments` | questions |
    | `/receipts` | questions |
    | `/receipts/upload` | questions |
    | `/reconciliation` | questions |
    | `/month-end/lock` | questions |
    | `/money` | money |
    | `/transactions` | money |
    | `/transactions/mercury-comparison` | money |
    | `/import` | money |
    | `/import/b1` | money |
    | `/reports/profit-and-loss` | money |
    | `/reports/balance-sheet` | money |
    | `/reports/cash-flow` | money |
    | `/reports/general-ledger` | money |
    | `/reports/trial-balance` | money |
    | `/reports/prior-period-corrections` | money |
    | `/accounts` | money |
    | `/invoices` | money |
    | `/journal-entries` | money |
    | `/for-your-accountant` | money |
    | `/taxes/tax-money` | taxes |
    | `/taxes/year-end` | taxes |
    | `/taxes/contractors` | taxes |
    | `/taxes/summary` | taxes |
    | `/taxes/mapping` | taxes |
    | `/settings` | settings |
    | `/chart-of-accounts` | settings |
    | `/rules` | settings |
    | `/help` | home |
  - `test("Money hides Invoices and Mercury comparison unless their condition holds")`: `areaPages("money", {mercuryComparison:false, invoices:false})` has no `/invoices` and no `/transactions/mercury-comparison`. Both appear when the flags are true.
  - `test("the accountant pages light the For your accountant pill")`: `activeNavItem(areaPages("money", all), "/reports/general-ledger").to === "/for-your-accountant"`. To get this, the `/for-your-accountant` page item carries `matches: ["/journal-entries", "/reports/general-ledger", "/reports/trial-balance", "/reports/prior-period-corrections"]`; add an optional `matches?: string[]` to `NavItem`, used by `activeNavItem`.
  - `test("Taxes says Send to your accountant")`: a taxes page label is `"Send to your accountant"`, and no label anywhere contains "CPA".
- [ ] **Step 2: Run** `npm test -w @maslow/books-ui -- test/coach-nav.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the types and table above. `activeArea` falls back to `"home"` for unknown paths, so `/help` and the 404 page light Home.
- [ ] **Step 4: Run** the UI suite and `npm run typecheck`. Expected: PASS. The old shell still reads `BOOKS_NAV`, so nothing else changes yet.
- [ ] **Step 5: Commit** `feat(ui): map every screen to the five Coach areas`.

### Task 4: The Coach shell (header tabs, bottom tab bar, badge)

**Files:**
- Modify:
  - `ui/components/shell/AppShell.tsx` (drop the sidebar and the `MenuPanel` use, and render `CoachHeader` and `BottomTabs`);
  - `ui/components/shell/SyncButton.tsx` (remove `NeedsYouCount` and its "Needs you · N" link; keep Syncing/Categorizing).
- Create:
  - `ui/components/shell/CoachHeader.tsx`, `ui/components/shell/BottomTabs.tsx`;
  - `ui/components/shell/useQuestionsCount.ts`.
- Delete:
  - `ui/components/shell/MenuPanel.tsx`, `ui/components/shell/NavGroup.tsx` (after moving `OpenTaskCount` and `ReceiptInboxCount` logic as needed);
  - `BOOKS_NAV`, and `NavItem`'s `badge`, `collapsible` and `children` fields, in `nav.ts`.
- Test:
  - modify `ui-test/shell.test.tsx`, replacing the "nav order", "Month end current", "collapsible group", "Menu button" and "Needs you · 3" tests;
  - modify `ui-test/header-layout.test.ts` (the sidebar and brand rules go);
  - modify `ui-test/sync-status.test.tsx`;
  - modify `local/e2e/narrow.spec.ts`: replace the Menu-button tests with `test("at 375px the bottom tab bar reaches Questions and Wrap up")` and `test("at 800px the header tabs show and there is no bottom bar")`, so e2e stays green from this task on.

**Interfaces:**
- Consumes: `COACH_AREAS` and `activeArea` (Task 3); `useNeedsYou()` and the receipts-inbox query already used by `ReceiptInboxCount`; `useNarrow()`; `Badge tone="count"` (Task 2).
- Produces:
  - `useQuestionsCount(): number | null`, which is `NeedsYou.count + receiptsInbox`. It returns `null` while loading, and `null` when the total is 0.
  - `CoachHeader()`. Wide, it shows the brand, the tabs (`<nav aria-label="Main">`), the business switcher, `SyncButton` and a `?` link to `/help` named "Help". Narrow, it shows the brand mark, the page name, the switcher, Sync and `?`.
  - `BottomTabs()`, rendered only when narrow: `<nav aria-label="Main">` with 5 links, an icon each, and `aria-current` on the current area.
  - `PeriodPicker` is no longer rendered by the shell; Task 5 renders it in pages.

- [ ] **Step 1: Write failing tests** in `shell.test.tsx`, using its existing render helpers and fixtures:
  - `test("the header shows five tabs in order and marks the current area")`: at `/reports/balance-sheet`, the links in `nav[aria-label=Main]` read Home, Questions, Money, Taxes, Settings, and only Money has `aria-current="page"`.
  - `test("the Questions badge adds Needs you and receipts waiting")`: Needs you fixture `count: 3` plus receipts inbox 2 shows the Questions tab text `Questions5` and the accessible name "Questions, 5 waiting".
  - `test("no badge when nothing waits, never 0")`.
  - `test("below 800px the tabs move to a bottom bar and there is no Menu button")`: use the existing `matchMedia` stub. There is one `nav[aria-label=Main]` after `main`, and `queryByRole("button",{name:/menu/i})` is null.
  - `test("? in the header opens Help")`.
  - `test("switching business on /questions, /money or /for-your-accountant stays on the page")`: use the existing switcher test pattern (`companySwitch.ts` keeps the path); this is Review Focus 4.
  - `test("a business without a Mercury token shows no Sync and no badge when nothing waits")`: Review Focus 1.
- [ ] **Step 2: Run** `npm test -w @maslow/books-ui -- test/shell.test.tsx test/header-layout.test.ts test/sync-status.test.tsx`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** to spec §6.2/§6.3:
  - The header is sticky with `top: env(safe-area-inset-top, 0px)`, its content capped at 1120px.
  - The current tab has a `--coach-soft` background and an inset 3px teal underline.
  - The bottom bar is sticky at `bottom: 0` with `padding-bottom: env(safe-area-inset-bottom)`; the current tab is teal on mint.
  - In `header-layout.test.ts`, drop the sidebar and brand assertions, and keep "the page title is never truncated" and "the header wraps".
- [ ] **Step 4: Run** the whole UI suite, `npm run typecheck` and `npm run e2e -- narrow.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Coach header tabs and phone tab bar replace the sidebar and Menu`.

### Task 5: In-area pills and the period picker in pages

**Files:**
- Create: `ui/components/shell/AreaNav.tsx`
- Modify: `ui/components/shell/PageHeader.tsx`, so it renders `AreaNav` under the title, and `PeriodPicker` when the current page item `usesPeriod`.
- Test:
  - `ui-test/period-picker.test.tsx` (update);
  - `ui-test/coach-nav.test.ts` (add the render tests).

**Interfaces:**
- Consumes: `areaPages` and `activeNavItem` (Task 3); the existing `PeriodPicker` props (`booksStartDate`).
- Produces: `AreaNav()`, which renders `<nav aria-label="In this section">` with pill links and `aria-current` on the current pill. It renders nothing for Home and Questions. On narrow screens it is one row with `overflow-x: auto`.

- [ ] **Step 1: Write failing tests:**
  - `test("Money pages show the Money pills with Transactions current")` at `/transactions`.
  - `test("the period picker shows on Transactions and Reports and not on Home")`.
  - `test("nav links keep the selected period")`: port the existing shell test of the same name to the pills.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the UI suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): in-area pills, with the period picker inside the pages that use it`.

### Task 6: Coach Home

**Files:**
- Create:
  - `ui/screens/home/letter.ts` (pure);
  - `ui/screens/home/Letter.tsx`, `ui/screens/home/ComingUp.tsx`.
- Modify: `ui/screens/home/HomeScreen.tsx`:
  - remove `NeedsYouList`, the charts and the period picker use;
  - lay the page out as spec §6.1, in a 720px column.
- Test:
  - `ui-test/home-letter.test.ts` (new, pure);
  - `ui-test/home.test.tsx` (update).

**Interfaces:**
- Consumes: `NeedsYou` and `NeedsYouItem` from `@maslow/books-core` (via `ui/api/types.ts`); `useNeedsYou`, `useMercurySyncStatus`, `useSourceAccounts`, `useDashboard`, and the tax-money query `EstimatedTaxCard` uses; `FigureTile`, `CtaCard` and `Panel` (Task 2).
- Produces:
  ```ts
  export type LetterState =
    | { kind: "cantTell"; missing: string }            // e.g. "Mercury last synced Nov 20"
    | { kind: "oneThing"; item: NeedsYouItem }
    | { kind: "readyToWrapUp"; month: string }         // "2026-10"
    | { kind: "allClear"; checks: string[] };          // only checks that ran with fresh data
  export function letterState(input: {
    items: NeedsYouItem[]; newestDataAt: string | null; today: string; // ISO dates
    checks: { label: string; ran: boolean }[];
  }): LetterState;
  ```
  - **The rules,** in order (spec §6.1):
    1. any `syncProblem` item, or `newestDataAt` null or more than 7 days before `today` → `cantTell`;
    2. the first item whose kind is in `["continueImport","newMercuryAccount","booksNotBank","toFix","matchPayment","checkAndApprove","needsCategory"]` → `oneThing`;
    3. a `readyToLock` item → `readyToWrapUp`;
    4. otherwise → `allClear`, with `checks` filtered to `ran`.
  - `aiNote` and `cpaReady` are ignored.
  - `ComingUp` shows the next estimated-tax date (from tax money), "Wrap up [Month]" when there's a `readyToLock` item, and "Send to your accountant: N steps left" from `cpaReady`.

- [ ] **Step 1: Write failing pure tests** in `home-letter.test.ts`:
  - `test("a sync problem beats everything")`;
  - `test("data 8 days old says can't tell, 7 days old does not")`, with `today: "2026-11-28"`, `newestDataAt: "2026-11-20"` → `cantTell`, and `"2026-11-21"` → not `cantTell`;
  - `test("no data at all says can't tell")`, for Review Focus 1, where `missing` mentions connecting or uploading;
  - `test("the first action item wins over readyToLock")`;
  - `test("readyToLock alone, or with only aiNote and cpaReady, is ready to wrap up")`;
  - `test("all clear lists only checks that ran")`.
- [ ] **Step 2: Run** `npm test -w @maslow/books-ui -- test/home-letter.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `letterState`. Then build `Letter.tsx`, with copy built from the existing `needsYouText.ts` wording for `oneThing`:
  - **headline:** `type-letter`;
  - **lead:** one sentence;
  - **buttons:** one primary that goes to the item's existing target, or `/questions`;
  - **freshness line:** "Based on [account names], synced [time]";
  - **checks list:** only for `allClear`.
- [ ] **Step 4: Update** `home.test.tsx`:
  - Home has no Needs you list and no charts.
  - It shows three figure tiles labelled "Money in", "Money out" and "Kept", with the terms "Revenue", "Expenses" and "Net income".
  - Its Questions card links to `/questions`.
  - Coming up shows the next tax date.
  - Run the suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Coach Home with the letter, figures, Questions card and Coming up`.

### Task 7: The Questions page

**Files:**
- Create: `ui/screens/questions/QuestionsScreen.tsx`
- Modify:
  - `local/src/routes.tsx` (add `{ path: "questions", element: <QuestionsScreen /> }`);
  - `ui/index.ts` (export it);
  - `ui/screens/home/NeedsYouList.tsx` (render the batch review and cards in the Coach style; logic unchanged).
- Test: `ui-test/questions.test.tsx` (new). Move the Needs you behaviour tests from `home.test.tsx` here unchanged, except for the route.

**Interfaces:**
- Consumes: `NeedsYouList` (existing), `CtaCard` and `Panel` (Task 2), `useNeedsYou`, and the receipts-inbox count.
- Produces: the route `/questions`. The page has the title "Questions" and the purpose line "Things only you can answer. Each answer teaches the app, so you see fewer next time." Its sections, in order:
  1. the Needs you list, in its existing order;
  2. "To fix", linking to `/cleanup-tasks` with the open count;
  3. "Receipts to match", linking to `/receipts` with the inbox count;
  4. "Wrap up a month": a `CtaCard` to `/month-end/lock` titled "Wrap up [Month]" when there's a `readyToLock` item, else a mint panel naming the last locked month.
- When nothing waits, a mint panel says "Nothing is waiting for you. New questions appear here after the next sync."

- [ ] **Step 1: Write failing tests:**
  - `test("Questions lists Needs you, then To fix, Receipts and Wrap up")`;
  - `test("checkAndApprove keeps Approve all and the inline change")`, ported;
  - `test("on the read-only mirror no write action is offered")`, for Review Focus 2;
  - `test("nothing waiting shows the mint panel")`.
- [ ] **Step 2: Run** `npm test -w @maslow/books-ui -- test/questions.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Update `local/e2e/needs-you.spec.ts` to open `/questions` instead of Home for the list steps. Its steps 13 and 14 keep their assertions.
- [ ] **Step 3b: Repoint every link into the Needs you list.** Run `grep -rn "See Needs you\|needs-you\|to=\"/\"" packages/books-ui/src`. Point each one at `/questions`; that includes the Sync failure message in `SyncButton.tsx:29` ("Sync stopped. See Needs you") and any toast that sends the owner to Home for an item. Add `test("Sync stopped. See Needs you opens Questions")` to `sync-status.test.tsx`, and `test("a link to a Needs you item lands on that item on /questions")` to `questions.test.tsx`.
- [ ] **Step 4: Run** the UI suite and `npm run e2e -- needs-you.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): a Questions page that holds Needs you, To fix, receipts and wrap-up`.

### Task 8: Money › Overview, the accountant landing page and the `/taxes` redirect

**Files:**
- Create: `ui/screens/money/MoneyOverview.tsx`, `ui/screens/accountant/ForYourAccountant.tsx`
- Modify:
  - `local/src/routes.tsx`: add `money` and `for-your-accountant`, and change `{ path: "taxes", element: <Redirect to="/taxes/tax-money" /> }`;
  - `ui/index.ts`.
- Move: the Home charts (`ui/screens/home/charts.tsx`) are used from `MoneyOverview`.
- Test: `ui-test/money-overview.test.tsx` (new), and `ui-test/shell.test.tsx` (the redirect test).

**Interfaces:**
- Consumes: `useSourceAccounts` (balances and `dataThrough`), `useDashboard`, the chart components, `Panel tone="later"` and `Fold` (Task 2).
- Produces:
  - **`/money`:**
    - "Cash today": a big total of the checking and savings balances, a line naming what's owed on cards, and a table of accounts;
    - "Reports": three link cards with plain name first and accounting name as `Term`:
      - "What you earned and spent" (Profit & loss);
      - "What you own and owe" (Balance sheet);
      - "Where cash came from and went" (Cash flow);
    - the charts;
    - a `Panel tone="later"` titled "Coming later: next 6 weeks, and Check a purchase", with the text "These need a forecast of your cash. They'll arrive once forecasts are accurate enough to trust." The owner chose to show it.
  - **`/for-your-accountant`:** four `Fold`s (Journal entries, General ledger, Trial balance, Fixes in a later month), each with its term and a link "Open [name]" to the existing route.

- [ ] **Step 1: Write failing tests:**
  - `test("Money overview totals cash in checking and savings and names what's owed on cards")`, using fixture balances;
  - `test("the Coming later block is shown and is not a link or button")`;
  - `test("For your accountant folds link to the four existing pages")`;
  - `test("/taxes opens Tax money, keeping the period")`: port the existing redirect test and change the target.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the UI suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Money overview, the accountant landing page, and Taxes opens Tax money`.

### Task 9: Words (Wrap up, Send to your accountant)

**Files:**
- Modify:
  - `ui/help/glossary.ts` (add a `wrap-up` entry);
  - `ui/screens/month-end/LockMonthScreen.tsx` (title "Wrap up [Month]"; the button stays "Lock [Month]"; checklist with `Checklist`);
  - `ui/screens/taxes/YearEndScreen.tsx` (title "Send to your accountant");
  - any other "Send to my CPA" strings (`grep -rn "Send to my CPA" packages/books-ui/src`).
- Test: `ui-test/help.test.tsx`, `ui-test/lock-month.test.tsx`, `ui-test/year-end.test.tsx`, `ui-test/plain-words.test.tsx`.

**Interfaces:**
- Produces: the glossary entry `{ id: "wrap-up", term: "Wrap up", meaning: "The monthly job: check against the bank, answer what's left, then lock the month.", seeAlso: ["lock"] }`, with no `retired` words.

- [ ] **Step 1: Write failing tests:**
  - `test("Help lists Wrap up and links it to Lock")`;
  - `test("the lock page is titled Wrap up October and its button says Lock October")`;
  - `test("no owner screen says Send to my CPA")`, added to `plain-words.test.tsx`'s existing word scan.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** The lock page's checklist items come from the existing close checks, mapped to `Checklist` states (done means passed; needsYou means failing, with the existing fix link). "Check against the bank" links to `/reconciliation`.
- [ ] **Step 4: Run** the UI suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Wrap up names the monthly job; Send to your accountant`.

### Task 10: Restyle sweep, owner tables and screens

**Files:**
- Modify:
  - `ui/components/DataGrid.tsx` (add `density?: "owner" | "dense"`, default `"owner"`; owner rows are 44px, dense rows 36px);
  - the four accountant screens and Trial balance (pass `density="dense"`);
  - `ui/screens/reports/*` (plain name first with the accounting name as `Term`, using the labels from Task 8; "Kept" row in mint);
  - `ui/theme/app.css` (the remaining radii, colours and button heights now come from tokens);
  - CSS rules for each screen in §5.1 marked "Restyle";
  - the shared overlays and helpers in spec §8.13–8.15: `Dialog.tsx`, `SidePanel.tsx`, `Toast.tsx` (navy, with Undo in `#73C1AE`) and `HelpTerm.tsx` (navy popover). Their behaviour is unchanged.
- Test: `ui-test/data-grid.test.tsx`, `ui-test/reports.test.tsx`, `ui-test/owner-layout-fixes.test.ts`, and a new `ui-test/coach-sweep.test.ts`.

**Interfaces:**
- Consumes: the tokens (Task 1) and parts (Task 2).
- Produces: `DataGridProps.density`.

- [ ] **Step 1: Write failing tests:**
  - `test("DataGrid owner rows are 44px and dense rows 36px")`: CSS rule check on `.mb-grid--owner` and `.mb-grid--dense`.
  - `test("accountant screens use the dense grid")`: render the General ledger and check for the `mb-grid--dense` class.
  - `test("the P&L shows What you earned and spent with Profit & loss under it")`.
  - `coach-sweep.test.ts`: `app.css` has no literal `border-radius: 2px` and no `#9D4B8E`. Every `border-radius` declaration uses a `var(--coach-radius-*)`, `var(--app-control-radius)`, `50%` or `var(--radius-capsule)`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the sweep, screen by screen, in §5.1's order. Commit after each area: Money screens, then Questions-area screens, then Taxes and Settings, then Help, onboarding, welcome and 404.
- [ ] **Step 4: Run** the UI suite after each area. Expected: PASS.
- [ ] **Step 5: Commit** per area, for example `style(ui): Coach look for the Money screens`.

### Task 11: Phone layouts and the 390px floor

**Files:**
- Modify: `local/e2e/narrow.spec.ts` (replace the Menu-button tests); the CSS in the files touched by Tasks 4–10 for narrow rules (owner tables stack, pills scroll, one-column tiles and answers).
- Create: `local/e2e/coach-tour.spec.ts`

**Interfaces:**
- Consumes: the routes from Tasks 7–8, and `fixtures.ts` (its demo or seeded business, never `.data/`).

- [ ] **Step 1: Write failing e2e tests:**
  - `coach-tour.spec.ts`: `for (const width of [390, 1440]) for (const path of ALL_PATHS)`, where `ALL_PATHS` is the 32 paths of Task 3's table, with `/import/b1` replaced by a real fixture batch id. Each run checks:
    1. `document.documentElement.scrollWidth <= window.innerWidth`;
    2. no console errors;
    3. at 390, `nav[aria-label=Main]` is the bottom bar and every link in it is at least 44px high.
  - `narrow.spec.ts`: `test("at 390px the bottom bar reaches Wrap up October")` (Questions tab, then the Wrap up card), and `test("at 390px a 60-character business name doesn't widen the page")`, for Review Focus 3.
- [ ] **Step 2: Run** `npm run e2e -- coach-tour.spec.ts narrow.spec.ts`. Expected: FAIL on the overflow checks before the narrow CSS exists.
- [ ] **Step 3: Implement** the narrow rules, following spec §6.3.
- [ ] **Step 4: Run** the whole e2e suite with `npm run e2e`. Expected: PASS, with the six existing specs updated only for nav labels and structure.
- [ ] **Step 5: Commit** `feat(ui): phone layouts for every screen, with a tour at 390 and 1440`.

### Task 12: Phase 2 verification and outcome

**Files:**
- Create: `docs/superpowers/plans/2026-11-28-coach-phase-2-outcome.md`

- [ ] **Step 1: Run** from the repo root: `npm run lint && npm run typecheck && npm test && npm run e2e`. Expected: all pass. Paste the summary lines into the outcome doc.
- [ ] **Step 2: Run axe** over the tour paths at 1440 and 390, using `@axe-core/playwright` if it is already a dependency. If it isn't, record "axe not available" and don't add a dependency without the owner's OK. Expected: no violations of serious or critical impact.
- [ ] **Step 3: Take screenshots** of Home, Questions, Money, Taxes and Settings at 1440 and 390 on a copy of the demo business. Save them under `docs/superpowers/plans/coach-phase-2-shots/`.
- [ ] **Step 4: Write the outcome doc:** what shipped against spec §10.1, any deviations (for example the focus ring, under spec §7.1 note 2), and what's left for Phase 3.
- [ ] **Step 5: Commit** `docs(coach): phase 2 outcome`. **Stop. Ask the owner to walk through it on a copy, and ask for their OK before merging.**

---

# Phase 3: Tax money in the Coach look

### Task 13: Core, the accountant's name and paid marks

**Files:**
- Create: `packages/books-core/drizzle/0032_tax_money_coach.sql`, and the matching `meta/` entry made by the project's Drizzle generate step (see `drizzle.config.ts`).
- Modify:
  - `core/db/schema.ts`: `taxMoneySettings` gets `accountantName: text("accountant_name")` (nullable), and a new table `estimatedTaxPaid { companyId, taxYear, installment, paidOn date }` with primary key `(companyId, taxYear, installment)` and a check on installment 1–4;
  - `core/tax/tax-money.ts`.
- Test: `core-test/tax-money.test.ts` (extend the existing file, or create it if the tests live elsewhere: `grep -rln "getTaxMoneySettings" packages/books-core/test`).

**Interfaces:**
- Produces:
  - `TaxMoneySettings.accountantName: string | null`.
  - `TaxMoneyInput.accountantName?: string | null`, trimmed. Empty becomes `null`. More than 60 characters throws the existing `VALIDATION_ERROR` with the message "Enter up to 60 characters".
  - `TaxMoney.accountantName: string | null`.
  - `TaxMoneyDate.paidOn: string | null`.
  - `export async function setInstallmentPaid(db: Db, companyId: string, taxYear: number, installment: Installment, paidOn: string | null): Promise<void>`. It is audited as `tax_money.paid`, refused on the mirror with the existing read-only error, and allowed in closed years, like the other tax-money settings.

- [ ] **Step 1: Write failing tests:**
  - `test("the accountant's name is saved trimmed, cleared by empty, and audited")`;
  - `test("a name over 60 characters is refused")`;
  - `test("marking an installment paid shows on that date, and null clears it")`;
  - `test("paid marks are refused on the mirror")`;
  - `test("the migration applies to a copy of an existing database")`, using the existing migration test helper (`grep -rn "migrate" packages/books-core/test | head`).
- [ ] **Step 2: Run** `npm test -w @maslow/books-core -- test/tax-money.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the schema, the migration and the functions.
- [ ] **Step 4: Run** the core suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): store the accountant's name and estimated-tax paid marks`.

### Task 14: API and client

**Files:**
- Modify:
  - `local/server/schemas.ts`: `taxMoneySettingsBody` gets `accountantName: z.string().max(60).nullable().optional()`; add `taxMoneyPaidBody = z.object({ taxYear, installment: z.number().int().min(1).max(4), paidOn: isoDate.nullable() })`;
  - `local/server/routes/tax.ts`: add a `PUT` paid route next to the settings route, using the same path prefix and the same mirror guard;
  - `local/contract/*`, wherever the tax-money types are declared;
  - `ui/api/client.ts` and `ui/api/hooks.ts`.
- Test: the existing server route tests for tax money (`grep -rln "tax-money" apps/books-local/test`), extended.

**Interfaces:**
- Produces: `BooksClient.setTaxMoneyPaid(input: { taxYear: number; installment: 1|2|3|4; paidOn: string | null }): Promise<void>`, and the hook `useSetTaxMoneyPaid()`, which invalidates the tax-money query key.

- [ ] **Step 1: Write failing route tests:** the `PUT` sets and clears a paid mark; it returns 400 on installment 5; it returns the existing read-only status on the mirror. The settings `PUT` accepts `accountantName` and returns it.
- [ ] **Step 2: Run** `npm test -w @maslow/books-local`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the suite and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): accountant name and paid marks for tax money`.

### Task 15: The naming helper and Settings › Your accountant

**Files:**
- Create: `ui/format/accountant.ts`
- Modify:
  - `ui/screens/settings/SettingsScreen.tsx` (add a "Your accountant" section);
  - every owner string saying "your CPA", "your tax professional" or "your accountant" on the Tax money, Send to your accountant and Taxes screens and in Home Coming up (`grep -rn "your CPA\|tax professional\|your accountant" packages/books-ui/src`).
- Test: `ui-test/accountant-words.test.ts` (new), `ui-test/settings.test.tsx`.

**Interfaces:**
- Produces:
  ```ts
  export interface AccountantWords { who: string; whose: string; Who: string; Whose: string }
  export function accountantWords(name: string | null): AccountantWords;
  // "Priya" → { who: "Priya", whose: "Priya's", Who: "Priya", Whose: "Priya's" }
  // null/""  → { who: "your accountant", whose: "your accountant's", Who: "Your accountant", Whose: "Your accountant's" }
  // a name ending in "s" → whose: "James's"
  ```
- `PERSONAL_TAX_NOTE` (core) keeps its generic wording; the UI shows the name-aware version.

- [ ] **Step 1: Write failing tests:** the three helper cases above; `test("Settings saves the accountant's name and the preview line updates")`; `test("on the mirror the name field is read-only with the existing note")`; and `test("a 60-character name wraps in the Tax money hero")` (no `white-space: nowrap` on `.mb-taxmoney__who`), for Review Focus 3.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** The settings field has the label "Name (optional)", the placeholder "For example, Priya", and the help line "Name only. The app never contacts your accountant; you send the package yourself."
- [ ] **Step 4: Run** the UI suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): use the accountant's name where the app speaks about them`.

### Task 16: The Coach Tax money screen

**Files:**
- Create:
  - `ui/screens/taxes/taxMoneyMath.ts` (pure);
  - `ui/screens/taxes/TaxMoneyCoach.tsx`.
- Modify:
  - `ui/screens/taxes/TaxMoneyScreen.tsx`: render `TaxMoneyCoach`, and put the existing `TaxMoneySection` form in a `SidePanel` opened by "Change amounts";
  - `ui/screens/home/EstimatedTaxCard.tsx`, if Home still uses it, so it reads the same math.
- Test: `ui-test/tax-money-math.test.ts` (new), `ui-test/taxes.test.tsx`, `ui-test/tax-money-settings.test.tsx`.

**Interfaces:**
- Consumes: `TaxMoney` (with `accountantName` and `dates[].paidOn`), `useSetTaxMoneyPaid`, `accountantWords`, and `Checklist`/`Panel`.
- Produces:
  ```ts
  export function weeksLeft(today: string, due: string): number;   // whole weeks, floor; 0 when due ≤ today + 6 days
  export function aboutPerWeek(toGoCents: number, today: string, due: string): number | null;
  // null when toGoCents ≤ 0 or weeksLeft < 1; else Math.round(toGoCents / weeksLeft / 100) * 100 (whole dollars)
  ```
- The screen follows spec §10.2:
  - **Hero:** the eyebrow "Next payment · [weekday, Mon D, YYYY]", the headline "Estimated tax: $X", and the source line "[Whose] estimate, entered [Mon D]". With no amount, the headline is "No amount entered" and the button reads "Add [whose] amount".
  - **Progress:** a bar plus "$A set aside · $B to go". It shows only when `progress` is non-null.
  - **Weekly line:** "$B over the N weeks left is about $Z a week". It shows only when `aboutPerWeek` is non-null.
  - **Dates:** each date shows "Paid [Mon D]" with a ✓ when `paidOn` is set. Past dates and the next date have a "Mark paid" button. It opens a small form whose date defaults to the **due date** and which the owner can edit, then saves. Undo clears it.
  - **Notes:** the 1040-ES note "Whether to pay them from the business is a question for [who]." and "Maslow does the arithmetic. It doesn't work out your tax, and it never moves money."

- [ ] **Step 1: Write failing tests:**
  - `test("7 weeks left and $1,250 to go is about $179 a week")`: `aboutPerWeek(125000, "2026-11-27", "2027-01-15")`. That's 49 days, so `weeksLeft` is 7, and the result is 17900.
  - `test("no weekly line when nothing is left to set aside, or the due date is under a week away")`: `aboutPerWeek(0, …)` is null; due in 3 days is null. This is Review Focus 5.
  - `test("with no tax account the hero shows the amount but no bar and no weekly line")`.
  - `test("with no amount the hero says No amount entered")`.
  - `test("Mark paid defaults to the due date, saves an edited date, and Undo clears it")`.
  - `test("the next date can be marked paid early")`.
  - `test("on the mirror Mark paid and Change amounts are disabled with the read-only note")`, for Review Focus 2.
  - `test("the source line uses the accountant's name when set")`.
- [ ] **Step 2: Run** `npm test -w @maslow/books-ui -- test/tax-money-math.test.ts test/taxes.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep `TaxMoneySection`'s validation and fields unchanged inside the panel; `tax-money-settings.test.tsx` must stay green with at most selector updates.
- [ ] **Step 4: Run** the UI suite and `npm run e2e -- coach-tour.spec.ts`. Expected: PASS, with no overflow at 390.
- [ ] **Step 5: Commit** `feat(ui): Tax money in the Coach look, with progress, a weekly line and Mark paid`.

### Task 17: Phase 3 verification and outcome

- [ ] **Step 1: Run** `npm run lint && npm run typecheck && npm test && npm run e2e`. Expected: all pass.
- [ ] **Step 2: Check the migration** on a copy of a real-shaped database the e2e fixtures create (never `.data/`). Record the before and after `tax_money_settings` columns.
- [ ] **Step 3: Take screenshots** of Tax money at 1440 and 390, both with and without a name, account and amount.
- [ ] **Step 4: Write** `docs/superpowers/plans/2026-11-28-coach-phase-3-outcome.md`.
- [ ] **Step 5: Commit** `docs(coach): phase 3 outcome`. **Stop and ask for the owner's OK before merging.**
