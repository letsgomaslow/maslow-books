# AI CFO inside Coach: concept set v2 (Nov 23, 2026)

v1 ([04](04-concept-set.md)) went through an adversarial review ([05](05-critique.md)). This is the reworked set. The screens are on the canvas's "Coach v2: CFO habits" page: https://claude.ai/artifact/W3DNurGCuuH4cDx5bmU3Dp. Their source is in `design-lab/directions/project/V2-*.dc.html`.

## What changed from v1, and why
| v1 | v2 | Why (critique ID) |
|---|---|---|
| Designed on Fernhill: an S-corp with daily sync, a CPA and invoices | Every screen has a **prototype toggle with a second owner, Diaz Electric**: a sole proprietor who uploads a CSV each month, has 2 months of history, mixes personal spending into the business and has no accountant | The fixture was the wrong user (X1) |
| Monday letter, all clear or one thing | **Three states:** one thing, all clear (listing only the checks that had fresh data), or **can't tell yet** (names what's missing). Every surface says what data it's based on | X2, X3 |
| Put-aside assumed "your rate" and said "covered" | A rate **from your accountant, labelled with when you entered it**, or a **25–30% general guide the owner picks from**. Without a tax account, a running "should be put aside" total. "Covered" is never used | X4 |
| A budget of 1 heads-up a week, applied only to the letter | **One budget across every surface.** Rows update in place without badges, and one subject gets one voice | M2 |
| 3 questions a week | **The check-in follows the import:** the top 3 questions, then a **batch review** of routine items. "Personal" and "My own money moved in" are first-class answers | M3, M4 |
| Pay-yourself range on the wrap-up screen | "**Room above your cushion**" on Ahead. You open it yourself, and it never mentions salary or distributions | M5 |
| December moves | **Cut.** It becomes neutral year-end questions for your accountant | M6 |
| Can I afford it? | "**Check a purchase**". It reports low points with and without the purchase, gives no verdict and doesn't classify anything. Adding a question for your accountant is the owner's choice. It has a new-monthly-cost mode, which also covers a first hire | M7, gap |
| They usually pay by now | Folded into the forecast's "if" ("If Juniper hasn't paid by Dec 15…") | M8 |
| No visible home for the CFO thinking | **Ahead**, the Money tab: next 6 weeks, room above your cushion, tax money, check a purchase, and a record of past heads-ups including false alarms. A new owner sees "**What we can see yet**" with progress gates | M9, M12, concept 13 |
| Search or ask | **Search only** in v1. Tax questions go on a list for your accountant | M13, m4 |
| CPA "has access" | The owner enters the CPA's numbers and shares the package themselves | M11 |
| Phone home | Parked until hosting | M7 |

## The five screens
1. **The letter:** one thing, all clear or can't tell yet. It sets the voice and the attention budget.
2. **Check-in after import:** the top 3 questions, each explaining why it came first, then a batch of routine items under "Maslow's guess" with the reason. Personal is an answer, and the W-9 question is conditional.
3. **Tax money:** CPA-sourced amounts with progress, or picking from the general guide. Maslow does the arithmetic, never works out the tax, and never moves money.
4. **Ahead:** the 6-week view with a scenario switch, room above your cushion, and the heads-up record. For the file-based owner it shows "What we can see yet", today's balance and a cushion picker.
5. **Check a purchase:** a one-off purchase or a new monthly cost, shown with and without it, plus "Add it to Coming up" and a question for your accountant.

## Rules every screen follows
1. At most one new heads-up a week (or one per upload) across all surfaces, plus 3 questions and one wrap-up line a month.
2. Arithmetic, not advice. Rates and amounts come from the owner or their accountant, with the source shown.
3. Every number states its data and its "if".
4. Drafts, never sends. Notices, never moves money.
5. Nothing changes the books without an answer or a rule the owner wrote. Undo is always available.
6. It works with AI off. Figures always come from the ledger.
7. Dated obligations can be quieted but not muted. Opinions such as late payers and leaks can be muted.
8. No persona, no "AI" or "CFO" label, no scores or streaks, no credit offers. Provenance labels appear where a model did work, and one master switch turns heads-ups off.

## Decided: S-corp first (owner, Nov 23, 2026)
The next Coach iteration serves the owner's own S-corp: Fernhill-style books, a daily Mercury sync, years of history and a CPA. The Diaz Electric screens stay on the canvas as the later Schedule C target.

### Build order for the S-corp
| # | Piece | Depends on | Notes for an S-corp |
|---|---|---|---|
| 1 | **Tax money** | Plan 4 Task 8 (estimated tax dates), plus new settings: the CPA's amount for each due date, a set-aside rate, and the tax account (Mercury Savings) | Extend Task 8 rather than add a new plan. 1040-ES dates apply to the owner personally; show "Paying it from the business is a question for Priya." Maslow never calculates tax. |
| 2 | **The letter** (one thing / all clear / can't tell yet) | Plan 3 Phase C2 (daily sync, "Sync now"); a new heads-up engine: fixed signal order, one-a-week budget, per-account "data through" | "Can't tell yet" still matters here: sync only runs while the Mac app is open, so a closed week makes the data stale. |
| 3 | **Weekly check-in ranked by impact** | Plan 2 cleanup tasks, Plan 3 AI suggestions | Owner pay is always asked, never guessed: payroll salary vs distribution vs a transfer to savings. That matters most for an S-corp. Keep "Personal" as an answer. |
| 4 | **Ahead** (6 weeks, room above cushion, heads-up record) | A new forecast engine: recurring bills and payroll, each client's payment rhythm from invoices or deposits, the card statement cycle; a cushion setting; a heads-up log with outcomes | "Room above your cushion" never says salary or distribution. |
| 5 | **Check a purchase** | The same forecast engine | The new-monthly-cost mode covers a first hire; contractor vs employee goes to the CPA list. |
| 6 | **Year-end facts for the CPA** | Plan 4 Tasks 6–7 (year-end checklist, CPA package) | Officer salary and distributions so far this year, shown as facts plus questions for Priya. This is the safe version of the market's biggest gap: an explained "pay yourself and taxes" picture from your own books. |

### Deferred to the Schedule C iteration
- The monthly-upload cadence and the "after each upload" letter.
- "What we can see yet" gates, and the today's-balance input.
- The 25–30% general guide; until then the S-corp uses the CPA's numbers.
- The batch review sized for 40–150 rows per statement. The S-corp's weekly volume fits 3 questions plus a few routine items.

## Still open (owner decisions)
1. ~~Who is the next iteration for~~: decided, S-corp first (above).
2. **Name** of the Money tab: "Ahead" or "Money".
3. **The weekly email or notification:** off by default, or offered once after the first month?
4. **Cadence:** one item a week, or one per upload? Test both.
5. **Validation:** paper-test the 5 screens with 5–8 owners from the demo group, at least half of them Schedule C file uploaders. Measure two things: can they say what Maslow checked, and did any line read as an instruction?
