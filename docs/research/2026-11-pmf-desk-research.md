# Maslow Books: product-market-fit desk research

Research date: 2026-11-24. This refreshes and extends `design-lab/research/ai-cfo/01-market-landscape.md` (2026-11-23).

Scope:

- Maslow Books is a local-first Mac bookkeeping app that replaces Mercury Books.
- **Coach** is its "CFO habits, without the CFO" direction.
- Two candidate segments:
  - **(a)** one-person S-corps;
  - **(b)** Schedule C sole proprietors who upload a CSV or PDF each month, mix personal and business money, and have no accountant.

## How to read the tags

| Tag | Meaning |
|---|---|
| **[F]** | I fetched and read the page during this pass (2026-11-24). |
| **[S]** | Taken from a search-result summary; I did not open the page. |
| **[V]** | A vendor claim about its own product. Combined with [F] or [S]. |
| **[?]** | Unverified, or sources conflict. |

Dates in parentheses are the source's publication or effective date, where known.

### Limitations

- **Reddit:** I tried once (`reddit.com/r/smallbusiness/search?q=mercury+books`). WebFetch refused it ("unable to fetch from www.reddit.com"). This doc quotes no forum threads.
- **Survey samples mostly exclude one-person businesses:**
  - Bluevine 2026 covers 2–249 employees.
  - Relay 2026 requires at least 2 employees or contractors.
  - QuickBooks 2026 (0–250 employees) is the only one that clearly includes solo owners.
  - Xero's sample is not stated.
  - So most "owner" statistics below describe businesses somewhat larger than both target segments.
- **No independent reviews of Mercury Books yet:** it launched on 2026-09-16, and I found only vendor and competitor content.
- **Not tax or legal advice.** Rules are cited for product design only.

### Changes since 01-market-landscape.md

- **New: Mercury Books.** It launched 2026-09-16, and the 01 doc predates it. Its price is now confirmed (see §1).
- **The "88% hit a cash surprise" figure is Relay 2025, not Bluevine.** The Bluevine 2026 page does not cover cash surprises [F]. Relay's 2026 figure is 78% overall, or 85% at the revenue ranges matched to 2025 [F].
- **Lettuce:** Grow is $49 a month (struck-through $99). Pro (S-corp) is $299 a month, or $249 billed annually [F]. The old "from $99" line is stale.
- **Kick:** Free (250 transactions a year), Basic $40, Plus $100, Advanced $300 [F]. The old figures of $35 and $125 were wrong.
- **Keeper:** Bookkeeping Only is $20 a month. Business is $1,199 a year and includes the 1120-S [F].
- **Lili:** Smart is $35 and Premium $55 [F]. The plans page does not name "Accountant AI"; it lists "Lili AI" categorization.
- **Pilot:** Essentials starts at $99 a month and is AI-only, with no human bookkeeper listed. The Core price shows as "$0", which looks like a display bug [F].
- **Collective:** S Corp is $349 a month, now [F]. The page says only "Save 15%" on yearly billing, so the old "$296 billed annually" figure is dropped.
- **Every is out of scope.** Its pricing page targets "startups from day zero through Series A," mostly Delaware C-corps, with bookkeeping from $330 a month. It does not list an "AI CFO" [F].
- **Collective Accounting launched in March 2024, not 2026.** A search summary called it an October 2026 launch, but that was the page's update date [F]. The PYMNTS "QuickBooks tool for freelancers" is also from 2024 [F].
- **QBO's "25 prompts a month" cap is still unverified.** The pricing page says only "Limited capacity" [F].

---

## 1. Competitors and their AI features (as of November 2026)

### 1a. Mercury: the product being replaced

- **What Mercury Books is**
  - Double-entry accounting built into the Mercury account, on a cash or accrual basis.
  - It categorizes and reconciles automatically and produces P&L, balance sheet and cash-flow reports.
  - It links external banks, cards, Stripe, PayPal and Gusto.
  - Advisor seats are unlimited.
  - It is positioned to *replace* QuickBooks, "not sync with it."
  - Sources: [mercury.com/books](https://www.mercury.com/books) [F][V]; [launch post, 2026-09-16](https://mercury.com/blog/introducing-mercury-books) [F][V]; [CPA Practice Advisor, 2026-09-30](https://www.cpapracticeadvisor.com/2026/09/30/mercury-debuts-accounting-software-for-its-digital-banking-platform/190825/) [F].
- **Who can use it:** Mercury account holders only [F].
- **Tax features:** none described [F].
- **Export:** not described on any page I fetched.
  - Mercury can export *banking* transactions as CSV or XLSX ([help article](https://support.mercury.com/hc/en-us/articles/28768700685844-Exporting-transaction-data) [S]).
  - The Books page advertises an API and MCP access for Claude, ChatGPT and scripts [F].
  - So "Mercury locks your data in" would be an overstatement. The accurate claim is that "a ledger export is not documented."
- **Price after 2026: verified.**
  - The pricing page lists Books as an add-on at "$35/mo, waived until Dec 31, 2026" on all plans ([pricing](https://mercury.com/pricing) [F]).
  - **The waiver has conditions.** The perks page rules say the fee is waived through Dec 31, 2026 only "for customers who subscribe on or before Dec. 1, 2026." Customers who subscribe from Dec 2 "may receive a one-month subscription fee waiver." After that, "$35 monthly subscription fee will automatically apply unless canceled" ([perks page](https://mercury.com/perks/mercury-books) [F]).
  - One search summary said "Free through January 2027." That wording did not appear when I fetched the page, so I treat the conflict as settled in favor of the rules text.
- **Command** (2026-06-16)
  - An AI agent that acts on plain-language requests: it categorizes, compares cash position, and prepares payments, invoices and business-to-personal transfers.
  - "Nothing ever happens without your approval."
  - Card numbers, SSNs and credentials are kept out of the model. It is available to every customer, with no price stated.
  - Source: [post](https://mercury.com/blog/introducing-mercury-command) [F][V].
  - Inside Books, Command writes journal entries, reorganizes the chart of accounts and bulk-recategorizes, and asks for confirmation each time [F].
- **Insights** (2026-03-11)
  - Dashboards for burn, runway and spend.
  - AI alerts on notable cash-flow changes, which open into a chat.
  - Live for all Business and Personal customers.
  - **It does not describe a forward forecast; it shows "how long your cash may last" (runway).**
  - Source: [post](https://mercury.com/blog/introducing-insights) [F][V].
- **Mercury plans:** $0, Plus $29.90 and Pro $299 a month [F].

### 1b. Competitor table

Segment fit key: **a** = serves one-person S-corps; **b** = serves Schedule C owners with no accountant; **–** = poor fit.

| Product | AI features now | Price tiers (monthly unless noted) | Target | Fit | Sources |
|---|---|---|---|---|---|
| **Mercury Books** | Auto-categorization and reconciliation. Command agent with approval. Insights alerts plus chat. MCP and API. | $35 after the waiver (see 1a); a Mercury account is required | Founders and SMBs on Mercury, and their accountants | a (if they bank at Mercury) | see 1a [F] |
| **QuickBooks Online** (Intuit Intelligence) | **Simple Start:** AI chat ("Limited capacity", beta), categorization, Deduction Maximizer. **Essentials:** Accounting AI clean-up, "Estimates quarterly payments" (Business Tax AI), annual books check-in. **Plus:** auto-categorized and verified, P&L insights, scenario chat, anomaly detection. **Advanced:** Finance AI insights, continuous books quality checks. | Free $0 (1 bank account, 2 invoices). Simple Start $38, Essentials $85, Plus $140, Advanced $340. Essentials and up rose for renewals from 2026-08-01. | All SMBs; accountants | a, b | [pricing](https://quickbooks.intuit.com/pricing/) [F]; [price change](https://quickbooks.intuit.com/r/product-update/quickbooks-price-changes/) [F]; [Business Tax AI, about 2026-02](https://quickbooks.intuit.com/r/product-update/intuit-intelligence-ai-business-tax-2026/) [F][V] |
| **QuickBooks Solopreneur** | No AI listed in the review | Lite $20; "Simple Start" $38 | "One-person businesses and freelancers"; Schedule C | b | [Fortune, 2026-09-21](https://fortune.com/article/quickbooks-free-vs-solopreneur/) [F] (Intuit paid a partnership fee) |
| **Xero** (JAX) | Smart Document Capture (live). Auto reconciliation. **Cash Flow Actions (beta): "preventative plans to protect payroll, delay non-critical bills and bridge cash gaps."** Bill Protection (beta). XeroForce agent builder. Connectors for M365, Claude and ChatGPT. | Early $27, Growing $59, Established $97 (90% off for 6 months until Nov 30). JAX plan inclusion not stated. | SMBs and advisors | a | [pricing](https://www.xero.com/us/pricing-plans/) [F]; [Xerocon London, 2026-07-08](https://blog.xero.com/us/product-updates/xerocon-london-2026-agentic-era-small-business-finance/) [F][V]; [Xerocon US](https://www.xero.com/media-releases/new-ai-innovations-xerocon-denver/) [S] |
| **Digits** | Autonomous ledger: 24/7 AI bookkeeping and reconciliation, AI quality checks, Ask Digits chat | Essentials $65 ("Solopreneurs"), Core $100, Pro $250 | Solos up to scaling startups | a | [pricing](https://digits.com/pricing) [F] |
| **Puzzle** | AI Suite (Chat, Cowork, Close) on all plans. 85–90% auto-categorization [V]. Cash, burn, runway and margin insights from Core. AI review and reconciliation on Complete. Metered AI credits. | Starter $30 (25 lifetime credits), Core $72, Complete $120 (100 credits a month), Scale $360 | Startups; "your first books" | a | [pricing](https://puzzle.io/pricing) [F] |
| **Found** | Taxes Pocket auto set-aside. Real-time tax estimates. Write-off detection. Found Assistant chat ("AI can make mistakes"). | Free $0, Plus $35 ($26.25 annual), Pro $80 ($60 annual). **In-app quarterly payments on Plus and Pro, Schedule C only.** Generates Schedule C and 1120/1120-S forms. | Self-employed; banking plus books | **b** (some a) | [pricing](https://found.com/pricing) [F] |
| **Lili** | "Lili AI" predictive categorization (Smart and Premium). Accountant AI chat (2025-10, plan not stated). Automatic tax set-aside. | Core $0, Pro $15, Smart $35, Premium $55 | Freelancers and sole proprietors; banking | **b** | [plans](https://lili.co/plans) [F]; [Accountant AI, 2025-10-21](https://lili.co/blog/lili-launches-accountant-ai-to-help-small-businesses-manage-their-finances) [F][V] |
| **Lettuce** | LettuceHead AI assistant 24/7. Automatic "reasonable salary" management. Estimated taxes paid year-round (Pro). | Grow $49 (struck-through $99). **Pro (S-corp) $299, or $249 annual**; 1040 add-on $500 a year. Pro + Healthcare $438. | Solos: Grow for $40–69k income; Pro for "existing S Corps earning $70K+" | **a** | [pricing](https://lettuce.co/pricing) [F] |
| **Collective** | "Embedded AI assistant"; AI-assisted categorization by a human team | LLC $199, **S Corp $349**; payroll $15 per employee per month | "Businesses-of-one"; S-corp tier | **a** | [pricing](https://www.collective.com/plans-and-pricing) [F] |
| **Keeper** | AI deduction finding, categorization, "Ask" | Bookkeeping Only $20 a month. Standard $199 a year, Premium $399 a year (quarterly payments). **Business $1,199 a year (1120-S).** A tax pro signs returns. | Freelancers; S-corps on Business | b, a | [pricing](https://www.keepertax.com/pricing) [F] |
| **Kick** | AI categorization, receipt matching. MCP/CLI for Claude, ChatGPT and Cursor. Year-end tax package for the CPA. | Free (250 transactions a year), Basic $40, Plus $100, Advanced $300 | "New businesses and sole props" up to multi-entity | a, b | [pricing](https://kick.co/pricing) [F] |
| **Pilot** | AI Accountant (2026-02-04): "fully autonomous… zero human intervention" [V]. AI answers about cash flow. | Bookkeeping Essentials $99 (AI-only). Core has a human bookkeeper (price broken on the page). Tax: SMLLC from $1,000 a year, **S-corp from $2,000 a year** (requires Pilot bookkeeping). CFO from $2,450 a month. | SMBs and startups | a | [pricing](https://pilot.com/pricing) [F]; [CPA Practice Advisor](https://www.cpapracticeadvisor.com/2026/02/04/pilot-rolls-out-fully-autonomous-ai-accountant/177453/) [F] |
| **Wave** | None advertised on the pricing page | Starter $0. Pro $19 (auto-import, auto-categorization). Advisors (human bookkeeper) $149–199. Receipts add-on $8–11. | Very small businesses | **b** | [pricing](https://www.waveapps.com/pricing) [F] |
| **FreshBooks** | ChatGPT app ("Ask ChatGPT about your invoices… cash flow"); Claude connector | Lite $23, Plus $43, Premium $70, Select custom | Invoicing-led freelancers | b | [pricing](https://www.freshbooks.com/pricing) [F] |
| **Every** | "AI-enriched" categorization; compliance agents. AI CFO, Bookkeeper and CHRO agents announced 2026-03. | Bookkeeping from $330; tax from $1,500 a year; bundles from $1,000 a month | Startups through Series A (C-corps) | – | [pricing](https://www.every.io/pricing) [F]; [CPA Practice Advisor, 2026-03-19](https://www.cpapracticeadvisor.com/2026/03/19/every-unveils-back-office-agents-for-small-businesses/179927/) [S] |
| **Bench** (now Employer.com / Mainstreet) | Not assessed | About $249–300+ [?] | Small businesses | – | [uplinq timeline](https://www.uplinq.com/compare/what-happened-to-bench) [S]; [G2](https://www.g2.com/products/bench-by-employer-com/pricing) [S] |

### 1c. Notable 2026 "AI CFO" and "AI bookkeeper" launches for small or solo owners

| Product | What it is | Price | Sources |
|---|---|---|---|
| **cfo.ai "Ari"** (2026-09-10; formerly Runway Financial) | An always-on virtual CFO in Slack. Connects QuickBooks, NetSuite and Stripe; monitors cash, churn and margin; alerts; suggests fixes. The founder says "A chatbot waits for you to ask… that's not how a CFO works." | Not stated | [SiliconANGLE](https://siliconangle.com/?p=837986) [F][V] |
| **Pilot AI Accountant** (2026-02) | Autonomous bookkeeping (see table) | $99+ | as above [F] |
| **Every agents** (2026-03) | AI CFO for burn, runway and scenarios. Aimed at startups. | as above | as above |
| **Payouts.com "Digital Employee"** (2026-07) | Role-based finance agents for solo owners and small teams | Not found | [selfemployed.com](https://www.selfemployed.com/?p=103857) [S] |
| **Mastercard Virtual CFO** (2026-03) | Sold through banks and software vendors, which embed it | n/a | [Fortune](https://dc.fortune.com/2026/03/10/small-businesses-cant-afford-finance-chief-mastercard-virtual-cfo-ai) [S] (from 01 doc) |
| **Zirano, Wyzr, CentSight, EverCFO** | Small launches; no traction evidence | Zirano from $19 [?] | carried from 01 doc [S] |

**What this means for Coach.** Several 2026 products now push proactive alerts:

- Mercury Insights alerts;
- Xero Cash Flow Actions;
- Ari ("not a chatbot").

Coach's "one heads-up a week" is a deliberately *lower-volume* version of the same idea. Of these, **Xero Cash Flow Actions is the nearest analogue to a forward cash forecast, and it is in beta.** I found no product that does "Check a purchase" (low points with and without the purchase, no verdict). QBO Plus's "Chat to plan scenarios" (beta) is the closest.

---

## 2. Pricing anchors for solo owners

| Category | Product or source | Price | Tag, date |
|---|---|---|---|
| **DIY software, $0–20** | QuickBooks Free | $0 (1 bank account, 2 invoices a month) | [F] [QBO pricing](https://quickbooks.intuit.com/pricing/), Nov 2026 |
| | Wave Starter / Pro | $0 / $19 | [F] [Wave](https://www.waveapps.com/pricing) |
| | Found / Lili Pro | $0 / $15 | [F] [Found](https://found.com/pricing), [Lili](https://lili.co/plans) |
| | Kick Free | $0 up to 250 transactions a year | [F] [Kick](https://kick.co/pricing) |
| | QuickBooks Solopreneur Lite | $20 | [F] [Fortune, 2026-09-21](https://fortune.com/article/quickbooks-free-vs-solopreneur/) |
| | Keeper Bookkeeping Only | $20 | [F] [Keeper](https://www.keepertax.com/pricing) |
| **DIY software, $20–100** | Xero Early / Growing / Established | $27 / $59 / $97 | [F] [Xero](https://www.xero.com/us/pricing-plans/) |
| | Puzzle Starter / Core | $30 / $72 | [F] [Puzzle](https://puzzle.io/pricing) |
| | **Mercury Books** | **$35** (waived through 2026-12-31 only if subscribed by 2026-12-01) | [F] [perks rules](https://mercury.com/perks/mercury-books) |
| | Found Plus / Lili Smart | $35 / $35 | [F] |
| | QBO Simple Start / Essentials | $38 / $85 | [F] |
| | Kick Basic | $40 | [F] |
| | Digits Essentials / Core | $65 / $100 | [F] [Digits](https://digits.com/pricing) |
| | Found Pro | $80 | [F] |
| **AI-plus-human or done-for-you, $99–400** | Pilot Bookkeeping Essentials (AI-only) | from $99 | [F] [Pilot](https://pilot.com/pricing) |
| | Keeper Business (includes 1120-S) | $1,199 a year (about $100 a month) | [F] |
| | Wave Advisors | $149–199 | [F] |
| | Collective LLC / S Corp | $199 / $349 | [F] [Collective](https://www.collective.com/plans-and-pricing) |
| | Lettuce Pro (S-corp, includes 1120-S filing and payroll) | $299 monthly, or $249 annual | [F] [Lettuce](https://lettuce.co/pricing) |
| | Bench (Employer.com) | about $249–300+ | [S][?] |
| **Fractional CFO** | Pilot CFO Basic / Essentials / Custom | from $2,450 / $3,150 / $5,250 a month (billed annually) | [F] [Pilot](https://pilot.com/pricing) |
| | Market guides | about $3k–12k a month; "light" retainers about $1.4k–2.8k | [S] [Futureproof](https://www.runfutureproof.com/blog/fractional-cfo-rates), [eightx](https://eightx.co/blog/average-fractional-cfo-engagement-size-by-stage) (vendor blogs) |
| **CPA tax prep: 1120-S** | NSA survey average | $903 per return | [F] via [Lili's page](https://lili.co/blog/cost-of-tax-preparation-by-cpa), citing NSA 2020–21 |
| | 2026 guides | $1,200–3,500 | [F] [beancount.io](https://beancount.io/blog/2026/04/16/average-cost-cpa-tax-preparation-small-business) (undated; cites NATP without a link) [?] |
| | Pilot S-corp tax | from $2,000 a year (with Pilot books) | [F] |
| **CPA tax prep: 1040 + Schedule C** | NSA survey average (Schedule C form only) | $192 per form | [F] via Lili, NSA 2020–21 |
| | 2026 guide (whole 1040 + Schedule C) | $300–900 | [F] beancount.io [?] |
| | Pilot single-member LLC tax | from $1,000 a year | [F] |

**Reading the table**

- **Mercury Books ($35) sits at the median of DIY software.**
- **Segment (b)'s anchors cluster at $0–20:** Found, Lili Pro, Wave, QuickBooks Free and Solopreneur Lite.
- **Segment (a)'s alternative is done-for-you at $249–349 a month,** with the 1120-S included.
- **For (a), the CPA fee gap is large:** 1120-S prep runs roughly $900–3,500 a year, against $200–900 for a 1040 with Schedule C. The S-corp owner therefore already has a CPA relationship and pays for it. Coach's "questions for your CPA" output fits that relationship.

---

## 3. Which problems owners demonstrably pay to solve

### 3a. Evidence on pain

| Pain | Evidence | Sample caveat |
|---|---|---|
| **Tax surprises** | 56% "caught off guard by a tax outcome"; 23% faced an unexpectedly large tax bill ([Xero Emotional Tax Return via CPA Practice Advisor, 2026-02-12](https://cpapracticeadvisor.com/2026/02/12/small-business-owners-lose-33-workdays-a-year-to-tax-and-financial-stress-xero-study-finds/177978) [F]). 77% report tax anxiety; **23% fear underpaying vs 12% overpaying** ([QuickBooks, fielded Dec 2025, n=1,305](https://quickbooks.intuit.com/r/small-business-data/business-ownership-in-2026/) [F]). | Xero: "hundreds", size unstated. QuickBooks: 0–250 employees. |
| **Tax confidence and penalty fear** | Only 26% are "completely confident" about taxes. 46% are motivated mainly by avoiding penalties; 37% worry about audits. 33% hire an accountant; 35% use software. ([FreshBooks 2025 survey, n≈1,300, updated 2026-02-10](https://www.freshbooks.com/press/data-research/2025-small-business-tax-trends-procrastinator-or-planner) [F]) | Includes freelancers, so the closest match to (b). |
| **Cash shortfalls** | 78% had at least one unexpected cash-flow issue in the past year. 61% say it hurt the business. **Best month brings in 5.5× the worst; 30.4% had a month with no incoming cash. Balances take about 6 weeks to recover after a drop.** ([Relay Cash Flow Compass 2026, n=1,031, fielded Jul 2026](https://relayfi.com/cash-flow-compass/) [F]). 39% say one late payment threatened payroll or bills; **54% skipped or cut their own pay** (QuickBooks 2026 [F]). | Relay requires at least 2 employees or contractors. |
| **Time spent** | 22 hours a month on financial management; "33 working days" lost to stress (Xero 2026 [F][V]). 32% spend 3–5 hours on business taxes (FreshBooks [F]). | Vendor-commissioned. |
| **Desire to hand off** | Finance and accounting is the **#1 task owners want to hand off (25%)** ([Adobe Express / Talker Research, n=1,000, Apr–May 2026](https://www.adobe.com/express/learn/blog/survey-small-business-owners-wear-many-hats) [S]). Bookkeeping and taxes are the top task owners would give to AI (17%) (QuickBooks 2026 [F]). | |
| **Messy books / catch-up** | Pilot Tax requires Pilot bookkeeping. Keeper Premium sells "late filings up to 5 years back." Lettuce and Collective bundle migration and clean-up [F]. **No survey number found.** | |
| **CPA cost** | 1120-S prep costs 3–5× a Schedule C (§2). Collective's launch frames owners as "overpaying CPAs" ([PYMNTS, 2024](https://www.pymnts.com/?p=1875837) [F][V]). | |

### 3b. "Pay to have it done" vs "pay for insight"

- **Money clearly flows to "have it done."**
  - The priced tiers that sell to these segments ($199–349 a month for Collective and Lettuce, Keeper Business at $1,199 a year, Pilot tax at $1,000–2,000+ a year) all bundle **filing, payroll or a human bookkeeper**.
  - The survey "hand-off" answers (25% and 17%) point the same way.
- **Insight is mostly given away or bundled.** None of it is sold on its own:
  - Mercury Insights and Command are free on all plans.
  - Found's estimates and assistant are free.
  - QBO puts "Estimates quarterly payments" in Essentials ($85).
  - Puzzle's runway insights come at Core ($72).
- **Willingness to spend on AI tools is modest.**
  - 33% spend nothing on AI tools; 28% spend $25–99 a month; 16% spend $100–249 ([Bluevine 2026, n=942, 2–249 employees](https://www.bluevine.com/blog/small-business-ai-trends-report-2026) [F]).
  - That is spending on AI tools in general, not finance tools.
- **There is demand for a human.**
  - 86% rate "ability to speak to a human" important; 66% say "very important" ([Simply Business, n=1,047, 2026-06-17](https://www.simplybusiness.com/small-businesses-are-using-ai-but-theyre-not-letting-it-run-the-show-2026-outlook/) [F]).
  - For cost-cut and growth advice, 37% would trust a human expert, 20% an AI tool alone, and 34% both equally (QuickBooks 2026 [F]).
  - 39% want "a human in the loop" before trusting AI (Relay 2026 [F]).
- **Conclusion: evidence that owners pay for *insight without a human* is thin.** I found none specific to solo owners. This is the main pricing risk for Coach (see §5, A1).

---

## 4. Where a local-first, AI-optional, advice-free tool could win or lose

### Could win

| Advantage | Evidence | Strength |
|---|---|---|
| **Data ownership after provider failure** | Bench shut down on 2024-12-27 with no notice. More than 35,000 US customers were affected. Downloads were possible only until March 2025 ([TechCrunch](https://techcrunch.com/2024/12/27/bench-shuts-down-leaving-thousands-of-businesses-without-access-to-accounting-and-tax-docs) [F]). | Strong story; unproven as a reason people buy. |
| **Mercury Books migration moment** | A $35 fee starts on 2027-01-01 for early subscribers, and after a one-month waiver for later ones [F]. Mercury Books requires a Mercury account [F]. | A dated trigger, but $35 is cheap. People switch over AI quality or fit, not price alone. |
| **Orphaned Mac desktop users** | Intuit stopped selling QuickBooks Desktop Mac Plus to new US customers on 2024-09-30 ([Intuit](https://quickbooks.intuit.com/r/whats-new/quickbooks-desktop-stop-sell/) [F]). "Mac 2024 is the final Mac version" [S]. Support end date: 2027-09-30 per [Parallels](https://www.parallels.com/apps/quickbooks/) [S], but [Method](https://www.method.me/blog/quickbooks-desktop-discontinued/) says support was extended [S][?]. | Real but shrinking audience; size unknown. |
| **Privacy and data-security worry** | Data security is the top barrier to deeper AI use for 33% (up from 23% in 2025) (Bluevine [F]). 34% cite privacy and security risk, and 30% "errors that go unnoticed" (Relay 2026 [F]). | Moderate; generic AI concern, not bookkeeping-specific. |
| **No forced AI** | QBO users asked for plans without AI, and Intuit said there is "no option to disable AI" (01 doc, [QB community](https://quickbooks.intuit.com/community/banking-4/how-can-i-turn-off-all-ai-agents-in-processing-transactions-in-my-banking-24243) [S]). 78% don't fully trust AI unsupervised (Bluevine [F]). | Moderate; it is a vocal minority. |
| **Arithmetic, not advice** | Accuracy is a top barrier (36%): owners "can't risk an AI hallucination" on taxes (Simply Business [F]). | Supports showing the working, not a verdict. |
| ~~BYO AI as a differentiator~~ | Mercury Books, Kick, FreshBooks and Xero already expose MCP or ChatGPT/Claude connectors [F]. | **Not a differentiator.** It is table stakes. |

### Could lose

| Risk | Evidence |
|---|---|
| **No bank feeds** | Every competitor in §1 auto-imports. Relay: 41% sync bookkeeping software with their bank [F]. Wave charges for auto-import (Pro $19) [F], which shows people pay for it. Monthly CSV/PDF upload is a step backwards for most buyers. |
| **No mobile** | QBO Solopreneur Lite, Keeper, Found, Lili and Mercury are all mobile-first or have a mobile app [F]. Segment (b) leans mobile. |
| **No human** | 86% value reaching a human; 39% want a human in the loop (above). Done-for-you is where the money is (§3b). |
| **Mac-only** | No data on Mac share among sole proprietors. **Unverified.** |
| **"Just tell me what to do"** | 70% of UK SMEs act on generic AI tax advice before asking their accountant (01 doc, [TechRadar](https://techradar.com/pro/smbs-are-acting-on-financial-advice-from-ai-chatbots-before-talking-to-their-accountant-as-experts-warn-that-pressure-is-only-going-to-grow) [S]). Lettuce *automates* the salary decision and Found *pays* estimates [F]. An advice-free tool asks the owner to take the last step. |
| **Free incumbents for (b)** | Found Free and QuickBooks Free already do set-aside, estimates and categorization at $0 [F]. |

### Done-for-you vs DIY

- **Done-for-you signals:**
  - Adobe: 25% want to hand off finance (the top category) [S].
  - Relay: 40% work with a dedicated bookkeeper or accountant [F].
  - FreshBooks: 33% hire an accountant for taxes [F].
- **DIY signals:**
  - FreshBooks: 35% use software for taxes [F].
  - The big installed bases are self-serve: about 31.0M returns reported nonfarm sole-proprietor activity in tax year 2022 ([IRS SOI](https://www.irs.gov/statistics/soi-tax-stats-nonfarm-sole-proprietorship-statistics) [S]; the fetched page lists tables only).
- **Reading:** roughly a third outsource and a third self-serve, with the rest mixed. Segment (b), as defined (no accountant), is the self-serve third: large, but price-anchored near $0–20.

---

## 5. Riskiest assumptions and cheap tests

The thresholds below are **pre-committed cutoffs proposed for this team**, not industry benchmarks. I found no sourced conversion norms.

| # | Assumption | Why it's risky | Cheap test | Success threshold |
|---|---|---|---|---|
| A1 | **Owners will pay for insight without a human** | §3b: insight is bundled free; paid money goes to done-for-you. | Landing-page smoke test, two variants (S-corp, Schedule C), with three price points anchored to §2: **$15** (Lili Pro), **$35** (Mercury Books, Found Plus), **$65** (Digits Essentials). The CTA is "Reserve, pay later" or a $1 refundable deposit. Drive 300+ targeted visitors per variant. | ≥ 5% email sign-up and ≥ 1% deposit at $35. Demand should not collapse between $15 and $35. |
| A2 | **A weekly letter gets read and acted on** | Owners ignore routine alerts; most never change bank-alert defaults (01 doc, [Payments Journal](https://www.paymentsjournal.com/from-bland-to-beneficial-using-push-notifications-to-reach-business-customers/) [S]). | **Concierge letter**: 8–10 owners give read-only exports. Hand-write the weekly letter (one thing / all clear / can't tell yet) for 6 weeks. Track opens, replies and one action. | ≥ 60% opened in at least 4 of 6 weeks. ≥ 50% report one action taken. ≥ 3 of 10 ask to keep it when it ends. |
| A3 | **Schedule C owners will upload files monthly** | Every competitor auto-imports; Wave charges for it. No evidence found that anyone does manual uploads. | During the concierge test (A2), ask segment-(b) participants to upload a CSV or PDF each month themselves, with only an email reminder. | ≥ 70% upload on time for 2 consecutive months without a nudge beyond one reminder. Below 50% kills segment (b) without bank feeds. |
| A4 | **Local-first matters to buyers** | Privacy is a generic AI barrier (33–34%), but nothing shows it changes purchase decisions in bookkeeping. | Smoke-test A/B headline: "Your books live on your Mac. Nobody can shut them off." vs "Plain-English weekly money letter." Use the same price. | The local-first headline wins sign-ups by ≥ 25% relative. In interviews, ≥ 3 of 8 raise Bench or data ownership *unprompted*. |
| A5 | **Advice-free framing is acceptable** | Demand for "just tell me" (70% act on AI tax advice); competitors automate the decision. | **5–8 interviews.** Show two mock letters for the same week: (i) arithmetic only ("Low point $4,100 on Jan 9; with the $2k purchase, $2,100; your cushion is $3,000") vs (ii) a verdict ("Don't buy it until Jan 15"). Ask which they'd pay for and why. | ≥ 5 of 8 prefer, or accept, version (i) *and* say they'd act on it. If ≥ 5 of 8 demand a verdict, reposition. |
| A6 | **Segment (a) owners have, and will use, CPA-supplied rates** | Coach takes tax rates from the owner or CPA. Owners may not know them, and CPAs may not reply. | In (a) interviews, ask the owner to find their CPA's set-aside percentage or quarterly estimate within 48 hours. Also send the "questions for your CPA" packet to 3 CPAs and ask if they'd use it. | ≥ 5 of 8 produce a number. ≥ 2 of 3 CPAs say the packet saves them time. |
| A7 | **Mercury Books users will leave at $35** | $35 is cheap; Mercury Books is native to their bank. | Fake-door "Import from Mercury" offer to Mercury users (e.g., an indie-founder newsletter), with a reason-for-leaving survey. | ≥ 20 sign-ups that name a reason other than price (control, privacy, Mac-native, AI). |
| A8 | **"Check a purchase" is wanted** | No competitor does it, which may mean there is no demand. | A fake-door button in the concierge letter: "Check a purchase →" opens a form. | ≥ 30% of concierge participants click it within 6 weeks. |

**Interview script (A5 and A6, 30 minutes):**

1. The last time a tax bill or cash dip surprised you: what happened, and what did it cost?
2. What do you pay today for books and taxes, and to whom?
3. Who sets your set-aside percentage and your salary? When were they last revisited?
4. Show the two mock letters. Ask which one, why, and what they'd do next.
5. Would you pay $15, $35 or $65 for the version you picked? Why not more?
6. Where do your books live today? What would happen if that company vanished?

Avoid pitching before question 4.

---

## 6. Regulatory and liability notes

Keep claims narrow. None of this is legal advice.

- **Circular 230 governs practitioners, not software sellers in general.**
  - It covers "attorneys, certified public accountants, and enrolled agents," appraisers, and Annual Filing Season Program preparers ([IRS, updated 2026-05-28](https://www.irs.gov/tax-professionals/circular-230-tax-professionals) [F]).
  - "Practice before the IRS" includes preparing and filing documents, communicating with the IRS, and "rendering written advice with respect to any entity, transaction, plan or arrangement… having a potential for tax avoidance or evasion" ([31 CFR 10.2(a)(4)](https://www.law.cornell.edu/cfr/text/31/10.2) [F]).
  - Design implication: Coach doesn't file, doesn't contact the IRS, and doesn't recommend tax-avoidance arrangements. That keeps it away from the activities the definition names. It does not prove the tool is exempt; get counsel to review.
- **State accountancy boards regulate titles and attest work, not bookkeeping.**
  - Example: South Carolina's board says it "does not have any authority over bookkeepers, tax preparers or accountants." Unlicensed people cannot use "CPA", "PA" or "EA", or perform audits, reviews or compilations ([SC LLR](https://llr.sc.gov/acct/Info/bookkeepers_taxprep.aspx) [F]).
  - That is one state. Rules on using the word "accountant" vary ([search summary](https://en.wikipedia.com/wiki/Certified_Public_Accountant) [S]).
  - Implication: avoid "accountant", "CPA" or "CFO" as a product *title* that implies a credential. "CFO habits, without the CFO" is probably fine; counsel should still review it.
- **Competitor disclaimers, verbatim:**
  - Lili: "Lili is not a tax preparer and does not provide tax, legal or accounting advice," and "Final categorization of income and expenses for tax purposes is your responsibility" ([plans](https://lili.co/plans) [F]).
  - Found: "not intended to provide, and should not be relied on for, tax, legal, or accounting advice"; assistant: "AI can make mistakes" ([pricing](https://found.com/pricing) [F]).
  - Intuit: "should not be considered legal, accounting, or tax advice" ([Business Tax AI page](https://quickbooks.intuit.com/r/product-update/intuit-intelligence-ai-business-tax-2026/) [F]).
  - Note that Found and Lettuce still *compute and pay* estimates. Coach's stance (rates come from the owner or CPA; never says "covered"; never moves money) is more conservative than the market.
- **FTC: watch the marketing claims.**
  - Operation AI Comply (2024-09) included DoNotPay, which failed to test whether its chatbot matched "the level of a human lawyer" ([FTC](https://www.ftc.gov/news-events/news/press-releases/2024/09/ftc-announces-crackdown-deceptive-ai-claims-schemes) [S]).
  - 2026 commentary says the FTC still pursues false claims about AI capability ([Holland & Knight, 2026-08](https://www.hklaw.com/en/insights/publications/2026/08/a-look-at-the-ftcs-current-approach-to-ai-regulation) [S]).
  - Implication: don't claim parity with a CPA or CFO, and don't publish accuracy numbers you haven't tested.
- **No FTC or IRS action against AI bookkeeping or tax tools turned up in search** [S].

---

## 7. What I could not verify

- Whether Mercury Books offers a **general-ledger export**. It is not described on the fetched pages; only the banking CSV/XLSX export is documented [S].
- **QBO's AI prompt caps** by plan ("Limited capacity" only), and which QBO plan includes which named "agent."
- **Whether Xero's JAX features are in US plans**, and at what tier.
- **Prices for Every's AI CFO, Ari, Payouts.com, Zirano and Bench (current)** [?].
- **Pilot Core's price**: the page shows "$0", which looks like a display bug.
- **Current NSA fee data.** The latest I found is 2020–21 ($903 for an 1120-S, $192 for a Schedule C). The 2026 ranges are from undated or vendor blogs.
- **The number of 1120-S filers with one shareholder.** No IRS count found. Also the Mac share among sole proprietors.
- **Solo-owner-specific evidence** of paying for insight, or of willingness to upload files monthly. None found.
- **Reddit and forum sentiment**: Reddit was blocked (tried once). There are no independent reviews of Mercury Books yet.
- **QuickBooks Desktop 2024 / Mac support end date**: 2027-09-30 vs "extended" [?].
