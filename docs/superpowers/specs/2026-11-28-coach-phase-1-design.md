# Maslow Books: Coach, Phase 1 (navigation map, tokens and components)

Date: 2026-11-28 · Status: design APPROVED by the owner on 2026-11-28 ("Approve the spec"), including every call in §13.

Sources:
- the owner's choice of **Coach** (canvas option B) on Nov 23, 2026. See `design-lab/README.md` and `design-lab/STATUS.md`;
- the Coach canvases `design-lab/directions/project/Main.dc.html` and `V2-*.dc.html`, published at
  https://claude.ai/artifact/W3DNurGCuuH4cDx5bmU3Dp;
- the AI CFO concept set `design-lab/research/ai-cfo/06-concept-set-v2.md`;
- the feasibility report `docs/research/2026-11-ai-cfo-feasibility-and-pmf.md`;
- the Wave 2 design `docs/superpowers/specs/2026-11-27-wave-2-words-help-nav-design.md`;
- the owner's eight answers on Nov 28 (§3);
- **the clickable preview the owner approved on Nov 28** ("Looks right"): https://claude.ai/artifact/P1MZGXkmj4FXMTW3y6uoW2,
  source `design-lab/coach-preview/coach-preview.html`.

Code facts were checked at `main` 9b5d5ae. Paths are relative to `packages/books-ui/src` (ui) or `apps/books-local`
(local), unless they say otherwise.

## 1. Intent

Maslow Books is for owners who don't know bookkeeping and don't want to learn it. After Waves 0–2 the app is correct,
mostly runs itself, and speaks in plain words. It still *looks* like a finance admin tool, though:
- a 232px left sidebar with 9 groups;
- 2px corners, 14px text and 36px rows;
- pink as the only accent.

The owner chose Coach as the direction: calm, white, navy and teal, with plain questions instead of ledgers. It feels like "a calm letter from a good bookkeeper".

This Phase 1 does not change production. It fixes two things so that Phase 2 can restyle production without each screen
being designed from scratch, and without any feature becoming an afterthought:
1. **The navigation map.** Every production screen and surface gets a home in Coach's five areas (§5).
2. **The token and component sheet.** It is the whole Coach look, written as values and parts a builder can implement (§7, §8).

It also records the owner's decisions (§3), and defines the two phases that follow (§10):
- **Phase 2:** the Coach look in production, desktop and phone;
- **Phase 3:** Tax money in the Coach look.

## 2. Goals, non-goals, anti-goals

**Goals**
1. Every route in `local/src/routes.tsx` and every non-route surface (Sync, Needs you, dialogs, panels) has exactly one
   home in the map, or is explicitly parked.
2. One token sheet and one component sheet. Both are small enough to keep in your head, and every value is taken from
   the canvases or from the owner's brand decision.
3. A Phase 2 that changes the look and the nav without changing data or behaviour. Every existing web address keeps
   working; three new pages are added (§5.1).

**Non-goals (this phase and Phase 2)**
- New engines. The weekly-letter heads-up engine, the ranked check-in and the forecast stay out.
- New features from the canvases that production doesn't have. That includes a header search box, Ahead, Check a purchase,
  the owner-pay question, a weekly email and phone hosting.
- Changing the vendored Maslow Brand OS files in `theme/maslow/`. They are copied byte-for-byte; see `SOURCE.md`.

**Anti-goals: these would be failures even if they technically worked**
- **A junk drawer.** For example, a "More" tab, or Settings becoming the place for everything that didn't fit.
- **Coach looks that promise what the app can't do.** That means a letter that implies analysis the app didn't run, or a
  "why this came first" line the app didn't compute. Rule 3 of the concept set says every number states its data.
- **Accounting screens that lose density or precision for accountants.** "For your accountant" keeps its tables.
- **Breaking Wave 2.** That means the glossary words, `?` popovers, Help anchors and Needs you deep links. Also links and
  bookmarks that stop working.
- **Colour as the only signal.** A state always has a word or a mark too, as it does today.

## 3. Owner decisions (Nov 28, 2026)

| # | Question | Decision |
|---|---|---|
| 1 | Design first, or build straight into production? | **A map and a token sheet only**, then build into production. No full Coach prototype. |
| 2 | Ahead and Check a purchase: now or later? | **Later.** The feasibility report found a 26% median forecast error. The map reserves their place, and production shows no forecast. |
| 3 | The third tab: "Ahead" or "Money"? | **Money.** It holds facts: cash today, reports, accounts and invoices. |
| 4 | Brand | **Coach on a Maslow base** (§7). Keep Maslow navy, Manrope, the mark, and `#73C1AE` as the focus ring only. Use Coach teal `#2E7D6B`, cool greys and rounded corners. **No pink in the app.** |
| 5 | "Wrap up" or "Lock"? | **Both, with different jobs.** "Wrap up October" names the monthly job (the page title and the Coming up line). The button and the state stay "Lock October" / "Locked". Glossary, Unlock and "Fix in a later month" are unchanged. |
| 6 | Desktop first? | **Desktop and phone together.** Every Phase 2 screen ships both layouts. (The owner chose this over the desktop-first recommendation.) |
| 7 | Store the CPA's name? | **Yes, optional, name only.** It reverses Plan 4's choice. When set, the app says "Priya's estimate"; when blank, "your accountant's estimate". No email, no access, no sending. |
| 8 | A paper test before the engines? | **Yes, before the letter and check-in engines.** Run it with 5–8 owners, measuring two things: can they say what Maslow checked, and did any line read as an instruction? Phases 2 and 3 don't wait for it. |

## 4. Approaches considered (decision 1)

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. A map and a token/component sheet, then build** | Fast. The canvases already show the feel, and production already has the screens. Each screen's layout is decided while it is built, within the sheet. | **Chosen.** A one-file clickable preview was added on Nov 28 so the owner could see the direction before the spec. |
| B. A full Coach prototype of every screen first, like Aurora's 38 routes | The owner sees everything before code. It costs about a wave of work, and Aurora showed that a prototype drifts from production quickly. | Rejected. |
| C. Restyle screen by screen with no sheet | Fastest start. Screens drift apart, and the screens the canvases never drew (Reports, Invoices, ledgers) are the likely afterthoughts. | Rejected. |

## 5. The Coach navigation map

**Areas.** Home · Questions · Money · Taxes · Settings. Help is the `?` in the header. The business switcher and
Sync also sit in the header.

| Area | The owner's question | Holds |
|---|---|---|
| Home | "How are things, and what's next?" | The letter, this month's figures, a Questions card, Coming up |
| Questions | "What do you need from me?" | Everything that waits on the owner, plus wrapping up a month |
| Money | "Where does my money stand?" | Cash today, transactions, reports, accounts, invoices, and a folded "For your accountant" |
| Taxes | "Am I ready for taxes?" | Tax money, the year-end package, 1099s, the tax summary, tax categories |
| Settings | "How is this set up?" | Business, connections, your accountant, categories, rules, tags, your data |

### 5.1 Every route

**Existing web addresses keep working in Phase 2.** The map changes which tab is current and what the in-area
navigation shows. `activeNavItem` in `ui/components/shell/nav.ts` already matches by path, so most of the work is the
data in `BOOKS_NAV` and its renderer.

**Three new pages**, each a landing page for an area or group that today has no route of its own:
- **`/questions`**: the Questions tab (§6.5);
- **`/money`**: Money › Overview (§6.4);
- **`/for-your-accountant`**: the folded group's landing page. `nav.ts` already uses this path as the group's match key.
  It shows the four ledgers as folds, each with a link to its existing page.

Old Home links carrying `?from=&to=` keep working; Coach Home ignores the parameters.

| Route (today) | Today's nav place (Wave 2) | Coach area › in-area label | Phase 2 treatment |
|---|---|---|---|
| `/` | Home | **Home** | New Coach layout (§6.1) from existing data |
| `/transactions` | Transactions › All transactions | **Money › Transactions** | Restyle; period picker moves into the page |
| `/transactions/mercury-comparison` | Transactions › Mercury comparison (conditional) | **Money › Mercury comparison** (owner only, same `when` rule) | Restyle lightly; it is removed on Jan 1 per the 2026-11-26 decisions, so don't invest |
| `/import` | Transactions › Add transactions | **Money › Transactions**, "Add transactions" button | Restyle |
| `/import/:batchId` | (flow) | **Questions** while the import has rows to review; otherwise Money | Restyle; its review rows use the question/batch components |
| `/receipts` | Transactions › Receipts (badge) | **Questions › Receipts to match** | Restyle; the badge counts toward Questions |
| `/receipts/upload` | (flow) | **Questions** | Restyle |
| `/cleanup-tasks` | Month end › To fix (badge) | **Questions › To fix** | Restyle; the badge counts toward Questions |
| `/cleanup-tasks/card-payments` | (flow) | **Questions › To fix** | Restyle |
| `/reconciliation` | Month end › Check against the bank | **Questions › Wrap up a month**, step 1 "Check against the bank" | Restyle; reached from the wrap-up checklist and from Money › Accounts |
| `/month-end/lock` | Month end › Lock a month | **Questions › Wrap up a month** | Page title "Wrap up October"; checklist plus a "Lock October" button (§9) |
| `/reports/profit-and-loss` | Reports › Profit & loss | **Money › Reports** ("What you earned and spent") | Restyle; plain name first, accounting name under it |
| `/reports/balance-sheet` | Reports › Balance sheet | **Money › Reports** ("What you own and owe") | Same |
| `/reports/cash-flow` | Reports › Cash flow | **Money › Reports** ("Where cash came from and went") | Same |
| `/reports` | redirect | redirect to P&L (unchanged) | — |
| `/accounts` | Setup › Bank & card accounts | **Money › Accounts** | Restyle; each account shows "Matches the bank through …" |
| `/invoices` | Invoices (conditional) | **Money › Invoices** (same `when` rule) | Restyle |
| `/journal-entries` | For your accountant › Journal entries | **Money › For your accountant** (folded) | Dense table kept (§8.10) |
| `/reports/general-ledger` | For your accountant › General ledger | **Money › For your accountant** | Dense table kept |
| `/reports/trial-balance` | For your accountant › Trial balance | **Money › For your accountant** | Dense table kept |
| `/reports/prior-period-corrections` | For your accountant › Fixes in a later month | **Money › For your accountant** | Dense table kept |
| `/taxes/tax-money` | Taxes & CPA › Tax money | **Taxes › Tax money** (Taxes' first page) | Phase 2: restyle only. Phase 3: the Coach Tax money screen (§10.2) |
| `/taxes/year-end` | Taxes & CPA › Send to my CPA | **Taxes › Send to your accountant** | Restyle; uses the accountant's name (§9) |
| `/taxes/contractors` | Taxes & CPA › 1099 contractors | **Taxes › 1099 contractors** | Restyle |
| `/taxes/summary` | Taxes & CPA › Tax summary | **Taxes › Tax summary** | Restyle |
| `/taxes/mapping` | For your accountant › Tax categories | **Taxes › Tax categories** | Restyle (moves from the accountant group) |
| `/taxes` | redirect to year-end | **redirect to `/taxes/tax-money`** | The one routing change: Taxes opens on Tax money, the page the owner looks at most |
| `/chart-of-accounts` | Setup › Categories | **Settings › Categories** | Restyle |
| `/rules` | Setup › Rules | **Settings › Rules** | Restyle |
| `/settings` | Setup › Settings | **Settings** | Restyle. Every existing section stays, including Taxes ("Return filed for" and its dialog). "Your accountant" is added in Phase 3 (§9) |
| `/help` | Help | **`?` in the header** opens `/help` | Restyle; glossary content unchanged |
| `/welcome`, `/onboarding`, `/onboarding/:step` | outside the shell | outside the tabs | Restyle with the same tokens |
| `*` (not found) | outside nav | outside the tabs | Restyle |

### 5.2 Surfaces that aren't routes

| Surface | Coach home |
|---|---|
| Sync button (`SyncButton.tsx`) | Header, every screen. "Sync" with "Synced 7:42 am" beside it on desktop; icon only on phone |
| Needs you list (`home/NeedsYouList.tsx`) | **Questions** (`/questions`) is its full home; it moves off Home. Home shows only the letter and the Questions card that summarise it |
| Estimated tax card (`home/EstimatedTaxCard.tsx`) | Home › Coming up, as the "Jan 15 · Estimated tax …" line linking to Taxes |
| Home charts (`home/charts.tsx`) | **Money › Overview.** Home keeps the three figures only, which keeps Home calm |
| Period picker (`shell/PeriodPicker.tsx`) | Inside the Money pages that use it (`usesPeriod`), not in the global header |
| Business switcher, create business | Header, on desktop and phone |
| Demo banner, unreachable banner | Above the header, unchanged in function |
| Entry side panel, dialogs (`SidePanel`, `Dialog`, lock/unlock, rename, taxes filed, package) | Wherever they open today, restyled (§8.13) |
| Glossary `?` popovers (`HelpTerm.tsx`) | Unchanged in function, restyled |
| Wave 2 narrow menu (`MenuPanel.tsx`) | **Retired**, replaced by the bottom tab bar at narrow widths (§6.3). The in-area pills replace its sub-items |

### 5.3 Reserved, not built

The Money area reserves a place, shown as a dashed "Coming later" block on Money › Overview, for:
- **Next 6 weeks** (the "Ahead" content: the 6-week view, room above your cushion, the heads-up record);
- **Check a purchase.**

Both wait for a trusted forecast (decision 2). **The owner chose to show the block in production** (Nov 28).

### 5.4 Parked, not placed

These are ideas from Aurora and the canvases that get no home now:
- Ask chat (Coach v2 cut it, keeping search only);
- a header search box (a new feature; later);
- the weekly email or notification (still open in `06`);
- the automation level, team or accountant access, dark mode and appearance, reports by tag, and the ⌘K palette.

## 6. The shell

### 6.1 Home in Phase 2

Phase 2's Home uses the Coach layout and **only data the app already has**. The heads-up engine (`06` build order #2)
is gated by the paper test (decision 8). The page is a narrow column (720px), and its parts are, in order:
1. **Date line**, for example "Saturday, November 28".
2. **The letter**: a headline and one or two sentences, in one of four states. The first matching rule wins. The
   rules read the existing Needs you items (`core/needs-you/needs-you.ts`):
   - **Can't tell yet**, when there is a `syncProblem` item, or when the newest sync or import is older than 7 days, or
     when no account has data. It names what's missing, for example "Mercury last synced Nov 20. Open Sync to catch
     up."
   - **One thing**, when there is any item that asks the owner to act: `continueImport`, `newMercuryAccount`,
     `booksNotBank`, `toFix`, `matchPayment`, `checkAndApprove` or `needsCategory`. The headline names the first such
     item, using Needs you's existing order and wording, plus a button that goes to it.
   - **Ready to wrap up**, when a `readyToLock` item is present and nothing above matched. Its button opens the wrap-up
     page.
   - **All clear**, otherwise. It lists **only the checks the app actually ran**, for example "Checking and Amex synced
     through this morning" or "Last month matches the bank". It never lists a check that had no fresh data.

   `aiNote` never changes the letter; it shows on Questions only. `cpaReady` never changes the letter either; it
   becomes a Coming up line ("Send to your accountant: N steps left").
3. **A freshness line**: "Based on [accounts], synced [time]". It is always present.
4. **"[Month] so far"**: three figure tiles, Money in, Money out and Kept, with accounting names underneath. Kept uses
   the mint tile.
5. **The Questions card**: the open count and a one-line summary, linking to Questions. When nothing waits, a mint
   panel says so.
6. **Coming up**: dated lines. These are the next estimated tax date (from Tax money data), "Wrap up [month]" when a
   month is ready or due, and Jan 31 1099s when there are contractors.

### 6.2 Header (wide)

"Wide" and "narrow" use the existing breakpoint, `NARROW_QUERY` `(max-width: 799px)` in `shell/useNarrow.ts`, so
nothing else that reads it has to change. (The preview switched at 700px; that was a prototype detail.)

The header is sticky and white, with a 1px line under it, its content capped at 1120px. Its parts, left to right:
- the mark and "Maslow Books";
- the five tabs, with the Questions badge;
- the business switcher, Sync and `?`.

The current tab has a `--soft` background and a 3px teal underline.

**The Questions badge** is the Needs you item count (`NeedsYou.count`) plus the receipts-inbox count. Both are fetched
by the UI today, so the badge needs no API change. The old `openTasks` badge is dropped, because `toFix` items already
count those tasks and adding them again would double-count.

### 6.3 Phone (narrow, down to 390px)

- **Header:** the mark, the current page's name, Sync as an icon, `?`, and the business switcher in compact form.
- **Bottom tab bar:** five icon-plus-label tabs. It is sticky and respects `safe-area-inset-bottom`. The current tab is teal on mint, and the badge sits on Questions.
- **In-area navigation:** the pill row scrolls sideways instead of wrapping.
- **Layout:** figure tiles, cards and answer buttons go to one column. Owner tables stack each row into two lines; dense
  accountant tables scroll sideways in their own container.
- **Touch targets:** at least 44px.
- **Page width:** the page body never scrolls sideways (Wave 2's `narrow.spec.ts` floor).

### 6.4 In-area navigation

Money, Taxes and Settings show a row of pills under the page title, one per page in the area (§8.9).
- **Money:** Overview · Transactions · Reports · Accounts · Invoices (conditional) · Mercury comparison (conditional) ·
  For your accountant.
- **Taxes:** Tax money · Send to your accountant · 1099 contractors · Tax summary · Tax categories.
- **Questions:** one scrolling page with sections, plus the Wrap up page.
- **Settings:** one page with sections, plus Categories and Rules as their own pages.

**Money › Overview** (`/money`) is new. It shows:
- cash today per account (existing balances), with the total in Checking and Savings and what's owed on cards;
- the three report links;
- the Home charts;
- the reserved block (§5.3).

### 6.5 Questions in Phase 2

`/questions` is **the existing Needs you list, restyled**, in Needs you's existing order. Each item uses the §8 part
that fits it:
- `checkAndApprove` uses the batch review;
- `needsCategory`, `toFix` and `matchPayment` use cards whose buttons go to the existing screens;
- `readyToLock` uses the Wrap up CTA card.

Then come two link sections: "To fix" (to `/cleanup-tasks`) and "Receipts to match" (to `/receipts`). **Those pages
stay pages of their own**; they aren't embedded.

**What Phase 2 does not have, though the preview showed it:**
- question cards with answer buttons for things the app doesn't ask today, such as the owner-pay question;
- an "Asked first because…" line.

Both come from the ranked check-in engine, which waits for the paper test. Answering in place with the question card
and answered row (§8.5, §8.6) is used only where an existing Needs you item already offers its choices inline.

## 7. Token sheet

**Where the tokens live.** They go in a new layer, `theme/coach.css`, loaded after `theme/app.css`.
- It sets Coach values on the existing semantic aliases and `--app-*` variables, so most screens change without editing
  their CSS. Where an alias would mean two things, it adds new `--coach-*` tokens.
- The vendored `theme/maslow/tokens/*` stay byte-for-byte (`SOURCE.md`).
- `theme/app.css`'s header comment ("2px control radius… pink only as the active-nav signal") is updated to match.

### 7.1 Colour

| Token | Value | Role | Contrast on white |
|---|---|---|---|
| `--coach-navy` (= `--maslow-dark-navy`) | `#192332` | Headings, figures, primary buttons | 15.8:1 |
| `--coach-ink` | `#33404F` | Body copy, letter text | 10.6:1 |
| `--coach-muted` | `#545F70` | Secondary text, accounting names, meta | 6.5:1 |
| `--coach-line` | `#E3E7EE` | Hairlines, card borders | structure only |
| `--coach-line-strong` | `#C9D0DB` | Control and secondary-button outlines | see note ¹ |
| `--coach-page` (= `--maslow-off-white`) | `#F6F7F9` | Page ground | — |
| `--coach-card` | `#FFFFFF` | Cards, header, tables | — |
| `--coach-soft` | `#EEF1F5` | Current tab, hover, neutral chips | — |
| `--coach-teal` | `#2E7D6B` | Links, current-tab underline, ticks, progress, badges | 4.9:1 |
| `--coach-teal-deep` | `#1F5A4D` | Link hover, text on mint | 8.0:1 (7.2:1 on mint) |
| `--coach-mint` | `#E9F5F1` | Done, answered and "Kept" panels. Text on mint uses `--coach-teal-deep` (teal is 4.4:1 there, so icons only) | — |
| `--coach-mint-line` | `#C5E6DC` | The mint panel border | — |
| `--focus-ring` → `--maslow-accent-teal` | `#73C1AE` | 3px focus outline, offset 2px. **Never text** | 2.1:1 (an outline needs 3:1 against adjacent colours; see note ²) |
| `--coach-amber-bg` / `-line` / `-ink` | `#FFF6E6` / `#F3DDB0` / `#7A4E06` | "Needs you" ticks, warnings, gates | ink 6.7:1 on its background |
| `--coach-guess-bg` / `-ink` (= `--maslow-label-purple` family) | `#F1ECF7` / `#4B3870` | The "Maslow's guess" provenance chip only | ink 8.6:1 |
| `--tone-negative` | `#D52C2C` (unchanged) | Errors and negative-amount marks; always with a sign or a word | 4.9:1 |

**Retired in the app:**
- the pink signal (`--action-signal` in `app.css:215`), which is replaced by the teal underline;
- the purple link (`--action-link` `#9D4B8E`), which is replaced by teal;
- the warm greys (`#E1E1E1`, `#838383`) as UI greys.

¹ `#C9D0DB` on white is 1.5:1. That is below WCAG 1.4.11's 3:1 for a control's only boundary. Inputs and selects
need a visible boundary, so they use **`--coach-control-border: #7F8999`** (3.5:1 on white, 3.3:1 on `--coach-page`, 3.1:1 on `--coach-soft`). `#C9D0DB` stays for secondary
buttons, whose label is the identifying cue, and for decorative outlines. (The canvases used `#C9D0DB` for inputs; this
is a correction, not a style change.)

² The focus ring sits on white or `--coach-page`, which is about 2:1. To meet 2.4.11/1.4.11, the ring is
**`#73C1AE` 3px plus a 1px `--coach-navy` inner ring** (`box-shadow: 0 0 0 1px var(--coach-navy)` inside the
outline). This keeps the Maslow teal visible and makes the indicator pass. The builder may instead use `--coach-teal`
for the ring if the double ring looks wrong in practice. Note it in the plan's outcome.

### 7.2 Type

Manrope, which is already vendored (`fonts.css`), with tabular numerals on every figure.

| Token | Size / line height / weight | Use |
|---|---|---|
| `--coach-type-letter` | 38/45, 700, −0.8px (phone 28/34) | The Home letter headline |
| `--coach-type-page` | 30/36, 800, −0.6px (phone 24/30) | Page titles |
| `--coach-type-figure` | 26/32, 800, −0.5px | Figure tiles; 40px for the Tax money hero |
| `--coach-type-section` | 20/28, 800 | Section headings, question text |
| `--coach-type-lead` | 19/31, 500 (phone 17/27) | The letter body, under a page title |
| `--coach-type-body` | 15/23, 500 | Default text, buttons, table cells |
| `--coach-type-small` | 14/21, 600–700 | Meta, pills, labels |
| `--coach-type-term` | 12/16, 600, +0.2px | The accounting name under a plain answer |

The body changes from 14/20 to 15/23. Running text is capped at about 62ch.

### 7.3 Shape, space and size

| Token | Value | Use |
|---|---|---|
| `--coach-radius-control` | 10px | Inputs, selects, tabs, the sync button |
| `--coach-radius-button` | 14px (12px small) | Buttons, answer choices, panels |
| `--coach-radius-card` | 16px | Figure tiles, compact cards, folds |
| `--coach-radius-panel` | 20px | Cards, question cards, tables |
| `--coach-radius-pill` | 999px | Pills, chips, badges |
| `--coach-h-button` | 48px (38px small) | Buttons |
| `--coach-h-control` | 42px | Inputs, selects |
| `--coach-row` | 44px (owner tables), 36px (dense tables) | Table rows |
| Spacing | the existing `--space-*` scale (4 / 8 / 12 / 16 / 24 / 32 / 48) | Page gap 32px (phone 24px), card padding 22×24 (phone 18) |
| `--coach-measure` | 720px (narrow pages), 1040px (tables), 1120px (header) | Content widths |
| Elevation | None on cards. `--app-shadow-popup` for popovers and sheets only | — |
| Motion | 180ms ease-out for hover and colour; 320ms for sheets. Nothing ambient. Off under `prefers-reduced-motion` | — |

## 8. Component sheet

Each part names the production component it extends. A new one is marked **new**.

1. **Button** (`components/Button.tsx`). Primary is navy, 48px high, radius 14, with white 700 text. Secondary is white
   with a `--coach-line-strong` border. Small is 38px with radius 12. There is a link button. Disabled is `--coach-soft`
   with grey text, and keeps the reason text beside it.
2. **Letter block (new, Home).** The date line, the headline (`type-letter`), the lead, up to two buttons, an optional
   checks list, and the freshness line with a clock icon.
3. **Figure tile (new).** A label, the figure and the accounting name. The "Kept" variant uses mint, with a `?` for
   Kept. Three to a row; one column on phone.
4. **CTA card (new).** A whole card is the link. It holds a title, one line and a navy "Start"/"Open" pill. Used for the
   Questions card and Wrap up.
5. **Question card and answer choices (new).** The question text (`type-section`) and a "why" line, with 2–4 answer
   buttons in a 2-up grid (1 on phone). Each answer has the plain label and the accounting name small underneath. In
   Phase 2 it is used only where today's screens already offer a choice (for example cleanup-task kinds and import
   review). **The "Asked first because…" line appears only when the app has a real reason string; Phase 2 never invents
   one.**
6. **Answered row (new).** A mint row with a ✓, the answer, a short context line and **Undo**. It replaces a question in
   place.
7. **Batch review (extends the Wave 1 "categorized for you" list).** Each row has the date, the payee, the reason (the
   existing rule or memory or AI reason), the amount and a category select. "Approve all N". It carries the "Maslow's
   guess" chip.
8. **Checklist (new; Wrap up, the all-clear letter, Send to your accountant).** A round tick with three states: done (✓
   on mint), needs you (! on amber) and not yet (number or … on soft). Each item is a bold line plus one line of detail
   or a link.
9. **In-area pills (replaces the nav sub-items).** Radius 999, a white background and a `--coach-line-strong` border.
   The current pill is navy and white, with `aria-current="page"`.
10. **Tables (`components/DataGrid.tsx`).**
    - **Owner tables** have 44px rows, a white panel with radius 20, a 13px muted header, right-aligned tabular
      amounts, the plain name first and the accounting name as a term line. They stack on phone.
    - **Dense tables** (the "For your accountant" four and Trial balance) keep 36px rows, 13px text, account numbers and
      side-scroll on phone. They take Coach colours and radius, not Coach density.
11. **Chips and badges (`components/Badge.tsx`).** A neutral category chip on `--coach-soft`. A guess chip on purple.
    A count badge is teal with white 12px 800 text. Status chips always include a word.
12. **Panels (new).** Mint means done or a reply. Amber means it needs you or something blocks. The dashed "Coming
    later" panel is used only for §5.3.
13. **Dialogs, side panel and sheet (`Dialog.tsx`, `SidePanel.tsx`).** White with radius 20, `--app-shadow-popup` and
    the navy scrim. Behaviour is unchanged.
14. **Toast with Undo (`components/Toast.tsx`).** A navy pill with white text and an Undo link in `#73C1AE`, which reads
    7.5:1 on navy, so it is allowed as text here. It is bottom-centred, above the phone tab bar.
15. **Glossary `?` (`components/HelpTerm.tsx`).** A 20px round outline button opening a navy popover: the term, its
    meaning, and "Your accountant may say: …" in `#B8C4D9`. The content is the Wave 2 glossary, unchanged.
16. **Header, tabs, bottom tab bar, Sync and business switcher (`shell/*`).** These follow §6.2 and §6.3.
17. **Fold (new; "For your accountant").** A `<details>` card with the title, the accounting name, and "Show"/"Hide".

The approved preview (`design-lab/coach-preview/coach-preview.html`) is the visual reference for every part above. It
is a reference, not code to copy, because production is React with `DataGrid` and existing components.

## 9. Words

- **"Wrap up [Month]"** is the monthly job. It appears in the page title at `/month-end/lock`, the Coming up line and the
  Questions section heading "Wrap up a month". **"Lock [Month]"** stays on the button, and "Locked" or "Unlock" on the
  state. Add a glossary entry for **Wrap up**: "The monthly job: check against the bank, answer what's left, then lock
  the month." Its `seeAlso` is `lock`. No retired words.
- **"Send to your accountant"** replaces "Send to my CPA" as the nav label, because the owner's word for the person may
  not be "CPA". The page title follows. The Wave 2 glossary word list stays the source of truth for other words.
- **"Money"** names the area. Reports keep their plain names ("What you earned and spent"), with the accounting name
  ("Profit & loss") underneath.
- **The accountant's name (decision 7) ships in Phase 3**, with Tax money, so that Phase 2 stays free of data changes.
  Until then, the words are the generic ones. Settings gains a "Your accountant" section with an optional name field:
  1–60 characters, trimmed, stored per business alongside the tax-money settings. That location is the builder's call. Every place that says "your accountant", "your CPA" or "your tax
  professional" in Tax money, Send to your accountant, Taxes and the Home Coming up line uses one helper:
  - with a name: "Priya", "Priya's estimate", "a question for Priya";
  - without a name: "your accountant", "your accountant's estimate".
  The name is never sent anywhere and never appears in exports unless the owner's package already includes a cover note
  (none today).
- **No new accounting words on owner screens.** The accounting name always sits under the plain one (`type-term`).

## 10. Phases after this one

### 10.1 Phase 2: the Coach look in production

**Scope:**
- §7 tokens through `theme/coach.css`;
- the §6 shell (header, tabs, phone bottom bar, in-area pills, period picker moved into pages);
- Home (§6.1);
- the three new pages `/questions`, `/money` and `/for-your-accountant`;
- the `/taxes` redirect change;
- restyling every route in §5.1 with the §8 components, on desktop and phone;
- the §9 words, except the accountant's name (Phase 3).

**Size.** About Wave 2's size, plus about half again for the phone layouts (decision 6).

**Stays the same:** data, the API, existing web addresses (except the `/taxes` redirect target), engines, and the
glossary content apart from the new "Wrap up" entry.

**Done when:**
- every route renders in the Coach look at 1440px and 390px with no horizontal page scroll;
- the e2e suites pass (`apps/books-local/e2e`: `narrow`, `needs-you`, `onboarding`, `demo`, `mercury`, `ai-providers`),
  updated only where nav labels or structure changed;
- axe finds no new violations;
- the owner walks through it on a copy of the data, never `.data/`.

### 10.2 Phase 3: Tax money in the Coach look

**Scope:** the accountant's name (§9: field, storage, API and the naming helper), and turning `/taxes/tax-money` from today's settings-style form (`settings/TaxMoneySection.tsx`, reused by
`taxes/TaxMoneyScreen.tsx`) into the Coach Tax money screen (the canvas `V2-TaxMoney.dc.html`, the S-corp case). It has:
- **The next payment hero.** The date, the amount, and "[Accountant]'s estimate, entered [date]". It needs a stored
  entered-on date per amount; add one if the schema lacks it.
- **Progress.** Set aside so far in the chosen tax account, against that amount, as a bar plus "$X set aside · $Y to
  go", and one arithmetic line, "$Y over the N weeks left is about $Z a week". This is arithmetic only, and is omitted
  when no tax account is chosen.
- **The year's dates.** A dated list, with each past date showing "Paid" if the owner marked it, and a "Mark paid"
  control. Payments are never detected or inferred.
- **The 1040-ES note,** "Whether to pay them from the business is a question for [accountant]", and the standing line
  "Maslow does the arithmetic. It doesn't work out your tax, and it never moves money."
- **Editing amounts and the rate.** It moves into an "Change amounts" sheet on the same page. The fields and validation
  are the ones in `TaxMoneySection.tsx`.

**Deferred** (from `06`): the 25–30% general guide, the "should be put aside" running total for owners without a tax
account, and the Schedule C case.

### 10.3 Gated and later

- **The letter engine and the ranked check-in** (`06` #2, #3) wait for the paper test (decision 8). The test materials
  are the canvases plus this preview.
- **Forecasts: Next 6 weeks and Check a purchase** (`06` #4, #5) come later, when the forecast error is acceptable (decision 2).
- **Year-end facts for the accountant** (`06` #6). Plan 4's package already exists; the "facts plus questions" panel
  can follow Phase 3.

## 11. Constraints

- Never touch `.data/` or `.env`. Verify only on a copy. No real Mercury API and no real AI providers without the
  owner's consent. Never use port 5180.
- Work in a worktree. The main checkout stays on `main`. Commits are Conventional Commits with explicit paths, ending
  `Authored-By: Rakesh David <rakesh@maslow.ai>`. Merging needs the owner's OK. There is no remote.
- The app must work with AI off (`06` rule 6). Nothing in Phase 2 depends on a model.
- Keep Wave 2's accessibility floor: focus on everything, status never by colour alone, `aria-current`, and the narrow
  e2e.

## 12. Left to the builder

- The exact CSS architecture inside `theme/coach.css`: how many `--app-*` aliases to re-point and how many
  `--coach-*` tokens to add, as long as `theme/maslow/` is untouched.
- Component internals, and whether the bottom tab bar is the same component as the header tabs.
- The order of screens within Phase 2, the batching into tasks, and the test strategy.
- Icons for the five tabs. Reuse `components/icons.tsx` where one fits; the preview's icons are a guide.
- The exact copy of each letter state's headline, within §6.1's rules and the Wave 2 glossary.

## 13. Calls made while writing this (for the owner to check)

1. **Wrap up lives under Questions,** not Taxes or Money. It is the last answer of the month.
2. **The accountant-only ledgers are a folded group inside Money,** not their own tab. Tax categories moves to Taxes.
3. **"Add transactions" lives on Money › Transactions.** An import's review counts as Questions while it has rows.
4. **The Home charts move to Money › Overview,** so Home has only the letter, three figures, the Questions card and
   Coming up.
5. **`/taxes` opens Tax money,** not the year-end package. It is the one routing change.
6. **"Send to my CPA" becomes "Send to your accountant".**
7. **Inputs get a darker border than the canvases (`#7F8999`), and the focus ring gets a navy inner line.** Both are so
   the Coach look passes WCAG; see §7.1 notes 1 and 2.
8. **Phase 3 "Paid" is a manual tick,** never detected.
9. **The "Can't tell yet" letter triggers after 7 days without fresh data.**
10. **The Wave 2 narrow menu is retired** in favour of the bottom tab bar. It uses the existing 800px breakpoint, not
    the preview's 700px.
11. **Three new pages** (`/questions`, `/money`, `/for-your-accountant`), and the Needs you list moves off Home to
    Questions.
12. **Letter precedence** (§6.1). Can't tell yet beats One thing, which beats Ready to wrap up, which beats All clear.
    An AI note and the year-end package never change the letter.
13. **The Questions badge** is the Needs you count plus receipts waiting.
14. **The accountant's name moves to Phase 3,** so Phase 2 changes no data.
15. **Phase 2's Questions page is the existing Needs you list in the Coach look.** The preview's owner-pay question and
    "asked first because" lines come with the check-in engine, after the paper test.
