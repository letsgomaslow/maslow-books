# UX trends and delight patterns for Maslow Books (Nov 2026)

Research brief for a founder-facing bookkeeping app: home dashboard, transaction inbox, categorization, P&L and
balance sheet, month-end close and cleanup tasks. Read with [`current-ui-audit.md`](./current-ui-audit.md); audit
problems are referenced as **A1–A8**.

**Stack constraints that shape these recommendations:** React 19.3.1, react-router 7, TanStack Table and Virtual,
plain CSS in `packages/books-ui/src/theme/`. There is no Tailwind and no motion library. The app runs on 127.0.0.1,
so most reads finish in well under a second. Implementation order follows Vercel's rule: CSS first, then the Web
Animations API, then a JS library ([Vercel Web Interface Guidelines](https://vercel.com/design/guidelines)).

---

## 1. Visual language

- **Glass only on the navigation layer.** Apple's guidance is that Liquid Glass "is best reserved for the navigation
  layer that floats above the content". Avoid glass on glass, tint only primary actions, and add a dimming layer
  under clear glass ([WWDC25 "Meet Liquid Glass"](https://developer.apple.com/videos/play/wwdc2025/219/)). *For us:*
  a translucent `backdrop-filter` top bar and ⌘K palette over the ledger, never on tables or report cells. A
  ledger's content layer should stay solid and calm. *Why it delights:* depth shows what floats and what is data.
- **Restraint is the 2026 signal.** NN/g found iOS 26's glass hurts legibility and animates controls that don't need
  it ([NN/g, Oct 2025](https://www.nngroup.com/articles/liquid-glass/)). Linear built its own glass for the native
  iOS app (Oct 2025), skipped refraction because it hurts dense UIs, and draws solid outlines when Increase Contrast is
  on ([Linear](https://linear.app/blog/linear-liquid-glass)). Linear's Mar 2026 web refresh went the other way. It
  dimmed the sidebar so content stands out and redrew icons for a "calmer" UI
  ([changelog](https://linear.app/changelog/2026-03-12-ui-refresh)). Mercury's banking dashboard is likewise noted for
  restrained colour ([925studios](https://www.925studios.co/blog/mercury-design-breakdown), agency opinion).
- **OKLCH tokens, dark-first ready.** Linear generates themes from three inputs (base, accent, contrast) in LCH
  because it is perceptually uniform ([Linear redesign](https://linear.app/blog/how-we-redesigned-the-linear-ui)).
  Tailwind v4 moved its whole palette to OKLCH and P3 ([Tailwind v4](https://tailwindcss.com/blog/tailwindcss-v4)).
  *For us:* define `--bg`, `--surface`, `--text`, `--accent`, `--pos` and `--neg` as `oklch()` custom properties
  derived from a few seeds. Dark mode then comes cheaply (A5; Mercury follows the system theme,
  [May 2025](https://mercury.com/blog/may-2025-product-updates)).
- **Numbers as typography.** Use `font-variant-numeric: tabular-nums` for every compared figure. Use 0 or 2 decimals
  per context, never both. Format currency for the user's locale
  ([Vercel guidelines](https://vercel.com/design/guidelines)). Give negatives a colour plus a sign or parentheses,
  never colour alone (A5).
- **Bento home, not card soup.** Bento grids remain the dominant 2026 dashboard layout. They work when tile size
  encodes hierarchy, not when every card is equal
  ([SaaSFrame 2026 guide](https://www.saasframe.io/blog/designing-bento-grids-that-actually-work-a-2026-practical-guide)).
  *For us:* one large "what changed" tile, then cash, inbox count and close status (A1, A2).

## 2. Motion principles

- **Short, ease-out and interruptible.** Keep UI animation under 300ms with ease-out. Animate only `transform` and
  `opacity`. Make animations interruptible. Never animate keyboard-initiated actions
  ([Emil Kowalski](https://emilkowal.ski/ui/great-animations)). Never use `transition: all`
  ([Vercel](https://vercel.com/design/guidelines)). Suggested tokens: `--dur-1: 120ms` (press or hover),
  `--dur-2: 200ms` (popover or row), `--dur-3: 280ms` (sheet or drawer), with
  `--ease-out: cubic-bezier(0.32,0.72,0,1)` (a drawer curve from Kowalski's skill files, secondary source).
- **Springs, using the duration and bounce model.** Apple's SwiftUI uses `.spring(duration: 0.6, bounce: 0.2)` and
  `.snappy(extraBounce: 0.1)`. Springs can take the velocity a gesture ends with
  ([WWDC23 "Animate with springs"](https://developer.apple.com/videos/play/wwdc2023/10158/)). Motion exposes
  `visualDuration` plus `bounce` (0–1). Setting stiffness, damping or mass overrides those, and damping defaults to 10
  ([motion.dev](https://motion.dev/docs/spring)). In CSS, `linear()` can approximate a spring
  ([Chrome](https://developer.chrome.com/docs/css-ui/css-linear-easing-function)). Supply a `cubic-bezier` fallback
  and check Safari on webstatus.dev. *For us:* bounce 0 for data surfaces. At most 0.15 for the celebratory moment.
- **Shared-element transitions are now shippable.** Same-document View Transitions reached Baseline on 14 Oct 2025.
  Firefox shipped without transition types, so use them as progressive enhancement
  ([web.dev](https://web.dev/blog/same-document-view-transitions-are-now-baseline-newly-available)). React 19.3 made
  `<ViewTransition>` stable on 9 Sep 2026 ([react.dev](https://react.dev/blog/2026/09/09/react-19-3)). *For us:* a
  transaction row morphs into the side sheet header, and a report-row amount morphs into its drill-down.
- **Stagger sparingly.** Use a 20–30ms stagger for first paint of the home tiles only, never on table rows (that is
  200+ elements at 60fps). Use layout animation (a `transform`-only FLIP) when an inbox row leaves and its neighbours
  close the gap.

## 3. Micro-interactions for money

NN/g frames micro-interactions as feedback: system status, error prevention and brand
([NN/g](https://www.nngroup.com/articles/microinteractions/)). Every pattern here is feedback first. The audit
counted zero today (A4).

- **Rolling numbers, only where a value changes.** [NumberFlow](https://github.com/barvian/number-flow), or a
  CSS digit roll, for home KPIs when the period changes or a categorization moves "Uncategorized". Never roll inside
  report tables. Set `tabular-nums` explicitly; NumberFlow's docs don't confirm it is the default. Expose the final
  value to screen readers (`aria-live="polite"`, not each frame).
- **Sparkline draw-in.** Draw in a 12-month cash sparkline with `stroke-dashoffset` over 400ms ease-out the first
  time per session. If the user prefers reduced motion, render it statically (A6).
- **Inbox that visibly shrinks.** Copilot Money's web app marks unreviewed transactions with a light-blue dot. It
  supports bulk review and `R` to mark one reviewed
  ([Copilot help](https://help.copilot.money/en/articles/11780342-copilot-money-for-web)). Superhuman's triage asks
  whether each item is for today, later, or done, and targets 100ms responses
  ([Superhuman](https://blog.superhuman.com/superhuman-is-built-for-speed/)). *For us:* a categorized row
  collapses (≈160ms, no animation when triggered by a key) and a live counter ticks down. Add swipe on touch, but every
  gesture needs a click and key equivalent ([Vercel](https://vercel.com/design/guidelines)).
- **Earned celebration.** Family's "delight-impact curve" gives rare moments bold motion and daily actions subtle touches
  ([summary of Benji Taylor's "Family Values"](https://news.lavx.hu/article/redefining-crypto-ux-how-family-wallet-masters-simplicity-fluidity-and-delight), secondary source).
  *For us:* reserve the one celebratory moment (soft confetti or a glow sweep plus "March is closed") for inbox zero
  and month closed. Use a static check and copy under reduced motion.
- **Optimistic UI plus an undo toast instead of dialogs.** Update immediately, reconcile with the server and roll back
  on failure ([Vercel](https://vercel.com/design/guidelines)). NN/g reserves confirmation dialogs for serious
  consequences and favours undo ([NN/g](https://www.nngroup.com/articles/confirmation-dialog/)). In double-entry
  books nearly every edit can be reversed, so categorize, dismiss and resolve should all get a 6–8s "Undo" toast.
- **Hold-to-confirm only for the irreversible-feeling.** Use it to close or reopen a period: about 1–1.5s with a fill
  ring and a specific label ("Hold to close March")
  ([Motion](https://motion.dev/tutorials/js-hold-to-confirm),
  [Smashing](https://www.smashingmagazine.com/2024/09/how-manage-dangerous-actions-user-interfaces)). Our own
  guardrail, not from those sources: provide a keyboard path (Enter opens a typed confirm) to satisfy WCAG 2.1.1.
- **Skeletons rarely.** NN/g says skeletons add little to loads under 1s
  ([NN/g](https://www.nngroup.com/articles/skeleton-screens/)). Vercel recommends a 150–300ms show-delay and a
  300–500ms minimum visible time. On localhost most skeletons should never appear. Keep them for import and refresh.

## 4. Interaction models

- **⌘K command palette.** Use it for search-everything: transactions by amount or payee, accounts, reports, and
  actions ("Close March", "Recategorize Stripe → Revenue"). It replaces 14 sidebar items as the primary navigation
  (A8). Superhuman's ⌘K is the reference ([help](https://help.superhuman.com/article/478-superhuman-command)).
  Raycast extends the palette with natural-language AI via `@` extensions
  ([Raycast](https://www.raycast.com/blog/the-new-raycast)).
- **Keyboard-first triage.** Use `j/k` to move, `c` to categorize, `r` to mark reviewed, `e` to dismiss, `z` to undo,
  and `?` for a shortcut sheet. Show platform symbols and localize for non-QWERTY layouts
  ([Vercel](https://vercel.com/design/guidelines)).
- **Ask your books, with receipts.** Stripe's Sigma Assistant turns English into SQL and shows the query so users can
  check and edit it ([Stripe docs](https://docs.stripe.com/stripe-data/write-queries)). Ramp's agent codes spend and
  flags likely miscoded items for review ([Ramp 2025 notes](https://ramp.com/blog/2025-release-notes)). *For us:*
  every answer links to the entries behind it ("$4,212 on software in Q3 → 37 entries"). AI suggestions appear as
  pre-filled, low-confidence-flagged categories the user accepts with one key.
- **Progressive disclosure, two levels at most.** It improves learnability, efficiency and error rate
  ([NN/g](https://www.nngroup.com/articles/progressive-disclosure/)). *For us:* Cleanup rows show one primary action;
  the other three move under `…` (A1). The P&L opens on a summary with variance, and 12 columns are one click away (A6).
- **Inline editing plus a contextual side sheet.** Edit categories inline. Detail opens in a right sheet that keeps
  list context, which the app already has. Give it a shared-element entry and an `Esc` close.

## 5. Accessibility guardrails

- **`prefers-reduced-motion`.** Wrap all non-essential motion. Swap slides and bounces for opacity fades. WCAG 2.3.3
  names this media query as a sufficient technique
  ([W3C](https://www.w3.org/WAI/WCAG21/Understanding/animation-from-interactions)). Apple's material drops elasticity
  under Reduce Motion ([WWDC25](https://developer.apple.com/videos/play/wwdc2025/219/)).
- **Contrast on glass.** Text on translucent bars must pass contrast against the worst-case content behind it. Add a
  solid fallback under `prefers-reduced-transparency` and `prefers-contrast: more`, mirroring Linear's outlines.
  Vercel recommends checking with APCA ([Vercel](https://vercel.com/design/guidelines)).
- **Focus rings.** Use `:focus-visible`, never hidden by sticky headers or sheets
  ([Vercel](https://vercel.com/design/guidelines)). Keyboard triage makes this load-bearing.
- **Motion budget.** At most one moving element per interaction. No motion on keyboard-repeat actions. One celebration
  per session. Nothing over 5s without a pause control.

---

## Top 12 moves for this product (ranked)

1. **Inbox that shrinks.** A live count, row collapse and keyboard triage (`j/k/c/r/z`) turn Cleanup and Transactions
   into a clearable inbox. *Fixes A1, A4.*
2. **Optimistic updates plus a 6–8s Undo toast** on every categorize, dismiss and resolve, with no confirm dialogs.
   *A4.*
3. **⌘K palette** for search-everything and actions. The 14-item sidebar becomes secondary. *A8.*
4. **"What changed" home brief.** A bento layout with one hero narrative tile ("Cash down $298 vs Oct; 12 to
   categorize"). *A2, A3.*
5. **Month close as a moment.** A hold-to-close control with a keyboard fallback, then the session's one celebration.
   *A4.*
6. **Numeric typography system.** `tabular-nums`, fixed decimals, and signed and coloured negatives (never colour
   alone). *A5.*
7. **OKLCH token layer plus dark mode** in `theme/`, from three seeds. *A5.*
8. **Reports lead with variance.** A summary, sparkline and "what moved" come first; the full grid is one click away.
   *A6.*
9. **Shared-element transitions** through React 19.3 `<ViewTransition>`: row to side sheet, report amount to entries.
   *A4.*
10. **Ask your books with receipts.** Natural-language answers that always link to their entries, plus AI category
    suggestions accepted with one key. *A2, A7.*
11. **Motion tokens plus `prefers-reduced-motion`** from day one: `--dur-1/2/3`, one ease-out curve, and fades under
    reduce. *Guardrail.*
12. **Plain-language copy pass.** For example, "Uncategorized balance" becomes "Needs a category" and "Post correcting
    entry" becomes "Fix this". *A7.*
