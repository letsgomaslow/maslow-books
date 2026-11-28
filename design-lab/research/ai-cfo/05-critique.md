# AI CFO concept set v1: adversarial review (Nov 23, 2026)

Review of [04 concept set](04-concept-set.md) against its sources ([01](01-market-landscape.md), [02](02-ai-ux-patterns.md), [03](03-ideation.md)), the [roadmap](../roadmap-and-goals.md) and the Coach screens (`Main`, `B-Question`, `B-Taxes`, `B-Phone`). The brief: solo owners who are just getting by, an AI CFO that is useful but not forceful, and nothing that feels like a chatbot.

**Severity:**
- **Blocker:** screens built as specified would mislead a usability test, so fix it before drawing.
- **Major:** a concept breaks, drifts into advice, or leaks attention for a large share of the ICP.
- **Minor:** worth fixing, but it won't change what you learn.

Each issue has an ID, and the checklist at the end refers back to those IDs.

## Verdict in one paragraph
The shape is right: habits in existing surfaces, no persona, drafts not sends, and arithmetic not advice. But the whole set is designed for **the owner's own business**: an S-corp with daily Mercury sync, a CPA with a voucher, $118k profit, invoices and a $15k cushion. It was then **labelled** for a different ICP: a Schedule C owner who uploads a CSV once a month, mixes personal money and has no CPA. Under the ICP's conditions:
- the weekly heartbeat has nothing new to say;
- the all-clear can pass on missing data;
- the #1 concept (put-aside) has no honest number to start from.

Re-fixture, add a data-freshness model, and re-cut the set around "after each import" before drawing screens.

---

## Blockers

| ID | Issue | Evidence | Fix |
|---|---|---|---|
| **X1** | **The test fixture is the wrong user.** Every example is Fernhill Labs, a comfortable S-corp: $118,400 profit, $24,800 in checking, payroll, a CPA with a voucher, three invoiced clients. Screens drawn on it hide every failure in Lens 1, and testers will judge a business that isn't theirs. | 03 §0 fixture; 04 header. The roadmap persona for the demo audience is "Starts blank … **Most will upload files**" (roadmap §1.3). | Add a **second fixture** and draw every priority screen on both. Suggested: a Schedule C sole prop like 03's Marco or Tamsin, with: one checking account and one card; a monthly CSV and PDF upload; 2 months of history; personal charges on the card; no invoices in the app; no CPA; a $4,000 balance; no set-aside account. |
| **X2** | **No data-freshness model.** The set assumes daily data. The Monday letter, late payer, lean weeks and per-deposit put-aside all depend on today's balance and deposits. For a monthly uploader, the newest transaction is up to ~30 days old by mid-month, and up to ~60 days old just before the next statement arrives. Even Mercury users only sync while the Mac app is open: "syncing while the app is closed" is a non-goal (roadmap §5.5). | 03 idea 1 trigger: "an income deposit posts"; idea 3 trigger: "first time Home opens each week". | Every CFO surface shows **"Checked <date> using transactions through <date>"** per account. Each concept declares a freshness gate (see the Lens 1 matrix). For file users, the heartbeat becomes **"after each import"** plus month-end, not Monday. Weekly cadence is for synced accounts only. |
| **X3** | **The all-clear can pass on missing data.** "No client payment is late" is trivially true with no invoices and no client history. "Tax money all set aside" is true against a rate nobody set. "Above your cushion" is computed from a balance three weeks old. Naming the checks (04, mode 2) doesn't help if a check had no input. | 03 idea 3, all-clear copy; 02 P1: silence must be "earned by the data and linked to it". | Three letter states, not two: **one thing**, **all clear** (lists only the checks that had enough data), and **"can't tell yet"** (names what's missing, e.g. "Your October card statement isn't in yet, so we can't check spending or the cushion"). An all-clear is never allowed while any account is past its freshness gate. |
| **X4** | **Put-aside has no honest starting number for most of the ICP.** It needs a set-aside rate, a due amount ("Priya's voucher") and a tax account. The ICP typically has no CPA, no voucher and no separate savings account. 03's fallback, an unnamed "Placeholder: ask a tax professional", is a number with no source. "January 15 is covered" claims sufficiency against a figure Maslow can't vouch for. | 03 idea 1 guardrail; 04 rule 2; persona P3 "has never heard of estimated tax". | No-CPA state: show a **labelled general range with its source**: 01 cites a 25–30% rule of thumb (Found), and 02 Part 5 #5 allows descriptive norms "sparingly and only with a real basis". The owner picks a number, and it's shown as "25%, your choice, from a general guide". Never "your rate" unless someone set it. Never "covered". With no tax account, track a **"should be put aside" running total**, with no transfer recognition. |

## Majors

| ID | Issue | Fix |
|---|---|---|
| **M1** | **The market gap was widened beyond its evidence.** 01 scopes the gaps "for a solo S-corp owner". 04 restates them as "for a solo owner". For Schedule C owners, 01's own table shows that **Found** (it has a free tier, puts tax money aside automatically into a Taxes Pocket, gives real-time estimates and takes in-app quarterly payments for Schedule C) and **Lili** (a tax bucket) already do set-aside. Found also *moves the money*. Maslow's notice-only put-aside is weaker for exactly the stated ICP. The real edges for Schedule C are "explained from your own books, from any bank" and "what's left after tax and bills". Separately, roadmap O1 makes **Form 1120-S first**, which is the owner's own case. | **Owner decision, don't settle it here:** is the next Coach iteration for the owner (S-corp, synced) or the ICP (Schedule C, file-based)? Until that's decided, every concept needs a Schedule C variant on the screen, and the positioning should claim "from your books, any bank", not "nobody else does tax set-aside". |
| **M2** | **The attention budget governs only the letter.** In a realistic week the set produces about 6 unprompted items plus 3 questions, against a budget of 1 plus 3 (see Lens 2). The same fact (Juniper is late) is said in 5 places. | One budget across **all** surfaces: a new Coming up row, a wrap-up line, a tax-step badge and a phone line each count as speaking. Changes to existing rows happen in place with no badge. One subject gets one voice per week. |
| **M3** | **Mixed personal and business money is unhandled.** 03's E6 (personal-charge spotter) was cut at 11. Mixed money distorts put-aside (a personal top-up counted as income), the forecast (personal spending in outflows), leak check (personal streaming subscriptions), W-9 (paying a babysitter from the business account) and pay-yourself (draws scattered over hundreds of personal charges). | Make **"Personal"** a first-class answer in every check-in. It books to owner draw or distribution, with the term small underneath. Add "Not income / my own money" on deposits. The wrap-up shows one factual line: "$640 of personal spending went through the business card in October." Exclude Personal from every CFO calculation. |
| **M4** | **The question cap contradicts the monthly import.** One statement brings 40–150 rows at once. A cap of 3 a week (12 a month) can't keep 03's own guardrail that "no item waits more than one month", so October can't wrap. | For file users, the **check-in follows the import**. Show the top 3 first, then offer "Review 31 routine items together" as one batch screen with a "Looks right" button (02 P6). The 3-question cap applies to *unprompted* asks, not to a review the owner starts. |
| **M5** | **Pay-yourself range: advice and push.** "You could take up to about $8,000 **as a distribution**" grants permission and picks the tax character. Placing it on the wrap-up done screen and phone makes it push. A Schedule C owner with mixed money has no single "pay yourself" transfer for it to reason about. | Rewrite (Lens 3). Move it to the Money page as a pulled line, "Room above your cushion", with no salary or distribution framing. Suppress it for multi-member LLCs and partnerships (1065). |
| **M6** | **December moves skipped the convergence process.** It was added in 04 "from the market gap". Its parts, C4 (equipment timing) and J1 (milestone, N=3), scored 11 in 03, below the cut. It is S-corp-only (salary and distribution split), and its copy picks tax levers ("worth a 15-minute call") and states timing rules. | **Cut it from this iteration.** Fold it into Taxes step 4 as neutral **year-end questions for your accountant**, with numbers attached (rewrite in Lens 3). |
| **M7** | **Can I afford it?: wording, placement and the phone.** The name is a yes/no question. "Buying after Juniper pays avoids that" is a recommendation, and "a laptop usually counts as equipment" is a classification judgment. 02 lists what-if under "use with care", and P8 says nudges belong only at choice points. The decision moment it targets (Marco at the supply counter) needs a phone, but the app is local to a Mac with hosting later (roadmap §1.2, §5.6), so `B-Phone` has no delivery path yet. | Rename it **"Check a purchase"**. Report low points only (Lens 3). Pull it from the Money page, not a Home row. Mark every phone screen "needs hosting" and keep it out of this test. |
| **M8** | **The late-payer flag is the one error that leaves the app.** The owner sends a reminder to a client who already paid, into a personal account, by PayPal or in a not-yet-imported statement. With no invoices it relies on deposit rhythm, which needs a recognisable payer name in the bank descriptor. | Gate it to accounts within 7 days of fresh data, a client with 3+ prior payments, and a matching invoice or a named payer. Word it as "We haven't seen …", never "late". Add a **"They already paid"** answer that asks where it landed and turns that into a statement-gap or Personal question. |
| **M9** | **The accuracy record counts only the alerts that fired.** "Our last 8 heads-ups were within $1,200" ignores misses (weeks that dipped with no heads-up). An absolute dollar figure means nothing at a $3,000 cushion, and a new user has no record at all. | Track **misses and false alarms** and state them relative to the cushion. Show nothing until there are 8 or more outcomes ("We'll show how close we've been after 2 months"). |
| **M10** | **"Dismissing teaches" can silence safety signals.** Three dismissals of the put-aside or Jan 15 row mutes the signal before the payment that matters. | Dated obligations (estimated tax, 1099 dates, payroll) can be **quieted to a passive Coming up row** but never removed. Only opinions (leaks, late payers) can be muted. |
| **M11** | **CPA access is assumed but doesn't exist.** "Priya set 25% on Feb 12" (04 rule 2) and "Priya Shah, CPA, already has access" (`B-Taxes` step 5) assume a CPA login. The roadmap is a local Mac app whose CPA hand-off is a zip the owner shares (§5.1). | Source labels become "**From Priya (you entered it Feb 12)**". Remove "already has access". G4 (CPA comments become questions) waits for hosting. |
| **M12** | **The value has no home, so it goes unnoticed.** Spreading thinking across six surfaces with no name means owners never attribute it, and the Coach **Money tab has no screen**. | See Lens 6: one page, not a chat. |
| **M14** | **The W-9 copy assumes a legal classification.** "If you pay her $2,000 or more in 2026, **she'll need a 1099-NEC**" treats Ivy as a non-exempt contractor. That's a legal judgment (03 idea 5 itself says Maslow never classifies a worker). | Make it conditional ("If Ivy is an independent contractor …") and route the classification to the accountant (Lens 3, row 5). |
| **M13** | **The tax ask box invites advice.** `B-Taxes` "Ask anything about taxes" seeds "Can I deduct my home office?" and "What happens if I pay late?". 02 P12's what-if example ("what happens to my estimated tax?") computes tax, which Plan 4 forbids. | Search only in v1 (Lens 3, row 7). |

## Minors

| ID | Issue | Fix |
|---|---|---|
| m1 | The short-month plan's "what's flexible" could list estimated tax, payroll or payroll tax as movable. | Never list tax, payroll or loan payments as flexible. List as flexible only items the owner marked that way. |
| m2 | W-9 totals undercount when the books start mid-year ("You've paid Ivy $1,650 this year" when the books begin in June). | Say "since your books start (Jun 1)" and ask once whether there were earlier payments. |
| m3 | Recurring detection (leaks, lean weeks, the sweep) needs 3 or more cycles, and 03's F scores ignore that. | Show the history progress ("2 of 3 months") instead of the feature. |
| m4 | Search or ask needs a model, which conflicts with rule 6 ("works with AI off"). The roadmap still has "should Ask ship in v1" open. | v1 is **Search**: a filtered transaction list plus a total (02 P10). Defer Ask. |
| m5 | "1 item a week" is a guess. 02 A3 finds timing and interruption matter more than volume. | Label it a hypothesis and test it with a weekly and an after-import variant. |
| m6 | The leak sweep will catch personal subscriptions on mixed cards. | Exclude anything answered "Personal" (M3). |
| m7 | 02 P8 proposes "S corp owners usually also need a salary; your accountant will ask about it." That is a compliance statement in Maslow's voice. | Don't adopt it. Show the totals only and route the question to the accountant. |
| m8 | 04's five screen fixes (the tax estimate source, $600 → $2,000, card ••4021, Sam/Jordan, the factual headline) are correct, and we confirm them. Add **"Priya … already has access"** (M11) and the home-office example (M13) to the same list. | n/a |

---

## Lens 1: the ICP's data reality

**Key:**
- **OK:** works.
- **Stale:** right once, then out of date.
- **Misleads:** looks right but is wrong.
- **Breaks:** can't run.

| Concept | Monthly CSV/PDF | Mixed personal | No invoices | < 3 months history | Not an S-corp | Honest fallback |
|---|---|---|---|---|---|---|
| 1 Monday letter | **Stale**: same item 4 weeks running | **Misleads**: personal spending in "kept" | Misleads: "no late client" passes on no input | Misleads: thin baselines | OK | Letter after each import; "through <date>" stamp; "can't tell yet" state (X2, X3) |
| 2 Ranked questions | **Breaks**: 40–150 rows vs 3 a week | Misleads unless there's a "Personal" answer | OK | OK | OK | Questions after each import plus a batch review (M4); Personal answer (M3) |
| 3 Put-aside | Stale: notes arrive 20 at a time, weeks late | **Misleads**: personal top-ups counted as income | OK | OK | Breaks: no CPA voucher; the tax account is often missing | One line per import ("October income $9,200 → $2,300 at 25%"); labelled range (X4); "Not income" answer |
| 4 Lean weeks | **Misleads**: starts from a stale balance | **Misleads**: personal outflows are noise | Weaker: deposit rhythm only | **Breaks**: no recurring detection | OK | Ask "Today's balance?" (one field); hide until 3 cycles plus fresh data; show history progress |
| 5 Usually pay by now | **Misleads**: the payment is in an unimported statement | Misleads: paid to a personal account | **Breaks** unless the descriptor names the payer | **Breaks**: no rhythm | OK | Gate as in M8; at import, ask "Did Juniper pay somewhere else?" |
| 6 Leak check | OK monthly | Misleads: personal subscriptions | OK | Breaks: needs 3 cycles | OK | Wait for 3 cycles; exclude Personal |
| 7 W-9 | OK (date-insensitive) | Misleads: a babysitter paid from business | OK | Misleads: totals start at the books start | OK (Schedule C payers file 1099s too) | "Since your books start" (m2); "Personal, not a contractor" answer |
| 8 Can I afford it? | **Misleads**: stale balance | Misleads | Weaker | **Breaks** | OK | "Today's balance" field; "We can't project yet" with what's missing |
| 9 Pay-yourself | **Misleads**: stale balance → overdraw | **Breaks**: no single owner-pay transfer | Weaker | Breaks | Breaks for 1065: two owners | Room above cushion only, gated on fresh data (M5) |
| 10 December moves | OK | Misleads | OK | Misleads | **Breaks**: salary and distribution split is S-corp only | Cut (M6) |
| 11 Accountant cover note | OK if complete; must list missing statements | OK after M3 | OK | OK | Breaks: assumes a CPA | "Your year on one page", for whoever does your taxes, including you or tax software |
| 12 Search or ask | OK | OK | OK | OK | OK | Search only (m4) |

**03's feasibility scores re-scored under ICP conditions.** 03 judged F on Fernhill data: daily sync, invoices, and a rate typed once.

| Idea | F in 03 | F for the ICP | Why |
|---|---|---|---|
| D3 (usually pay by now) | 4 | 2 | No invoices, no rhythm, stale |
| D1 (lean weeks) | 4 | 2 | Stale balance, < 3 cycles |
| C1 (can I afford it) | 4 | 2 | Same engine as D1 |
| C2 (pay-yourself) | 4 | 2 | Stale balance; no owner-pay transfer |
| E1 (put-aside) | 5 | 3 | No rate or tax account |
| B1 (Monday letter) | 5 | 3 | Freshness |
| E2 (W-9) | 5 | 4 | Books start date |

The four forward-looking concepts all fall to 2. For a file-based owner they are **not testable** until a freshness or "today's balance" input exists.

---

## Lens 2: the attention budget

**Every surface that can speak unprompted (04 plus 03 plus the roadmap):**

| # | Surface | Counted in the budget? |
|---|---|---|
| 1 | Letter headline: the one thing | Yes |
| 2 | Phone headline (same item) | Yes, as a duplicate |
| 3 | Put-aside line under the letter's numbers, on **every deposit** | **No** |
| 4 | New Coming up rows: lean weeks dip, "Waiting on Juniper", "How much can I take?", Jan 15 progress | **No** |
| 5 | Wrap-up done screen: leak line **and** pay-yourself line | **No** |
| 6 | Taxes step 4: December moves; step 3: W-9 status | **No** |
| 7 | Short-month plan sheet (escalation) | **No** |
| 8 | Follow-up confirmations ("We saw $2,750 arrive…") | **No** |
| 9 | Check-in: 3 questions plus "9 smaller ones can wait" | Yes (3) |
| 10 | Existing Home "Needs attention": cleanup tasks (112 open on the owner's books), sync status, GettingStartedCard (roadmap §3.2, §4.3, §4.7) | **No**, and not reconciled with the budget |
| 11 | Optional weekly email | Same as 1 |

**One realistic week on the fixture, Mon Nov 30 to Sun Dec 6:**

| Day | Unprompted item | Surface |
|---|---|---|
| Mon | Juniper at 28 days (usual 22 + 5) becomes the letter's one thing | Letter, phone |
| Mon | "Waiting on Juniper" row | Coming up |
| Tue | October wrap-up: Cloudline leak line | Wrap-up |
| Tue | "Up to about $8,000 once Juniper pays" | Wrap-up, Coming up |
| Tue | December moves appears at Taxes step 4 ("early December") | Taxes |
| Fri | Lean-weeks: "Dec 15 could dip to $12,900 if Juniper…" | Coming up, phone |
| Fri | Paloma's $11,000 → put-aside line | Letter, Jan 15 row |
| — | 3 check-in questions, including Ivy's W-9 | Check-in |

**Tally:** about **6 unprompted items plus 3 questions**, against a budget of 1 plus 3. **Juniper is named 5 times** (letter, row, pay-yourself, lean weeks, the "if" in Can I afford it?). Repeating one worry across five surfaces *is* the forcefulness.

**Leaks, ranked:**
1. Coming up rows;
2. wrap-up lines;
3. the per-deposit put-aside;
4. tax-step badges;
5. the phone.

**Rule for v2:**
- "Speaking" = **anything new that appears without the owner acting**, on any surface.
- Budget: one new item a week (or one per import), plus 3 questions, plus one wrap-up line a month.
- The rest updates **in place** (a row's number changes, no badge).
- One subject gets one voice. Other surfaces show it as state, not a new message.

---

## Lens 3: the advice line

Severity and ID for each row: 1 → M5, 2 → M6, 3 → M7, 4 → X4, 5 → M14, 6 → m1, 7 → M13.

| # | Concept | Risky wording (as written) | Risk | Safer rewrite |
|---|---|---|---|---|
| 1 | Pay-yourself | "you could take up to about $8,000 **as a distribution** and still stay above your $15,000 cushion" | Grants permission; chooses the tax character (salary vs distribution) | "**Room above your $15,000 cushion through Jan 15:** about $8,000 if Juniper's $14,500 arrives, $0 if it doesn't. Business cash only. How you take money out is one for your accountant." |
| 2 | December moves | "three things are **worth** a 15-minute call"; "A retirement contribution: **possible before year-end**. The amount depends on your salary."; "The $2,400 laptop: it's planned for December." | Choosing levers is tax planning; it states a timing rule; retirement is investment- and tax-adjacent; it implies the purchase date is a tax move | Title "**Year-end questions for your accountant**": "Your numbers are attached. • Salary and distributions so far: $54,000 / $30,000. • What retirement contributions make sense this year? • A $2,400 laptop is planned. Does the date matter?" **Add to my questions** · **Not this year** |
| 3 | Can I afford it? | The name; "Buying after Juniper pays **avoids that**"; "a laptop **usually counts as equipment**" | Yes/no framing; a timing recommendation; a classification judgment | "**Check a purchase.** With $2,400 on Dec 2, your lowest balance is about $10,500 on Dec 15 if Juniper hasn't paid ($4,500 under your cushion), or about $25,000 if they have. Without it: $12,900 / $27,400. We've added it to your questions for your accountant." |
| 4 | Put-aside | "At **your** 25% … rate" (when unset); "January 15 **is covered**"; "Placeholder: ask a tax professional"; "Ask Priya how to pay it from the business" | Implies Maslow knows the liability; a sourceless default; suggests paying personal tax from the business | Set: "At the 25% you entered from Priya (Feb 12), that's $2,750 to put aside. Tax money: $5,850. Priya's Jan 15 voucher: $4,200." Unset: "General guides suggest 25–30% of self-employment income (source). What's right for you depends on your whole tax picture. **Pick a number** · **I'll ask someone**" |
| 5 | W-9 | "If you pay her $2,000 or more in 2026, **she'll need a 1099-NEC**" | Assumes she is a contractor and not exempt, which is a legal classification | "If Ivy is an independent contractor and your payments reach $2,000 in 2026, a 1099-NEC is usually due by Feb 1, 2027. Asking for her W-9 now is easier than in January. Whether someone is a contractor is a question for your accountant." Also: the draft asks her to send the W-9 by a secure route, not as an email attachment. |
| 6 | Short-month plan | "what's flexible" | Could imply deferring tax or payroll | See m1 |
| 7 | Taxes ask box | "Can I deduct my home office?" "What happens if I pay late?" | Seeds a request for advice | "What did I spend on software this year?" "Which payments went to Ivy?" Out-of-scope questions get "**Add to my questions for my accountant**". |

---

## Lens 4: trust failure modes

Severity and ID for each row: false all-clear → X3 (blocker); late payer → M8; wrong forecast → M9.

| Failure | How it happens for this ICP | What the owner experiences | Does v1 recover? | v2 recovery |
|---|---|---|---|---|
| **False all-clear** | The card statement isn't imported; no invoices; a rate nobody set. Each check "passes" with no input. | Relaxes, spends, gets a shortfall or an April shock, and stops trusting every all-clear (algorithm aversion, 02). | **No.** The checks are named but not their inputs, and there is no "we missed this" pattern. | Freshness gate (X2), the "can't tell yet" state (X3). The next letter owns the miss: "Last week's all-clear was based on data through Oct 31. The card statement since then shows …" Count misses in the accuracy record (M9). |
| **Late-payer flag when the client paid** | Paid into personal savings, by PayPal, or in an unimported statement. | Sends the drafted reminder, and the client replies "paid 2 weeks ago". This is the only failure that is **visible to a third party**. | Partly. "Last synced" plus checking staged imports doesn't help file users. | Gates in M8. "We haven't seen" wording. A **"They already paid"** answer that asks where it landed and fixes the books. The draft already reads as "checking it reached you", which survives being wrong, so keep that. |
| **Wrong forecast** | Stale balance, personal outflows, an irregular client. | False alarm → anxiety and ignoring it. Miss → a dip with no warning. Overstated room → overdraws via pay-yourself (the worst case: payroll or rent fails). | Partly. It shows the "if" and publishes a record, but the record counts only alerts that fired. | One "What we assumed vs what happened" note after a material miss, linked from the Money page. The range widens after a miss. Room above cushion is hidden when the data is stale. The record counts misses and false alarms (M9). |

---

## Lens 5: gaps

| Gap | Verdict | Why |
|---|---|---|
| **First 30 days; setting the rate and cushion** | **Add** as concept 13, **"What we can see yet"** | Every forward-looking concept is blind at the start (Lens 1). Show what is on, what is waiting and why ("Forecast: after 3 months of history; 2 of 3"). Ask for the rate *at the first income deposit* and the cushion *at the first forecast*, not in onboarding (03 open decision 2). |
| **Mixed personal and business** | **Add**, folded into questions (M3) | It's one of the brief's five conditions and it pollutes six concepts. |
| **The statement gap (03's A2)** | **Promote** to the heartbeat for file users | "October's card statement isn't in yet" is the most useful thing to say to a monthly uploader, and it is what makes X2 and X3 honest. |
| A bad month or emotional moments | **Fold** into the letter as a "hard month" state | Copy rules only: the next step first, no "should", facts plus the one lever (02 Part 5; rule 11). |
| First hire | **Fold** into Check a purchase as **"a new monthly cost"** mode | The same engine also covers software, a loan payment and a helper. Contractor vs employee goes on the accountant list. |
| Raising prices | Skip | Needs time data the app lacks (03 C5, F2). |
| Loan application | Skip for now | Later, a "statements for a lender" export from existing reports. Never offer credit. |
| Two owners (1065, multi-member LLC) | Skip, with a guard | Suppress pay-yourself and per-owner put-aside, and say why. |
| The accountant's side | Fold | No CPA login exists (M11). The package README already serves it. CPA comments wait for hosting. |

---

## Lens 6: is "no persona, no AI label" right?

**For:**
- NN/g and 02 A4 say personas raise expectations and invite chat.
- A name gives the owner someone to blame for an estimate (03 §9).
- The QBO backlash was about AI you can't escape (01 §3).
- "We" is honest software voice.

**Against:**
- Value that has no name is never credited, so a demo audience won't notice a CFO at all.
- The marketing line "CFO habits" has nothing in the product to point at.
- The owner can't turn "it" off as a unit.
- Where a model *did* act (read a PDF, worded a letter), hiding that conflicts with the roadmap's own provenance labels ("Suggested by <provider>", "Files are sent to Anthropic").

**Position:**
- No persona, and no "AI" or "CFO" brand label.
- **Provenance labels where a model actually did work** (02 P14).
- **One master switch**, "Heads-ups on/off", in Settings.
- **One visible home.**

**The home:** the empty **Money** tab becomes a page, **"Ahead"** (test that label against "Money"). It is fixed sections, not a chat:
1. **The next 6 weeks:** a line with the cushion, each dip's "if", and the "through <date>" stamp.
2. **Tax money:** put aside vs the number from your accountant, or the labelled range.
3. **Room above your cushion** (the pay-yourself line, pulled).
4. **Check a purchase** (the tool opens here).
5. **Heads-ups we've sent, and how they turned out:** the accuracy record made visible.

**For a new file-based owner, Ahead opens on concept 13, "What we can see yet".** It shows a "Today's balance?" field and progress such as "Forecast after 3 months of history: 2 of 3". Its sections fill in as the gates open. Concept 13 gets a home this way instead of a new surface, which would break M2. Home's letter links here ("See what's ahead"). The monthly wrap-up adds one line ("In October we watched 4 things; details in Ahead"). That is where the value gets noticed, once a month, without pushing.

---

## Lens 7: priorities for the next Coach iteration

**Five screens, in build order.** Draw each on both fixtures (X1).

| # | Screen | Concepts it carries | What it proves |
|---|---|---|---|
| 1 | **Home letter, 3 states:** one thing / all clear with checks and dates / can't tell yet | 1, plus statement gap | The budget, the honest all-clear and silence. It is the frame every other screen reports into. |
| 2 | **Check-in after import:** the top 3, then "Review 31 routine items together", with Personal as an answer and Ivy's W-9 as one of the 3 | 2, 7, plus mixed money | Monthly reality without nagging; mixed money handled |
| 3 | **Put-aside:** the letter line, the Jan 15 row, and in-context rate setup (CPA number vs labelled range) | 3 | Tax help without tax advice; the no-CPA path |
| 4 | **Ahead (Money tab):** next 6 weeks plus room above cushion plus the heads-up record. On fixture 2 it is drawn in its **"Today's balance?" and "2 of 3 months" states**, which together are concept 13. | 4, 9, 13, accuracy rule | The visible home; forecasts with their "if"; pay-yourself as pulled, not pushed; an honest empty state |
| 5 | **Check a purchase** sheet, opened from Ahead, with a "new monthly cost" mode. On fixture 2 it asks for today's balance first, or says what's missing. | 8 | A pulled tool that returns one screen, with no verdict |

**Why this order:** 1 defines the voice and the budget that 2–5 must respect. 2 defines the data freshness that 3–5 depend on. 4 and 5 share the projection engine, so build them last and together.

**Cut or merge:**
- **December moves:** cut. Fold it into Taxes step 4 as neutral year-end questions (M6).
- **Pay-yourself range:** merge into Ahead as "Room above your cushion". Remove it from the wrap-up and the phone (M5).
- **They usually pay by now:** merge into the forecast's "if" plus an import question. No standalone heads-up until there are invoices and fresh data (M8).
- **W-9:** stays a check-in question plus Taxes step 3. It gets no surface of its own.
- **Leak check:** one wrap-up line at most, which is the month's only wrap-up line. The yearly sweep becomes a question. Not a priority screen.
- **Accountant cover note:** defer to the Taxes and Plan 4 iteration.
- **Search or ask:** Search only. Remove "Ask anything about taxes" (M13, m4).
- **Phone (`B-Phone`):** park until hosting (M7).

**Add:**
- **13. What we can see yet** (first 30 days);
- **Personal or business** (as an answer, M3);
- **the statement-gap heartbeat** for file users.

---

## v2 changes checklist

- [ ] **X1** Add a Schedule C, file-based, mixed-money, 2-month, no-CPA fixture. Draw every priority screen on both fixtures.
- [ ] **X2** Add "Checked <date>, using transactions through <date>" per account to every CFO surface. Define a freshness gate per concept. The heartbeat for file users is after each import.
- [ ] **X3** Give the letter three states. Allow an all-clear only when every check it lists had fresh input.
- [ ] **X4** Put-aside: a labelled 25–30% range with its source when there's no CPA number. Ban "covered". Keep a running "should be put aside" total when there's no tax account.
- [ ] **M1** Owner decision: who is this Coach iteration for, the owner's S-corp or the Schedule C ICP? Reword the positioning to "from your books, any bank".
- [ ] **M2** One attention budget across all surfaces. Update rows in place. One subject, one voice.
- [ ] **M3** Make "Personal" an answer; add "Not income" on deposits; exclude Personal from every calculation; add a wrap-up line.
- [ ] **M4** Check-in after import, plus a batch review for routine items. The cap applies to unprompted asks only.
- [ ] **M5** Pay-yourself → "Room above your cushion" on Ahead, pulled, with no salary or distribution wording. Suppress it for 1065.
- [ ] **M6** Cut December moves. Fold it into year-end questions with the rewritten copy.
- [ ] **M7** Rename to "Check a purchase". Report low points only, with no verdicts or classification. Park the phone screens.
- [ ] **M8** Late payer: gate it, use "We haven't seen" wording, and add a "They already paid" answer.
- [ ] **M9** The accuracy record counts misses and false alarms, is relative to the cushion, and appears only after 8 or more outcomes.
- [ ] **M10** Dated obligations can be quieted but never muted.
- [ ] **M11** Source labels say "From Priya (you entered it …)". Remove "already has access".
- [ ] **M12** Build the Ahead page as the CFO's home. Add the Settings master switch "Heads-ups on/off".
- [ ] **M14** W-9 copy: make it conditional on contractor status and route the classification to the accountant. The draft asks for the W-9 by a secure route.
- [ ] **M13** Replace the tax ask-box examples with ledger questions. Route out-of-scope questions to the accountant list.
- [ ] **m1–m8** Short-month exclusions; "since your books start"; history-progress states; Search only; label "1 a week" as a hypothesis; exclude Personal from leaks; don't adopt 02 P8's salary line; apply 04's five screen fixes.
- [ ] Add concept 13, **What we can see yet**, and the statement-gap heartbeat.
- [ ] Re-run 03's scoring with ICP-condition F scores before the next convergence. Score December moves and Search or ask like every other idea.
- [ ] Test plan: the 5 screens on paper with 5–8 owners from the demo group, at least half of them Schedule C file uploaders. Measure whether they can say what Maslow checked, and whether any line read as an instruction.
