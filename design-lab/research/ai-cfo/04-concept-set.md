# AI CFO inside Coach: concept set v1 (Nov 23, 2026)

Synthesis of [01 market landscape](01-market-landscape.md), [02 AI UX patterns](02-ai-ux-patterns.md) and [03 design-thinking ideation](03-ideation.md). Option B, "Coach", is the chosen direction. All names and numbers are fictional (Fernhill Labs).

## The idea in one line
**The CFO habits, without the CFO.** Maslow doesn't add a chat window called "AI CFO". It adds a CFO's habits to the surfaces Coach already has: the letter, the weekly check-in, Coming up, wrap-up and the tax steps. Each habit is to look ahead, set money aside, notice what changed, and prepare things for you to send.

Why this shape:
- **The ICP:** solo owners getting by don't want to learn finance or start a conversation. They want to be told the one thing that matters, with the number behind it (03 §1).
- **The market gap:** no product explains "pay yourself and your taxes" from the owner's own books, or answers "can I afford it?" looking forward, for a solo owner (01 §4). Those two decisions are where a CFO changes outcomes.
- **What users complain about:** AI that's confidently wrong, AI you can't turn off, and reviewing 100% of what it did (01 §3). That rules out auto-pilot and chat-first.
- **The UX evidence:** chat as the front door, personas, sparkle icons and percentages for confidence all erode calibrated trust with money (02).

## Four ways the CFO shows up, from least to most initiative

| Mode | What it means | Owner effort | Examples |
|---|---|---|---|
| 1. **Quiet work** | Files, matches, learns and checks in the background. Nothing changes the books without a confirmed answer or an owner-written rule. A receipt of what was filed is available but never pushed. | None | Vendor memory, transfer matching, recurring-bill detection, staged-import checks |
| 2. **Heads-up** | At most **one** unprompted item a week, plus up to **3** check-in questions. An "all clear" that names its checks is a valid outcome. | Read for 10 seconds | Monday letter, put-aside note, lean weeks, late payer, leak, W-9 |
| 3. **Tools you pull** | Short forms that return one screen. No thread, no typing back and forth. | A few taps | Can I afford it?, Pay-yourself range, Search or ask |
| 4. **Drafts for others** | Maslow prepares; the owner edits and sends from their own email or bank. Maslow never contacts anyone and never moves money. | Review and send | Payment reminder, W-9 request, accountant cover note |

## The concepts

| # | Concept | Mode | Lives in Coach | The CFO job it covers |
|---|---|---|---|---|
| 1 | **Monday letter: one thing, or all clear** | Heads-up | Home headline, phone home | Weekly "how are we doing" |
| 2 | **Questions ranked by what they change** | Heads-up | Weekly check-in, plus "Why this one first" | Clean books with minimum effort |
| 3 | **Put-aside note** | Heads-up | Under the letter's numbers, the Jan 15 row, Taxes step 2 | Tax set-aside and estimates |
| 4 | **Lean-weeks heads-up** | Heads-up | A dated Coming up row; escalates to a short-month plan | Cash forecast and runway |
| 5 | **They usually pay by now** | Heads-up + draft | Coming up row with a reminder to copy | Collections |
| 6 | **Leak check** | Heads-up | One line at wrap-up; yearly subscription sweep as a question | Expense creep |
| 7 | **W-9 before the line** | Heads-up + draft | Check-in question, then Taxes step 3 | 1099 compliance |
| 8 | **Can I afford it?** | Tool | "Check a purchase" row at the end of Coming up | Big-purchase timing |
| 9 | **Pay-yourself range** | Tool / surfaced at wrap-up | Wrap-up done screen, Coming up | Owner pay |
| 10 | **December moves** (new, from the market gap) | Heads-up, once a year | Taxes step 4, early December | Year-end levers: salary/distribution split, retirement contribution, equipment timing |
| 11 | **Accountant cover note** | Draft | Taxes steps 4–5 | CPA hand-off |
| 12 | **Search or ask** (replaces "Ask about your money") | Tool | The header button | Ad-hoc questions |

### Notes on the two new or changed concepts
**10. December moves.** This closes the market's biggest gap without giving tax advice: Maslow turns the year-end levers into **questions for your accountant, with your numbers attached**.
- Example copy:
  > Before December 31, three things are worth a 15-minute call with Priya. We've put the numbers she'll ask for in one place.
  > - **Your pay split:** salary $54,000, distributions $30,000 so far.
  > - **A retirement contribution:** possible before year-end. The amount depends on your salary.
  > - **The $2,400 laptop:** it's planned for December.
  >
  > **Send these to Priya** · **Not this year**
- Maslow never computes the tax effect. It shows the facts and the questions, and the owner or CPA decides.

**12. Search or ask.**
- **What it does:** you type a question and get one answer card. Every figure links to the entries behind it, and there are a few suggested follow-ups as buttons.
- **What it doesn't do:** there's no persona, no "I", and no running thread. A new question replaces the card.
- **Where it sits:** in the header, styled like search, not as a chat bubble on Home.

## Rules for the whole CFO
1. **Attention budget:** one unprompted item a week, plus 3 questions. Everything else waits on a screen the owner opens.
2. **Arithmetic, not advice:** tax rates, due amounts and the salary split come from the owner or the CPA, labelled with who set them ("Priya set 25% on Feb 12"). Maslow does the sums and shows its method.
3. **Every forward-looking number states its "if"**, and shows a range when timing varies.
4. **Drafts, never sends. Notices, never moves money.** Read-only toward Mercury.
5. **Nothing changes the books silently.** Answers and owner-written rules only, each with Undo and a logged "why".
6. **Works with AI off.** Most of the value is arithmetic, timing and silence. A model only reads documents and, optionally, smooths wording. Figures are always inserted from the ledger.
7. **Every number links to its entries.**
8. **Dismissing teaches.** Every item offers "Don't tell me about this". After three dismissals a signal goes quiet and its threshold rises.
9. **No scores, streaks, grades, peer benchmarks, credit offers or praise words.** The one celebration is the month's wrap-up.
10. **The CFO publishes its own accuracy:** "Our last 8 heads-ups were within $1,200."
11. **Speak as a tool:** "we" and the owner's name, facts before judgements, and bad news led by the next step.

## Name and positioning
- **In the product:** no persona and no "AI" or "CFO" label. The proactive items are **heads-ups**, and their settings are **Heads-up** (set-aside rate, tax account, cushion).
- **In marketing:** "The CFO habits, without the CFO."
- **Positioning:** "Maslow Books does the money thinking a CFO would: what's coming, what to set aside, what you can afford. It takes a few lines a week, and it stays quiet when nothing needs you."

## What we are deliberately not building
- A chat window as Home, or a named AI character.
- Auto-pilot categorization that's on by default; autonomy only grows through rules the owner writes.
- Tax calculation or a tax conclusion in Maslow's voice.
- Moving money, paying bills, contacting clients or offering credit.
- Spending judgements on discretionary costs (meals, coffee).

## Fixes to the Coach screens that this work surfaced
- **Tax estimate:** "We worked it out from your profit" becomes "Priya's estimate" or "your 25% rate × profit", with its source shown.
- **1099 threshold:** $2,000 for 2026 payments, not $600.
- **Card mask:** use the Summit card ••4021; ••4410 is savings.
- **Owner's name:** use the seed's owner, Jordan, not Sam; Sam Patel is a contractor in the seed data.
- **Headline:** "October was a good month" becomes the factual "October: you kept $12,240, $2,100 more than September".
