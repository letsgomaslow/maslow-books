# AI CFO: market landscape

Research date: 2026-11-23. Scope: what a CFO or good bookkeeper does for a solo or very small business; who sells an "AI CFO" or "AI bookkeeper"; what users say about these products; and the gaps for a solo S-corp owner.

## How to read the sources

| Tag | Meaning |
|---|---|
| **[F]** | I fetched and read the page. |
| **[S]** | Taken from a search-result summary; I did not open the page. Treat it as likely, not confirmed. |
| **[V]** | A vendor claim about its own product, not independently checked. |
| **[?]** | Sources disagree or I couldn't verify it. |

### Limitations

- **No Reddit.** The search tool refuses reddit.com, so this doc quotes no r/smallbusiness, r/Bookkeeping or r/tax threads. I did not try mirrors or scrapers. User sentiment comes instead from:
  - the QuickBooks community forum;
  - Trustpilot, G2 and Finder;
  - beancount.io and Alignable forums;
  - surveys.
- **Mostly snippets.** Most product facts come from search summaries [S]. Only the main vendor pages were fetched: Digits, Puzzle and Found pricing, Mercury Insights, Pilot AI Accountant, and the CPA Practice Advisor article on Every.
- **Not tax advice.** Tax rules are cited for product design only.

---

## 1. What a CFO or good bookkeeper actually does for a solo business

What a fractional CFO delivers each month:

- a close and review;
- a KPI dashboard;
- a **13-week rolling cash forecast** and variance analysis;
- a 2–4 page **management letter** in plain language with recommendations;
- a weekly 30-minute cash call;
- a quarterly business review.

Source: [insightscpa.ca](https://insightscpa.ca/monthly-review-cycle-fractional-cfo-canada-2026/) [S]. Retainers typically run $2,000–7,500 a month ([tipalti](https://tipalti.com/resources/learn/fractional-cfo/) [S]), far out of reach for this ICP. Typical triggers for hiring one are unpredictable cash, unclear margins, or a lender asking for forecasts the owner can't produce ([taxdome](https://taxdome.com/blog/when-small-business-needs-fractional-cfo) [S]).

### Recurring jobs: how often each happens and what triggers it

| # | Job | How often | Trigger | Notes and sources |
|---|---|---|---|---|
| 1 | **Keep the books clean**: categorize, reconcile, catch odd items | Weekly; close monthly | New transactions; month-end | Everything else depends on this. |
| 2 | **Cash position and short-term forecast** ("can I afford this?", runway) | Weekly | Low balance, a big bill, a slow-paying client, a planned purchase | Weekly beats monthly because monthly smooths out timing ([insightscpa](https://insightscpa.ca/monthly-review-cycle-fractional-cfo-canada-2026/) [S]). 45% of SMBs report cash-flow problems ([QuickBooks survey](https://quickbooks.intuit.com/r/small-business-data/small-business-insights) [S]). 88% hit a cash surprise in the past year ([Bluevine](https://www.bluevine.com/blog/small-business-ai-trends-report-2026) [S]). |
| 3 | **Set money aside for tax and pay quarterly estimates** | Every deposit (set-aside); 4 times a year (payments) | 2026 due dates: Apr 15, Jun 15, Sep 15, Jan 15 2027. Big income months. | Safe harbor is 90% of this year's tax or 100% of last year's (110% if prior AGI is over $150k) ([IRS](https://www.irs.gov/businesses/small-businesses-self-employed/estimated-taxes), [Kiplinger](https://www.kiplinger.com/taxes/tax-deadline/602538/when-estimated-tax-payments-due) [S]). The usual rule of thumb is to set aside 25–30% ([Found](https://found.com/resources/how-to-end-your-tax-year-right) [S]). |
| 4 | **Owner pay: S-corp reasonable salary vs distributions** | Set and review once a year; payroll every pay period; distributions as needed | Profit changes, year-end, a new year | There is no IRS formula; salary is benchmarked to market pay. It is an IRS audit priority, and a low-salary, high-distribution split gets flagged. "Set once, never revisit" is a common mistake ([Gusto](https://gusto.com/resources/articles/business-finance/s-corp-reasonable-salary) [S], [Gusto myths](https://gusto.com/resources/articles/payroll/s-corp-pay-yourself-common-mistakes-and-solutions) [S]). Enforcement reportedly rose in 2025 ([Harness](https://www.harness.co/articles/s-corp-reasonable-salary) [S]). Tools exist: Gusto has a reasonable-salary calculator built on BLS wage data (one-employee S-corps, plus an API for partners) ([Gusto help](https://support.gusto.com/article/250327122931290/Estimate-your-reasonable-salary-for-S-corp-owners) [S]; [Gusto API](https://embedded.gusto.com/blog/reasonable-salary-calculator-api-s-corp/) [S]). There are also free calculators. All of them are one-off estimates. |
| 5 | **S-corp compliance hygiene** | Quarterly and annually | Calendar | See the list below this table. |
| 6 | **Retirement contributions as a tax lever** (SEP, Solo 401k) | Decide in Q4 | Year-end; a profitable year | 2026 limits: $72k total; $24.5k employee deferral. **For S-corp owners, the employer part is 25% of W-2 wages only, not distributions** ([IRS SEP limits](https://www.irs.gov/node/5958) [S], [Collective](https://www.collective.com/blog/tax-tips/self-employed-retirement-plan-limits-2026) [S], [selfemployed.com](https://www.selfemployed.com/news/solo-401k-sep-ira-limits-72000-2026/) [S]). Solo 401k deferrals are due by Dec 31; the employer part by the filing deadline. **So salary choice and retirement room are one decision.** |
| 7 | **Big-purchase timing** (Section 179 and bonus depreciation) | Ad hoc, mostly Q4 | Planned equipment or vehicle purchase; a high-profit year | The 2025 tax law (OBBBA) set the §179 limit at $2.5M (phase-out at $4M) and made 100% bonus depreciation permanent for property acquired after Jan 19, 2025 ([CPA Practice Advisor](https://www.cpapracticeadvisor.com/2025/10/08/2025-tax-law-improves-incentives-for-business-property-obbba/170328/) [S], [BDO](https://bdo.com/insights/tax/one-big-beautiful-bill-act-expands-100-depreciation-expensing-opportunities) [S]). For a solo owner, the real question is "does buying it now actually help?", not the cap. |
| 8 | **Collections and late invoices** | Weekly | An invoice goes past due | Mostly automated reminders today (Found, FreshBooks). |
| 9 | **Subscription and expense creep** | Monthly or quarterly | A new recurring charge, a price rise, a duplicate tool | Mercury's example question: "Why did my software spend spike this month?" ([Mercury](https://mercury.com/blog/introducing-insights) [F]). |
| 10 | **Pricing and margins** | Quarterly, or when costs move | Costs rise, a new offer, profit falls while revenue holds | Puzzle Core+ lists "margin" insights. Otherwise rare in SMB tools. |
| 11 | **Lending, credit and financing readiness** | Ad hoc | A cash gap; a lender asks for statements or a forecast | Needs clean P&L, balance sheet and forecast on demand ([taxdome](https://taxdome.com/blog/when-small-business-needs-fractional-cfo) [S]). Xero says JAX will bring in loan options [V]. |
| 12 | **Entity choice and S-corp election** | Once; revisit as profit grows | Profit crosses a threshold | Collective says savings usually start around $80k+ profit ([Collective](https://www.collective.com/mktg/scorp) [S][V]). |
| 13 | **"How did we do?" monthly narrative** | Monthly | Month-end | This is the management letter. Intuit and Fathom now automate it (see section 2). |

**Job 5 detail: S-corp compliance hygiene** (these serve the 1120-S target directly)

- quarterly Form 941;
- W-2 and W-3 each January;
- **Form 1120-S due March 15**;
- monthly accountable-plan reimbursements (home office, phone, mileage);
- 2%-shareholder health insurance added to the W-2 at year-end;
- shareholder basis tracking, so distributions don't exceed basis.

These are standard practice; I did not source each one in this pass.

---

## 2. Products marketed as an AI CFO, AI bookkeeper or AI finance assistant

### 2a. Bookkeeping and accounting software (closest competitors)

| Product | What the AI actually does | Where it lives in the UI | Pricing | Sources |
|---|---|---|---|---|
| **Digits** | An "Autonomous General Ledger" (launched March 2025): 24/7 AI bookkeeping and reconciliation, quality checks, AI invoicing and bill pay. Core adds AI-detected schedules. | **Ask Digits** chat; the books themselves run autonomously | Essentials $65 (marketed to solopreneurs), Core $100, Pro $250 a month | [pricing](https://digits.com/pricing) [F]; [launch](https://www.globenewswire.com/news-release/2025/03/10/3039814/0/en/AI-Startup-Digits-Takes-on-QuickBooks-with-the-World-s-First-Autonomous-General-Ledger-for-Accounting-Xero-Co-founder-Craig-Walker-Joins-Digits.html) [S][V] |
| **Puzzle** | AI Suite: Chat, Cowork and Close. Auto-drafted statements; 85–90% auto-categorization [V]. Core adds insights on cash, burn, runway and margin. Complete adds AI accuracy review and reconciliation. | Chat; AI-drafted close; insights panel. Usage is metered in AI credits. | Starter $30, Core $72, Complete $120, Scale $360 a month | [pricing](https://puzzle.io/pricing) [F] |
| **QuickBooks Online** (Intuit Assist / Intuit Intelligence) | **Accounting agent:** categorizes, matches, detects anomalies. **Finance agent:** P&L, cash-flow and balance-sheet summaries plus monthly performance summaries (KPI recommendations on Advanced). Also Payments and Sales Tax agents. | **Business Feed**, a queue where you review and approve agent work; chat; monthly summary | Paid QBO plans only. Prompts are capped (reportedly 25 a month on Simple Start). Prices rose on Essentials, Plus and Advanced from Aug 2026. Which agents come with which plan is unclear [?]. | [Intuit agents](https://quickbooks.intuit.com/r/product-update/innovation-agentic-ai-2025/) [S][V]; [help article](https://quickbooks.intuit.com/learn-support/en-us/help-article/alerts-notifications/innovations-ai-agents-coming-quickbooks-online/L3AxZPc8R_US_en_US) [S]; [Fortune](https://fortune.com/article/intuit-intelligence/) [S]; [price change](https://quickbooks.intuit.com/r/product-update/quickbooks-price-changes/) [S] |
| **Xero JAX** ("Just Ask Xero") | A "financial superagent" (launched September 2025) that runs other agents. It reconciles (you can review and adjust), flags problems before you ask, and answers questions on cash flow, P&L and balance sheet. Planned: tax-law and loan-option research. "JAX Assure" is a control layer meant to reduce hallucination [V]. | Chat plus proactive flags. Also reachable from ChatGPT, Claude and M365. | Bundled with Xero plans [?] | [Xero release](https://www.xero.com/media-releases/xeros-ai-financial-superagent-jax-launches-powerful-new-features/) [S][V]; [Xerocon](https://blog.xero.com/us/product-updates/jax-xerocon-2025/) [S] |
| **FreshBooks** | No in-app assistant, per one third-party review. Instead: a read-only ChatGPT app (Nov 2026) and a Claude MCP connector (Sep 2026). Reportedly uses AI for payment prediction to time invoice reminders [?]. | "Bring your own assistant" in outside chatbots | The ChatGPT app is a free add-on | [press](https://www.freshbooks.com/press/releases/chatgpt) [S]; [MCP](https://www.freshbooks.com/press/releases/freshbooks-anthropicmcpconnector) [S]; [linktly review](https://www.linktly.com/accounting-software/freshbooks-review/) [S] |
| **Wave** | AI and OCR receipt scanning that creates the bookkeeping record. No AI CFO or assistant found. | Mobile receipt capture | Needs Pro (about $19 a month) or the Receipts add-on (about $8 a month) [?] | [Wave receipts](https://waveapps.com/receipts) [S]; [eWeek](https://www.eweek.com/artificial-intelligence/best-receipt-scanner-apps/) [S] |

### 2b. Bookkeeping and tax services for the self-employed and solo owners (AI plus humans)

| Product | What the AI actually does | Where it lives in the UI | Pricing | Sources |
|---|---|---|---|---|
| **Found** (banking plus bookkeeping) | Sets tax money aside automatically into a "Taxes Pocket" on every payment. Real-time tax estimates, automatic write-off finding, Schedule C and 1120/1120-S forms. In-app quarterly payments are for **Schedule C filers only**. Also invoice reminders. | Automatic money rules; "Found Assistant" / "Ask Found" chat, labeled "AI can make mistakes" | Free; Plus $35; Pro $80 a month | [pricing](https://found.com/pricing) [F] |
| **Lili** (banking) | **Accountant AI** (launched October 2025) on the Smart and Premium plans. Tax Bucket set-aside. An MCP server aimed at accountants. Lili says it gives no tax advice. | Chat inside the banking app; tax bucket | Pro about $15 a month; Smart and Premium prices not found [?] | [launch](https://lili.co/blog/lili-launches-accountant-ai-to-help-small-businesses-manage-their-finances) [S][V]; [plans](https://lili.co/plans) [S] |
| **Lettuce** | An "AI-powered back office" for solopreneurs. Does bookkeeping (auto-categorization, flags inconsistencies), S-corp election "when it makes sense", **S-corp payroll and salary and distribution planning**, set-aside as you get paid, and **estimates based on current numbers, auto-paid to federal and state on Pro**. Also projections and Q&A. The page says the AI can be wrong and recommends an accountant for complex cases. **The closest competitor to this ICP.** It does not say how it sets salary. | Bundled service (AI plus humans); details of the UI not seen | From $99 a month; Pro price not listed | [lettuce.co](https://lettuce.co/resources/ai-for-taxes) [F][V]; [salary calculator](https://lettuce.co/free-tools/reasonable-salary-calculator) [S] |
| **Collective** | **Human-led S-corp back office**: S-corp election, monthly bookkeeping, reasonable-salary payroll, Form 1120-S. No AI CFO found. | Dashboard plus a human team | S Corp tier $349 a month ($296 billed annually) [?] | [pricing](https://www.collective.com/plans-and-pricing) [S]; [S-corp page](https://www.collective.com/scorp) [S] |
| **Keeper** | Scans linked accounts for write-offs, estimates the saving from each, and splits mixed-use spending. "AI tax assistant" plus tax filing. Claims to be "more accurate than human accountants" [V]. | Mobile app feed of write-offs; chat assistant on higher plans | About $16 a month for bookkeeping; filing tiers extra [?] | [Finder](https://www.finder.com/keeper-tax) [S]; [Money Crashers](https://www.moneycrashers.com/keeper-tax-review/) [S] |
| **Kick** | AI categorization that learns from corrections, with review by US accountants [V]. No tax filing. | Web app review queue | Free up to $25k a year in expenses; Basic about $35, Plus about $125 a month [?] | [kick.co/pricing](https://kick.co/pricing) [S]; [softwareconnect](https://softwareconnect.com/reviews/kick-accounting-software/) [S] |
| **Pilot** | AI Accountant (February 2026) runs the bookkeeping cycle end to end. It flags only unusual items (duplicates, odd amounts, new vendors) and occasionally asks you to confirm. 24/7 chat since August 2025. | Answers plain-English questions in the Portal; email and in-app "books ready" notices | From about $99–199 a month [?] | [AI Accountant](https://pilot.com/platform/ai-accountant) [F]; [CPA Practice Advisor](https://www.cpapracticeadvisor.com/2026/02/04/pilot-rolls-out-fully-autonomous-ai-accountant/177453/) [S]; [G2](https://www.g2.com/products/pilot/pricing) [S] |
| **Zeni** | An "AI CFO Agent" for strategy and forecasting, plus an AI Accountant agent for categorization, reconciliation, journal entries and bill pay. Startup-focused. | Dashboard plus a human CFO team | About $549 a month and up for bookkeeping; CFO tiers about $1,350–2,600+ a month plus setup [?] | [AI CFO agent](https://www.zeni.ai/ai-cfo-agent) [S][V]; [Eagle Rock review](https://www.eaglerockcfo.com/blog/reviews/zeni) [S] |
| **Fondo / Finta** | Bookkeeping and tax for Delaware C-corp startups (R&D credits). Finta is described as mostly rules-based. **Not aimed at S-corps or solo owners.** | Dashboard, Slack | Fondo about $399–499 a month (figure from a competitor's blog) [?] | [TechCrunch](https://techcrunch.com/2024/11/22/yc-backed-fondo-raises-funding-for-its-ai-powered-bookkeeping-and-taxes-platform) [S]; [Truewind blog](https://www.truewind.ai/blog/pilot-vs-fondo-startup-accounting-2025) [S]; [Digits vs Finta](https://digits.com/compare/finta) [S] |
| **Truewind / Booke** | Truewind is an AI layer over QBO or Intacct, with a concierge service. Booke does AI reconciliation and OCR for QBO and Xero. Both sell mostly to accounting firms and startups. | Run in the background inside existing ledgers | Not public | [Truewind](https://www.truewind.ai/solutions/startups-smbs) [S]; [Axios on Truewind's Series A](https://www.axios.com/pro/fintech-deals/2024/12/11/accounting-ai-truewind-13-million) [S]. Booke: only directory snippets, so no reliable URL [?]. |

### 2c. Business banks and spend platforms

| Product | What the AI actually does | Where it lives in the UI | Pricing | Sources |
|---|---|---|---|---|
| **Mercury** | **Insights** (March 2026): burn, runway and spend charts, plus AI alerts on noticeable cash-flow changes. **Command** (June 2026): an agent that drives financial work; you approve every action. Natural-language auto-transfer rules (January 2026). Agent Controls (November 2026). | Insights in the sidebar. Alerts in the dashboard; **click an alert to open chat about it.** Command is an agent with approvals. | Insights is included in all plans | [Insights](https://mercury.com/blog/introducing-insights) [F]; [March 2026 updates](https://mercury.com/blog/march-2026-product-updates) [S]; [Command](https://mercury.com/blog/introducing-mercury-command) [S] |
| **Ramp / Brex** | Agents that enforce spend policy, flag violations, process AP and audit expenses. Built for finance teams at mid-market companies, **not solo owners**. | Run in the background, with exception queues | Not relevant to this ICP | [Ramp agents](https://ramp.com/blog/ramp-agents-announcement) [S]; [Ramp AP agents](https://ramp.com/blog/ramp-ap-agents-announcement) [S]; [Brex](https://www.brex.com/platform/brex-ai) [S] |
| **Relay** | AI invoicing and cash-flow tools are on the roadmap (2025). Bookkeeping automations on paid tiers. I did not verify Profit First-style accounts in this pass. | n/a | [?] | [PYMNTS](https://www.pymnts.com/smbs/2025/relay-targets-smb-banking-gap-left-big-banks/) [S] |
| **Rho** | AI invoice scanning and approval routing. No AI CFO or agent found. | n/a | [?] | [rho.co](https://rho.co/?pp=env) [S] |

### 2d. Planning and reporting tools (for advisors and finance teams)

| Product | What the AI actually does | Where it lives in the UI | Pricing | Sources |
|---|---|---|---|---|
| **Fathom** | **Commentary Writer** drafts plain-language commentary on report results. Aimed at accountants and advisors. | **Inline in reports** | Subscription [?] | [blog](https://www.fathomhq.com/blog/introducing-commentary-writer) [S] |
| **Runway** | FP&A. Copilot models scenarios; "Ambient Intelligence" explains terms and **alerts when actuals drift from the forecast**. | Inline, in the background | Custom | [G2](https://ai.g2.com/product/runway-financial) [S]; [FF News](https://ffnews.com/newsarticle/fintech/runway-launches-first-ambient-intelligence-platform-for-finance-teams) [S] |

### 2e. Notable 2026 newcomers marketed as an "AI CFO"

| Product | What it is | Sources |
|---|---|---|
| **Every** (March 2026) | AI CFO, AI Bookkeeper and AI CHRO agents for small businesses. The CFO agent tracks burn and runway and **models scenarios such as a hire, a capital purchase or a price change**. Runs "around the clock, autonomously." UI and pricing not stated. | [CPA Practice Advisor](https://www.cpapracticeadvisor.com/?p=179927) [F][V] |
| **Mastercard Virtual CFO** (March 2026) | Cash-flow risk detection, benchmarking and supplier-payment optimization. Sold to banks and software vendors, which embed it in their own products. | [Fortune](https://dc.fortune.com/2026/03/10/small-businesses-cant-afford-finance-chief-mastercard-virtual-cfo-ai) [S] |
| **Zirano** | "AI CFO" for founders and solopreneurs, from $19 a month (launch price). | [Indie Hackers](https://www.indiehackers.com/product/zirano-finance) [S][?] |
| **Wyzr** (UK, April 2026), **CentSight** (June 2026), **cfo.ai "Ari"** (September 2026), **EverCFO** (Shopify app, August 2026) | Small "AI CFO" launches. Little evidence of traction. | [Wyzr](https://www.producthunt.com/products/wyzr/launches/wyzr-ai-cfo-for-small-businesses) [S]; [CentSight](https://fintech.global/2026/06/26/centsight-launches-with-1-5m-pre-seed-backing/) [S]; [SiliconANGLE](https://siliconangle.com/?p=837986) [S]; [EverCFO](https://apps.shopify.com/evercfo-ai-cfo) [S] |

### Patterns competitors use

1. **An approval queue.** The AI does the work and a human approves it: QBO's Business Feed, Mercury Command ("approve every action"), and Xero's reviewable reconciliations. Pilot is the most refined: it **flags only the unusual items** and asks to confirm only occasionally.
2. **Chat that knows your ledger:** Ask Digits, Puzzle Chat, Pilot's plain-English Q&A, JAX, Lili Accountant AI. Mercury's version is the best: **the alert is the entry point and chat is the drill-down.**
3. **Automatic money rules.** Found's Taxes Pocket and Lili's Tax Bucket save tax on every deposit. Mercury lets you write money-movement rules in plain language.
4. **Anomaly and variance alerts in context:** Mercury Insights alerts, Runway's actual-vs-forecast drift alerts, QBO anomaly detection.
5. **A written monthly narrative:** QBO Finance agent summaries and Fathom Commentary Writer. This is the automated version of a CFO's management letter.
6. **AI plus a human team:** Kick, Pilot, Zeni, Collective and Keeper (CPA access). Customers buy confidence, not only software.
7. **Bring your own assistant:** FreshBooks, Xero and Lili expose your data to ChatGPT or Claude through connectors.
8. **Scenario modeling** ("what if I hire, buy or raise prices"): Every and Runway. Rare at the solo end.

---

## 3. What users praise and complain about

Reddit could not be searched (see Limitations). The evidence below comes from vendor forums, review sites, other forums and surveys.

### Complaints

| Theme | Evidence |
|---|---|
| **Confidently wrong categorization, at scale** | QBO user: the AI "gets most [transactions] wrong" and adds work ([QB community](https://quickbooks.intuit.com/learn-support/en-us/other-questions/i-do-not-want-ai-categorizing-my-transactions-it-gets-most-wrong/00/1569766) [S]). Another QBO user calls it "AI autocorrect … making things up" ([QB community](https://quickbooks.intuit.com/community/reports-and-accounting-5/nightmare-with-qb-lately-changing-categories-like-ai-autocorrect-is-making-things-up-horrible-anyone-else-with-similar-nightmare-51745) [S]). After an AI update, matched invoices were reportedly classed as "Exchange Gain/Loss" ([QB community, en-ca](https://quickbooks.intuit.com/learn-support/en-ca/account-management/following-the-most-recent-quickbooks-update-that-introduced-ai/00/1562706) [S][?]). Contractors say the AI "automates mistakes at scale" because it doesn't know their job costing ([Tradition Accounting blog, Jul 2025](https://traditionaccounting.blogspot.com/2025/07/quickbooks-online-ai-is-absolute.html) [S]). One wrong rule recategorized 300 transactions ([Alignable](https://www.alignable.com/forum/12172149-1765887866) [S]). A sample complaint: AI tools "guess" with authoritative-looking confidence ([Medium 2026 guide](https://medium.com/@olayanjurichard/ai-accounting-for-small-business-the-2026-guide-6cbbddf4ab7d) [S]). |
| **Forced AI that can't be turned off** | Intuit's reply in a thread: "no option to disable AI" for bank categorization. Users threaten to leave and ask for plans without AI ([QB thread](https://quickbooks.intuit.com/community/banking-4/how-can-i-turn-off-all-ai-agents-in-processing-transactions-in-my-banking-24243) [S]; [QB thread](https://quickbooks.intuit.com/community/account-management-7/please-offer-plans-and-pricing-options-that-do-not-include-the-new-ai-features-76553) [S]). |
| **Reviewing the AI's work eats the time saved** | Users report "AI categorizes 80%, but I still review 100%" ([beancount forum](https://beancount.io/forum/t/the-80-20-reality-ai-categorizes-80-but-i-still-review-100-of-transactions/3217) [S]; [beancount forum](https://beancount.io/forum/t/i-adopted-ai-bookkeeping-for-time-savings-but-reviewing-every-transaction-takes-just-as-long/1823) [S]). |
| **Trust gap** | 78% of SMB owners don't fully trust AI to do even low-level tasks without oversight. Data security is the top roadblock, at 33% ([Bluevine 2026](https://www.bluevine.com/blog/small-business-ai-trends-report-2026) [S]). Mercury's own disclaimer: AI outputs "may vary and are not guaranteed" (seen in a search summary of Mercury pages; exact page not confirmed [?]). |
| **Human services slip on quality and communication** | Collective: payroll found to be wrong only at year-end, "no proactive oversight", and bookkeeping accuracy declined after a move to team-based service ([Trustpilot](https://uk.trustpilot.com/review/collective.com) [S]). Keeper: complaints are mostly about billing, support and trial charges, plus one filing error ([Finder](https://www.finder.com/keeper-tax) [S]). |
| **Provider collapse and data lock-in** | Bench shut down in December 2024, leaving thousands of businesses without access to their books and tax documents ([TechCrunch](https://techcrunch.com/2024/12/27/bench-shuts-down-leaving-thousands-of-businesses-without-access-to-accounting-and-tax-docs) [S]). Commentators push data portability ([Digits on the fallout](https://digits.com/blog/bench-fallout/) [S]). **This is directly relevant to a local-first Mac app.** |
| **Nagging and alert fatigue** | **Weak evidence.** Only 18% of owners say their bank sends too many alerts. The bigger problem is that routine alerts (balances and the like) are **not useful**, and most owners never change the default settings ([Payments Journal](https://www.paymentsjournal.com/from-bland-to-beneficial-using-push-notifications-to-reach-business-customers/) [S]). |
| **Chatbot doesn't know my numbers** | **No direct user quotes found** (Reddit blocked). Indirect evidence: 70% of UK SMEs act on generic AI financial or tax advice *before* asking their accountant ([TechRadar, Ravical survey](https://techradar.com/pro/smbs-are-acting-on-financial-advice-from-ai-chatbots-before-talking-to-their-accountant-as-experts-warn-that-pressure-is-only-going-to-grow) [S]). So owners already ask chatbots that can't see their ledger. QBO's prompt cap (25 a month on Simple Start) limits the grounded alternative ([Fortune](https://fortune.com/article/intuit-intelligence/) [S]). |

### Praise

- **Finding deductions people missed.** Keeper averages 4.8★ across about 12k App Store reviews ([Finder](https://www.finder.com/keeper-tax) [S]).
- **Fast, done-for-you S-corp setup.** Collective rates 4.2 on Trustpilot and 4.6 on G2 ([G2](https://www.g2.com/products/collective) [S]).
- **Owners say they'd trust AI with cash flow.** 64% say they'd trust AI to manage cash flow, but only 39% to *predict* it ([Relay survey](https://relayfi.com/blog/small-business-ai-trends/) [S][V]).

### "Just tell me what to do"

- I found no direct quotes (Reddit blocked).
- The behaviour is clear, though: owners act on AI advice before asking their accountant (70%, UK).
- Every pitches "a partner who handles the hard stuff for them" ([CPA Practice Advisor](https://www.cpapracticeadvisor.com/?p=179927) [F]).
- The paid human services (Collective, Pilot, Zeni) are what people buy when they want to be told.

---

## 4. Gaps: jobs and the products that touch them

This matrix covers only the products reviewed above, about 30 in all. "Not found" means not found among them, not that no product anywhere does it.

| Job | Products that touch it | How well it serves a solo S-corp owner |
|---|---|---|
| 1. Clean books | Digits, Puzzle, QBO, Xero, Pilot, Kick, Found | **Crowded.** Weakest points: trust and review burden. |
| 2. Cash forecast / "can I afford it?" | Mercury (runway, mostly looking back), Puzzle Core+, Every (scenarios), Runway (for finance teams), Zeni | **Thin for solo owners.** No plain-language, weekly, forward-looking answer to "can I afford X?" found. |
| 3. Tax set-aside and estimates | Found (Taxes Pocket; "real-time estimates" by an unstated method), Lili (tax bucket), Keeper, **Lettuce** (estimates from current numbers, auto-paid on Pro) | Covered for S-corp owners only by Lettuce, which requires buying its full back-office service. Found's in-app quarterly payments are Schedule C only. None explain the "why" (year-to-date profit, payroll withholding, safe harbor). |
| 4. Owner pay: salary vs distributions | Collective ($349 a month, human), Lettuce ($99+, AI plus service), Gusto (one-off calculator) | Exists only **bundled in a done-for-you service** or as a **one-off calculator**. No product found that coaches the owner through it from their own books and revisits it as profit changes. |
| 5. S-corp compliance | Collective, Found (1120-S forms), payroll providers | Fragmented across tools; no single plain-language calendar found. |
| 6. Retirement as a tax lever | Not found in any AI product reviewed | **Not found.** Tied to W-2 salary (job 4), so it is the same decision. |
| 7. §179 / purchase timing | Not found | **Not found.** |
| 8. Collections | Found, FreshBooks, QBO payment reminders | Adequate: automated reminders. |
| 9. Subscription creep | Mercury (spend spike, then chat), Brex/Ramp (mid-market) | Partial. Alerts exist, but nobody asks "do you still use this?" |
| 10. Pricing and margins | Puzzle (margin insight), Every (pricing scenarios) | Thin. |
| 11. Lending readiness | Xero JAX (planned loan options) | Thin. |
| 12. Entity choice | Collective (human) | Human only. |
| 13. Monthly narrative | QBO Finance agent, Fathom (for advisors), Pilot "books ready" | Exists, but written for accountants or "Advanced" plans, not for someone who doesn't know what a P&L is. |

### The biggest gaps (where Maslow Books fits naturally)

1. **One joined-up, explained S-corp "pay yourself and your taxes" decision, inside your own books.**
   - Salary, distributions, retirement room (25% of W-2) and quarterly estimates all depend on each other.
   - Today you get this only by buying a done-for-you service (Lettuce from $99 a month, Collective at $349) or from a one-off calculator (Gusto).
   - Not found: a tool that explains the reasoning from the owner's own ledger ("set aside $X because…") and revisits it as profit changes.
   - Not found at all: retirement contributions or §179 timing as prompted year-end moves.
2. **A forward-looking "can I afford it?" for a solo owner.**
   - Mercury looks backward, plus a runway number.
   - Runway, Fathom and Zeni serve finance teams or startups.
   - Every's scenarios are new and unproven.
   - Not found: a weekly, plain-language "here's cash after taxes and your pay over the next few weeks."
3. **A few decision-shaped prompts instead of chat, dashboards or approval queues.**
   - Today's AI shows up as chat boxes, queues of categorizations, or narratives written for accountants.
   - Not found: a short weekly "here's what to do and why" for someone who doesn't know bookkeeping.

### Lesser gaps

- **Trust and explainability:** show *why* the AI chose something; allow undo; let the owner opt out.
- **Data ownership:** the Bench lesson.
- **Subscription "do you still use this?" check-ins.**
- **A plain-language S-corp compliance calendar.**

### Design implications for the "Coach" direction

These are hypotheses to test, not conclusions.

- Borrow **Pilot's "only ask about the unusual"** and **Mercury's "alert → drill-down"** patterns. Avoid an open chat box as the main surface.
- Every question should be answerable with a tap and show its reasoning ("because…"). The QBO backlash is about AI acting without asking and without an off switch.
- A local-first design with exportable books is a trust selling point after Bench.
