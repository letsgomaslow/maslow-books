# Maslow Books: Coach polish (Phase 2b): logo, charts on Home, depth and motion

Date: 2026-11-29 · Status: APPROVED by the owner on 2026-11-29 ("Approve the design"), including the calls in §10a.

Builds on: the Coach Phase 1 spec (`2026-11-28-coach-phase-1-design.md`, binding where this doc doesn't say
otherwise) and the built Phase 2 on branch `feature/coach-phase-2` (outcome doc
`docs/superpowers/plans/2026-11-28-coach-phase-2-outcome.md`). Mockups the owner picked from:
`.superpowers/brainstorm/73755-1795979316/content/coach-polish-v2.html` in the worktree (throwaway; a reference,
not code to copy).

## 1. Intent

Coach is the AI CFO mode of Maslow Books: the screens for owners who know nothing about bookkeeping, so they can run
their business. Phase 2 got the structure, words and navigation right, but on the owner's walkthrough (Nov 29) it
"still looks too minimalistic". The owner wants it to feel like a top-tier SaaS product: lively when you use it,
with the real Maslow brand and the charts the Aurora prototype had on Home.

This is a look-and-feel upgrade **on top of** Phase 2. Nothing built so far is thrown away: every screen, word,
rule, test and accessibility guarantee from Phase 2 stays.

## 2. Owner decisions (Nov 29, 2026)

| # | Question | Decision |
|---|---|---|
| 1 | Logo | **B:** the real Maslow mark in black and white (navy on light, white on navy) with the brand-guide wordmark "MASLOW │ BOOKS". Pink is allowed inside the logo only; the colour mark isn't used. |
| 2 | Home | **A, "calm, with charts":** white cards with soft depth; a Cash on hand card with a chart (30D / 90D / 1Y); Money in / Money out / Kept tiles with six months of bars. Not the navy-glow variant. |
| 3 | Motion | **All nine** micro-animations from the mockup (§6). Inspired by shadcn's feel; not shadcn itself. |
| 4 | Chart data | **Approach 1:** only data the app already provides; no API, core or contract change. |
| 5 | Pink | Still none in the app outside the logo. |
| 6 | Where | Same branch, before the Phase 2 merge, so the owner walks through and merges once. |

## 3. Goals, non-goals, anti-goals

**Goals**
1. The Maslow mark and "MASLOW │ BOOKS" wordmark everywhere the square and "Maslow Books" text are today.
2. Home gains the Cash on hand chart card and charted tiles, without losing the letter, Questions card or Coming up.
3. Every Coach owner screen gets the same depth (soft card shadows, clickable cards that lift) so the app stops
   reading as flat.
4. The nine micro-animations, consistently, across the app.
5. Desktop and phone together (Phase 1 decision 6): every change works at 390px and 1440px.

**Non-goals**
- New data, API endpoints, migrations, forecasts, "Ahead", dark mode.
- shadcn, Tailwind, Radix or any new runtime dependency (including animation libraries).
- Changing any wording, rule or flow from Phase 2 (except where §5 adds new figures to Home).
- Restyling the dense "For your accountant" tables beyond the shared depth tokens.

**Anti-goals (failures even if they work)**
- **Motion that slows the owner down.** No interaction waits on an animation; nothing over 420ms; nothing
  replays when data refreshes in the background.
- **Charts that imply data the app doesn't have.** No $0 lines or bars standing in for "no data"; no straight
  line drawn through missing weeks as if it were known.
- **Colour creep.** No pink outside the logo; no new hues beyond the existing Coach tokens.
- **Breaking Phase 2.** Every existing unit and e2e test keeps passing, updated only where markup must change.
- **Motion for people who asked for none.** Everything in §6 is off under `prefers-reduced-motion: reduce`.

## 4. The logo

- **Mark:** the Maslow symbol from `design-lab/prototype/assets/maslow-mark-white.svg` (viewBox `0 0 374 249`).
  Ship it as one React component (e.g. `components/MaslowMark.tsx`) whose paths use `fill="currentColor"`, so the
  same mark is navy (`--coach-navy`) on light and white on navy. `aria-hidden` when next to the wordmark.
- **Wordmark:** "MASLOW" in Manrope 600, uppercase, letter-spacing 2px; a thin vertical rule; "BOOKS" in IBM Plex
  Mono Medium (already vendored), smaller, letter-spacing 3px, in `--coach-muted` (on navy: `#B8C4D9`). Matches the
  Maslow logo spec's "MASLOW │ AI" lockup (`maslow-branding/visual-identity/logo-spec.md`, Direction A wordmark).
- **The link** keeps its accessible name "Maslow Books" (screen readers shouldn't spell M-A-S-L-O-W).
- **Where:** the wide header (mark + wordmark); the phone header (mark only, as today's square); Welcome,
  onboarding and the 404 page (mark + wordmark, larger); the browser favicon (mark, navy, as an SVG favicon).
- Clear space and minimum size per the logo spec (full lockup ≥ 120px wide; mark alone ≥ 20px tall).

## 5. Home, "calm, with charts"

Order (Phase 2's §6.1 order with two changes, marked **new**):
1. Date line. 2. The letter (unchanged). 3. Freshness line (unchanged).
4. **New: Cash on hand card.**
5. **"[Month] so far" tiles, now charted** (replaces Phase 2's three plain figure tiles).
6. Questions card (unchanged, gains hover lift). 7. Getting started (unchanged position). 8. Coming up (unchanged).

### 5.1 Cash on hand card
- **Figure:** cash on hand today = `useDashboard({ from, to: today }).cash.endingCents` (the same cash ledgers
  Money › Overview's dashboard figures use). Counts up on first view (§6).
- **Change chip:** "▲ $X since [last month end]" / "▼ …": today's ending cash minus the ending cash at the last
  day of last month (a second dashboard read whose `to` is that day, or the series point for that day if the 90D
  read covers it — builder's call). Word and arrow, never colour alone. Omitted when either value is missing.
- **Range switch:** 30D / 90D / 1Y, a segmented control (radio group semantics, keyboard arrows), default 90D,
  remembered per session only (no new stored setting). The knob glides (§6).
- **The chart:** an area chart (teal line, teal-to-transparent gradient fill) of **weekly** cash on hand over the
  chosen range, built from one dashboard read for that range: the balance at the end of each week is
  `endingCents − (sum of netCents of all later weeks in the read)`. Points are week ends; the last point is today.
  - The 30D view therefore has about 5 points, 90D about 13, 1Y about 52. Draw a smoothed line through real points
    only; label the axis sparsely (first and last date).
  - Fewer than 2 points (new books, or the range starts before the books do): no chart; a plain line says "The chart
    starts once there are two weeks of data." Clip the range to the books' start date.
  - Text alternative: reuse/extend `seriesSummary` (charts.tsx) — "Cash on hand, 13 weeks, from $A to $B; today $C".
  - Tooltip on hover/focus of a point is optional (builder's call); if built, it must be keyboard reachable.
- **Runway line:** "N months of cash at this pace" from the 90-day read's `cash.coverageMonths`, with "Cash is
  growing" when it is null (same rule as Money › Overview's months of cash left). The line names its basis:
  "…at the last 3 months' pace".
- **Phone:** the switch moves under the figure; the chart is full width, 96px tall.

### 5.2 "[Month] so far" tiles
- Three tiles: **Money in** (term Revenue), **Money out** (Expenses), **Kept** (Net income, mint tile). Values are
  the month-to-date figures Phase 2 already shows (`useDashboard(monthToDate(today))`).
- **Change line:** "+12% vs the same days in [last month]" from that read's `revenue.changePct` /
  `expenses.changePct` (the dashboard already compares the same days). Kept: the change in dollars vs the same
  days last month, computed from the two reads' totals if both exist; otherwise omitted. Never "−100%" (reuse the
  Money › Overview rule).
- **Six bars:** the last five full months plus this month so far, from six monthly dashboard reads
  (`revenue.totalCents`, `expenses.totalCents`; Kept = revenue − expenses). The current month's bar is solid, the
  others lighter. A month before the books start has **no bar** (a gap), never a zero bar. Bars grow in (§6).
  Each tile's bars have a text alternative ("Money in, last 6 months: …").
- **Phone:** tiles stack to one column; bars stay.

### 5.3 Data cost
Home makes, at most: the month-to-date read (exists), one range read for the chart (30/90/365 days), the
last-month-end read (if needed), and six monthly reads. All use the existing `GET …/dashboard` endpoint through
`useDashboard`, cached by TanStack Query. No new endpoint. The builder may share reads where keys coincide.

## 6. Motion (all nine)

Shared rules: animate `transform` and `opacity` only (no layout properties), ease `cubic-bezier(.2,.8,.2,1)`,
tokens added to `theme/coach.css` (e.g. `--coach-ease`, `--coach-dur-fast: 180ms`, `--coach-dur-sheet: 320ms`).
All of §6 is disabled by one `prefers-reduced-motion: reduce` block (durations to 0, no count-up, no stagger).
No animation on background refetch; entrance animations run once per route visit.

| # | Motion | Where | Behaviour |
|---|---|---|---|
| 1 | **Side panel slides in** | `SidePanel` (and sheets) | Enters from the right (translateX 100% → 0) over 320ms, scrim fades in; **exits the same way** before unmounting. Focus handling unchanged. |
| 2 | **Buttons respond** | `Button` (primary, secondary), link-buttons | Hover: lift 1px + shadow; active: scale .97; a trailing arrow (where a button has one) nudges 3px. 180ms. |
| 3 | **Cards lift** | Every clickable card: `CtaCard`, report link cards, Questions card, fold summaries | Hover/focus-visible: translateY(-2px) + `--coach-shadow-2`; trailing arrow nudges. Non-clickable cards don't lift. |
| 4 | **Help pops up** | `HelpTerm` popover, `Dialog` | Fade + scale from .96, 180ms (dialogs 200ms), from the trigger's side. |
| 5 | **Saved, with Undo** | `Toast` | Slides up from below (above the phone tab bar) over 320ms; slides out on dismiss/timeout. |
| 6 | **Numbers count up** | Home cash figure and tiles; Money › Overview "Cash today" and the period figures | 900ms ease-out on first view of the page only. Screen readers get the final value immediately (the visible digits are `aria-hidden` during the count, the final value is in the accessible text). |
| 7 | **Page settles in** | Each route's main content | Top-level sections fade up 8px, 70ms apart, max 6 steps (≤ 420ms total). Once per route visit. |
| 8 | **Tabs glide** | Header tabs' underline, bottom-bar current marker, in-area pills, period picker, the Home range switch | The current marker slides to the new position (320ms) instead of jumping. |
| 9 | **Ticks feel done** | `Checklist` (Wrap up, Getting started) | When an item *changes* to done: the tick fills teal with a small scale, the line greys. Not on first render. |

## 7. Depth (the "less minimal" part)

- Add `--coach-shadow-1` (resting card) and `--coach-shadow-2` (raised/hover) tokens, e.g.
  `0 1px 2px rgba(25,35,50,.06), 0 4px 16px rgba(25,35,50,.06)` and
  `0 2px 4px rgba(25,35,50,.06), 0 12px 32px rgba(25,35,50,.10)`. Phase 1 §7.3 said "Elevation: none on cards";
  this decision supersedes that line for owner-screen cards (accountant dense tables stay flat).
- Owner-screen cards (Home, Questions, Money › Overview, Taxes and Settings cards, figure tiles) use shadow-1 and
  radius 18–20; clickable ones lift to shadow-2 (§6 #3).
- The page ground stays `--coach-page`. No gradients except the chart fills and the logo.

## 8. Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **1. Existing data only; CSS motion; no new dependency** | Weekly cash line (coarse at 30D); several cached reads on Home. Keeps Phase 2's "look only" promise; no core/API testing. | **Chosen by the owner.** |
| 2. One new read-only endpoint for Home's series | Daily cash line and one request; touches core and API, needs its own tests and contract change. | Rejected (owner). |
| 3. Adopt shadcn (Tailwind + Radix) for motion and parts | Its look out of the box, but means re-implementing every screen and adding three dependencies. | Rejected: the goal is the feel, not the library. |
| 4. CSS plus the `motion` animation library | Easier exit animations and springs; adds ~50 KB and a dependency. | Rejected: all nine motions are achievable in CSS plus small hooks. |

## 9. Constraints (unchanged from Phase 2, plus)

- Never `.data/` or `.env`; verify on copies; never port 5180; no real Mercury or AI; merging needs the owner's OK.
- No data/API/contract change (`packages/books-core`, `apps/books-local/server`, `apps/books-local/contract`
  untouched). `theme/maslow/` untouched.
- Accessibility floor: focus visible; status never by colour alone; `aria-current` on tabs and pills; 44px targets
  on narrow; no sideways page scroll at 390; charts have text alternatives; reduced motion honoured.
- e2e: Playwright runs with `reducedMotion: "reduce"` so existing specs don't wait on animations; add one spec that
  runs with motion on and checks that the side panel and toast animate and settle.
- The 70-run Coach tour keeps passing at 390 and 1440.

## 10. Left to the builder

- Chart implementation (hand-rolled SVG like `charts.tsx`, smoothing method, axis labels), and whether the Cash on
  hand card and the bars share a component with Money › Overview's charts.
- How exit animations are implemented (e.g. a small `usePresence`-style hook or `animationend`).
- The exact shadow values within §7's intent, card radius 18 vs 20.
- Whether the change chip reuses the 90D read or makes its own.
- Task breakdown and order.

## 10a. Calls made after the builder check (the writer's calls, for the owner to check)

These settle questions a builder raised against the code; none changes what the owner picked.

1. **Home order.** Getting started stays where Phase 2 put it (right after the letter). Final order: date, letter,
   freshness, Getting started, **Cash on hand**, **tiles**, Questions card, Coming up. (§5's numbered list is
   superseded by this line.)
2. **Same-days comparison.** The tiles use their own month-to-date read with `compare: "sameDays"` (the dashboard
   only compares same days when asked: `api/types.ts:857`, core `dashboard/metrics.ts:115`). The letter keeps its
   existing read, unchanged. Kept's change line needs the prior same-days totals, so the tiles make one more read
   over that prior range; if it fails, Kept's change line is omitted.
3. **Fixed reads for the runway and the chip.** The runway always comes from a 90-day read clipped to the books'
   start date (so a young book doesn't over-report), labelled "at the last 3 months' pace" (or "since [start]" when
   clipped). The change chip uses a fixed read ending last month end. Only the chart follows the 30D/90D/1Y switch.
   Home's read budget is therefore: month-to-date (letter), month-to-date same-days (tiles), prior same-days,
   90D, last-month-end, the chart's range (shared with 90D when 90D is selected), and six monthly reads.
4. **Switching range.** `useDashboard` keeps the previous data while the next range loads (`hooks.ts:205`). The
   card keeps the old chart dimmed with a "Loading…" status until the new data lands, then the new line draws in.
   Count-up and bar growth run once per route visit, on the first loaded data; they never replay on refetch or on a
   period change (Money › Overview included).
5. **Bars.** Negative Kept months draw below a baseline (the text alternative says "lost $X"). A month after the
   books start with no activity is a real $0 (a hairline at the baseline), not a gap. A month before the books
   start is a gap. The month the books start in is drawn, and the text alternative says "from [start date]".
6. **The brand stays a non-link** (as today, `CoachHeader.tsx:55`). Its accessible name is "Maslow Books" (visually
   hidden text where only the mark shows). Welcome and onboarding show the full lockup larger. The 404 page keeps the
   shell header only (no extra lockup). The favicon in `apps/books-local/index.html` becomes the navy mark SVG.
7. **Motion tokens.** New names: `--coach-curve` (the cubic-bezier), `--coach-dur-fast` (180ms), `--coach-dur-sheet`
   (320ms). The existing `--coach-ease` / `--coach-ease-sheet` shorthands (`coach.css:71-72`) are redefined from the
   new tokens so existing transitions keep working; the reduced-motion block zeroes the durations.
8. **Exit animations.** `SidePanel` and `Toast` get a small presence hook that keeps the element mounted for the
   exit and removes it on `animationend` or after a timeout (duration + 50ms) as a fallback. Under reduced motion
   (and in jsdom, where the test setup stubs `matchMedia` to reduce) removal is immediate, so existing tests keep
   their behaviour. Callers that mount a panel conditionally get no exit animation (entry only); that's acceptable.
   Focus returns when the exit starts.
9. **Ticks.** `Checklist` remembers each item's previous state (keyed by an optional `id`, falling back to index)
   and animates only a change to done.
10. **Small corrections.** `charts.tsx` lives in `screens/home/`; `seriesSummary` gets a cash variant ("…; today
    $C") rather than being reused as is. `playwright.config.ts` gains `reducedMotion: "reduce"` in `use`, and the
    motion-on spec overrides it per test.

## 11. Done when

- The logo, Home charts, depth and the nine motions are on every relevant screen at 1440 and 390.
- lint, typecheck, all unit suites and the full e2e pass (plus the motion-on spec); no core/API diff.
- Screenshots of Home, Questions and Money at 1440 and 390 replace the Phase 2 ones; a short screen recording or
  GIF of the motions is optional.
- The Phase 2 outcome doc gains a "Phase 2b" section, and the owner walks through it on a copy before merging.
