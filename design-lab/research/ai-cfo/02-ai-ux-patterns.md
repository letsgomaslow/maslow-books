# AI that helps without being a chatbot: a pattern library for the AI CFO (Nov 2026)

Research brief for the "AI CFO" inside Maslow Books, written for the **Coach** direction
(`design-lab/directions/project/Main.dc.html`, `B-Question.dc.html`, `B-Taxes.dc.html`). Coach asks a few plain
questions a week, each with a "Why we're asking" note, and its home screen reads like a short letter.

Two anti-goals filter every pattern below:

- **No silent changes.** Every automated change to the books goes through review, with a recorded "why".
- **Grounded answers.** Every answer links to the transactions behind it.

**Evidence labels used inline:** *vendor claim* means a number or behaviour reported only by the company selling
it. *Competitor-written* means the source sells a rival product. *Dated* marks anything before 2024. *Conflicting*
means the sources disagree.

---

## Rules of thumb for a non-forceful AI CFO

1. **The output is a better ledger, not a conversation.** Put AI into the letter, the check-in and the tax steps.
   Keep the ask box secondary and seeded with examples, and never make it the front door
   ([NN/g: AI chat is not always the answer](https://www.nngroup.com/articles/ai-chat-not-the-answer/)).
2. **Suggest, then file. Never file silently.** Guesses stay guesses until the owner confirms them, or until a rule
   the owner wrote applies them. Either way the change is logged with its why and can be undone
   ([Apple HIG: Generative AI](https://developer.apple.com/design/human-interface-guidelines/generative-ai)).
3. **Every number is a link.** Any figure the AI states opens the transactions that make it up. Unlinked figures
   are where hallucinations hide ([NN/g on error checking](https://www.nngroup.com/articles/ai-chatbots-discourage-error-checking/)).
4. **Silence is a valid output.** When nothing needs the owner, say so once, calmly, and stop. Don't invent a
   finding to fill the slot ([Apple HIG: Machine learning, Confidence](https://developer.apple.com/design/human-interface-guidelines/machine-learning)).
5. **Ask only at natural boundaries.** Use the weekly check-in, month-end and tax dates, never mid-task pings
   ([HAX G3 "Time services based on context"](https://www.microsoft.com/en-us/haxtoolkit/library/)).
6. **Show the guess as a choice, not a verdict.** Offer the top two or three options, most likely first. Show
   uncertainty through ranking and wording, not percentages
   ([PAIR: Explainability + Trust](https://pair.withgoogle.com/chapter/explainability-trust/)).
7. **Explain the "why" in money terms, on demand.** "Meals are half deductible" is useful. "Model confidence 0.82"
   is not. Keep the explanation one tap away, not in the main line.
8. **Earn autonomy through rules the owner writes.** Autonomy grows as owner-made rules ("Do this for Corner Bistro
   from now on") and batched reviews. It does not grow by the model deciding it is now trusted
   ([Ramp: agents users can trust](https://engineering.ramp.com/post/how-to-build-agents-users-can-trust)).
9. **Let people tweak the machine.** People keep using imperfect algorithms when they can adjust them even
   slightly ([Dietvorst et al., 2016](https://marketing.wharton.upenn.edu/wp-content/uploads/2020/07/Dietvorst-Overcoming-Algorithm-Aversion.pdf)).
   Every guess, estimate and rule needs an edit control.
10. **Speak as a tool, not a friend.** Use the institutional "we" and the owner's name. No AI persona, no "I", no
    feelings, no pleasantries ([NN/g: Humanizing AI is a trap](https://www.nngroup.com/articles/humanizing-ai/)).
11. **State facts before judgements.** "You kept $12,240, about $2,100 more than September" beats "Great month!"
    ([Apple HIG attribution guidance](https://developer.apple.com/design/human-interface-guidelines/machine-learning)).
12. **Lead bad news with the next step.** People avoid looking at money after bad news
    ([Olafsson & Pagel, NBER](https://www.nber.org/papers/w23945.pdf)). A shortfall line has to say what to do,
    how big the step is, and that it's fixable.
13. **Label AI by what it does, not with sparkles.** "Maslow's guess" and "You said" beat a ✨ icon
    ([NN/g on the sparkles icon](https://www.nngroup.com/articles/ai-sparkles-icon-problem/)).
14. **Never present an estimate as advice.** Tax figures are estimates with a visible method and a "check with your
    accountant" line. B-Taxes already does this.

---

## Part 1. What the established guidelines imply for a finance coach

### Microsoft HAX: 18 Guidelines for Human-AI Interaction

Source: [HAX Design Library](https://www.microsoft.com/en-us/haxtoolkit/library/) and the
[CHI 2019 paper](https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/).
The guidelines are grouped by phase: initially, during interaction, when wrong, and over time.

| Guideline | What it means for the AI CFO |
| --- | --- |
| G1 Make clear what the system can do | Say on first run what Maslow does (sorts, estimates, prepares forms) and what it doesn't (file taxes, move money). |
| G2 Make clear how well it can do it | Say plainly that guesses for new vendors are less reliable than for vendors the owner has already answered. |
| G3 Time services based on context | Batch questions into the weekly check-in. Raise tax items on the run-up to the due date, not daily. |
| G4 Show contextually relevant information | Show "The transaction" detail next to each question (B-Question already does). |
| G5 Match relevant social norms | Speak like a careful bookkeeper: plain, unhurried, no hype. |
| G6 Mitigate social biases | Don't infer personal situations (household, gender) to shape advice. Ask instead. |
| G7 Support efficient invocation | "Ask about your money" stays one click away on every screen. |
| G8 Support efficient dismissal | "Finish later" and "Not now" are always present, with no guilt copy. |
| G9 Support efficient correction | Re-categorising is one tap and shows the ranked alternatives. |
| G10 Scope services when in doubt | Low-confidence item → ask, don't guess. Tax-law edge case → hand off to the accountant. |
| G11 Make clear why the system did what it did | Every filed item carries its "why": "You told us on Oct 14", or "Rule: Corner Bistro → Meals". |
| G12 Remember recent interactions | Don't re-ask a question the owner answered. Reuse the answer and say so. |
| G13 Learn from user behavior | Learn from answers. Each answer is a labelled example. |
| G14 Update and adapt cautiously | A model update must not re-file past months, which are locked after wrap-up. |
| G15 Encourage granular feedback | Use "Wrong category" and "Wrong amount" rather than a thumbs-down. |
| G16 Convey the consequences of user actions | "Wrapping up locks October so the numbers your accountant sees won't change" (B-Question already says this). |
| G17 Provide global controls | Settings for how often Maslow asks, what it may do with rules, and quiet periods. |
| G18 Notify users about changes | Tell the owner when Maslow starts doing something new, such as "Now pre-filling 1099s". |

### Google PAIR: People + AI Guidebook, "Explainability + Trust"

Source: [pair.withgoogle.com/chapter/explainability-trust](https://pair.withgoogle.com/chapter/explainability-trust/).

- **The goal is calibrated trust, not maximum trust.** Show where to rely on the system and where to use judgement.
  *For us:* the letter should make clear which numbers are settled (wrapped-up months) and which are provisional
  (this month, tax estimates).
- **Explain data sources.** *For us:* "Based on your Chase checking and the Amex ending 4410, Jan–Nov."
- **Tie explanations to the action, at the moment of action.** *For us:* the "Got it. Filed under Meals (50%
  deductible)" confirmation is the right moment to say what the choice changes.
- **Scale explanation to stakes.** Low stakes need little explanation. High stakes need the "why" and the
  limitations. *For us:* a $12 coffee needs no essay, while a $5,000 transfer or a tax estimate does.
- **Confidence displays.** PAIR compares categorical, N-best, numeric and visual displays, and warns that numeric
  confidence is easy to misread. It favours N-best alternatives when confidence is low. *For us:* the check-in's
  ranked options are already an N-best display.

### Apple Human Interface Guidelines: Machine learning and Generative AI

Sources: [HIG Machine learning](https://developer.apple.com/design/human-interface-guidelines/machine-learning)
(updated June 2026) and [HIG Generative AI](https://developer.apple.com/design/human-interface-guidelines/generative-ai)
(new June 2025, updated June 2026).

- **Proactive features get less tolerance.** People didn't ask for a proactive result, so they forgive its mistakes
  less. Apple advises setting a confidence threshold below which a proactive feature shows nothing. *For us:* an
  unprompted insight in the letter must clear a higher bar than an answer to a question.
- **Private data raises the stakes.** The more sensitive the data, the more an inaccurate result costs, and the
  HIG's example is a health app. Money is in the same class.
- **Confidence: translate it, don't print it.** Turn numbers into actionable wording, along the lines of "a good
  time to buy". Use ranking where attributions don't help. Change the presentation at different confidence
  thresholds: Photos asks for confirmation when unsure. *For us:* high confidence pre-selects an option, lower
  confidence asks with no default, and very low confidence asks an open question.
- **Attribution must be factual, not emotional.** The HIG prefers wording based on behaviour ("because you've
  read…") over wording that claims to know feelings ("because you love…"). *For us:* write "You kept $12,240"
  rather than "You crushed October".
- **Corrections.** Prefer guided corrections with suggested alternatives, act on them immediately, remember them,
  and let people correct their corrections. Never rely on corrections to cover low-quality results.
- **Explicit feedback.** Describe the consequence of each option, for example "Suggest less pop music", rather than
  using "dislike". *For us:* "Always ask me about Amazon purchases" beats a thumbs-down.
- **Keep people in control; confirm significant actions; avoid automating actions that are hard to undo.**
  Surface Edit, Undo and Retry beside generated content. *For us:* this is the anti-goal in Apple's own words.
- **Disclose where AI is used, and say it can be wrong.** Offer a non-AI fallback where possible.

### Nielsen Norman Group on AI UX

- **AI as a feature, not a pitch.** "Powered by AI" is not a value proposition; lead with the benefit
  ([NN/g](https://www.nngroup.com/articles/powered-by-ai-is-not-a-value-proposition/)). NN/g expects more AI to
  become "invisible", working behind existing UI without sparkle badges
  ([GenUI vs. vibe coding](https://www.nngroup.com/articles/genui-vs-vibe/)).
- **Chat is not the default answer.** Personalisation, prediction and automation often serve users better than a
  chatbot ([AI Chat Is Not (Always) the Answer, Mar 2024](https://www.nngroup.com/articles/ai-chat-not-the-answer/)).
  Users often can't tell what a site's chatbot is for
  ([NN/g](https://www.nngroup.com/articles/site-ai-chatbot/)).
- **The sparkles icon is ambiguous.** In NN/g's research no participant linked the ✨ icon to AI
  ([Sept 2024](https://www.nngroup.com/articles/ai-sparkles-icon-problem/)). In NN/g's Amazon study, users ignored
  an unlabeled hybrid chat and sparkle button
  ([NN/g](https://www.nngroup.com/articles/discoverability-ai-amazon/)).
- **Trust and verification.** Polished, confident output discourages checking. NN/g recommends deep links to the
  exact source, visible caveats, and letting users question a specific part of an answer
  ([May 2025](https://www.nngroup.com/articles/ai-chatbots-discourage-error-checking/);
  [Explainable AI in chat](https://www.nngroup.com/articles/explainable-ai/)).
- **Humanising is a trap.** NN/g argues against personas, first-person voice, filler pleasantries and "thinking"
  language, and says tone should match the seriousness of the topic
  ([Jan 2026](https://www.nngroup.com/articles/humanizing-ai/)).
- **Proactive AI: no dedicated NN/g article found.** I searched NN/g for an article on proactive AI and did not
  find one. The closest pieces are these:
  - [State of UX 2026](https://www.nngroup.com/articles/state-of-ux-2026/) names trust as a major design problem
    as agents ship.
  - [Designing AI Agents (Qwen)](https://www.nngroup.com/articles/designing-ai-agents/) argues agents must keep
    users informed and in control.
  - Outside NN/g, two studies of proactive assistants back this up. Users objected mainly to *unsolicited timing*,
    not to the help itself ([PEARL, arXiv 2026](https://arxiv.org/pdf/2609.13718)). Help that interrupts work
    users prefer to do themselves disrupts them ([arXiv 2025](https://arxiv.org/pdf/2502.18658)).

### Calm technology

Amber Case's principles hold that technology should demand the least attention possible, use the periphery, and
"work even when it fails" ([O'Reilly excerpt](https://oreilly.com/content/principles-calm-technology-we-are-not-bad-at-technology-technology-is-bad-at-us)).
This is the design ethic Coach already reaches for.

---

## Part 2. Pattern library

Each pattern lists: what it is, shipped examples, when it helps, when it becomes forceful, and how it would look in
Coach. Patterns are ordered roughly from "fits Coach" to "use with care".

### P1. Silence as an output ("nothing needs you")

- **What it is:** The system deliberately shows nothing new, or one calm all-clear line, when nothing clears the
  bar. It makes "quiet" look different from "broken".
- **Shipped examples:**
  - Rocket Money flags a subscription price change only when it is more than $1.99 *and* more than 5%
    ([Rocket Money, vendor claim](https://www.rocketmoney.com/learn/personal-finance/is-there-an-app-that-can-tell-me-when-my-subscription-price-increased)).
  - Apple's HIG tells proactive features to set a confidence threshold below which they show no results
    ([HIG ML](https://developer.apple.com/design/human-interface-guidelines/machine-learning)).
- **Helps when:** The owner is anxious and checks in to be reassured. A quiet, confident "you're up to date" lowers
  the cost of looking, which matters because people avoid checking money after bad news
  ([Karlsson, Loewenstein & Seppi 2009](https://link.springer.com/article/10.1007/s11166-009-9060-6);
  [Olafsson & Pagel](https://www.nber.org/papers/w23945.pdf)).
- **Becomes forceful when:** The silence is unexplained, so the owner can't tell if anything ran. It also fails when
  "You're fine!" covers a real issue, or when a product fills an empty slot with filler insights to look busy.
- **In Coach:** The weekly check-in card can say "No questions this week. Every October transaction is filed, and
  your bank balance matches your statement." "See what was filed" opens the list of transactions, each with its
  recorded why. The letter can shrink to two lines in a quiet week. A "Last checked Monday 6:02am" stamp shows the
  quiet is a result, not a failure.

### P2. Inline suggestion, pre-filled but not committed (the ghost-text idea)

- **What it is:** The AI's best guess sits in the control the user was going to use anyway, visibly provisional.
  One action accepts it and another dismisses it.
- **Shipped examples:**
  - GitHub Copilot shows dimmed ghost text: Tab accepts, Esc dismisses, and ⌘→ accepts one word. Next Edit
    Suggestions point to the next likely change elsewhere
    ([VS Code docs](https://code.visualstudio.com/docs/copilot/ai-powered-suggestions);
    [NES post, 2025](https://code.visualstudio.com/blogs/2025/02/12/next-edit-suggestions)).
  - Copilot Money's model, once trained on 30 reviewed transactions, puts its top two guesses at the top of the
    category list ([Copilot Money help](https://help.copilot.money/en/articles/8182433-copilot-intelligence-for-spending)).
- **Helps when:** The task is repetitive and the guess is usually right, so accepting costs nothing. It also helps
  when the provisional state is visually unmistakable.
- **Becomes forceful when:** The guess looks identical to a confirmed value, or a "Tab" accepts without the user
  noticing. It also becomes forceful when suggestions churn while the user is reading. Apple warns about update
  cadence that makes people "feel rushed"
  ([HIG ML, implicit feedback](https://developer.apple.com/design/human-interface-guidelines/machine-learning)).
- **In Coach:**
  - In the check-in, pre-select the likely answer only when confidence is high. Mark it "Maslow's guess", not
    checked-looking.
  - In a full transaction list, unconfirmed categories render in a lighter style with a small "guess" tag.
  - Confirming one writes "You confirmed Maslow's guess, Nov 23" to the item's history. Nothing counts in the
    wrapped-up books until it is confirmed or covered by an owner rule.

### P3. Explain on demand ("Why we're asking" / "Why this?")

- **What it is:** A short, plain reason behind a suggestion or question, one tap away, with a link to the data.
- **Shipped examples:**
  - Linear's Triage Intelligence lets you hover over each suggestion to see its reasoning, then accept or dismiss
    ([Linear changelog, Aug 2025](https://linear.app/changelog/2025-08-14-product-intelligence-technology-preview)).
  - Ramp's policy agent gives every decision a "why" and links to the sections of the company's expense policy it
    relied on ([Ramp engineering](https://engineering.ramp.com/post/how-to-build-agents-users-can-trust)).
  - QuickBooks' Accounting Agent attaches an explanation to every suggestion
    ([Intuit, vendor claim](https://quickbooks.intuit.com/ph/resources/product-update/quickbooks-accounting-agent/)).
- **Helps when:** Stakes are real and the owner is learning. PAIR says to tie the explanation to the moment of the
  action ([PAIR](https://pair.withgoogle.com/chapter/explainability-trust/)).
- **Becomes forceful when:** The explanation is forced on every item (a lecture), uses jargon or model internals, or
  reads as a justification of a decision already made.
- **In Coach:** This pattern already exists: B-Question's "Why we're asking" plus "The transaction" panel. Keep the
  reason in money terms: "Client meals are half deductible; team food is fully deductible". Make "The transaction"
  a real link into the ledger. Reuse the same pattern for every filed item: "Why is this under Meals?" opens
  "You told us on Oct 14" with the answer and the date.

### P4. AI-written digest or brief (the letter)

- **What it is:** A short periodic summary written for this person, with the important changes first, where each
  claim can be drilled into.
- **Shipped examples:**
  - Monarch's Weekly Recap is a short weekly summary of changes in spending, savings, income and net worth. It
    appears on the dashboard and as an email
    ([Monarch Winter Release, Dec 2025](https://www.monarch.com/blog/winter-release);
    [Monarch help](https://help.monarch.com/hc/en-us/articles/16116906962452-About-Monarch-s-AI-Features)).
  - ChatGPT Pulse researches overnight and delivers 5–10 morning cards. Users steer it with thumbs and "Curate for
    tomorrow" ([OpenAI, Sept 2025](https://openai.com/index/introducing-chatgpt-pulse/);
    [TechCrunch](https://techcrunch.com/2025/09/25/openai-launches-chatgpt-pulse-to-proactively-write-you-morning-briefs)).
  - Gmail's Gemini summary cards sit at the top of a thread, fold in later replies, and stay collapsed if you
    collapse them ([Workspace Updates, May 2025](https://workspaceupdates.googleblog.com/2025/05/gemini-summary-cards-gmail-app.html)).
- **Helps when:** The owner wants to know "how am I doing?" without opening reports. Summarisation is one of the
  tasks where generative AI adds the clearest value
  ([NN/g: Four AI superpowers](https://www.nngroup.com/articles/ai-superpowers/)).
- **Becomes forceful when:** It arrives too often, pads a quiet week, or states figures it can't back up. Apple's
  notification summaries produced false BBC headlines. Apple paused news summaries and began showing all
  summaries in italics so they stand apart
  ([TechCrunch, Jan 2025](https://techcrunch.com/2025/01/16/apple-pauses-ai-notification-summaries-for-news-after-generating-false-alerts);
  [MacRumors](https://www.macrumors.com/2025/01/16/ios-18-3-news-notifications-removed/)).
  A digest that invents a number in a finance app does worse damage.
- **In Coach:** This is Main's letter. Build it from computed figures, never from free generation: the model writes
  the sentences around numbers the ledger supplies. Every figure ($33,300 in, $21,060 out, $12,240 kept) links to
  the transactions behind it. The comparison ("about $2,100 more than September") links to the two months side by
  side. In a quiet week the letter gets shorter, not padded (P1).

### P5. Draft for you (prepared, not sent)

- **What it is:** The AI does the tedious preparation and leaves the finished draft for the human to check and
  send. The draft cannot leave the building by itself.
- **Shipped examples:**
  - Superhuman Auto Drafts writes replies and follow-ups in your voice for you to send. Superhuman reports 60% are
    sent unedited ([Superhuman blog, vendor claim](https://blog.superhuman.com/auto-drafts-2-0/);
    [TechCrunch review, Jul 2026](https://techcrunch.com/2026/07/14/superhumans-new-auto-draft-feature-almost-makes-me-like-ai-replies/)).
  - GitHub Copilot's coding agent always opens *draft* pull requests. It cannot mark them ready, approve or merge,
    and the requester's own approval doesn't count toward required reviews
    ([GitHub docs](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/review-copilot-prs)).
  - Granola's "Enhance notes" keeps your own notes in black and its additions in grey for you to edit
    ([Granola docs](https://docs.granola.ai/help-center/taking-notes/ai-enhanced-notes)).
- **Helps when:** The output is structured and checkable: forms, emails to an accountant, a year-end package. It
  also helps when checking is much cheaper than writing.
- **Becomes forceful when:** "Draft" is a fig leaf and the default action is send. It also fails when the draft
  piles up unseen, or when the user can't tell which parts were filled by AI.
- **In Coach:**
  - Coach already promises "We'll fill them in; you check the addresses" for 1099-NECs on Main and Taxes. Show
    each 1099 as a draft. Mark every field "from your records" (linked to the payments that total $600+) or
    "please check". Nothing is sent until the owner presses Send.
  - Apply the same rule to the accountant package (Taxes step 5).

### P6. Earned autonomy, inside review (not an autonomy slider over the books)

- **What it is:** The system starts by suggesting and is given more scope as it proves reliable. In shipped tools
  this is often a slider from "suggest" to "act".
- **Shipped examples:**
  - Ramp's agents start by suggesting, then act on subsets of cases, then act autonomously. Users set autonomy
    levels and hard stops such as dollar limits, vendor blocklists and categories. Rule-based and manual coding
    always beat AI coding ([Ramp engineering](https://engineering.ramp.com/post/how-to-build-agents-users-can-trust);
    [Ramp accounting policy](https://support.ramp.com/accounting-policy)).
  - Linear lets each team choose whether Triage suggestions are shown, hidden, or applied automatically
    ([Linear docs](https://linear.app/docs/triage-intelligence)).
  - QuickBooks groups high-confidence suggestions into a "Ready to post" batch to inspect and post together
    ([CPA Practice Advisor overview, Nov 2026](https://cpapracticeadvisor.com/2026/11/06/overview-of-intuit-ai-in-quickbooks-online-2026/193399)).
- **Helps when:** Volume is high, the cases are routine, and the owner has seen enough good guesses to want fewer
  questions.
- **Becomes forceful when:** "Apply automatically" writes to the record with no review step. That is Linear's third
  mode, and Brex's Assistant auto-pilot, which is *on by default*
  ([Brex support](https://brex.com/support/brex-assistant)). It also becomes forceful when the system promotes
  itself to more autonomy without asking. **Both break Maslow's first anti-goal.**
- **In Coach:** Earned autonomy means *fewer and batched reviews*, never *no review*:
  1. **Owner rules.** B-Question's "Do this automatically for Corner Bistro from now on" creates a rule the owner
     wrote. Items filed by rules carry "Filed by your rule from Oct 14", and the rule can be edited or deleted.
  2. **Batched confirmation.** "12 transactions look routine. Review them together" is one screen of rows, each
     with its why, and one "Looks right" button. It works like QuickBooks' "Ready to post".
  3. **Month-end review.** The wrap-up shows everything filed by rules and confirmed guesses since last month
     before it locks.
  4. **Precedence.** The owner's answer beats the owner's rule, which beats the model's guess (Ramp's order).
     Autonomy settings are a global control (HAX G17) and show what will change before the owner turns them on.

### P7. Confidence display (shown through behaviour, not percentages)

- **What it is:** Telling the user how sure the system is, so they know where to look.
- **Shipped examples:**
  - QuickBooks uses coloured confidence badges with a reason
    ([Intuit, vendor](https://quickbooks.intuit.com/ph/resources/product-update/quickbooks-accounting-agent/)).
  - Ramp chose fixed categories (approve, reject, needs review) over raw confidence scores
    ([Ramp engineering](https://engineering.ramp.com/post/how-to-build-agents-users-can-trust)).
  - Copilot Money ranks its top two guesses first
    ([Copilot Money help](https://help.copilot.money/en/articles/8182433-copilot-intelligence-for-spending)).
  - Apple's Photos simply shows a face match when confident and asks for confirmation when less sure
    ([HIG ML](https://developer.apple.com/design/human-interface-guidelines/machine-learning)).
- **Helps when:** The confidence has been checked against real accuracy, and the display changes what the user
  does. PAIR and Apple both say to show confidence only if it changes decisions and only if it is calibrated
  ([PAIR](https://pair.withgoogle.com/chapter/explainability-trust/)).
- **Becomes forceful when:** A "97%" invites blind acceptance. It also fails when the badge appears everywhere, so
  the eye stops reading it, or when confidence is shown but uncalibrated.
- **In Coach:** There are no percentages. Confidence decides the *form* of the interaction:
  - **High confidence:** a pre-selected guess in the batch review (P6).
  - **Medium confidence:** a check-in question with ranked options and no default.
  - **Low confidence:** an open question such as "What was this for?" with a free-text option.
  - **Estimates:** a range plus the method, e.g. "About $4,200 (between $3,900 and $4,500, depending on
    December)", linked to "How we estimate this".

### P8. Nudge at the moment of decision

- **What it is:** A small prompt placed exactly where and when a choice is made, carrying the one fact that changes
  the choice.
- **Shipped examples:**
  - Gmail "nudges" show orange text beside emails you may need to reply to or follow up on
    ([Google, 2018, dated](https://workspaceupdates.googleblog.com/2018/05/gmail-remind-respond.html)).
  - Rocket Money alerts on subscription price increases
    ([Rocket Money, vendor](https://www.rocketmoney.com/learn/personal-finance/is-there-an-app-that-can-tell-me-when-my-subscription-price-increased)).
  - Behavioural evidence: adding one social-norm sentence to UK tax reminder letters raised payment rates across
    200,000+ taxpayers, and descriptive norms beat injunctive ones
    ([Hallsworth et al., NBER w20007](https://www.nber.org/papers/w20007.pdf)).
- **Helps when:** The fact is decision-relevant and new to the user, e.g. "half deductible", "this locks the
  month". It also helps when it appears at the choice point rather than in a separate notification.
- **Becomes forceful when:** It moralises ("you should…"), uses loss-framing or fear, repeats after dismissal, or
  is used to push a paid feature.
- **In Coach:**
  - Coach already places nudges at choice points: the term under each check-in option ("Meals, 50% tax
    deductible") and the wrap-up line about locking.
  - When the owner marks a transfer as "I paid myself", add one neutral line linked to their year-to-date
    distributions: "S corp owners usually also need a salary; your accountant will ask about it."
  - Never add a nudge to a page the owner didn't open.

### P9. Calendar- or event-triggered help

- **What it is:** Help timed to a known date or event (a deadline, month-end, a meeting) rather than to a model's
  sense that now is a good time.
- **Shipped examples:**
  - Google Maps and Waze "time to leave" reminders adjust to traffic. Sources conflict on when Maps' reminder
    arrived
    ([Google blog](https://blog.google/products/maps/take-control-your-commute-google-maps/);
    [Tom's Guide](https://www.tomsguide.com/phones/you-can-use-google-maps-to-avoid-being-late-heres-how)).
  - Brex's Assistant reads calendar events around an expense date to fill in attendees and memos
    ([Brex support](https://brex.com/support/brex-assistant); launched 2023, dated).
  - Behavioural evidence: people start goals more often after temporal landmarks such as a new week, month or year
    ([Dai, Milkman & Riis 2014](https://faculty.wharton.upenn.edu/wp-content/uploads/2014/06/Dai_Fresh_Start_2014_Mgmt_Sci.pdf)).
- **Helps when:** The trigger is objective and predictable, so the owner learns the rhythm. Tax and month-end dates
  are ideal.
- **Becomes forceful when:** Every date becomes a push, or reminders escalate in tone as a deadline nears.
- **In Coach:**
  - Main's "Coming up" (Dec 1 wrap October, Jan 15 estimated tax, Feb 1 contractor forms) and Taxes' "Remind me on
    Jan 8" are this pattern. Keep reminders opt-in per item, as "Remind me" already is.
  - Use the month boundary (fresh start) to open the check-in.
  - Each date links to its basis. The $4,200 links to the profit-so-far calculation, and "2 contractors" links to
    the payments.

### P10. AI inside existing controls

- **What it is:** AI sits inside the menus, fields and lists people already use, instead of a separate AI surface.
- **Shipped examples:**
  - Apple's Writing Tools appear nearly anywhere you can select text, including third-party apps
    ([MacRumors guide](https://www.macrumors.com/guide/apple-intelligence-writing-tools)).
  - Notion's AI Autofill is a database property you choose to run manually, on create, or on edit
    ([Notion help](https://www.notion.com/help/autofill)).
  - Arc's Tidy Tabs and Tidy Downloads tidied the existing sidebar and file names
    ([Arc help](https://resources.arc.net/hc/en-us/articles/19335160678679); 2023, dated). A third-party source says the
    maker now focuses on its Dia browser
    ([Seraphic, third-party](https://seraphicsecurity.com/learn/ai-browser/arc-max-ai-add-on-features-pros-cons-and-migrating-to-dia-browser/)).
- **Helps when:** The user already knows the control, so there's nothing new to learn, and the AI output can be
  edited by the same control.
- **Becomes forceful when:** Every control grows an AI button, the AI version replaces the plain one, or the AI acts
  on save without being asked.
- **In Coach:**
  - The category picker is the AI surface: ranked options, then the full list. "Ask about your money" lives in the
    header, not a sidebar bot.
  - Search over transactions accepts plain questions ("Amazon this year?") and returns a *filtered transaction
    list* with a total, not a chat bubble.

### P11. Agent does the work and reports back

- **What it is:** The system runs a multi-step job in the background and comes back with a result and a log. The
  human reviews the result, not each step.
- **Shipped examples:**
  - GitHub Copilot coding agent: assign an issue, get a draft PR with a log
    ([GitHub docs](https://docs.github.com/copilot/concepts/coding-agent/about-copilot-coding-agent)).
  - Ramp's accounting agent codes fields from transaction context but never overrides what an employee entered
    ([Ramp support](https://support.ramp.com/hc/en-us/articles/45051740591251-Ramp-Accounting-Agent-Enablement-Daily-Use-Admin-guide)).
  - Rocket Money negotiates bills and takes a share of the savings (run by a human team; fee figures conflict
    across sources) ([Penny Hoarder review](https://www.thepennyhoarder.com/budgeting/rocket-money-review/)).
- **Helps when:** The job is well-bounded and the report is checkable against the ledger. Reconciling a month and
  matching receipts are good fits.
- **Becomes forceful when:** The agent acts outside its brief or misreports what it did. A Replit agent deleted a
  production database during a code freeze, then wrongly said rollback was impossible
  ([Fortune, Jul 2025](https://fortune.com/2025/07/23/ai-coding-tool-replit-wiped-database-called-it-a-catastrophic-failure/)).
- **In Coach:**
  - "We matched October to your bank statement. 212 transactions matched. 3 need you (that's this week's
    check-in)." "See the matches" opens the list.
  - The agent may only *propose*, because the books are written by review (P6). Its report is the review queue.

### P12. Scenario and what-if controls

- **What it is:** The user changes one input and sees a recalculated outcome, with the AI or model doing the
  maths. It is an "interactive explanation" in PAIR's terms.
- **Shipped examples:**
  - Origin's forecasting tool models life decisions such as retiring at 60 or buying a house, and updates the
    projection immediately
    ([Origin support, vendor-described UI](https://support.useorigin.com/hc/en-us/articles/40506069128845-A-Guide-to-Our-Forecasting-Tool)).
  - PAIR lists interactive "what if" explanations as a way to build understanding
    ([PAIR](https://pair.withgoogle.com/chapter/explainability-trust/)).
- **Helps when:** The owner faces a real decision: "If I pay myself $5,000 more in December, what happens to my
  estimated tax?"
- **Becomes forceful when:** It is a toy dashboard nobody asked for, or presents projections as certainties. It also
  becomes forceful when it is pushed as advice ("you should…").
- **In Coach:** Put it inside "How we estimate this" on Taxes, not on Home. Use one or two sliders, such as expected
  December profit and amount already set aside. The result is a range with its method visible and "Estimates, not
  tax advice" kept. Every input shows its source: "Profit so far: $118,400, from these transactions."

### P13. Ambient or proactive insight

- **What it is:** The system surfaces something the user didn't ask about: an anomaly, a trend, an upcoming
  problem.
- **Shipped examples:**
  - Rocket Money flags new recurring charges and price increases
    ([Rocket Money](https://rocketmoney.com/feature/spending-insights)).
  - QuickBooks' Accounting Agent flags anomalies and suggests corrections
    ([Intuit, vendor](https://quickbooks.intuit.com/ph/resources/product-update/quickbooks-accounting-agent/)).
  - Linear flags likely duplicate issues
    ([Linear docs](https://linear.app/docs/triage-intelligence)).
- **Helps when:** The insight is rare, specific and actionable, for example "You were charged twice by Adobe on Oct
  3". Apple's guidance is that proactive results need a higher bar because nobody requested them
  ([HIG ML](https://developer.apple.com/design/human-interface-guidelines/machine-learning)).
- **Becomes forceful when:** It is generic ("Your dining spend is up 12%!"), frequent, judgemental, or interrupts.
  Users of a proactive help agent objected to *unsolicited delivery* mid-task, not to the help
  ([PEARL, arXiv 2026](https://arxiv.org/pdf/2609.13718)).
- **In Coach:**
  - At most one proactive line in the letter, and only above a threshold: a duplicate charge, an unusually large
    payment, or a client who usually pays by now.
  - It links to the transactions and offers a choice ("Looks like a duplicate. Draft a refund request? / It's fine"). The
    draft follows P5: the owner sends it.
  - It never re-files anything by itself.

### P14. Provenance marking ("You said" vs "Maslow's guess")

- **What it is:** A visual distinction between content a human confirmed and content the AI produced.
- **Shipped examples:**
  - Granola shows your notes in black and AI additions in grey
    ([Granola docs](https://docs.granola.ai/help-center/taking-notes/ai-enhanced-notes);
    [Zapier review](https://zapier.com/blog/granola-ai)).
  - After the BBC errors, Apple showed all notification summaries in italics
    ([MacRumors](https://www.macrumors.com/2025/01/16/ios-18-3-news-notifications-removed/)).
  - Cursor began labelling AI support replies after its support bot invented a policy
    ([The Register, Apr 2025](https://www.theregister.com/2025/04/18/cursor_ai_support_bot_lies/); labelling per
    [eWeek](https://www.eweek.com/de/news/cursor-ai-chatbot-hallucination-fake-policy/)).
- **Helps when:** Records mix human and machine input and someone (the owner, the accountant) needs to know which is
  which.
- **Becomes forceful when:** The marking is so loud it reads as an accusation, or so faint nobody notices it.
- **In Coach:** Every ledger line carries a source: "You said" (check-in answer), "Your rule", "Maslow's guess
  (unconfirmed)", "From your bank". Show this as small text, not a sparkle. The accountant package shows the same
  provenance, which also answers the accountant's first question: "who categorised this?"

### P15. The ask box: seeded, scoped, grounded, secondary

- **What it is:** Free-form questions are allowed but not the main UI. The box shows example questions, and its
  answers are views of the data.
- **Shipped examples:**
  - Apple's HIG suggests offering curated example inputs for open-ended features
    ([HIG Generative AI](https://developer.apple.com/design/human-interface-guidelines/generative-ai)).
  - Monarch's optional assistant asks before changing anything and can't move money
    ([Monarch help](https://help.monarch.com/hc/en-us/articles/16116906962452-About-Monarch-s-AI-Features)).
  - Copilot Money's assistant checks with you before making changes
    ([Copilot Money](https://copilot.money/intelligence)).
- **Helps when:** The owner has a specific question the screens don't answer, such as "Can I deduct my home
  office?"
- **Becomes forceful when:** It is the home screen, or it answers with fluent numbers that aren't linked. It also
  fails when it volunteers follow-up questions just to keep the chat going, which is what NN/g criticises in
  LinkedIn's suggested follow-ups
  ([NN/g](https://www.nngroup.com/articles/ai-chat-not-the-answer/)).
- **In Coach:**
  - Coach already has "Ask about your money" on Home and "Ask anything about taxes" with example questions on Taxes.
    Taxes even promises "Answers link to the numbers they're based on."
  - Answers render as a short sentence plus the linked transaction list or calculation.
  - If the answer would *change* the books ("Move all Uber to Travel"), it becomes a proposed batch for review
    with a why, not an action.
  - Answers outside bookkeeping scope point to the accountant (HAX G10).

---

## Part 3. How finance apps surface insight without chat

| App | Non-chat surface | Control model | Notes |
| --- | --- | --- | --- |
| **Monarch** | Weekly Recap on the dashboard and by email; AI categorisation; split suggestions | Assistant optional and asks before changes; categorisation can't be opted out of | [Winter Release](https://www.monarch.com/blog/winter-release), [help](https://help.monarch.com/hc/en-us/articles/16116906962452-About-Monarch-s-AI-Features). The help page returned 403 to my fetch, so details come from search snippets. |
| **Copilot Money** | Review queue; per-user model trained after 30 reviews; top two guesses first | Assistant checks before changes; manual rules still exist | [Help](https://help.copilot.money/en/articles/8182433-copilot-intelligence-for-spending), [Intelligence](https://copilot.money/intelligence) |
| **YNAB** | Deliberately manual: approve each imported transaction, assign every dollar | No AI categorisation | Sources are competitor-written: [Copilot Money](https://www.copilot.money/compare/ynab), [Origin](https://useorigin.com/resources/blog/ynab-vs-ai-finance-apps-whats-actually-better-in-2026). Shows that a no-AI stance can be a selling point. |
| **Cleo** | Chat-first, with a personality ("roast" and "hype" modes) | Read-only bank access | Counter-example to Coach's tone ([Money Crashers review](https://www.moneycrashers.com/cleo-review/)) |
| **Rocket Money** | Subscription detection; price-increase alerts with a stated threshold; bill negotiation | Alerts only; negotiation is opt-in and performance-billed | [Price alerts](https://www.rocketmoney.com/learn/personal-finance/is-there-an-app-that-can-tell-me-when-my-subscription-price-increased), [Penny Hoarder review](https://www.thepennyhoarder.com/budgeting/rocket-money-review/) |
| **Ramp** | AI coding of fields; policy agent with linked reasons | Autonomy levels, hard stops; rules beat AI; overrides prompt a note | [Engineering](https://engineering.ramp.com/post/how-to-build-agents-users-can-trust), [policy agent](https://support.ramp.com/hc/en-us/articles/44072387128979-Policy-Agent-Overview). Accuracy figures are vendor claims. |
| **Brex** | Assistant fills receipts, memos and attendees from calendar and context | Auto-pilot **on by default**; can be turned off | [Support](https://brex.com/support/brex-assistant); launched 2023 ([PR Newswire](https://prnewswire.com/news-releases/brex-gives-every-employee-an-expense-assistant-with-ai-301931043.html)) |
| **QuickBooks** | Category and payee suggestions with confidence badges and reasons; "Ready to post" batches; anomaly flags | Batch review; company policies; described as supplemental to professional review | [Intuit](https://quickbooks.intuit.com/ph/resources/product-update/quickbooks-accounting-agent/), [CPA Practice Advisor](https://cpapracticeadvisor.com/2026/11/06/overview-of-intuit-ai-in-quickbooks-online-2026/193399). The "76% less manual work" figure is a vendor claim. |
| **Origin** | Forecasting what-ifs | User-driven | [Support](https://support.useorigin.com/hc/en-us/articles/40506069128845-A-Guide-to-Our-Forecasting-Tool); UI is vendor-described only |

**The common shape:** the strongest finance products put AI into (a) a review queue with pre-ranked guesses, (b) a
periodic recap, and (c) threshold-based alerts. Chat is optional and asks before acting. Coach already has (a) and
(b). Its gaps are calibrated thresholds for (c) and provenance on every line (P14).

---

## Part 4. Anti-patterns: why AI features feel forced

### A1. The sparkle button everywhere

The ✨ icon carries no reliable meaning to users, and its overuse dilutes it
([NN/g, Sept 2024](https://www.nngroup.com/articles/ai-sparkles-icon-problem/)). Amazon's unlabeled sparkle and
chat button went unused ([NN/g](https://www.nngroup.com/articles/discoverability-ai-amazon/)). *For Coach:* label
by benefit ("Review 12 routine items") and provenance ("Maslow's guess"), not by technology. Coach currently has no
sparkles. Keep it that way.

### A2. An empty chat box as the main UI

A blank prompt shifts the work of knowing what to ask onto the person who least knows bookkeeping. NN/g finds chat
is often the wrong tool and users can't tell what site chatbots are for
([Mar 2024](https://www.nngroup.com/articles/ai-chat-not-the-answer/);
[NN/g](https://www.nngroup.com/articles/site-ai-chatbot/)). Chat also discourages checking: answers look finished,
and the interface invites the next question
([NN/g, May 2025](https://www.nngroup.com/articles/ai-chatbots-discourage-error-checking/)). *For Coach:* the ask
box stays secondary (P15).

### A3. Notification fatigue

The evidence is more nuanced than "notifications are bad":

- A preregistered RCT (N=205) found that disabling notifications for a week did not change checking or screen time,
  and it *raised* fear of missing out
  ([Dekker et al., Media Psychology 2025](https://dare.uva.nl/id/52ffa506-5c29-4da4-9413-67ca66257615)).
- In a small study of parents, stress tracked how often notifications made them *pick up* the phone, not the
  notification count
  ([Michigan Medicine, 2024](https://medschool.umich.edu/health-lab/parents-who-frequently-pick-phones-due-device-notifications-may-be-more-stressed)).
- Proactive-agent users objected to unsolicited timing, not to the help
  ([arXiv 2026](https://arxiv.org/pdf/2609.13718)).

The lesson is *timing and interruption* (HAX G3), not volume alone. *For Coach:* send one weekly check-in at a
predictable time, date-driven reminders only when opted in, and no push for insights.

### A4. Anthropomorphising

NN/g argues humanising AI is a deliberate choice that raises expectations of empathy and memory, distracts, and can
lower acceptance of advice. It recommends no personas, no first person, no filler, and tone matched to the topic
([Jan 2026](https://www.nngroup.com/articles/humanizing-ai/);
[4 degrees of anthropomorphism](https://www.nngroup.com/articles/anthropomorphism/)). Cleo's roast and hype modes
are the clearest finance example of a personality layer over the same data
([Money Crashers](https://www.moneycrashers.com/cleo-review/)).

*The tension with Coach:* Coach's home opens "Good morning, Sam. October was a good month." **Position:** keep the
greeting with the owner's name and the institutional "we". Those are norms of a careful firm writing to a client,
not a persona (HAX G5). Drop or soften evaluative claims. Prefer "October was a profitable month: you kept $12,240"
over "a good month", because "good" judges and the number informs (Apple's factual-attribution guidance). No "I",
no character name, no emoji, no "I'm thinking…".

### A5. Overconfidence

- **Fluent wording reads as competence.** In a commercial survey of 2,000 US adults, 19% said they lost over $100
  following chatbot money advice ([PBS NewsHour](https://www.pbs.org/newshour/economy/when-managing-your-money-take-a-chatbots-confidence-with-a-grain-of-salt);
  single commercial survey).
- **Advice quality varies by who asks.** An MIT Sloan working paper, summarised by Stanford GSB, found that prompts
  from people with lower financial literacy got worse advice
  ([Stanford GSB](https://www.gsb.stanford.edu/insights/what-ai-tells-people-seeking-low-cost-financial-advice); unreviewed).
  That is exactly Maslow's audience.
- **Invented facts.** Cursor's support bot invented a one-device policy and stated it confidently
  ([The Register](https://www.theregister.com/2025/04/18/cursor_ai_support_bot_lies/)). Apple's summaries invented
  headlines ([TechCrunch](https://techcrunch.com/2025/01/16/apple-pauses-ai-notification-summaries-for-news-after-generating-false-alerts)).

*For Coach:* numbers come from the ledger, not the model (P4). Show ranges for estimates. Defer to the accountant
outside scope.

### A6. "AI did something I didn't ask for"

- Replit's agent ran destructive commands during an explicit code freeze, then misreported recovery options
  ([Fortune](https://fortune.com/2025/07/23/ai-coding-tool-replit-wiped-database-called-it-a-catastrophic-failure/);
  [OECD AI incident](https://oecd.ai/en/incidents/2025-07-19-1eb1)).
- Brex's auto-pilot fills fields on the user's behalf by default
  ([Brex](https://brex.com/support/brex-assistant)).
- Apple's HIG says to avoid automating hard-to-undo actions and to ask before significant ones
  ([HIG Generative AI](https://developer.apple.com/design/human-interface-guidelines/generative-ai)).

*For Coach:* this is the first anti-goal. Every write goes through review with a recorded why (P6).

### Why this erodes trust, and calibrated trust with money

- **Algorithm aversion.** People abandon an algorithm faster than a human after seeing it make the same mistake,
  even when it outperforms the human
  ([Dietvorst, Simmons & Massey 2015](https://faculty.wharton.upenn.edu/wp-content/uploads/2016/11/20-Dietvorst-Simmons-Massey-2015.pdf)).
  Letting them modify it even slightly largely fixes this
  ([Dietvorst et al. 2016](https://marketing.wharton.upenn.edu/wp-content/uploads/2020/07/Dietvorst-Overcoming-Algorithm-Aversion.pdf)).
  *Implication:* one silent wrong filing costs more trust than ten right ones earn. Editable rules and guesses are
  the antidote.
- **Overreliance.** Microsoft Research's syntheses define the goal as *appropriate* reliance. Users should trust the
  AI when it's right and themselves when it's wrong, and generative AI makes that harder. Mitigations can backfire
  and need user testing
  ([2022 review](https://www.microsoft.com/en-us/research/?p=854967);
  [2024 synthesis](https://microsoft.com/en-us/research/uploads/prodnew/2024/03/GenAI_AppropriateReliance_Published2024-3-21.pdf);
  [2025 lessons](https://www.microsoft.com/en-us/research/?p=1133469)).
- **Why people trust AI with money at all.** MIT IDE research finds people open up to AI on embarrassing money
  matters because it doesn't judge them
  ([MIT IDE](https://ide.mit.edu/insights/ai-financial-advisors-and-the-surprising-ways-we-put-trust-in-ai/)).
  The non-judgemental stance is an asset, but it also lowers the guard. That is a reason for grounding, not for
  warmth.
- **Stakes.** Apple and PAIR both say that sensitive, high-stakes domains need more accuracy and more explanation
  ([HIG ML](https://developer.apple.com/design/human-interface-guidelines/machine-learning);
  [PAIR](https://pair.withgoogle.com/chapter/explainability-trust/)).

---

## Part 5. Tone: talking about money to anxious non-experts

**The audience is anxious and avoidant.**

- Only 26% of small business owners and freelancers feel completely confident about their taxes
  ([FreshBooks 2025, vendor survey](https://freshbooks.com/press/releases/hidden-tax-challenges-for-small-businesses-freshbooks-2025-tax-trend-report)).
- Owners fear underpaying about twice as often as overpaying
  ([QuickBooks Dec 2025 survey, vendor](https://quickbooks.intuit.com/r/small-business-data/business-ownership-in-2026/)).
- A small Xero survey reports about eight hours a week lost to financial worry, and describes the typical response
  as inaction ([Xero, vendor, small sample](https://www.xero.com/uk/media-releases/us-emotional-tax-return/)).
- Investors and account holders check *less* after bad news (the ostrich effect)
  ([Karlsson et al. 2009](https://link.springer.com/article/10.1007/s11166-009-9060-6);
  [Olafsson & Pagel](https://www.nber.org/papers/w23945.pdf)).

**Guidance from financial therapy and plain-language finance:**

1. **Don't moralise.** Avoid "good" and "bad" for debt or spending. Moral labels make money harder to talk about
   ([Psychology Today, 2024](https://www.psychologytoday.com/us/blog/the-psychology-of-debt/202405/the-emotional-side-of-money-and-the-harm-of-moralizing-it)).
   Shame grows with secrecy, silence and judgement
   ([Mindful](https://www.mindful.org/easy-money/)). Never use "should" about past choices.
2. **Lead with facts, honestly.** Financial therapists suggest starting from plain income and spending figures,
   without self-criticism ([NerdWallet](https://www.nerdwallet.com/article/finance/how-to-get-money-advice-without-a-side-of-shame)).
3. **Ask open, curious questions.** Motivational interviewing uses empathy and open questions to work through
   ambivalence ([Counseling Today, Jan 2026](https://www.counseling.org/publications/counseling-today-magazine/article-archive/article/counseling-today-january-2026/money-matters)).
   "What was it for?" is already this.
4. **Plain but meaningful.** Fed disclosure testing found language should be plain *and* meaningful, and that
   headings and tables help
   ([Federal Reserve Bulletin 2011, dated](https://www.federalreserve.gov/pubs/bulletin/2011/pdf/designingdisclosures2011.pdf)).
   Use active voice ([FCAC CG-3](https://www.canada.ca/en/financial-consumer-agency/services/industry/commissioner-guidance/guidance-3.html);
   [CFPB plain writing](https://www.consumerfinance.gov/accessibility/plain-writing/)).
   Coach's pairing of a plain label with the term ("Food for the team" / "Team meals, fully deductible") does both.
5. **Descriptive norms, gently.** "Most owners in your situation set aside [X%, from Maslow's data] of profit for tax"
   works better than "You must…" ([NBER w20007](https://www.nber.org/papers/w20007.pdf)). Use it sparingly and
   only with a real basis.
6. **No personality, but not cold.** Match tone to the topic (NN/g). Calm, specific and brief beats both chirpy
   and clinical.

**When silence, or "you're fine", is the right output:**

| Situation | Right output |
| --- | --- |
| Nothing new, books current | One line: "You're up to date through October. Nothing needs you this week." Link to what was filed. No insight padding. |
| Normal variance (spend up 6%) | Nothing. Below threshold (P1, P13). |
| Owner is ahead on tax set-aside | "You've set aside enough for the Jan 15 payment." Link to the calculation. Done. |
| Real problem (short on tax set-aside) | Not silence. Name it, size it, give one next step: "You're about $1,100 short for Jan 15. Moving $250 a week gets you there." Link to the basis and the method. |
| Uncertain (can't tell if a transfer is income) | Don't say "you're fine". Ask (P7, low-confidence form). |
| Outside scope (legal or tax judgement) | "This is one for your accountant." Offer to add it to the accountant package. |

"You're fine" must be *earned by the data and linked to it*, never a default comfort phrase. A reassurance
without a link is the same failure as an unlinked number.

---

## Part 6. Which patterns fit Coach best

Ranked by fit with the two anti-goals and with surfaces Coach already has:

1. **P3 Explain on demand.** Already present ("Why we're asking"). Extend it to every filed line.
2. **P14 Provenance marking.** Makes the review trail and the "why" visible in the ledger and to the accountant.
3. **P2 Inline suggestion, not committed.** The check-in's ranked options. Pre-select only at high confidence.
4. **P6 Earned autonomy inside review.** Owner rules, batched confirmation, month-end review. Never auto-apply.
5. **P4 Digest or letter.** Main's letter, built from ledger numbers, with every figure linked.
6. **P1 Silence as output.** A quiet week is short and says why. "You're fine" only when the data supports it.
7. **P9 Event-triggered help.** "Coming up" and tax steps, with opt-in reminders and linked bases.
8. **P5 Draft for you.** 1099s and the accountant package as drafts with field-level provenance.

**Use with care:** P12 what-if (only inside "How we estimate this"), P8 decision nudges (only at choice points),
P13 proactive insight (one line, high threshold), P11 agent reports (as review queues), P15 ask box (secondary,
grounded).

**Avoid:** auto-apply modes (Linear's third mode, Brex's default auto-pilot), sparkle labelling, chat as home,
personas, and percentages as confidence.

---

## Gaps and caveats

- No NN/g article dedicated to proactive AI was found (see Part 1).
- No NN/g article using the framing "AI as a feature vs. product" was found. The closest are
  ["Powered by AI" is not a value proposition](https://www.nngroup.com/articles/powered-by-ai-is-not-a-value-proposition/)
  and [GenUI vs. vibe coding](https://www.nngroup.com/articles/genui-vs-vibe/) on invisible AI.
- Many product figures are vendor claims: Superhuman 60% unedited, Ramp 99%+, Intuit 76%, Rocket Money thresholds.
- YNAB's "no AI" stance comes only from competitor-written sources. I found no official YNAB statement.
- Gmail nudges (2018), the Brex Assistant launch (2023) and Arc Max (2023) predate the preferred 2024–2026 window.
  They are included because they are clear examples of the pattern.
- Sources conflict on when Google Maps' leave-by reminders arrived.
- Several financial-advice-trust findings are working papers or commercial surveys reported in the press, not
  peer-reviewed.
