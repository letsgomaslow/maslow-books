# Current UI audit: Maslow Books (Nov 2026)

Walked through live at 1440×900: Home, Transactions (+ entry side panel, category picker), Cleanup tasks, Profit & loss.
Code: `packages/books-ui/src/theme/app.css` (2,629 lines).

## By the numbers
| Signal | Count |
|---|---|
| CSS transitions | **1** (a 120ms chevron rotate) |
| `@keyframes` animations | **0** |
| `prefers-reduced-motion` rules | 0 (nothing to reduce) |
| Dark mode | none |
| Nav items in sidebar | 14 (6 are report sub-items) |

## What it does well (keep)
- Fast, dense and honest. Every number is real and traceable to an entry; it's the right engine.
- Keyboard shortcuts exist on Transactions; side panel keeps list context.
- Period picker and ledger switcher are always visible.

## Where it feels "reverse-engineered"
1. **Every screen is a table.** Home is three bordered cards of tables-in-cards; Cleanup tasks is a 112-row table with four identical buttons per row (`Open · Post correcting entry · Dismiss · Mark resolved`). No hierarchy says "do this one first".
2. **No narrative.** Home shows `Net cash flow −298.85` and `Uncategorized balance 354.17` with the same weight. It never says what changed, why, or what to do.
3. **Chrome over content.** The top bar stacks `This month · Last month · This year · Custom` + a 12-month strip + ledger dropdown + "Closed through" + Businesses. Five controls before any data.
4. **Zero feedback.** Categorize a transaction: the cell text swaps. No confirmation, no progress, no sense of "inbox shrinking". Closing a month has no moment.
5. **Flat visual language.** Grey sidebar, white canvas, 1px borders, one accent colour. Numbers aren't set in tabular figures with emphasis; negatives are just a minus sign.
6. **Reports are spreadsheets.** P&L opens on 12 columns of mostly `—`. No chart, no variance, no "what moved".
7. **Jargon-forward.** "Uncategorized balance", "Post correcting entry", "Card payments posted to the card liability" — accountant language for a founder audience.
8. **Navigation is a file tree.** 14 sidebar items; Reports is a folder of 5. No ⌘K, no search-everything.

## The opportunity in one line
The ledger engine is trustworthy; the UI should make the founder *feel* that trust: show a calm daily brief, turn cleanup into a fast inbox you can clear, and turn closing a month into a moment.
