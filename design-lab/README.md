# Books, reimagined

## Coach v2: the AI CFO without a chatbot (Nov 23, 2026)

The owner chose **Option B, Coach**. Subagents then researched and ideated an AI CFO for it, and an adversarial review stress-tested the result. All of that is in `research/ai-cfo/`:
- `01-market-landscape.md`: what a CFO does for a solo owner, ~30 products, complaints and gaps;
- `02-ai-ux-patterns.md`: non-chatbot AI patterns and their anti-patterns;
- `03-ideation.md`: personas, the year mapped, 46 ideas and the top 10;
- `04-concept-set.md`: v1 of the concept set;
- `05-critique.md`: the review;
- **`06-concept-set-v2.md`: the current set.**

**The idea:** "the CFO habits, without the CFO". There's no chat window and no AI character. Instead, a letter with one thing, all clear, or "can't tell yet"; a check-in after each import; tax money from your accountant's numbers or a guide you pick; an **Ahead** page (next 6 weeks, room above your cushion, a record of past heads-ups); and **Check a purchase**. The five screens are on the canvas's "Coach v2: CFO habits" page. Each one switches between Fernhill (an S-corp with daily sync) and Diaz Electric (a sole proprietor who uploads monthly).

## Two more directions for our ICP (high level, Nov 23, 2026)

**Open the canvas:** https://claude.ai/artifact/W3DNurGCuuH4cDx5bmU3Dp (private until you share it). Source: `directions/project/` (one `.dc.html` per screen, plus `canvas.json`).

Aurora Glass (Option A, below) suits a younger, design-literate crowd. Our ICP is small-business owners who mostly don't know what bookkeeping is, so both new options are calmer: light, Maslow navy and teal, and no gradient except the Maslow mark.

| | A. Aurora Glass (built) | B. Coach | C. Money map |
|---|---|---|---|
| Core idea | A daily brief plus an inbox you clear | A short weekly conversation: plain questions, not categories | Where your money is: taxes to set aside, bills coming, safe to spend |
| The user does | Triage cards with keys and swipes | Answers 2–3 questions a week | Glances, then taps a month that needs them |
| Accounting terms | Hidden behind plain labels | Shown small under the everyday answer, so people learn them | Mostly absent; "Kept" stands in for profit |
| Navigation | 14-item rail grouped by job | 4 links: Home, Questions, Money, Taxes | 4 tabs, and the year as 12 month tiles |
| Look | Dark-first, glass, living gradient | White, navy, one teal accent | Cool grey, white surfaces, flat Maslow data colours |
| Best for | Power users, Gen Z founders | First-time owners who are anxious about money admin | Owners who check cash daily and think in "can I afford it?" |

Screens per option: home, the review flow (B: weekly check-in; C: a month with 3 things to check, then "Mark October done"), taxes, and phone home. The review flows work; the rest is static.

## Full working prototype (v1, Nov 23, 2026)

**Open it:** https://claude.ai/artifact/VPryWWiE8NctDcfJHNR2us (private until you share it), or locally at `/prototype/` via the `ux-lab` server in `.claude/launch.json`.

Maslow colours, Manrope and the Maslow gradient mark, applied to the Aurora Glass direction below. Everything runs in the browser on fictional data (Fernhill Labs, an S corporation; its read-only Mercury mirror; and the Riverbend Studio demo). Changes persist in the browser; **Reset prototype data** is in the user menu.

### What's in it, and where it comes from
| Area | Screens | Source |
|---|---|---|
| First run | Welcome, 4-step onboarding (business, details, accounts, data), Create a business, demo business + demo mode | Plan 3 Tasks 2, 26, 27 |
| Daily work | Today brief, **Inbox** (transactions + 10 cleanup-task kinds as one card deck), Transactions grid + entry panel (split, Why, comments, history), plain-English filter | Plan 2 + concept |
| Bringing data in | Import chooser, CSV column mapping, PDF/"Read with AI", review with the **tie-out gate**, duplicates, transfers, held rows; Mercury connection, daily sync, account mapping, Mercury comparison | Plan 3 Tasks 4–16, 22–23 |
| Receipts | Upload, AI read, match/attach, inbox | Plan 3 Task 24 |
| Books | P&L, Balance sheet, Cash flow (direct + GAAP indirect), General ledger, Trial balance, Prior-period corrections, By tag; drill-down on every amount; Journal entries (corrections, recurring, reversing); Chart of accounts; Rules (+ suggested rules) | Plan 2 + base spec §5.4 |
| Accounts & AR | Accounts + import history with Undo, **Reconciliation with a diff finder**, Invoices (A/R aging, record payment, partial, void), customers | Base spec items no plan scheduled |
| Close | Live 8-check close list, hold-to-close + celebration, reopen with "Taxes filed through" floor, history | Plan 2 + concept |
| Taxes | Tax summary (1120-S lines, 50% meals, readiness meter, **AI tax review preview**), Tax mapping, 1099 contractors, Year end + CPA package, Estimated tax dates | Plan 4 + tax Level 2 idea |
| AI | AI providers (subscription CLIs + API keys, per-task choice, usage), **Automation** (autonomy level, confidence threshold vs measured accuracy), Ask Maslow chat, ⌘K "Search or ask", anomaly insights, planned MCP server | Plan 3 Tasks 17–21 + §5.3 |
| Settings | Business details (+ Fill from Mercury), Books & closing, Team & accountant access, Tags, Notifications, Appearance, Data & audit log | Plan 2 + parity ideas |

### What's simulated
AI answers and suggestions are computed locally from the data (rules → vendor memory → keyword hints), so the UX is real but no model is called. Mercury sync, token checks, invites and file "reading" are simulated. Exports (CSV, JSON, .ics, CPA package files) download for real when you run the prototype locally; the shared page can't save files, so there each export opens with its contents and a Copy button.

### How it was verified
- `prototype/tools/tour.mjs`: every route × Fernhill / demo / mirror × 1440px / 390px, in night and day: **432 renders, 0 errors, 0 overflow**.
- `prototype/tools/e2e.mjs`: an 11-step story (⌘K answer, inbox accept + undo, entry panel, real import with duplicates/held rows, close October with the hold, tax pages, demo, mirror read-only, new business through onboarding, reload): **11/11 pass, 0 console errors**.
- Each screen builder also drove its own flows (see `STATUS.md`).

### Build notes
`prototype/CONTRACT.md` is the build contract (core APIs, data model, product rules). `publish/build-prototype.mjs` inlines everything into one page for publishing.

---

# "Aurora Glass" UX concept (first pass)

A separate concept of what Maslow Books could look and feel like. It is not wired to the real app, and it uses a fictional company (Fernhill Labs) with made-up vendors and numbers. Maslow branding was set aside on purpose so the concept could go somewhere new.

- **Shareable version (private until you share it):** https://claude.ai/artifact/N6qbatwrNzFHbuWoaAuhcz
- **Live mockup:** `design-lab/mockup/index.html`. Serve the folder (e.g. the `ux-lab` entry in `.claude/launch.json`) and open `/mockup/`.
- **Research:** [current UI audit](research/current-ui-audit.md) · [2025–26 trends and micro-interactions](research/ux-trends-2026.md)
- **Concept renders (Higgsfield):** `concepts/`
- **Screens:** `screens/`

---

## 1. The problem in one line

The ledger engine is trustworthy, but the UI is a set of spreadsheets. It has 14 nav items, a 112-row cleanup table with four identical buttons per row, and a home page that gives every number equal weight. The styling has **1 CSS transition and 0 animations**. Nothing tells you what changed, what to do next, or that you did it.

## 2. The idea

**Books should feel like a calm daily brief you can finish.** Three shifts:

| From | To |
|---|---|
| Tables you inspect | A brief that tells you what changed and why |
| Cleanup you dread | An inbox you clear in two minutes, one key per decision |
| Closing as a settings toggle | Closing as a moment: hold, lock, celebrate |

## 3. Three directions explored (first pass, Nov 22–23)

These are render directions for the first pass. Their letters are not the canvas's A/B/C (Aurora, Coach, Money map).


| | Direction | Feel | Verdict |
|---|---|---|---|
| A | **Aurora Glass** (`concepts/direction-a-aurora-glass.png`) | Dark-first, translucent materials, living gradient, Apple Liquid Glass era | First-pass pick, **since superseded.** On Nov 23 the owner found it too colourful for owners who don't know bookkeeping and chose **Coach** (option B on the canvas, not this table's B). See the top of this README. |
| B | Paper & Ink (`direction-b-paper-ink.png`) | Editorial serif, ledger-book warmth, stamped "Closed" seal | Lovely, but it's the most common "AI-generated" aesthetic right now, and it reads as nostalgic rather than modern. Its *daily-brief voice* was kept. |
| C | Instrument (`direction-c-instrument.png`) | Swiss hardware, tactile toggles, signal orange | Most playful. Its *tactile controls* idea (segmented thumbs, hold-to-confirm) was folded into A. |

## 4. Principles

1. **Tell, then show.** Every screen opens with one sentence in plain English. The table is one click away, never the first thing.
2. **One decision per gesture.** Accept, change, or later. The keyboard and swipe do the same thing.
3. **Undo over "Are you sure?"** Bookkeeping edits are reversible, so act immediately and offer an 8-second Undo.
4. **Glass for chrome, solid for numbers.** Translucency on the rail, palette and toasts. Figures sit on a near-opaque "data" material so contrast never drops.
5. **Motion explains change.** Motion answers what you did (a card leaves, a count drops, a ring fills). The one ambient effect is the aurora, and it stops under reduced motion.
6. **One celebration per month.** Closing the month is the earned moment. Nothing else gets confetti.

## 5. The four flows in the mockup

### Today (`screens/01-today-night.png`, `05-today-day.png`)
- The headline is a sentence: *"Good evening. October is almost ready to close."*
- Cash on hand rolls in like an **odometer**, each digit landing a beat after the last. The 90-day line **draws itself** and ends in a pulsing dot that means "now".
- **Needs you** replaces three equal-weight tables with a ranked list of at most three things to do.
- **Insights** explain movement: *"Hosting costs are up 18%. Cloudline added a second plan on Oct 12."*

### Inbox (`02-inbox.png`), merging Transactions and Cleanup tasks
- A card deck with the suggested category, a confidence bar, and *why* ("Matches 14 earlier Cloudline charges").
- **Cleanup tasks ride the same deck.** A card payment posted twice shows both lines side by side with **Merge (E) / Keep both (K) / Later (L)**: one decision instead of today's four buttons per row. Resolving it ticks "Card payments matched" on the Close checklist and removes the task from Today.
- **E** / → / drag right accepts. **L** / ← / drag left defers. **C** opens a picker where **1–6** picks a category.
- Each decision **flings the card**, shrinks the count, fills the progress ring, bumps the nav badge, and shows an Undo toast with a countdown ring (**Z** to undo).
- **Inbox zero** shows a slow-spinning orb and goes straight to "Close October".

### Close October (`03-october-closed.png`)
- The checklist is live: "Every transaction has a category" ticks itself when the inbox empties.
- **Hold to close** (1.4s fill, works with Space/Enter too). Letting go early cancels, which replaces the confirm modal.
- The payoff: a gradient ring draws, the check lands, light motes drift up, and the month's three totals count up.

### Reports (`04-reports.png`)
- A chart first: money in and out by month with a profit line. Hover dims the other months and a tooltip springs to the bar.
- **What moved since September** explains the variance before the table does.
- The table has collapsible groups (smooth height animation) and a "Change" column with sign *and* colour.

### Everywhere: ⌘K "Search or ask" (`06-ask-your-books.png`)
Jump anywhere, run actions, or ask a question in plain English. The answer types out with a mini chart and **always links to the transactions behind it**.

Plus a **Day/Night** switch that reveals the new theme as a circle growing from the toggle.

## 6. Motion spec (tokens at the top of `mockup/styles.css`)

| Token | Value | Used for |
|---|---|---|
| `--spring-snappy` | `linear()` spring, ~1.07 overshoot | Nav indicator, segmented thumb, popovers, card return |
| `--spring-gentle` | `linear()` spring, ~1.06 overshoot, slower settle | Odometer digits, entrances, bars growing |
| `--ease-out` | `cubic-bezier(.23,1,.32,1)` | Fades, flings, toasts |
| `--dur-instant` | 100ms | Press feedback (scale .97) |
| `--dur-quick` | 180ms | Hover, colour |
| `--dur-base` | 320ms | Panels, view transitions |
| `--dur-spring` | 560ms | Anything on a spring |
| `--dur-story` | 900ms | The one orchestrated moment per screen |
| `--stagger` | 45ms | Entrance cascade |

Screen changes use the **View Transitions API** (cross-fade with a slight blur and lift). The theme switch uses a View Transition with a circular `clip-path`.

**Reduced motion:** travel and decoration are removed. There's no aurora drift, no fling, no particles, and the sparkline appears fully drawn. State changes still happen and toasts still appear. This was verified with emulated `prefers-reduced-motion: reduce`.

## 7. Accessibility floor
- Focus rings on everything, and full keyboard paths (E/L/C/1–6/Z, ⌘K, Space-to-hold).
- Negatives use a sign *and* colour, never colour alone. All figures use tabular numerals.
- The odometer is hidden from screen readers, which get the plain value instead. Toasts are in an `aria-live` region.
- Glass never sits under figures (see Principle 4). Day theme provided.
- Responsive down to 390px (`screens/mobile-today.png`): the rail becomes a scrolling tab bar.

## 8. If we bring this into the real app

Superseded. The Aurora port order that stood here (tokens and dark mode, undo toasts, inbox, Today brief, hold-to-close, ⌘K) is no longer the plan. The owner chose **Coach**, and the upgrade now follows `docs/superpowers/specs/2026-11-28-coach-phase-1-design.md` (Phase 1: the Coach navigation map and a token and component sheet) and its plan for Phase 2 (the Coach look in production) and Phase 3 (Tax money in the Coach look).

Ideas from Aurora that may still be worth carrying into Coach are listed in that spec, not here.

## 9. Open questions for you (Aurora; closed by the Coach choice)
- Dark-first, or follow the system setting by default?
- How much celebration is right for closing a month: the current motes, or quieter?
- Should "Ask your books" ship in v1, or wait until answers can always cite their entries?
