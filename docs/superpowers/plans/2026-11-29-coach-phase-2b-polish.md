# Coach Phase 2b (polish) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** execution method: **subagent-driven** (the owner's choice for the Coach work), on branch
`feature/coach-phase-2` in worktree `maslow-books/.claude/worktrees/charming-shtern-843b03`, before the Phase 2 merge.

**Goal:** make Coach feel lively and premium: the real Maslow logo, charts back on Home, card depth, and nine
micro-animations, with no data or API change.

**Architecture:** one motion/depth token set and two small hooks (`usePrefersReducedMotion`, `usePresence`) carry all
nine motions; a `MaslowLogo` component replaces the square brand; Home gains a Cash on hand card and charted tiles
built from pure series helpers over existing `useDashboard` reads. CSS only for motion; no new dependency.

**Tech Stack:** React 19, React Router 7, TanStack Query (`ui/api/hooks.ts`), Vitest + Testing Library (jsdom),
Playwright, Biome. Path short forms as in the Phase 2 plan: `ui/` = `packages/books-ui/src/`, `ui-test/` =
`packages/books-ui/test/`, `local/` = `apps/books-local/`.

**Spec:** `docs/superpowers/specs/2026-11-29-coach-polish-design.md` (approved 2026-11-29), including §10a's calls.
The Phase 1 spec (`2026-11-28-coach-phase-1-design.md`) still binds where Phase 2b says nothing. Visual reference:
the mockup `.superpowers/brainstorm/73755-1795979316/content/coach-polish-v2.html` (logo B, Home A, all motions).

## Global Constraints

- Never read, write or point a server at `.data/` or `.env`; verify on copies (e2e uses `e2e.sh`). No real Mercury or
  AI. Never port 5180. Merging needs the owner's OK.
- **No data, API or contract change:** `packages/books-core`, `apps/books-local/server`, `apps/books-local/contract`
  untouched. **No new runtime dependency** (no shadcn, Tailwind, Radix, `motion`).
- Don't edit `ui/theme/maslow/`. Tokens only for colour; **no pink outside the logo**; the colour mark is not used.
- Logo (spec §4): Maslow mark from `design-lab/prototype/assets/maslow-mark-white.svg`, `fill="currentColor"`;
  wordmark "MASLOW" Manrope 600 uppercase letter-spacing 2px, a thin vertical rule, "BOOKS" IBM Plex Mono Medium
  letter-spacing 3px in `--coach-muted` (`#B8C4D9` on navy); accessible name "Maslow Books"; full lockup ≥ 120px wide.
- Motion (spec §6): transform/opacity only; curve `cubic-bezier(.2,.8,.2,1)`; 180ms fast, 320ms sheets, 200ms
  dialogs, 900ms count-up, stagger 70ms × max 6; nothing over 420ms on interaction; no replay on refetch; **all off
  under `prefers-reduced-motion: reduce`**.
- Depth (spec §7): `--coach-shadow-1` resting, `--coach-shadow-2` raised; owner-screen cards only; accountant dense
  tables stay flat; no gradients except chart fills and the logo.
- Charts (spec §5, §10a): never draw $0 for missing data; months before the books start are gaps; text alternatives
  for every chart.
- Accessibility floor from Phase 2 holds (focus visible, never colour alone, `aria-current`, 44px narrow targets, no
  sideways page scroll at 390).
- Before every commit: `npm run lint && npm run typecheck && npm test -w @maslow/books-ui && npm test -w
  @maslow/books-local` (R10; machine load). Timeouts follow R11 (must pass alone). Conventional Commits, explicit
  paths, ending `Authored-By: Rakesh David <rakesh@maslow.ai>`.

## Review Focus

1. **A brand-new business (books start this month, or no data):** no cash chart (the "starts once there are two
   weeks" line), no bars before the start, runway "since [start]" or absent, never `$0`. Pinned in Tasks 6 and 7.
2. **Reduced motion:** every motion off; panels and toasts unmount at once; numbers show final values at once.
   Pinned in Tasks 1, 3 and 5.
3. **Switching the chart range while the read loads:** the old line never sits under the new label as if current
   (dimmed with "Loading…"). Pinned in Task 6.
4. **Negative months:** negative cash change and negative Kept read as such in words ("▼", "lost $X"), bars below a
   baseline. Pinned in Tasks 6 and 7.
5. **Phone (390px) with charts and the logo:** no sideways scroll; range switch under the figure; tiles one column;
   brand mark only in the phone header. Pinned in Tasks 2, 6, 7 and the tour in Task 8.

---

### Task 1: Motion and depth tokens, motion hooks, buttons and cards that respond

**Files:**
- Modify: `ui/theme/coach.css` (tokens; reduced-motion block), `ui/components/coach/coach-parts.css`, `ui/theme/app.css`
  (button and clickable-card rules; owner-card shadows)
- Create: `ui/components/motion.ts`
- Test: `ui-test/motion.test.tsx` (new), `ui-test/coach-tokens.test.ts`, `ui-test/coach-sweep.test.ts`

**Interfaces:**
- Produces:
  - CSS tokens `--coach-curve: cubic-bezier(.2,.8,.2,1)`, `--coach-dur-fast: 180ms`, `--coach-dur-dialog: 200ms`,
    `--coach-dur-sheet: 320ms`, `--coach-dur-count: 900ms`, `--coach-shadow-1`, `--coach-shadow-2`; the existing
    `--coach-ease` / `--coach-ease-sheet` redefined as `var(--coach-dur-fast) var(--coach-curve)` /
    `var(--coach-dur-sheet) var(--coach-curve)`.
  - `export function usePrefersReducedMotion(): boolean` — true when `matchMedia` is missing or
    `(prefers-reduced-motion: reduce)` matches; follows changes.
  - `export function usePresence(open: boolean, exitMs: number): { mounted: boolean; state: "open" | "closing" }` —
    stays mounted with `state: "closing"` for `exitMs + 50` ms after `open` turns false, then unmounts; unmounts at
    once when reduced motion.
  - Classes: `.mb-lift` (clickable-card hover/focus-visible lift to shadow-2 with a trailing `.mb-lift__arrow` nudge).

- [ ] **Step 1: Write failing tests**
  - `coach-tokens.test.ts`: `test("motion and depth tokens have the spec's values")` asserts the seven tokens above in
    `:root` of coach.css.
  - `coach-sweep.test.ts`: `test("one reduced-motion block turns every motion off")` — coach.css has an
    `@media (prefers-reduced-motion: reduce)` block setting `--coach-dur-fast`, `--coach-dur-dialog`,
    `--coach-dur-sheet`, `--coach-dur-count` to `0ms`; and `test("buttons press and lift; clickable cards lift")` —
    `.mb-button:active` has a `transform: scale(0.97)`, `.mb-button:hover` a `translateY(-1px)`, `.mb-lift:hover` a
    `translateY(-2px)` and `var(--coach-shadow-2)`.
  - `motion.test.tsx`: `usePresence` with a motion-allowing `matchMedia` stub and fake timers: after `open → false`,
    `mounted` stays true with `state "closing"` until `exitMs + 50`, then false; with no `matchMedia` (jsdom default)
    it unmounts at once. `usePrefersReducedMotion` returns true without `matchMedia`.
- [ ] **Step 2: Run** `npm test -w @maslow/books-ui -- test/motion.test.tsx test/coach-tokens.test.ts test/coach-sweep.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Tokens and the reduced-motion block in coach.css; button hover/active and arrow nudge in
  coach-parts.css (Button already renders `.mb-button`); `.mb-lift` rule; apply `.mb-lift` to `CtaCard`, MoneyOverview's
  report link cards, Home's Questions card, and `Fold` summaries; owner-screen cards use `--coach-shadow-1` and radius
  18–20 (Home, Questions, Money › Overview, Taxes and Settings cards, `FigureTile`); dense accountant tables unchanged.
  Hooks in `ui/components/motion.ts`.
- [ ] **Step 4: Run** the tests, then the gate. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): motion and depth tokens, with buttons and cards that respond`.

### Task 2: The Maslow logo

**Files:**
- Create: `ui/components/MaslowLogo.tsx` (+ its CSS in coach-parts.css)
- Modify: `ui/components/shell/CoachHeader.tsx` (brand, ~55-58), `ui/screens/onboarding/WelcomeScreen.tsx:14`,
  `ui/screens/onboarding/OnboardingFlow.tsx` (its brand, if any), `local/index.html:7` (favicon)
- Test: `ui-test/logo.test.tsx` (new), `ui-test/shell.test.tsx`, `ui-test/onboarding.test.tsx`

**Interfaces:**
- Produces: `export function MaslowMark(props: { size?: number; className?: string }): JSX.Element` (SVG, viewBox
  `0 0 374 249`, `fill="currentColor"`, `aria-hidden`); `export function MaslowLogo(props: { variant?: "full" |
  "mark"; size?: "md" | "lg" }): JSX.Element` — a non-link `<span class="mb-logo">` whose accessible name is "Maslow
  Books" (visually hidden text when `variant="mark"`).

- [ ] **Step 1: Write failing tests** in `logo.test.tsx`:
  - `test("the full logo reads MASLOW and BOOKS and is named Maslow Books")` — text content contains `MASLOW` and
    `BOOKS`; `getByText`/accessible name check finds "Maslow Books"; the svg has `fill="currentColor"` and
    `aria-hidden="true"`.
  - `test("the mark-only logo still has the name Maslow Books")`.
  - `shell.test.tsx`: `test("the header shows the Maslow logo, mark only on a phone")` (with `stubPhone()`).
  - `test("the favicon is the Maslow mark")` — reads `apps/books-local/index.html` and expects the icon `href` to
    contain the mark's first path command `M1.000001,178.468658` (URL-encoded allowed) and not `rect`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** per the Global Constraints logo line; Welcome and onboarding use `size="lg"`; the 404
  page keeps the shell header only. Favicon: navy (`#192332`) mark as an inline SVG data URI.
- [ ] **Step 4: Run** the tests and the gate; run `bash <WS>/e2e.sh narrow.spec.ts coach-tour.spec.ts` (sandbox off)
  for the header at 390/1440. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): the Maslow mark and MASLOW | BOOKS wordmark replace the square`.

### Task 3: Overlays that move (side panel, dialogs, help popover, toasts)

**Files:**
- Modify: `ui/components/SidePanel.tsx`, `ui/components/Dialog.tsx`, `ui/components/HelpTerm.tsx`,
  `ui/components/Toast.tsx`, their CSS in `ui/theme/app.css`
- Test: `ui-test/side-panel.test.tsx`, `ui-test/toast.test.tsx`, `ui-test/shared-parts.test.tsx`, `ui-test/motion.test.tsx`

**Interfaces:**
- Consumes: `usePresence`, `usePrefersReducedMotion` (Task 1).
- Produces: `data-state="open" | "closing"` on `.mb-panel`, `.mb-dialog`, `.mb-toast`, `.mb-help-term__popover`.

- [ ] **Step 1: Write failing tests** (motion-allowing `matchMedia` stub + fake timers):
  - `test("a side panel slides out before it unmounts, and focus returns when it starts closing")` — after `open`
    becomes false: still in the DOM with `data-state="closing"`, focus already back on the opener; gone after 370ms.
  - `test("under reduced motion the side panel unmounts at once")`.
  - `test("a toast slides out on dismiss and is removed after its exit")`; reduced-motion variant removes at once.
  - CSS-text test: `.mb-panel` enters with `translateX(100%)` → `none` over `var(--coach-dur-sheet)`; `.mb-dialog` and
    the help popover scale from `.96` with opacity over `var(--coach-dur-dialog)` / `var(--coach-dur-fast)`; toasts
    slide from below.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** `SidePanel` and `Toast` render through `usePresence`; focus returns when closing starts;
  callers that mount a panel conditionally get entry animation only (spec §10a.8). Existing tests stay green
  unchanged (jsdom has no `matchMedia`, so removal is immediate there).
- [ ] **Step 4: Run** the tests and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): side panels, dialogs, help and toasts move in and out`.

### Task 4: Tabs, pills and switches that glide

**Files:**
- Create: `ui/components/useSlidingMarker.ts`
- Modify: `ui/components/shell/CoachHeader.tsx` (header tabs underline, bottom-bar marker), `ui/components/shell/AreaNav.tsx`,
  `ui/components/shell/PeriodPicker.tsx`, CSS in `ui/theme/app.css`
- Test: `ui-test/sliding-marker.test.tsx` (new), `ui-test/shell.test.tsx`

**Interfaces:**
- Produces: `export function useSlidingMarker(container: RefObject<HTMLElement | null>, activeSelector: string,
  deps: unknown[]): { left: number; width: number } | null` — measures the active child's `offsetLeft`/`offsetWidth`
  (re-measures on resize); a marker element `<span class="mb-marker" aria-hidden="true">` positioned with
  `transform: translateX(left)` and `width`, transitioning over `var(--coach-dur-sheet)`. Task 6 uses it for the Home
  range switch.

- [ ] **Step 1: Write failing tests:** with `offsetLeft`/`offsetWidth` stubbed via `Object.defineProperty`,
  `test("the marker sits under the current tab and moves when the tab changes")` (style reflects the new
  left/width after navigation); `test("aria-current stays on the tab, the marker is hidden from screen readers")`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the hook and replace the static current-tab underline / pill background / bottom-bar mark
  with the sliding marker; the current item keeps its non-colour cue (weight, `aria-current`).
- [ ] **Step 4: Run** the tests and the gate; `e2e.sh narrow.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): tabs, pills and the period picker glide to the current item`.

### Task 5: Numbers count up, pages settle in, ticks feel done

**Files:**
- Create: `ui/components/CountUp.tsx`, `ui/components/shell/PageSettle.tsx`
- Modify: `ui/components/shell/AppShell.tsx` (wrap the routed content), `ui/components/coach/Checklist.tsx`,
  `ui/components/coach/FigureTile.tsx` (accept a node value), `ui/screens/money/MoneyOverview.tsx` (Cash today and the
  period figures use `CountUp`), CSS
- Test: `ui-test/count-up.test.tsx` (new), `ui-test/coach-parts.test.tsx`, `ui-test/shell.test.tsx`, `ui-test/money-overview.test.tsx`

**Interfaces:**
- Produces:
  - `export function CountUp(props: { cents: bigint; format: (c: bigint) => string; runKey: string }): JSX.Element` —
    counts from 0 to the value over `--coach-dur-count` (ease-out cubic) the first time it renders for a given
    `runKey` (use the route pathname), never again on refetch; the counting digits are `aria-hidden` and a visually
    hidden span holds the final formatted value; under reduced motion it renders the final value only.
  - `PageSettle({ children })` — adds `mb-settle` to the routed content's top-level sections once per pathname: fade
    up 8px, 70ms apart, max 6 steps.
  - `CoachChecklistItem.id?: string`; `Checklist` animates a tick only when that item's state changes to `done`.

- [ ] **Step 1: Write failing tests:**
  - `test("CountUp shows the final value to screen readers at once and never recounts on refetch")`.
  - `test("under reduced motion CountUp shows only the final value")`.
  - `test("a page's sections settle in once per visit, not on refetch")` (class present after navigation; not re-added
    when a query refetches).
  - `test("a checklist tick animates only when it changes to done")` (`data-just-done` on the changed item only; none
    on first render).
  - `money-overview.test.tsx`: Cash today's accessible text is the exact formatted total immediately.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): figures count up, pages settle in, ticks fill when done`.

### Task 6: Home › Cash on hand card

**Files:**
- Create: `ui/screens/home/cashSeries.ts` (pure), `ui/screens/home/CashCard.tsx`, `ui/components/AreaChart.tsx`
- Modify: `ui/screens/home/HomeScreen.tsx` (order per spec §10a.1), `ui/screens/home/charts.tsx` (a cash variant of
  `seriesSummary`), `ui/theme/home.css`
- Test: `ui-test/cash-series.test.ts` (new), `ui-test/home.test.tsx`

**Interfaces:**
- Consumes: `useDashboard(range)` (`cash.endingCents`, `cash.weekly[].weekStart/netCents`, `cash.coverageMonths`);
  `useCompany()` for `booksStartDate`; `useSlidingMarker` (Task 4); `CountUp` (Task 5).
- Produces:
  ```ts
  export type ChartRange = "30D" | "90D" | "1Y";
  export function rangeFor(range: ChartRange, today: IsoDate, booksStart: IsoDate | null): DateRange | null; // clipped; null if the books start after today
  export function cashPoints(d: Dashboard, today: IsoDate): { date: IsoDate; cents: bigint }[];
  // balance at each week end = endingCents − sum(netCents of later weeks); last point is today
  export function runwayText(d: Dashboard | undefined, clippedFrom: IsoDate | null): string | null;
  // "7.4 months of cash at the last 3 months' pace" | "…since Sep 3" when clipped | "Cash is growing" | null
  export function changeChip(nowCents: bigint | null, lastMonthEndCents: bigint | null, lastMonthEnd: IsoDate): string | null;
  // "▲ $3,420 since Oct 31" | "▼ $1,200 since Oct 31" | null when either is missing
  export function AreaChart(props: { title: string; points: { date: IsoDate; cents: bigint }[]; summary: string; stale?: boolean }): JSX.Element;
  ```

- [ ] **Step 1: Write failing pure tests** in `cash-series.test.ts`:
  - `test("cash points walk back from today's balance through the weekly movements")` — endingCents 1000000, weekly
    nets [+10000, −20000, +5000] → balances [1005000, 995000, 1000000] ending today (exact fixture in the test).
  - `test("the range is clipped to the books' start, and null when the books start after today")`.
  - `test("runway names its basis, says Cash is growing when coverage is null, and says since when clipped")`.
  - `test("the change chip says up or down in words and is omitted when a value is missing")`.
- [ ] **Step 2: Run** `npm test -w @maslow/books-ui -- test/cash-series.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, `AreaChart` (SVG; teal line, `--coach-teal` gradient fill to transparent,
  line draws in via `stroke-dashoffset` unless reduced motion; first/last date labels; `role="img"` with the summary
  as its name) and `CashCard` (figure with `CountUp`, chip, range radio group 30D/90D/1Y default 90D in component
  state, runway from a fixed 90D read clipped to the books' start, chip from a fixed read ending last month end, chart
  from the selected range's read; while the selected read is placeholder data: chart `stale` (dimmed) plus a
  "Loading…" status; fewer than 2 points: the line "The chart starts once there are two weeks of data.").
- [ ] **Step 4: Add Home tests** in `home.test.tsx`:
  - `test("Home shows Cash on hand with a 90-day chart, its text alternative and the runway")`.
  - `test("switching the range keeps the old chart dimmed with Loading… until the new read lands")`.
  - `test("a business whose books start this month shows no chart and no $0")` (Review Focus 1).
  - `test("a drop in cash reads ▼ in words")` (Review Focus 4).
  - `test("Home order: letter, Getting started, Cash on hand, tiles, Questions, Coming up")`.
  - `test("on a phone the range switch sits under the figure")` (class or order check with `stubPhone()`).
- [ ] **Step 5: Run** the UI suite and the gate. Expected: PASS.
- [ ] **Step 6: Commit** `feat(ui): Home shows cash on hand with a chart you can switch`.

### Task 7: Home › "[Month] so far" tiles with six months of bars

**Files:**
- Create: `ui/screens/home/monthBars.ts` (pure), `ui/components/MiniBars.tsx`
- Modify: `ui/screens/home/HomeScreen.tsx` (`MonthSoFar`), `ui/components/coach/FigureTile.tsx` (optional chart and
  change line slots), `ui/theme/home.css`
- Test: `ui-test/month-bars.test.ts` (new), `ui-test/home.test.tsx`

**Interfaces:**
- Consumes: `useDashboard` (with `compare: "sameDays"` for the tiles' month-to-date read; spec §10a.2), `CountUp`.
- Produces:
  ```ts
  export function lastSixMonths(today: IsoDate, booksStart: IsoDate | null): { month: string; range: DateRange | null }[]; // range null = before the books start (a gap)
  export interface MonthBar { month: string; cents: bigint | null } // null = gap
  export function keptBars(revenue: MonthBar[], expenses: MonthBar[]): MonthBar[];
  export function changeLine(pct: number | null, lastMonth: string): string | null; // "+12% vs the same days in Oct"; never "−100%"
  export function MiniBars(props: { label: string; bars: MonthBar[]; tone: "teal" | "slate" | "kept" }): JSX.Element; // negatives below a baseline; $0 a hairline; gaps empty
  ```

- [ ] **Step 1: Write failing pure tests:**
  - `test("six months end with this month and mark months before the books start as gaps")`.
  - `test("Kept is revenue minus expenses per month and can be negative")`.
  - `test("the change line names the same days and never says −100%")`.
  - `test("MiniBars' text alternative names each month, says lost for negatives and from [start] for the first month")`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Tiles: Money in / Money out / Kept (mint) with `CountUp` values, change lines (Kept: dollars
  vs the same days, from one extra prior same-days read; omitted if it fails), and `MiniBars` (current month solid,
  others lighter; bars grow from the baseline unless reduced motion). One column on a phone.
- [ ] **Step 4: Add Home tests:** `test("tiles show this month so far with a same-days change line and six bars")`,
  `test("a month before the books start is a gap, not a zero bar")`, `test("a losing month shows below the baseline
  and says lost in words")`. Run the UI suite and the gate. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): this month's tiles carry six months of bars`.

### Task 8: e2e under motion, verification, screenshots and outcome

**Files:**
- Modify: `local/playwright.config.ts` (`use.reducedMotion: "reduce"`), `local/e2e/*` only where markup changed
- Create: `local/e2e/motion.spec.ts`
- Modify: `docs/superpowers/plans/2026-11-28-coach-phase-2-outcome.md` (a "Phase 2b" section),
  `docs/superpowers/plans/coach-phase-2-shots/` (replace Home, Questions, Money at 1440 and 390)

- [ ] **Step 1: Write** `motion.spec.ts` with `test.use({ reducedMotion: "no-preference" })`:
  `test("the side panel slides in and out, and the toast slides up and away")` (assert `data-state` transitions and
  that the element is gone after the exit); `test("the Home cash figure counts up and lands on the exact value")`.
- [ ] **Step 2: Run** the full suite: `npm run lint && npm run typecheck && npm test` and `bash <WS>/e2e.sh` (sandbox
  off). Expected: all pass, the 70-run tour included; `git diff --stat e865c97..HEAD -- packages/books-core
  apps/books-local/server apps/books-local/contract` empty.
- [ ] **Step 3: Take screenshots** of Home, Questions and Money at 1440 and 390 on the demo business copy; replace the
  Phase 2 ones.
- [ ] **Step 4: Add the Phase 2b section** to the outcome doc: what shipped against the polish spec §11, the
  verification lines, rulings, and the walkthrough items (logo, Home charts, motion with and without reduced motion).
- [ ] **Step 5: Commit** `docs(coach): phase 2b polish outcome`. Stop and ask the owner to walk through it.
