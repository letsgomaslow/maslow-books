# Prototype build contract (read fully before writing a screen)

The Maslow Books prototype is a no-build, plain-JS single page app in `design-lab/prototype/`. The core (`js/core/*`, `css/tokens.css`, `css/base.css`) is **owned by the lead and must not be edited by screen builders**. If you need a core change, work around it inside your own file and list the request in your final report.

Open it: `http://localhost:5310/prototype/#<route>` (static server already running; just reload). Reset data in the browser console with `localStorage.clear(); location.reload()`.

## Files you own
Each builder owns exactly one JS file in `js/screens/` and one CSS file in `css/screens/` (already linked from `index.html`). Never edit another builder's files, `index.html`, or core.

| Builder | JS | CSS | Routes |
|---|---|---|---|
| Lead | `today.js` | `today.css` | `today` |
| Setup & import | `setup.js` | `setup.css` | `welcome`, `onboarding`, `import`, `import-review` |
| Money | `money.js` | `money.css` | `inbox`, `transactions`, `mercury-comparison`, `receipts` |
| Books | `books.js` | `books.css` | `reports-pnl`, `reports-balance`, `reports-cashflow`, `reports-gl`, `reports-tb`, `reports-corrections`, `reports-tags`, `journal`, `chart` |
| Accounts & AR | `accounts.js` | `accounts.css` | `accounts`, `reconcile`, `invoices`, `rules` |
| Close & tax | `close-tax.js` | `close-tax.css` | `close`, `taxes-summary`, `taxes-mapping`, `taxes-1099`, `taxes-year-end`, `taxes-dates` |
| Settings & AI | `settings.js` | `settings.css` | `settings-business`, `settings-mercury`, `settings-ai`, `settings-books`, `settings-team`, `settings-tags`, `settings-notifications`, `settings-appearance`, `settings-data`, `ask` |

Wrap your file in an IIFE with `"use strict"`. Prefix your CSS classes with a short screen prefix (`inbox-`, `tx-`, `rpt-`, `acct-`, `close-`, `tax-`, `set-`, `ob-`, `imp-`) so nothing collides.

## Registering a screen
```js
MB.screen("reports-pnl", {
  title: "Profit and loss",   // also listed in ⌘K "Go to"
  icon: "reports",            // icon name from MB.util.icon
  nav: "reports-pnl",         // nav item to highlight (default = id)
  period: true,               // show the global period picker (read MB.app.period.from/.to)
  bare: false,                // true = no shell (welcome/onboarding only)
  hidden: false,              // true = not listed in ⌘K
  render(view, params) { ... return cleanupFn?; },
  onChange(evt, view, params) { return false; }, // optional; return true if you updated in place
});
```
- The shell re-renders your screen on every store `change` event (keeping scroll) unless `onChange` returns true. **Keep screen-local UI state (filters, selected tab, sort) in variables at the top of your IIFE**, not in the DOM, so a re-render keeps them.
- Navigation: `MB.app.go("route", params)`. Params live in `MB.app.params` (memory). Routes are plain hash names. Route names may use `/` in calls (`go("reports/pnl")` becomes `reports-pnl`).
- Deep links other builders will use (support them): `transactions {open: entryId}`, `transactions {ids:[...], label}`, `transactions {filter:{...}}`, `reports-gl {ledgerId}`, `journal {new:true}` / `{correct: entryId}`, `invoices {new:true}` / `{open: invoiceId}`, `rules {new:true}` / `{fromEntry: entryId}`, `accounts {new:true}`, `receipts {upload:true}`, `import {accountId, kind, back:"onboarding"}`, `import-review {batchId}`, `chart {new:true}`, `reconcile {accountId}`, `settings-mercury {syncNow:true}`.

## Core APIs (read the source; these are the highlights)
- `MB.util` (`js/core/util.js`): `$, $$, h(tag, attrs, ...kids), esc, money(cents, {dp, sign, abs, compact}), parseMoney, fmtDate(iso,{year}), monthKey, monthLabel, endOfMonth, addMonths, addDays, daysBetween, today()` (fixed **2026-11-23**), `icon(name)`, `uid`, `sum`, `groupBy`, `transition(fn)`, `reduced()`, `on/emit`.
- `MB.ui` (`js/core/ui.js`): `toast(text,{undo,kind,action})`, `sheet({title,sub,body,foot,wide,head})` → `{el, close, setBody, setFoot, setTitle}`, `dialog({title,body,foot,wide})`, `confirm({title,message,confirmLabel,danger,requireText,reasonLabel})` (Promise), `popover`, `menu(anchor, items)`, `picker`, `ledgerPicker(anchor,{onPick,types,suggested})`, `seg(labels, active, onPick)`, `tabs([{id,label,badge}], active, onPick)`, `odometer(el,cents)`, `countUp`, `spark(values)`, `barChart({data,series,line,onPick})`, `miniBars`, `donut`, `holdButton(label,{ms,onDone})`, `empty({title,text,action})`, `callout(kind,title,html)`, `field(label, control, {hint,error,span2})`, `input(attrs)`, `select(options,value)`, `toggle(checked,onChange,label)`, `settingRow(title, subHtml, control)`, `chip(text,{color,kind})`, `btn(label,{kind,icon,kbd,onClick,sm,disabled})`, `monoAvatar(name)`.
- `MB.store` (`js/core/store.js`): data access for the **active business** — `company(), companies(), allCompanies(), d()` (raw data object), `ledgers(), ledger(id), ledgerByCode(code), ledgerColor(l), accounts(), account(id), entries(), entry(id), rules(), invoices(), customers(), payees(), receipts(), batches(), audit(), tags(), tasks({status}), taskMeta(kind), inbox(), categoryOf(e), categoryLines(e), isUncategorized(e), isLocked(date), belowTaxFloor(date), isReadOnly(), providers(), prefs(), user()`.
  - **All writes go through `MB.store.mutate(label, (data, company) => {...})`** (snapshots for undo, blocks the read-only mirror, writes an audit row, persists, emits `change`). Use `MB.store.act(label, fn, toastText)` to mutate + show an Undo toast + report errors. Throw with `MB.store.fail(code, message)` for rule violations; catch with `MB.store.report(e)`.
  - Helpers that return mutation fns: `setCategory(entryId, ledgerId, {method, why})`, `setSplit(entryId, parts)`, `setReviewed(ids, bool)`. Others: `addJournal({date, memo, lines, correctsId})`, `closeThrough(date, note)`, `reopenTo(date, reason)`, `canClose(monthKey)`, `rulePreview(rule)`, `ruleMatches(rule, entry)`, `ruleFor(entry)`, `createCompany`, `switchTo`, `openDemo/exitDemo/resetDemo`, `updateCompany(patch)`, `setPref`, `undo()`.
- `MB.ledger` (`js/core/ledger.js`): `pnl(from,to)`, `pnlByMonth`, `balanceSheet(asOf)`, `cashFlow(from,to)`, `generalLedger(ledgerId, from, to)`, `trialBalance(asOf)`, `accountBalance(accountId, asOf)`, `cashOnHand`, `burn`, `runwayMonths`, `movers`, `topPayees`, `arAging`, `invoiceTotal/Paid/Open`, `taxLine(ledger, year)`, `taxSummary(year)`, `balance(ledgerId, range)`.
- `MB.ai` (`js/core/ai.js`): `suggest(entry)`, `suggestFor(ids)` (async, needs a provider), `autoCategorize`, `readReceipt`, `matchReceipt`, `readStatement`, `anomalies()`, `ask(question)` (async → `{text, table, bars, entryIds, link, followups}`), `parseFilter(text)` (natural language → typed filter), `providerFor(task)`, `anyOn()`. Render an answer with `MB.app.renderAnswer(el, res)`.
- `MB.chart`: `STARTER`, `F1120S` labels, `TAX_SECTIONS`, `DISCLAIMER`, `LEGAL_STRUCTURES`, `TAX_CLASSES`.
- `MB.app`: `go, period, periodLabel, openPalette, renderAnswer, command({group,label,icon,run}), createBusinessDialog, nextCloseMonth, timeAgo, current, refresh`.

## Data model (per business; see `js/core/seed.js`)
- Money is **integer cents**. Entry `lines` are debit-positive and must sum to 0.
- **Bank/card entry**: `{id, kind:"bank", date, accountId, amount (+ money in, − money out from the account's view), payee, desc (raw bank text), lines:[{ledgerId: account ledger, amount}, ...category lines], method: "auto"|"rule"|"ai"|"manual"|"matched"|"uncategorized", confidence, why:{text, ruleId}, reviewed, suggestion:{ledgerId, confidence, why, by}|null, memo, tags:[tagId], receiptIds, source:"mercury"|"csv"|"pdf"|"manual", batchId, transferId, comments:[{who, role, at, text}]}`.
- **Journal entry**: `{kind:"journal"|"opening"|"correction", accountId:null, number, memo, lines, correctsId, recurringId}`.
- Ledgers: `{id, code, name, type: asset|liability|equity|income|expense, subtype, taxCategory, taxLine (1120-S line key), system, archived, accountId?}`. Uncategorized = subtype `uncategorized` (43600 / 59900). Clearing: 19000, 19300.
- Accounts: `{id, name, kind: checking|savings|creditCard|loan|cash|other, institution, mask, ledgerId, source, reconciledThrough}`.
- Also: `rules {name, contains[], direction, accountId, min, max, ledgerId, priority, enabled, hits, lastApplied}`, `tasks {kind, entryIds, status: open|resolved|dismissed, text, locked?}`, `invoices {number, customerId, issueDate, dueDate, status, lines[{desc,qty,rate,ledgerId}], payments[{entryId, amount, date}]}`, `customers`, `payees (contractors: entity, tinLast4, w9)`, `receipts {merchant, date, total, status: inbox|matched|dismissed, entryId, candidates[], suggestedLedgerId}`, `batches (imports)`, `closes`, `audit`, `tags`, `taxMap {"ledgerId|year": line}`, `team`, `recurring`, `mercury {connected, org, tokenLast4, lastSync, schedulerOn, accounts[]}`, `notifications`, `gettingStarted`.
- Company record: `{name, kind: working|mirror|demo, legalName, dba, structure, taxClass, ein (masked), formationState, formedOn, states, naics, address, booksStart, closedThrough, taxesFiledThrough, onboardedAt, onboardingStep}`.
- App-wide: `MB.store.providers()` → `{providers[], tasks{default,statements,receipts,categories,ask}, automation{level: suggest|auto-high|auto-all, threshold, vendorMemory, neverAutoBalanceSheet, anomalyAlerts, ask, explain, learnFromEdits}, runs[], accuracy}`. Mutate it directly then call `MB.store.mutate("Changed AI settings", () => {})` so it persists and audits.

## Product rules you must honour (from the specs)
- **Closed periods lock.** Entries on or before `company.closedThrough` can't change. Offer a **correcting entry** instead (journal `{correct: id}`). Show a lock chip.
- **"Taxes filed through"** is a floor: reopening can't go below it.
- **The Mercury mirror is read-only** (`MB.store.isReadOnly()`): hide or disable write controls and say why.
- **Automation never changes the books silently.** Rule and AI results stay unreviewed until the user accepts. Every categorization shows a **Why** (method, confidence, evidence). Balance-sheet categories are never auto-accepted.
- **Imports post only when they tie out** (beginning + transactions = ending). No override.
- **Undo instead of "Are you sure?"** for reversible actions; hold-to-confirm or typed confirmation only for big or irreversible ones (close, delete business, reopen).
- Tax screens show `MB.chart.DISCLAIMER` verbatim. Tax IDs are always masked.
- AI is never on until the user turns a provider on; say which provider and that files are sent to it.

## Design language
- Aurora Glass with Maslow colours. Use tokens (`var(--text)`, `--text-2`, `--brand`, `--pos`, `--neg`, `--warn`, `--ai`, `--m-teal` …) — never hard-coded colours. Both `data-mode="night"` and `"day"` must look right.
- `.glass` for chrome and panels; `.data` for anything holding figures. `.card` for padding/radius. Page header: `<div class="page-head"><div><h1>…</h1><p>one plain sentence</p></div><div class="actions">…</div></div>` then `<div class="page enter">` children with `style="--i:n"` for the one orchestrated stagger.
- Numbers: `.num` (tabular). Negatives show sign **and** colour.
- Motion: use the tokens (`--spring-snappy`, `--spring-gentle`, `--dur-*`). Motion answers the user's action. Respect reduced motion (base.css handles most).
- Voice: sentence case, plain verbs, the user's words ("money in", "categories" in UI copy, but keep accounting terms where the spec uses them: ledger, journal entry, tie out, closed period). Buttons say what happens. Errors say what's wrong and how to fix it. No exclamation marks. No "Oops".
- Every list has an empty state that invites the next action. Every form validates inline.
- Keyboard: visible focus everywhere; document any shortcuts in a small hint line.

## Quality bar (definition of done for your screens)
1. Every route above renders with no console errors on Fernhill Labs, the demo business (switcher → Open the demo business) and the read-only mirror.
2. Every button does something real against the store (or opens a working dialog). No dead buttons, no "coming soon".
3. Changes persist (reload keeps them) and Undo works.
4. Day and night both look right; 390px wide doesn't overflow horizontally.
5. Verify in the browser yourself (the built-in browser tools or Playwright) and fix what you find. Report what you verified and anything you couldn't.
