# AI CFO inside Coach: design-thinking ideation

**As of 2026-11-23.** This is design research. No code changes. It builds on direction **B, "Coach"** (`design-lab/README.md`), the Coach screens in `directions/project/` (`Main`, `B-Question`, `B-Taxes`, `B-Phone`), the product rules in `research/roadmap-and-goals.md`, and the data and AI the prototype already models (`prototype/js/core/ai.js`, `prototype/CONTRACT.md`).

**Privacy:** every person, business and number in this file is fictional. Examples use the Fernhill Labs fixture (an S corporation design studio) and the numbers already shown on the Coach screens.

**The brief, in one line:** the owner wants an AI CFO for solo owners who are just getting by. It has to be useful, not forceful. It must not force AI features and must not feel like a chatbot.

---

## 0. Constraints this work respects

These come from the roadmap's anti-goals and the prototype contract. Every idea below was checked against them.

| Rule | Where it comes from | What it means for an "AI CFO" |
|---|---|---|
| Automation never changes the books silently | Anti-goals §1.5; CONTRACT "Product rules" | The CFO can suggest, prefill and remember. Posting still goes through review. |
| Read-only toward Mercury; payments are a non-goal | Anti-goals; §5.5 | "Do it for me" means **drafting, preparing and noticing**, never moving money or sending anything. |
| Tax mappings are not advice; "Maslow Books doesn't calculate tax" | Anti-goals; Plan 4 Estimated tax dates card | The CFO does **arithmetic on numbers the owner or CPA supplies**. It never works out tax owed. |
| AI providers are off until the owner turns one on | Decision 8; §4.8 | Every top idea must work with **no AI provider**. A model is optional, for reading files and smoothing wording. |
| Every categorization shows its Why | Goal 4; CONTRACT | Every CFO number links to the entries behind it and says how it was worked out. |
| Tax screens carry the disclaimer verbatim | Plan 4 | "Suggested mapping, not tax advice. Review it with your tax professional." |

### Fixture used in every example (Fernhill Labs, Coach's numbers taken as canon)
- **Today:** Monday, Nov 23, 2026. The owner is greeted as **Sam**. The CPA is **Priya Shah, CPA**.
- **October:** $33,300 in from 3 clients, $21,060 out, **$12,240 kept** ($2,100 more than September). **Profit Jan–Nov: $118,400.**
- **Accounts:** Mercury Checking ••7730, **$24,800**; Mercury Savings ••4410, **$3,100**, which is the tax set-aside; Summit Rewards Card ••4021.
- **Usual monthly costs:** about $21,000. Payroll through Orbit Payroll runs on the 15th and the last day of the month.
- **Cushion:** $15,000, which Sam chose as "about 3 weeks of costs" (a new setting; see idea 6, the lean-weeks heads-up).
- **Clients:**
  - Paloma Health: $11,000 retainer, usually paid by the 7th.
  - Brightwater Co.: $7,800, usually paid around the 18th.
  - Juniper Studio: invoice #1046 for **$14,500**, sent Nov 2. They usually pay about 22 days after an invoice.
  - Northlight Co.: $8,200 retainer, paid August to October. **No November payment.**
- **Taxes:**
  - **$4,200** is due Jan 15 (the amount on Priya's estimated-tax voucher), with **$3,100** set aside.
  - The set-aside rate is **25%**, set by Priya.
- **Contractors:**
  - Ivy Okafor, an individual paid by bank transfer: $1,650 so far.
  - Ada Contracting, an LLC.

---

## 1. Empathize: three proto-personas

These are assumptions to test with the fellow entrepreneurs in the demo group. They are not research findings yet.

### P1. Nadia Brooks, freelance brand designer on an S-corp
Nadia Brooks Design LLC elected S-corp status last year. She has 4–6 clients, and money in swings from $9,000 to $22,000 a month. Her CPA told her to run a small salary through a payroll service. Beyond that, she pays herself "when checking feels full": sometimes $1,500, sometimes $8,000.

- **Money anxieties:**
  - "Is the money in checking actually mine, or is some of it the IRS's?"
  - "Am I doing the salary-versus-distribution thing wrong? Will that get me audited?"
  - One client is about 40% of her income, and she knows it.
  - Quarterly estimates. Last April she paid one from the wrong account.
- **What she checks, and when:**
  - Her bank app most mornings, for the balance only.
  - Open invoices on Fridays.
  - The P&L never.
  - Her CPA's email in February, with dread.
- **What she avoids:**
  - the card statement and receipts;
  - logging in to the payroll service;
  - anything called "reconcile";
  - thinking about retirement.
- **"A CFO" in her words:** "Someone who tells me how much of what's in checking I can actually take, and taps me on the shoulder before I mess up taxes. Not someone who shows me charts."

### P2. Marco Diaz, solo electrician with lumpy income
Diaz Electric is a single-member LLC that files Schedule C. One month brings a $14,000 panel upgrade and the next brings $3,000. He buys materials on the card up front, and customers pay 30–60 days later. On big jobs he pays a helper by bank transfer. He also has a van loan and gets surprise repair bills.

- **Money anxieties:**
  - Covering materials before the customer pays.
  - "What if the van dies this month?"
  - Last April he owed $9,000 and didn't have it, so he paid a penalty.
  - Not knowing whether a job actually made money after materials.
- **What he checks, and when:**
  - His balance at the supply-house counter, before he buys.
  - Who owes him, when he's chasing payment by text.
  - Nothing else until April.
- **What he avoids:**
  - sitting at a computer;
  - spreadsheets;
  - estimated taxes;
  - the helper's paperwork ("the 1099 thing").
- **"A CFO" in his words:** "Somebody who texts me 'hold off on the new ladder, the Hollins job hasn't paid yet.' And tells me what to put away so April doesn't wreck me."

### P3. Tamsin Hale, year-one e-commerce founder
Saltmarsh Goods sells hand-poured candles online and at weekend markets. Tamsin is a sole proprietor (Schedule C) who left a salaried job eight months ago. Storefront payouts arrive weekly, net of fees. She buys wax and jars in bulk, and the holiday season brings in about half the year's sales. She has never heard of estimated tax.

- **Money anxieties:**
  - "Am I making money, or just moving it around?"
  - "Is there a tax bill coming that I don't know about?" (Yes.)
  - How many months her personal savings will last.
  - Whether to buy 2,000 jars to get the bulk price.
- **What she checks, and when:**
  - The storefront sales dashboard daily, because it feels good.
  - Her bank weekly.
  - Costs never.
- **What she avoids:**
  - accounting words ("COGS? accrual?");
  - the whole topic of tax;
  - asking "dumb questions" of an accountant she doesn't have yet.
- **"A CFO" in her words:** "Someone who explains it like I'm smart but new. Tell me if the holiday rush actually paid off, and what I owe before I spend it."
- **Feasibility note:** storefront payouts arrive as net deposits, and payment-processor feeds are a non-goal (§5.5). So ideas that need gross sales or inventory counts score low on feasibility.

### What the three have in common (empathy synthesis)
1. **They check the balance, not the books.** The balance is the one number they trust. A CFO's first job is to turn that balance into "how much of this is actually yours".
2. **Their anxiety is about the future, but bookkeeping is about the past.** They worry about the next six weeks and next April. Coach today mostly explains last month.
3. **They avoid whatever makes them feel stupid or guilty:** jargon, scores, streaks, red numbers without a way out.
4. **Tax is what forces the issue.** The April shock and the 1099 scramble are what they remember. The CPA is a once-a-year stranger they want to look organized for.
5. **Decisions happen away from the desk:** at the supply counter, on a client call, at a market stall. Any help at the moment of decision has to fit on a phone and take seconds.

---

## 2. Map the year

**Legend:**
- **Anxiety:** High / Med / Low.
- **◆** marks a decision where a CFO's advice changes the outcome. The right-hand column says how.
- **Signal** says whether the app's data can see the moment.

### Recurring moments
| Cadence | Moment | Anxiety | ◆ Decision, and what good advice changes | Signal in the data? |
|---|---|---|---|---|
| Weekly | A client payment lands | Low (relief) | ◆ How much of it is mine and how much is the taxes'? Setting it aside now prevents the April shock. | Yes: income deposits |
| Weekly | Charges pile up on the card | Low | None. Just keep up. | Yes |
| Weekly | Coach check-in (2–3 questions) | Low | None. Answers make tax time cheaper. | Yes |
| Weekly | "Can I buy this?" at the counter or checkout | Med | ◆ Buy now or after the next payment? Advice prevents a shortfall on payroll or rent day. | Partly: owner-initiated |
| Monthly, 1st | Rent, subscriptions, loan payment | Med | Quiet price rises are spotted. | Yes: recurring outflows |
| Monthly, 15th / last | Payroll (S-corp) | Med | ◆ Is checking enough on payroll day? | Yes |
| Monthly | Card autopay | Med | ◆ The autopay is bigger than checking will be that day. | Yes: card cycle |
| Monthly | Invoices sent and chased | **High** (lumpy earners) | ◆ When to chase, and how. Earlier chasing shortens a cash gap. | Yes: invoices, deposit rhythm |
| Monthly | Wrap up the month | Low | None. Locks the numbers. | Yes: close |
| Monthly | Pay yourself | **High** (S-corp confusion, guilt) | ◆ How much is safe, and is it salary or a distribution? Advice prevents over-drawing and gives the CPA clean records. | Yes: cash, owner-pay ledgers |
| Quarterly | Estimated tax: Apr 15, Jun 15, Sep 15, Jan 15 | **High** | ◆ Is the money there, and where is it paid from? Penalties are avoided. | Yes: dates, set-aside balance |
| Quarterly | Look back at the quarter | Low | ◆ Client mix and pricing, a growth decision. | Yes |
| Quarterly | Sales tax (e-commerce) | Med | Out of scope: no sales data by state | No |

### The tax season and the calendar year
| When | Moment | Anxiety | ◆ Decision |
|---|---|---|---|
| December | Year-end purchases, a holiday-season cash swing, retirement questions | Med | ◆ Buy equipment in December or January? It changes which tax year it hits; that's the CPA's call. ◆ Does a big profit year mean a question for the CPA about retirement accounts? |
| Jan 15 | Q4 estimated tax | **High** | ◆ Is the set-aside complete? |
| Feb 1, 2027 | 1099-NEC to contractors (Jan 31 falls on a Sunday) | **High** | ◆ Are W-9s collected? Asking in January is when it hurts. |
| Feb–Mar | Send the books to the CPA | **High** (dread, feeling judged) | ◆ Which unusual items to explain up front. Fewer CPA questions, so a lower fee. |
| Mar 15 | 1120-S / 1065 returns (Nadia) | **High** | ◆ File, or file an extension? |
| Apr 15 | Schedule C and personal returns (Marco, Tamsin); Q1 estimated tax | **High** | ◆ Is the money there? |
| Sep 15 / Oct 15 | Deadlines for extended returns | Med | None |

**The year's anxiety curve:** Jan **High** · Feb Med · Mar **High** · Apr **High** · May Low · Jun Med · Jul Low (slow for many) · Aug Low · Sep Med · Oct Low · Nov Low · Dec Med.

### Life events (unscheduled, and where a CFO matters most)
| Event | Anxiety | ◆ What good advice changes | Signal? |
|---|---|---|---|
| **Big client lost** (for example, Northlight Co. stops) | **High** | ◆ How long the cushion lasts at the new run rate, and what to cut or chase first | Yes: a recurring deposit stops |
| **Slow month** | High | ◆ Use savings or cut back? Is it seasonal (it happened last July too)? | Yes, with a year or more of history |
| **First big month** | Low (euphoria) | ◆ Don't spend the tax money. Set it aside before you celebrate. | Yes |
| **Buying equipment** (a van, a laptop) | Med | ◆ Cash or loan? Now or after the next payment? Which tax year? (CPA) | Partly: owner-initiated |
| **First hire or first helper** | Med | ◆ Contractor or employee is a legal question for the CPA. What does it cost per month? Does it trigger a W-9 or 1099? | Partly |
| **Taking a loan or line of credit** | Med | ◆ Can the monthly payment be covered in a slow month? | Partly |
| **Raising prices** | Med | ◆ Which client is under-priced? Needs time data. | Weak |
| **Changing entity** (an S-corp election) | Med | ◆ Strictly the CPA's call. The CFO collects the numbers. | Yes (profit level) |

---

## 3. Define

### Jobs to be done
1. **When a client pays me,** I want to know how much of it is really mine, **so I can** spend without fearing the tax bill.
2. **When I'm about to spend a big amount,** I want to see quickly what it does to the next few weeks, **so I don't** come up short on payroll or rent.
3. **When money is going to be tight,** I want to know early enough to do something, **so I'm not** choosing between bills at the last minute.
4. **When I want to pay myself,** I want a safe range that fits my kind of business, **so I'm not** guessing or breaking a rule I don't understand.
5. **When a client is late,** I want to know it's late *for them* and have the words ready, **so I can** ask without feeling awkward.
6. **When a tax date comes,** I want the money already there and the forms already prepared, **so I don't** pay penalties or panic.
7. **When I pay a helper,** I want the paperwork collected while it's easy, **so** January isn't a scramble.
8. **When I hand my books to my accountant,** I want to look organized and answer their questions in advance, **so** it costs less and I don't feel judged.
9. **When costs creep up quietly,** I want someone to notice for me, **so** small leaks don't eat a thin margin.
10. **When nothing is wrong,** I want to be told so with confidence, **so I can** stop worrying and get back to work.

### How might we…
1. HMW turn the bank balance owners already check into **"what's actually yours"**?
2. HMW warn about the next six weeks **without manufacturing anxiety**?
3. HMW make the AI's best work **invisible**, so the owner just notices fewer questions?
4. HMW help with tax money **without Maslow calculating tax or giving tax advice**?
5. HMW be present at the **moment of decision**, often on a phone and away from the desk, without becoming a chat?
6. HMW make **"nothing needs you"** a message owners trust?
7. HMW let **the CPA's judgment** flow into everyday numbers, all year?
8. HMW deliver "do it for me" when Maslow **can't move money or send messages**?
9. HMW make the CFO fully useful to an owner who **pays $0 for AI**?
10. HMW teach a year-one owner the money calendar **without a lecture**?

---

## 4. Diverge: 46 ideas across 10 frames

No chat box is the main surface for any of them. Ideas marked *(rejected by rules)* are kept to show the boundary.

### A. Invisible AI (no UI at all)
- **A1. Shrinking check-in.** Every answer becomes a rule or vendor memory. The weekly question count falls, and the letter notes it: "2 questions this week, down from 7 in September."
- **A2. Statement-gap finder.** It notices that a CSV or PDF account hasn't been imported through month-end. At wrap-up it asks for that one file and reads it.
- **A3. Tax-line sanity check.** Categories are checked against the tax mapping in the background. Mismatches become year-end questions, never nags.
- **A4. Money dates in your own calendar.** An `.ics` feed of tax dates, payroll days and expected client payments, so the owner never has to open the app to remember.
- **A5. Payout gross-up.** Learns a storefront's fee rate from one question, then splits each net payout into sales and fees.

### B. The ritual (the weekly check-in)
- **B1. Monday letter: one thing, or all clear.** The Home letter carries at most one decision. If there's none, it says so and lists the checks it ran.
- **B2. Questions ranked by what they change.** The check-in picks the 3 questions with the most money and tax impact. The rest wait.
- **B3. Two-minute promise.** A hard cap of 3 questions and the time shown up front. "Finish later" carries no guilt: no streaks, no badges.
- **B4. Monthly wrap-up note.** After "Wrap up October": three lines on what the month means, plus one choice for next month.
- **B5. Friday receipt.** "This week Maslow filed 41 transactions and matched 3 receipts. You answered 3 questions." Each item has an Undo link.

### C. The moment of decision
- **C1. Can I afford it?** The owner enters an amount and a date and sees what the purchase does to the next six weeks.
- **C2. Pay-yourself range.** After wrap-up: "You could take up to about $X and stay above your cushion." Worded as a draw or a distribution to suit the business type.
- **C3. Hire math.** What a helper at $X a month costs, and how many months current profit supports it. Contractor versus employee goes to the CPA.
- **C4. Equipment-timing note.** Buying in December or January changes the tax year. Added to the CPA questions, not decided by Maslow.
- **C5. Rate check.** Revenue per client per hour, to spot under-priced work. Needs time data the app doesn't have.

### D. Money emergencies
- **D1. Lean-weeks heads-up.** A six-week look-ahead. It speaks up only when the low point drops below the cushion.
- **D2. Short-month plan.** When cash is under two weeks of costs: what's due, who owes you, which costs can move, and drafted asks.
- **D3. They usually pay by now.** An invoice or retainer is late *for that client*. A friendly reminder is drafted for the owner to send.
- **D4. Autopay collision.** "Thursday's card autopay is bigger than checking will be."
- **D5. Lost-client replan.** A regular client's payments stop. It shows the new monthly run rate and how long the cushion lasts.

### E. Taxes
- **E1. Put-aside note.** On each income deposit: "At your 25% rate, that's $X for taxes." It closes itself when the transfer to the tax account shows up.
- **E2. W-9 before the line.** A payee approaching the 1099-NEC threshold prompts a W-9 request in November, not in January.
- **E3. Year-end questions, prefilled.** The six year-end questions arrive with draft answers taken from the data ("We saw $2,400 at Orchard Computers. Equipment?").
- **E4. Catch-up plan.** If the set-aside is short three weeks before a due date, the gap is spread over the expected deposits.
- **E5. Deduction prompts.** Home office, vehicle and phone questions, once a year, to bring to the CPA.
- **E6. Personal-charge spotter.** Likely-personal charges on the business card become a check-in question.

### F. Growth
- **F1. Client-concentration line.** Once a quarter: "Paloma Health was 31% of money in."
- **F2. Seasonality memory.** "Your slowest months are usually January and July." Needs a year or more of history.
- **F3. First-big-month guard.** A record month leads with what's actually yours after taxes, before you celebrate.
- **F4. Profit by client.** Uses tags to show margin per client or per job.

### G. The accountant relationship
- **G1. Accountant cover note.** A one-page factual summary of the year, its unusual items and the owner's questions, drafted for the CPA package.
- **G2. Questions for Priya.** The owner parks a question next to the numbers it's about. Questions are collected into the package, not sent.
- **G3. CPA-set numbers.** The CPA sets the set-aside rate, the salary note and the cushion. The UI says "Priya set this."
- **G4. CPA comments become check-in questions.** A comment like "Was this the Juniper client trip?" turns into a tap-to-answer question.

### H. "Do it for me" agents
- **H1. Draft, don't send.** Reminders and W-9 requests drafted in the owner's voice, for the owner to copy.
- **H2. Always-ready package.** The CPA package is kept "ready through last month" all year.
- **H3. Auto-move tax money to savings.** *(Rejected by rules: it moves money, and Maslow is read-only toward Mercury.)*
- **H4. Auto-categorize everything without asking.** *(Rejected by rules: no silent changes to the books.)*

### I. The $0-budget owner
- **I1. Fee and overdraft catcher.** "You've paid $85 in wire fees this year."
- **I2. Subscription sweep.** Once a year: "You pay for 7 subscriptions, $412 a month. Still using them all?"
- **I3. Price-creep alert.** A recurring vendor's price rose 15% or more (the prototype's `anomalies()`).
- **I4. One-number phone home.** "Yours to spend: $X." This borrows option C's core.

### J. What a great bookkeeper friend would text you
- **J1. Milestone heads-up.** "Profit passed $100,000 this year. Retirement accounts are worth asking Priya about before Dec 31."
- **J2. Good-news text.** "First month over $12,000 kept." A single quiet acknowledgment.
- **J3. "You haven't paid yourself in 2 months. On purpose?"** Spots an irregular-pay pattern.
- **J4. The one-question notification.** A single answerable question with three tap answers on the lock screen.

---

## 5. Converge

### Scoring anchors
| Score | Usefulness to a just-getting-by owner (U) | Non-forcefulness (N) | Feasibility with the app's data (F) |
|---|---|---|---|
| **5** | Changes a decision with real money, or prevents a penalty or a cash crunch | Owner-pulled, or rides a moment the owner already has. Silent when nothing matters. | Computable today from bank transactions, categories, invoices, receipts, close and tax mapping, **with AI off**. A number the owner types once (a rate, a cushion) counts as available, not missing. |
| **3** | Saves time or a small amount of money | Proactive, but rare and easy to dismiss | Needs data the app only partly has (invoice sync is unplanned, tags, ongoing owner input), or a model to work at all |
| **1** | Nice to know | Interrupts, demands a new habit, or acts for the owner | Needs data the app doesn't have (personal finances, gross processor sales, time tracking, market data) or breaks a product rule |

### Scores for every idea
| # | Idea | U | N | F | Total |
|---|---|---|---|---|---|
| A1 | Shrinking check-in | 3 | 5 | 5 | 13 |
| A2 | Statement-gap finder | 4 | 4 | 4 | 12 |
| A3 | Tax-line sanity check | 3 | 5 | 4 | 12 |
| A4 | Money dates in your calendar | 3 | 5 | 4 | 12 |
| A5 | Payout gross-up | 3 | 4 | 2 | 9 |
| **B1** | **Monday letter: one thing, or all clear** | 4 | 5 | 5 | **14** |
| **B2** | **Questions ranked by what they change** | 4 | 5 | 5 | **14** |
| B3 | Two-minute promise | 3 | 5 | 5 | 13 |
| B4 | Monthly wrap-up note | 4 | 4 | 5 | 13 |
| B5 | Friday receipt | 3 | 5 | 5 | 13 |
| **C1** | **Can I afford it?** | 5 | 5 | 4 | **14** |
| **C2** | **Pay-yourself range** | 5 | 4 | 4 | **13** |
| C3 | Hire math | 4 | 5 | 3 | 12 |
| C4 | Equipment-timing note | 3 | 4 | 4 | 11 |
| C5 | Rate check | 3 | 3 | 2 | 8 |
| **D1** | **Lean-weeks heads-up** | 5 | 4 | 4 | **13** |
| D2 | Short-month plan | 5 | 3 | 4 | 12 |
| **D3** | **They usually pay by now** | 5 | 4 | 4 | **13** |
| D4 | Autopay collision | 4 | 4 | 4 | 12 |
| D5 | Lost-client replan | 5 | 4 | 4 | 13 |
| **E1** | **Put-aside note** | 5 | 4 | 5 | **14** |
| **E2** | **W-9 before the line** | 4 | 5 | 5 | **14** |
| E3 | Year-end questions, prefilled | 4 | 5 | 4 | 13 |
| E4 | Catch-up plan | 4 | 4 | 5 | 13 |
| E5 | Deduction prompts | 4 | 3 | 2 | 9 |
| E6 | Personal-charge spotter | 3 | 4 | 4 | 11 |
| F1 | Client-concentration line | 3 | 4 | 5 | 12 |
| F2 | Seasonality memory | 4 | 4 | 3 | 11 |
| F3 | First-big-month guard | 3 | 4 | 5 | 12 |
| F4 | Profit by client | 3 | 4 | 3 | 10 |
| **G1** | **Accountant cover note** | 4 | 5 | 4 | **13** |
| G2 | Questions for Priya | 3 | 5 | 4 | 12 |
| G3 | CPA-set numbers | 4 | 5 | 4 | 13 |
| G4 | CPA comments become questions | 3 | 5 | 5 | 13 |
| H1 | Draft, don't send | 4 | 4 | 4 | 12 |
| H2 | Always-ready package | 3 | 5 | 4 | 12 |
| H3 | Auto-move tax money *(rejected)* | 5 | 2 | 1 | 8 |
| H4 | Auto-categorize everything *(rejected)* | 3 | 2 | 4 | 9 |
| **I1** | **Fee and overdraft catcher** | 4 | 4 | 5 | **13** |
| **I2** | **Subscription sweep** | 4 | 4 | 5 | **13** |
| I3 | Price-creep alert | 3 | 4 | 5 | 12 |
| I4 | One-number phone home | 3 | 4 | 4 | 11 |
| J1 | Milestone heads-up | 4 | 3 | 4 | 11 |
| J2 | Good-news text | 2 | 3 | 5 | 10 |
| J3 | "You haven't paid yourself" | 3 | 4 | 5 | 12 |
| J4 | One-question notification | 3 | 3 | 4 | 10 |

### How the top 10 were picked
- **Step 1.** Every idea scoring 14 goes in: B1, B2, C1, E1, E2.
- **Step 2.** For the 13s, ties were broken by a rule set **before** applying it:
  1. Higher usefulness wins.
  2. Next, an idea that works fully with AI off wins.
  3. Next, an idea that covers a moment on the year map that no higher pick covers yet wins.
  4. An idea that is really a setting or a principle becomes a **guardrail**, not a feature.
- **Merging.** Where two ideas are the same mechanism at different moments, the card carries both:
  - E4 goes into E1;
  - D5 and D4 go into D1, with D2 as D1's escalated state;
  - H1 goes into D3 and E2;
  - I1, I2 and I3 become one "Leak check";
  - E3 goes into G1.

| Step | Result |
|---|---|
| U = 5 among the 13s | C2, D1 (with D5 merged in), D3 → **8 picks** |
| U = 4 among the 13s, AI off | B4, E3, E4, G1, G3, I1, I2 all pass |
| New year-map moment | **Leak check** (I1 + I2 + I3: the monthly-costs moment, not yet covered) and **G1** (the CPA handoff; the accountant frame had no pick). E4 is the same moment as E1, and B4 shares B1's surface → **10 picks** |
| Became guardrails | G3 (CPA-set numbers), B3 (two-minute cap), B5 (activity receipt), A1 (learning from answers; Coach already has "Do this automatically") |

**Strong runners-up:**
- A2, the statement-gap finder. It matters most for P2 and P3, who import files.
- C3, hire math.
- J3, "You haven't paid yourself".

### The top 10 at a glance
| Rank | Idea | U·N·F | Moment on the year map | Needs a model? | Best for |
|---|---|---|---|---|---|
| 1 | Put-aside note (E1 + E4) | 5·4·5 = 14 | Weekly deposit; quarterly tax dates | No | All three |
| 2 | Can I afford it? (C1) | 5·5·4 = 14 | Moment of decision, life events | No (optional for "what is it") | Marco, Tamsin |
| 3 | Monday letter: one thing, or all clear (B1) | 4·5·5 = 14 | Weekly | No (optional wording) | All three |
| 4 | Questions ranked by what they change (B2) | 4·5·5 = 14 | Weekly check-in | No | All three |
| 5 | W-9 before the line (E2 + H1) | 4·5·5 = 14 | Life event: first helper; January | No | Marco, Nadia |
| 6 | Lean-weeks heads-up (D1 + D4 + D5, escalating to D2) | 5·4·4 = 13 | Payroll and autopay days; slow month; client lost | No | Marco, Nadia |
| 7 | Pay-yourself range (C2) | 5·4·4 = 13 | Monthly pay-yourself | No | Nadia |
| 8 | They usually pay by now (D3 + H1) | 5·4·4 = 13 | Monthly chasing | No (optional tone) | Marco, Nadia |
| 9 | Leak check (I1 + I2 + I3) | 4·4·5 = 13 | Monthly costs; yearly sweep | No | Tamsin, Marco |
| 10 | Accountant cover note (G1 + E3) | 4·5·4 = 13 | Tax season handoff | No (optional readable summary) | All three |

**Every top-10 idea works with no AI provider turned on.** The CFO's value is mostly arithmetic, timing and restraint. A model adds reading (receipts, statements, "what is this purchase") and wording. Neither is load-bearing.

---

## 6. The top 10 in detail

### 1. Put-aside note
**Score:** U5 · N4 · F5 = 14. **Merges:** E1 and E4 (catch-up plan).

- **Trigger:**
  - An income deposit posts (via sync or import), including an invoice payment matched to a deposit.
  - Also, 21 days before each estimated-tax date, if the set-aside is short.
- **Where it appears in Coach:**
  - one line under the three numbers in the Home letter;
  - the **Jan 15 Coming up** row, which turns into a progress line ("$3,100 of $4,200");
  - **Taxes step 2**, "Pay your next estimated tax";
  - **phone home**, under Coming up.
- **What Maslow does:**
  - Multiplies income-category deposits by the owner's set-aside rate.
  - Recognizes transfers into the account the owner marked as the tax account.
  - Tracks the gap to the next due amount.
  - When the gap is real, spreads it over the expected deposits before the due date.
- **What the owner does:**
  - Picks the rate once (or lets the CPA set it).
  - Marks one account as "my tax money".
  - Moves the money in their own bank.
- **Data:**
  - deposits with income categories (transfers, loan proceeds and refunds are excluded);
  - the tax account's transfers and balance;
  - estimated-tax dates (the Plan 4 card);
  - the due amount from the CPA's voucher;
  - **new settings**: set-aside rate, tax account.
- **Example copy:**
  > Paloma Health paid $11,000 this morning. At your 25% set-aside rate, that's $2,750 for taxes. Moving $1,100 of it to Mercury Savings ••4410 completes the $4,200 for January 15. The rest gives April a head start.
  > **Remind me Friday** · How this is worked out
  >
  > *(after the next sync)* We saw $2,750 arrive in Mercury Savings ••4410 on Dec 8. January 15 is covered.
- **Why it's not a chatbot:** it's one line attached to something that already happened. Nothing is typed, and the note closes itself when the transfer appears.
- **How it could go wrong:**
  - A rate that's too low gives false comfort and an April shock.
  - A rate that's too high starves a tight month.
  - It reads as tax advice.
  - A refund or loan deposit gets counted as income.
  - For an S-corp, the estimated tax is usually the owner's personal liability. Paying it from the business is itself a distribution.
- **Guardrail:**
  - **Maslow never works out tax owed.** The rate and the due amount come from the owner or the CPA and are shown with their source ("Priya set 25% on Feb 12").
  - With no rate, it asks: "Do you have a number from your accountant?" "Not yet" uses a placeholder labelled **"Placeholder: ask a tax professional"**.
  - Only income categories count.
  - On S-corps it adds: "Estimated tax is usually paid by you personally. Ask Priya how to pay it from the business."
  - The Plan 4 disclaimer appears on the Taxes step.

### 2. Can I afford it?
**Score:** U5 · N5 · F4 = 14.

- **Trigger:** **owner-pulled only.** A "Check a purchase against the next 6 weeks" row sits at the end of Coming up on Home and on phone home. *(Coach's Money tab has no screen yet. Putting this there would be a new surface.)*
- **Where it appears in Coach:** a short sheet with three fields: what it is (optional), about how much, and when (this week / this month / a date).
- **What Maslow does:**
  - Re-runs the six-week projection (the same engine as idea 6) with the purchase added.
  - Reports the low point and its date, with and without the purchase, and what the result depends on.
  - If the purchase looks like equipment, adds a question to the CPA list.
- **What the owner does:** decides. Optionally taps **Add it to Coming up**, so later projections include it.
- **Data:**
  - balances;
  - recurring outflows;
  - expected deposits (client rhythm or invoices);
  - card cycle;
  - tax set-aside;
  - cushion.
- **Example copy:**
  > **A $2,400 laptop on Dec 2**
  > If Juniper Studio's $14,500 arrives on their usual schedule (about 22 days after an invoice, so around now), your lowest point in the next 6 weeks is about $25,000, well above your $15,000 cushion.
  > If it's still unpaid by Dec 15, your lowest point would be about $10,500 that day, below your cushion. Buying after Juniper pays avoids that.
  > Tax side: a laptop usually counts as equipment. Whether it's deducted all in 2026 or spread over several years is Priya's call. We've added it to your year-end questions.
  > **Add it to Coming up** · Close
- **Why it's not a chatbot:** a three-field form returns one screen. There's no thread, no follow-up typing, and nothing to "talk to".
- **How it could go wrong:**
  - It reads as permission ("Maslow said yes").
  - It misses personal bills.
  - It shows false precision.
  - A "below your cushion" result feels like a scolding.
- **Guardrail:**
  - It never says yes, no or "should". It reports the low point and the condition it depends on.
  - It lists its assumptions ("Assumes payroll on Dec 15, like the last 6 months").
  - It shows a range when deposit timing varies.
  - It always says "We don't see your personal accounts."
  - It never offers credit or loans.

### 3. Monday letter: one thing, or all clear
**Score:** U4 · N5 · F5 = 14.

- **Trigger:** the first time Home opens each week, or Monday morning in an optional weekly email (off by default, under Settings → Notifications).
- **Where it appears in Coach:** the **Home letter** headline and first paragraph, and the **phone home** headline.
- **What Maslow does:** checks the signals in a fixed, published order and names at most one:
  1. money due within 14 days that isn't covered;
  2. a cash low point below the cushion;
  3. a client late *for them*;
  4. a tax or 1099 date within 30 days with something missing;
  5. a cost leak.

  With nothing to report, it writes the all-clear and lists the checks it ran.
- **What the owner does:** reads it in ten seconds. They can tap through, or tap **Don't tell me about this** to turn that signal down.
- **Data:** the outputs of ideas 1, 5, 6, 8 and 9.
- **Example copy:**
  > *(week of Nov 23)* Good morning, Sam. One thing this week: Northlight Co.'s $8,200 retainer didn't arrive in November. If it has ended, a usual month brings in about $25,100 instead of $33,300. We've updated the next 6 weeks. **It's ended** · **It's just late**
  >
  > *(week of Dec 14)* Good morning, Sam. Nothing needs a decision this week. Checking stays above your $15,000 cushion for the next 6 weeks, the January 15 tax money is all set aside, and no client payment is late for that client.
- **Why it's not a chatbot:** it's a letter, the form Coach already uses. You read it; there's nothing to type and at most one link.
- **How it could go wrong:**
  - It becomes wallpaper.
  - An "all clear" in a week that wasn't clear destroys trust.
  - A model invents or rounds a number.
  - Value words ("a good month") read as judgment.
- **Guardrail:**
  - The all-clear names its checks, so it can be shown wrong.
  - Numbers are inserted from the ledger after any wording pass and checked against it; the model never supplies a figure.
  - No praise or blame words, only factual comparisons ("$2,100 more than September").
  - At most one item per week.

### 4. Questions ranked by what they change
**Score:** U4 · N5 · F5 = 14.

- **Trigger:** the weekly check-in is assembled.
- **Where it appears in Coach:**
  - the **check-in card** on Home;
  - each **question screen**, which keeps "Why we're asking" and adds a short **"Why this one first"**.
- **What Maslow does:**
  - Ranks open items by three things multiplied together:
    - the amount;
    - how much the answer changes something (tax treatment differs between options, balance sheet versus profit, 1099 relevance, blocks a month's wrap-up);
    - uncertainty (no rule or vendor memory).
  - Asks the top 3.
  - Low-impact items wait as visible suggestions in the books.
  - **Transfers, owner pay and loans are always asked, never guessed.**
- **What the owner does:** answers up to 3, or skips.
- **Data:**
  - unreviewed entries;
  - suggestion confidence (`MB.ai.suggest`);
  - ledger types and whether the options map to different tax lines;
  - payee 1099 status;
  - what blocks the close.
- **Example copy:**
  > 3 questions this week, about 2 minutes. We picked the ones that change your numbers most: $5,000 to an account ending 7781, $312 at Bluebird Office Supply and $84.20 at Corner Bistro.
  > 9 smaller ones can wait. If they still matter when you wrap up November, we'll ask then.
  >
  > *Why this one first:* $5,000 is the largest unanswered amount, and paying yourself is recorded differently from moving money to savings.
- **Why it's not a chatbot:** plain multiple-choice cards, with the accounting term small underneath. You tap; you don't type.
- **How it could go wrong:**
  - Small items never get answered, and the month can't wrap up.
  - The owner feels quizzed.
  - The ranking buries something the CPA cares about.
- **Guardrail:**
  - A hard cap of 3 a week.
  - No item waits more than one month; anything blocking wrap-up is asked before month-end, with the count shown.
  - Skip is always allowed, and a skipped item is asked at most once more.
  - The CPA can pin a question to the top (G4).

### 5. W-9 before the line
**Score:** U4 · N5 · F5 = 14. **Merges:** H1 (draft, don't send).

- **Trigger:** a payee that looks like a person or small business, paid by bank transfer or check, reaches 75% of the year's 1099-NEC threshold: **$1,500 of $2,000 for 2026 payments** (roadmap §5.1). Card and payment-app payments are excluded, and the reason is shown.
- **Where it appears in Coach:**
  - one of the weekly **check-in questions**;
  - then **Taxes step 3**, "Send forms to your contractors", where each contractor shows a status.
- **What Maslow does:**
  - Groups payments under each payee's aliases and tracks the threshold.
  - Prepares a W-9 request for the owner to copy.
  - Once the payee is marked as a contractor, tracks "W-9 on file" and the TIN (masked).
- **What the owner does:**
  - Confirms whether the payee is a contractor.
  - Sends the request from their own email.
  - Enters the TIN.
- **Data:** payees and aliases, the paying account's kind (card or bank), entity type, the W-9 flag, and the threshold for each year.
- **Example copy:**
  > You've paid Ivy Okafor $1,650 this year, all by bank transfer. If you pay her $2,000 or more in 2026, she'll need a 1099-NEC by Feb 1. Asking for her W-9 now is easier than in January.
  > **Copy a W-9 request** · **She's a contractor and I have it** · **Not a contractor**
  > *Why we're asking:* 1099-NEC forms are due Jan 31 (Feb 1 in 2027, because the 31st is a Sunday). Payments by card or payment app don't count here; those companies report them.
- **Why it's not a chatbot:** it's one check-in question with three buttons and a draft to copy.
- **How it could go wrong:**
  - Contractor versus employee is a legal judgment.
  - Thresholds change by year.
  - TINs sent by email are a privacy risk.
  - It nags about one-off payees.
- **Guardrail:**
  - The threshold is shown with its year and the IRS source link.
  - Maslow never classifies a worker; that question goes on the CPA list.
  - The drafted request asks for the W-9 form and never puts a TIN in the message.
  - It asks once per payee, and TINs are always masked.

### 6. Lean-weeks heads-up
**Score:** U5 · N4 · F4 = 13. **Merges:** D4 (autopay collision) and D5 (lost-client replan). Escalates into D2 (short-month plan).

- **Trigger:**
  - The six-week projection's low point drops below the cushion.
  - Or a regular income stream stops, which changes the run rate.
  - Or an autopay or payroll is larger than the projected balance on its date.
- **Where it appears in Coach:**
  - a **Coming up** row dated on the low point;
  - the **Monday letter's** one thing, when it ranks first;
  - **phone home**.
  - **Escalation:** under two weeks of costs, or a payment likely to fail within 7 days, turns the row into a **Short-month plan** sheet: what's due, who owes you, what's flexible.
- **What Maslow does:**
  - Detects recurring outflows (cadence and amount band).
  - Schedules expected inflows from each client's own history.
  - Adds tax dates and planned purchases.
  - Computes the low point with a range.
  - When a client stops, asks whether it has ended before replanning.
- **What the owner does:** chooses a response or dismisses it. Can mark a recurring item as ended or moved.
- **Data:** bank history, recurring detection, invoices or deposit rhythm, card statement cycle, tax dates, cushion.
- **Example copy:**
  > *(Dec 4)* Heads-up for Dec 15: after payroll and the Summit card payment, checking could dip to about $12,900, below your $15,000 cushion, if Juniper Studio's $14,500 hasn't arrived by then. Their invoice is at 32 days; they usually pay at about 22.
  > **Show the next 6 weeks** · **Only tell me if it gets worse**
- **Why it's not a chatbot:** a forecast is a dated row in a list the owner already reads, with two buttons.
- **How it could go wrong:**
  - False alarms teach people to ignore it.
  - A false all-clear is worse.
  - It can amplify anxiety in an anxious owner.
  - Assuming a client is gone is wrong and can sting.
- **Guardrail:**
  - It fires only when the dip below the cushion is material and at least 5 days away, so there's time to act.
  - It always shows the "if".
  - It publishes its own track record in "How this works" ("Our last 8 heads-ups were within $1,200").
  - It asks rather than assumes that a client has ended.
  - It never offers credit.
  - The owner sets the cushion. The suggested default is 3 weeks of usual costs.

### 7. Pay-yourself range
**Score:** U5 · N4 · F4 = 13.

- **Trigger:**
  - After **Wrap up October**, the natural "what did I make" moment.
  - Or owner-pulled from a Coming up row, "How much can I take?".
- **Where it appears in Coach:**
  - the **wrap-up done screen** ("That's everything for October."): one line;
  - **Coming up**;
  - **phone home**.
- **What Maslow does:**
  - Works out the room: checking, minus the cushion, minus the next six weeks' net outflows, minus any tax set-aside gap, minus planned purchases. It shows this as "up to" plus the condition it depends on.
  - Uses the business type's word: **distribution** for an S-corp (kept separate from payroll salary), **owner draw** for Schedule C.
  - Keeps the year's salary and distribution totals as facts for the CPA.
- **What the owner does:**
  - Decides, and moves the money in their own bank.
  - Maslow recognizes the transfer and asks once, "Was this you paying yourself?" (the shape of Coach's question 3), then remembers the account.
- **Data:** the idea 6 projection, plus the owner-pay ledgers (officer compensation, distributions or draws) and the tax classification.
- **Example copy:**
  > October is wrapped up. Once Juniper Studio's $14,500 lands, you could take up to about $8,000 as a distribution and still stay above your $15,000 cushion through January 15. Until it lands, there's no room without dipping below.
  > So far in 2026: salary through Orbit Payroll every month, and $30,000 in distributions. Priya reviews that split each year.
  > **Remind me when Juniper pays**
- **Why it's not a chatbot:** you don't have to ask. The number is waiting on a screen you were already on.
- **How it could go wrong:**
  - An S-corp can pay too little salary relative to distributions, which draws IRS attention.
  - The owner takes the maximum every month and has nothing left for a slow month.
  - It reads as an instruction to pay yourself.
- **Guardrail:**
  - It's a ceiling, not a target.
  - It never suggests a salary amount. It shows the totals and routes the split to the CPA (G3).
  - The cushion and tax money are always protected.
  - It can be switched off ("Don't show me this").

### 8. They usually pay by now
**Score:** U5 · N4 · F4 = 13. **Merges:** H1 (draft, don't send).

- **Trigger:** an open invoice goes past *that client's* usual days-to-pay plus 5, or a recurring deposit is 5+ days past its usual day.
- **Where it appears in Coach:**
  - the **Monday letter's** one thing, or a **Coming up** row, "Waiting on Juniper Studio";
  - **phone home**.
- **What Maslow does:**
  - Learns each client's rhythm from matched invoice payments or deposit history.
  - Before speaking, checks every account and every staged import for a payment that matches.
  - Drafts a short, friendly reminder.
- **What the owner does:** copies, edits and sends it from their own email. Or taps "They said it's coming" to snooze for 7 days.
- **Data:** invoices (number, amount, date sent, client), matched payments, deposit rhythm. It works from deposit rhythm alone when the owner invoices elsewhere. Mercury invoice sync is unplanned (§5.4), which is why this scores F4.
- **Example copy:**
  > Juniper Studio usually pays in about 22 days. Invoice #1046 for $14,500, sent Nov 2, is at 32.
  > **Copy a friendly reminder** · **They said it's coming** · **Remind me Friday**
  >
  > *Draft:* "Hi Juniper team, just checking that invoice #1046 for $14,500 (sent Nov 2) reached you. Happy to resend it if that helps. Thanks, Sam"
- **Why it's not a chatbot:** it's a status row with a draft to copy. Maslow never contacts the client.
- **How it could go wrong:**
  - The client already paid into an account that hasn't synced, and the owner is embarrassed.
  - The tone hurts the relationship.
  - The owner gets nagged weekly.
- **Guardrail:**
  - It shows "last synced" and checks staged imports first.
  - It never sends anything.
  - It nudges at most once per invoice per week.
  - The draft is plain and polite, and the owner edits it.

### 9. Leak check
**Score:** U4 · N4 · F5 = 13. **Merges:** I1 (fees), I2 (subscription sweep) and I3 (price creep; the prototype's `MB.ai.anomalies()` already detects it).

- **Trigger:**
  - Monthly at wrap-up, with at most one leak.
  - A yearly subscription sweep, asked as a check-in question in a quiet week.
- **Where it appears in Coach:** a line on the **wrap-up done screen**, and a **check-in question** for the sweep.
- **What Maslow does:**
  - Finds price changes on recurring vendors.
  - Finds new recurring charges.
  - Totals bank, wire and overdraft fees for the year.
  - Spots recurring tools that overlap.
  - When the owner says they cancelled, confirms that the charges stopped.
- **What the owner does:** taps **That's expected**, **I'll look into it** or **I cancelled it**.
- **Data:** recurring detection, categories, the bank-fee ledger.
- **Example copy:**
  > Cloudline Hosting went from $118 to $139 a month on Oct 12. That's about $250 more a year; it looks like a second plan was added. **That's expected** · **I'll look into it**
  >
  > *(yearly sweep)* You pay for 7 software subscriptions, about $412 a month in all. Pixelmint Stock ($29) and Lumen Design Tools ($54) both supply design assets. Still using both? **Keep both** · **I'll cancel one**
- **Why it's not a chatbot:** one line and a two-button answer. Maslow doesn't negotiate or cancel anything.
- **How it could go wrong:**
  - It moralizes about spending ("you spend too much on coffee").
  - It nags about deliberate choices.
  - It misreads annual plans.
- **Guardrail:**
  - It looks only at recurring business costs and fees. It never comments on discretionary spending such as meals.
  - "That's expected" raises the threshold for that vendor.
  - At most one leak a month.
  - It uses no value words.

### 10. Accountant cover note
**Score:** U4 · N5 · F4 = 13. **Merges:** E3 (year-end questions, prefilled).

- **Trigger:**
  - **Taxes steps 4–5** in early January ("Answer the year-end questions", "Send everything to your accountant").
  - Also on demand after a CPA comment.
- **Where it appears in Coach:** the six-step Taxes path. The approved note becomes the README in the CPA package (Plan 4).
- **What Maslow does:**
  - Prefills the year-end questions from transactions ("We saw $2,400 at Orchard Computers on Dec 2. Equipment?").
  - Assembles a one-page **factual** summary:
    - profit;
    - unusual items: the largest one-off costs, equipment, distribution totals, loans, prior-period corrections, reclassified personal charges;
    - clients gained or lost;
    - contractor status;
    - questions the owner parked during the year (G2).
- **What the owner does:** reviews, edits, removes and approves each line, then downloads the package and shares it themselves.
- **Data:**
  - P&L;
  - entries over a size threshold;
  - the equipment, distribution and loan ledgers;
  - the prior-period corrections report;
  - the 1099 list;
  - CPA comments;
  - parked questions.
- **Example copy:**
  > **For Priya Shah, CPA · Fernhill Labs, Inc. · 2026** *(draft: Sam reviews it before it goes in the package)*
  > Profit for 2026: $131,600. Books closed through Dec 31.
  > Things you'll probably ask about:
  > - Orchard Computers, $2,400 on Dec 2. Sam's answer: a laptop used for client work.
  > - Distributions: $38,000, all to the account ending 7781. Salary through Orbit Payroll every month.
  > - Northlight Co. ended its $8,200 retainer after October.
  > - 1 prior-period correction: a July contractor payment reclassified on Aug 8.
  > - Contractors: Ivy Okafor, $2,350 (W-9 on file); Ada Contracting, $4,800 (W-9 on file).
  >
  > Sam's questions for you: Can part of the home office count? Should the January 15 payment come from the business account?
- **Why it's not a chatbot:** it's a document draft the owner edits like a form. Nothing is said "to" Maslow.
- **How it could go wrong:**
  - It states a tax conclusion ("deductible").
  - It exposes something the owner didn't mean to share.
  - A summary line is wrong.
  - A tax ID leaks.
- **Guardrail:**
  - Facts and the owner's own words only, with no tax conclusions.
  - Every line links to its entries, and the owner approves each one.
  - TINs and the EIN stay masked (owner decision O2).
  - Maslow never sends it. It travels inside the package the owner shares.

---

## 7. Rules for the whole CFO (from the merged runners-up)
1. **Attention budget:** at most one unprompted item a week (the letter's one thing) plus 3 questions. Everything else waits on a surface the owner opens. *(B3)*
2. **Arithmetic, not advice:** rates, due amounts and salary splits come from the owner or the CPA, labelled "Priya set this". Maslow does the sums and shows its method. *(G3)*
3. **Every forward-looking number states its "if"**, and shows a range when timing varies.
4. **Drafts, never sends; notices, never moves money.** Read-only toward Mercury.
5. **Nothing changes the books silently.** A weekly receipt of what Maslow filed, with Undo, is available but never pushed. *(B5)*
6. **Works with AI off.** A model is used only to read documents and, optionally, to smooth wording. Figures always come from the ledger.
7. **Every number links to its entries.**
8. **Dismissing teaches.** Every item has a one-tap "Don't tell me about this". A signal dismissed three times goes quiet, and its threshold rises. *(A1 applies the same idea to questions.)*
9. **No scores, grades, streaks or peer benchmarks, and no credit or product offers.** The one celebration stays at the month's wrap-up.
10. **The CFO publishes its own accuracy.** "How this works" shows how close past heads-ups and estimates were.

## 8. Inconsistencies found in the Coach screens (fix before user testing)
1. **Tax calculation:**
   - `Main` and `B-Taxes` say "about $4,200 … We worked it out from your profit so far this year."
   - Plan 4 says "Maslow Books doesn't calculate tax", and tax advice is an anti-goal.
   - **Proposal:** the amount comes from the CPA's voucher, or from "your 25% rate × profit", with the source shown. **This is a decision for the owner.**
2. **1099 threshold:**
   - `B-Taxes` step 3 says "paid 2 contractors over $600 this year" (2026).
   - The roadmap says **$2,000 for 2026 payments** ($600 was for 2025).
3. **Card mask:** `B-Question` question 1 says "the card ending 4410". In the prototype seed, ••4410 is Mercury Savings and the Summit card is ••4021.
4. **The owner's name:** Coach greets "Sam". The seed's owner is Jordan Reyes, and its "Sam Patel" is a *contractor*. Pick one before the screens and the prototype are joined, or a 1099 example will greet the contractor.
5. **Value words:** "October was a good month" is a judgment. Rule 9 above prefers a factual headline ("October: you kept $12,240, $2,100 more than September").

---

## 9. Positioning and name

### Should it be a named persona?
| Option | For | Against |
|---|---|---|
| **"AI CFO"** in the product | Instantly understood in marketing | Promises advice and authority that the product rules forbid (tax advice). Puts "AI" first, which the brief warns against. Invites the chatbot comparison. |
| **A named persona** (for example "Penny") | Warmth and memorability | A name invites conversation and turns the UI into a chat. It also gives the owner someone to blame for an estimate. Coach already speaks as "we", which is honest about being software. |
| **"Coach"** as the voice | Already chosen | It's the direction's name, not a feature. "Coach" also suggests being told what to do. |
| **No persona: "we" plus a name for the proactive notes** | Matches the current voice ("We worked it out", "We'll fill them in"). Quiet by design. Nothing to chat with. | Less of a marketing hook |

**Recommendation:**
- **Don't make it a persona, and don't put "AI" or "CFO" in the product UI.** Maslow Books keeps speaking as "we".
- Each proactive item is a **heads-up**. The bundle is called **Heads-up** in Settings, where the owner sets the rate, cushion and tax account.
- Keep "CFO" for marketing, framed as the habits, not the title: *"The CFO habits, without the CFO."*

### Positioning line
**"Maslow Books does the money thinking a CFO would: what's coming, what to set aside, what you can afford. It takes a few lines a week, and it stays quiet when nothing needs you."**

---

## 10. Open decisions for the owner
1. **Tax money stance** (section 8, item 1): CPA voucher and owner rate only, or keep "we worked it out"?
2. **New settings:** set-aside rate, tax account, cushion. Should onboarding ask for them, or should the first heads-up ask once, in context?
3. **Weekly email or phone notification:** off by default (recommended), or one opt-in prompt after the first month?
4. **Name:** "Heads-up" (recommended), or a different label for the bundle?
5. **Validation:** test the three personas and the top 5 ideas with 5–8 fellow entrepreneurs from the demo group. Paper versions of the letter, the put-aside note and "Can I afford it?" are enough.
