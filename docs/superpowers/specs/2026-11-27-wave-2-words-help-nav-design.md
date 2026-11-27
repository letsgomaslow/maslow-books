# Maslow Books: Wave 2, plain words, Help and navigation (design)

Date: 2026-11-27 · Status: design APPROVED by the owner on 2026-11-27 ("Approve it"), including every decision in §3.

Sources:
- the ease-of-use review (`docs/ux-review/2026-11-26-ease-of-use-review.md`): themes E (words), F (help) and G
  (navigation), and the small fixes A5, A7–A13, B2, B4 (part), B6, B8–B10, D6, D10, D11 and H3;
- the Wave 1 outcome (`docs/superpowers/plans/2026-11-26-wave-1-outcome.md`), backlog items N5, N6 and the header
  polish at narrow widths;
- owner decision 6 from the review ("a light regroup now") and the owner's answers in this conversation (§3).

Code facts were checked at `main` ce4c503. Paths are relative to `packages/books-core/src` (core),
`apps/books-local` (local) or `packages/books-ui/src` (ui), unless they say otherwise.

## 1. Intent

The owner is a busy entrepreneur who doesn't know bookkeeping. After Waves 0 and 1 the app is correct and mostly
runs itself, but it still talks like a bookkeeper and is laid out like Mercury's old menu. Wave 2 makes every owner
screen readable by a non-bookkeeper, and puts the two things the owner looks for, "lock the month" and "send to my
CPA", where they look for them.

The review's goal for this wave: *a non-bookkeeper understands every screen and finds "lock the month" and "send to my
CPA" without being told.*

**Today:**
- The same thing has many names. A category is called Category, Ledger account, Account and Ledger, and pickers show
  codes like 19300. "Ledger" appears about 300 times and "Company" about 380 times in UI source, though most of those
  are identifiers, not words on screen.
- There is no Help page, no glossary and no "what's this?" anywhere.
- Pages have no one-line purpose. Empty pages have no way forward. Errors show cents, ISO dates and ids, and the fix
  is somewhere else.
- The left nav (`ui/components/shell/nav.ts`) is a flat list in Mercury's order. Month close lives in Settings, Tax
  money lives in Settings, and accountant screens (Journal entries, General ledger, Trial balance, Prior-period
  corrections, Tax mapping) sit beside owner screens.
- Below about 800px the sidebar takes a fixed 100px and the header no longer lines up with it.

## 2. Goals, non-goals, anti-goals

**Goals**
1. **One word for each thing,** taken from the glossary (§5.3), on every owner screen. Accounting words (debit,
   credit, ledger, codes) stay only on the accountant screens.
2. **A Help page** with "What do I do each month?", "At tax time", "Words we use" and "If something looks wrong", and
   a **?** beside glossary words that explains the word in place.
3. **Every owner page says what it is for** in one line, **every empty page offers one next step**, and **the
   errors listed in §5.8 carry their own fix button**.
4. **Navigation grouped around the owner's questions** (§5.1). "Lock a month" and "Send to my CPA" are one click from
   anywhere. Accountant screens are in one collapsed group.
5. **Settings in a sensible order** with a contents list. Month close and Tax money move out of it.
6. **The nav works at narrow widths.** Below 800px it folds into a menu button.
7. **The folded-in fixes ship:** N5 and N6 from Wave 1, and the review's small fixes listed in §5.11.
8. **The words can't drift back.** A test fails when a retired word appears on an owner screen (§5.12).
9. **Bank wording is ready for a second bank** without any multi-bank code (§5.3, "Bank names").

**Non-goals (later, or never)**
- The first-run onboarding rework (F2). Its words get the plain pass, but its steps don't change.
- The review's remaining behaviour changes: C9 (AI setup as one choice), C10 (receipts attach on their own), C11
  (tax mapping defaults), C12–C16, D7–D9, D12–D15, B3, B5, B7, B11, B12. Only their words change in this wave. They
  stay in the review as backlog.
- Support for banks other than Mercury. When a second bank is added, its connection only needs its own name (§5.3).
- A second language. No i18n library.
- Changes to the files the owner downloads for the CPA (§5.3, "What stays as it is").
- Running without a terminal (Wave 3), including the stale-lock cleanup half of H3.

**Anti-goals (failure even if it "works")**
- **Renaming code.** This wave changes words on screen only. Identifiers, types, API fields, database columns, route
  params, component and file names stay. `CompanySwitcher` keeps its name; only its visible text says "Business".
  `LedgerPicker` stays `LedgerPicker`.
- **Moving or redesigning screens.** No screen is merged, split or rebuilt. The two new pages (Lock a month, Tax money)
  reuse the existing Settings parts as they are. The one exception is the plain form added to the "Fix in a later month"
  dialog (owner decision 7), which keeps today's editor inside it.
- **Breaking an address.** Every existing URL keeps working and keeps its query string (filters live in the URL).
- **Hiding the accounting truth.** The accountant group keeps the accounting words and codes, so the owner and their
  CPA can still talk about the same thing.
- **A glossary that disagrees with the screens.** Help and the **?** popovers read the same glossary file the guard
  test reads.
- **Making the CPA's files plain.** The CPA expects accounting words in the package.

## 3. Owner decisions (verbatim or as approved)

1. **Order of work:** the sync-reliability fixes first, as a small batch ("Fixes first"). Done: N2–N4 merged to main
   as ce4c503.
2. **The Wave 1 "quick batch" that never shipped** (A5, A7–A13, B2, B4 part, B6, B8–B10, D6, H3) folds into Wave 2
   ("Fold them in").
3. **The navigation in §5.1** ("Looks right").
4. **Help and words scope** as played back: the Help page with four sections, **?** popovers, page subtitles, empty
   states, plain errors with the fix inside, field hints, "What's inside" for the CPA dialog, the glossary words
   ("Category", "Waiting for your OK", Lock and Unlock, "Matches the bank", "Fix in a later month", "Business"),
   debit/credit and codes on accountant screens only, N6 focus and the quick fixes. Onboarding rework and the
   remaining behaviour changes are out ("Yes, that's right").
5. **Bank names:** "Mercury is what i am using but in the future it will [be the] individual user's bank name so we
   need [to] see if it makes sense to plan ahead or if we can tackle that when the time comes." Answer: plan ahead in
   the words now (they are being rewritten anyway), build no multi-bank code (§5.3).
6. **How to build it:** approach A, words edited where they live, plus a shared glossary file and a guard test
   ("A: in place + guard").

7. **The "Fix in a later month" dialog:** a simple "move to another category" form, with the debit/credit editor kept
   behind "Accounting view" ("Pick a category"). Detail in §5.3.

Not answered, and not blocking: whether the owner's first real sync on Wave 1 turned up anything.

## 4. Approaches considered

- **A. Edit the words where they live, plus a glossary file and a guard (chosen).** Strings stay in their screens. A
  new `ui/help/glossary.ts` holds each term once and feeds the Help page and the **?** popovers. A guard test fails on
  retired words on owner screens. Smallest change; fits how the code is written; the guard stops drift.
- **B. One central copy catalogue.** Every owner string moves into one file, looked up by key, with `{bank}` filled in.
  Easy to review in one place and ready for a second language, but it touches nearly every component and every test
  that finds things by text: roughly double the work, for benefits that only pay off with a second language or bank.
  Coach may also replace many of these screens later.
- **C. A translation library (react-i18next or similar).** Dropped. It gives what B gives, is heavier, and no second
  language is planned.

## 5. Behaviour and exact copy

Exact copy in quotes is the wording to use. The builder may shorten a line to fit, but must keep the glossary words
and must not add jargon.

### 5.1 Navigation

```
Home
Transactions
  All transactions
  Add transactions
  Receipts                         (badge: receipts inbox)
  Mercury comparison               (only as today: owner, until Jan 1)
Month end
  Check against the bank
  To fix                           (badge: open tasks)
  Lock a month                     (new page)
Reports
  Profit & loss
  Balance sheet
  Cash flow
Taxes & CPA
  Send to my CPA
  Tax money                        (new page)
  1099 contractors
  Tax summary
Invoices                           (only when invoices exist or Mercury is connected)
Setup
  Bank & card accounts
  Categories
  Rules
  Settings
For your accountant ▸              (collapsed)
  Journal entries
  General ledger
  Trial balance
  Fixes in a later month
  Tax categories
Help
```

The "Needs you" count stays in the header, as Wave 1 built it.

**Addresses (my call: keep every existing URL).** Only labels and grouping change, so no bookmark or in-app link
breaks and no redirect is needed. That keeps the test churn to the nav itself.

| Nav item | Address | Was |
|---|---|---|
| Home | `/` | unchanged |
| All transactions | `/transactions` | "Transactions" |
| Add transactions | `/import` (and `/import/:batchId`) | "Import" |
| Receipts | `/receipts` | unchanged |
| Mercury comparison | `/transactions/mercury-comparison` | unchanged |
| Check against the bank | `/reconciliation` | "Reconciliation" |
| To fix | `/cleanup-tasks` (and `/cleanup-tasks/card-payments`) | "Cleanup tasks" |
| Lock a month | `/month-end/lock` | **new**; was the Month close card in Settings |
| Profit & loss, Balance sheet, Cash flow | `/reports/…` | unchanged; P&L now first |
| Send to my CPA | `/taxes/year-end` | "Year end" |
| Tax money | `/taxes/tax-money` | **new**; was the Tax money card in Settings |
| 1099 contractors | `/taxes/contractors` | unchanged |
| Tax summary | `/taxes/summary` | unchanged |
| Invoices | `/invoices` | unchanged |
| Bank & card accounts | `/accounts` | "Accounts" |
| Categories | `/chart-of-accounts` | "Chart of accounts" |
| Rules | `/rules` | unchanged |
| Settings | `/settings` | unchanged |
| Journal entries | `/journal-entries` | unchanged |
| General ledger | `/reports/general-ledger` | moved to the accountant group |
| Trial balance | `/reports/trial-balance` | moved to the accountant group |
| Fixes in a later month | `/reports/prior-period-corrections` | "Prior-period corrections" |
| Tax categories | `/taxes/mapping` | "Tax mapping" |
| Help | `/help` | **new** |

- `/taxes` now sends to `/taxes/year-end` (the first item), and `/reports` to `/reports/profit-and-loss`.
- Links into Settings for month close or tax money (Year end's "Books closed" row, Home's "ready to lock" item, the
  close checklist) now point to `/month-end/lock` or `/taxes/tax-money`.

**Groups.**
- A group label is not a link. A group counts as current when any child is current; children can have different
  address prefixes (Month end does).
- **For your accountant** is a disclosure button (`aria-expanded`). It starts collapsed, opens on its own when the
  current page is inside it, and remembers open or closed in `localStorage`.
- Invoices uses a new `when: "invoices"` condition: shown when the business has at least one invoice or a saved
  Mercury token.

**Narrow widths (G6, Wave 1 header polish).**
- Below 800px the sidebar is hidden and the header shows a "Menu" button (`aria-label="Open menu"`,
  `aria-expanded`). It opens the same nav as a panel over the page.
- The panel moves focus to its first link, keeps focus inside, closes on Esc, on a click outside and on navigation,
  and returns focus to the Menu button.
- The header and the sidebar brand share one height at every width, so their bottom borders line up.
- The period chip doesn't squeeze: at 800px it shows the full month label or wraps under the title.

### 5.2 The two new pages and Settings

**Lock a month** (`/month-end/lock`).
- Title "Lock a month". Subtitle in §5.6.
- It shows the parts of today's `MonthCloseSection` and its dialogs unchanged in behaviour (`CloseDialog`,
  `ReopenDialog`, the close checklist), with the words in §5.3: "Lock through…", "Unlock", "See what's left before
  locking".
- When nothing is locked yet: "No month is locked yet. Lock a month once it matches the bank and nothing is left to
  fix."
- When a month is locked: "Locked through {Oct 31, 2026}. Transactions on or before this date can't change. To
  correct one, use Fix in a later month."
- `?date=YYYY-MM-DD` presets the date (D6 uses it).

**Tax money** (`/taxes/tax-money`).
- Today's `TaxMoneySection`, unchanged in behaviour.
- With no amounts entered, the four "No amount entered" rows become one line: "Ask your CPA how much to set aside each
  quarter, then enter it here." followed by the form (F7).

**Settings (G2).** Sections in this order, with a contents list of links at the top. Each section gets an `id` so a
link can land on it.
1. **Your business:** business details (today's `BusinessSection`), plus the "Books locked through" fact. Switching
   and adding a business stay in the header switcher; no delete is added (only the demo can be deleted, as today).
2. **Connections:** Mercury, then AI.
3. **Taxes:** "Return filed for {year}" (today's "Taxes filed through" row and its Change button).
4. **Tags.**
5. **Your data:** where the books live (B2, §5.11), replacing the "Data folder" fact.

Month close and Tax money leave Settings. In their place, the Taxes section ends with a one-line pointer: "Tax money
is now under Taxes & CPA." It is shown until Jan 31, 2027.

### 5.3 Words

**The glossary file.** `ui/help/glossary.ts` exports an ordered list of
`{ id, term, meaning, cpaWord?, seeAlso? }`. `cpaWord` is what the owner's CPA may call it ("ledger account"). Help,
the **?** popovers and the guard test (§5.12) all read it.

**The words, retired → new.** These apply to every owner screen, including words that come from core (below).

| Retired on owner screens | New word | Meaning (glossary) |
|---|---|---|
| Ledger, ledger account, account (in pickers) | **Category** | The bucket a transaction is sorted into; your CPA sees these on your reports |
| Chart of accounts | **Categories** | Your full list of categories |
| Accounts (bank and card) | **Bank & card accounts** | The real accounts your money moves through |
| codes like 19300 in pickers | not shown | |
| Journal entry (owner screens) | **Accounting view** | How a transaction is recorded behind the scenes, for your CPA |
| Opening balance | **Starting balance** | What the account held the day your books start; it's on your first statement |
| Tie-out, Ties out | **Matches your statement** | The file's starting balance plus its transactions equals its ending balance |
| Reconcile, Reconciliation | **Check against the bank** | Comparing your books with the bank's statement for a month |
| Reconciled, Unreconciled | **Matches the bank**, **Doesn't match the bank** | |
| Post, Posted | **Add**, **Added** | |
| Staged, In review, held batch | **Waiting for your OK** | New transactions the app has sorted, waiting for you to approve |
| Held (closed period) | **Too old to add (books locked through {date})** | |
| Clearing balance | **Transfers that don't match up** | Money that left one account but hasn't arrived in another |
| Cleanup tasks | **To fix** | Things the app found that need a decision from you |
| Close, closed period, Close books | **Lock**, **locked month**, **Lock through…** | Stops accidental changes to a finished month |
| Reopen period | **Unlock** | |
| Correcting entry, prior-period entry, "Post a correction", "Post correcting entry" | **Fix in a later month** | Corrects a locked month by adding the fix to the first open day, so the locked month stays as it was |
| Debit, Credit (column headings, totals) | gone from owner screens; see "Accounting detail on owner screens" below | |
| Taxes filed through | **Return filed for {year}** when the saved date is Dec 31, else **Return filed through {date}** | My call: the stored value stays a date and the dialog keeps accepting any date; only the words change |
| Unmapped, tax line | **Needs a tax category**, **Tax category** | Where a category goes on your tax return |
| Cash coverage, Not burning, Monthly build | **Months of cash left**, **Cash is growing**, **Cash added per month** | |
| Equity, Liability, Assets (headings on owner screens) | **Owner money (equity)**, **Money you owe (liabilities)**, **What you own (assets)** | My call: the plain word first, the CPA's word in brackets |
| TIN, W-9 | **Tax ID**, **W-9 (the form with a contractor's tax ID)** | |
| CPA package | **Package for your CPA** | One file to email your tax professional |
| Company | **Business** | |
| mirror, card sign, statement check, "Pull again" | gone (already retired in Wave 1; the guard checks it) | |
| Loading… | unchanged, but see H3 (§5.8) | |

Also in the glossary, with no retired word: **Sync** ("Bring in new transactions and statements from your bank"),
**Needs you**, **Rule**, **Receipt**, **1099** ("The form you send a contractor you paid $2,000 or more in 2026"),
**Send to my CPA**.

**Accountant screens keep accounting words.** The five screens in "For your accountant" keep debit, credit, ledger,
codes and journal entry. So do the dialogs those screens open. Each of those pages gets a subtitle saying it is for
the accountant (§5.6).

**Accounting detail on owner screens.**
- *Transaction panel* (`ui/screens/transactions/EntryPanel.tsx`, the debit/credit table near line 379): the table
  moves behind a collapsed disclosure "Accounting view", closed by default. Inside it, debit and credit keep their
  names, and the disclosure is marked `data-cpa-word` so the guard skips it. My call.
- *Fix in a later month dialog* (`ui/screens/tasks/CorrectionDialog.tsx`), owner decision 7: **pick a category.**
  - The dialog already drafts the fix: each non-bank line of the locked entry is reversed on its own category, and the
    same amount goes to a category still to be chosen (`draftLines`). The plain form shows exactly that draft, with
    the amounts fixed. For each non-bank line it shows one row: "Move {$45.00} from {Office supplies} to [category
    picker]".
  - Above the rows: "{January} stays locked. The fix is added on {Feb 1}, marked as a fix for your CPA." (A7). The
    date field stays, labelled "Add the fix on", defaulting as today to the first open day.
  - The button reads "Add the fix". It is enabled once every row has a category.
  - Today's debit/credit editor, with amounts and sides editable, stays inside a collapsed "Accounting view" disclosure
    (marked `data-cpa-word`). Opening it shows the same draft. A change there is what gets saved, and the plain rows
    show "Edited in Accounting view" in place of their pickers until it is closed with no changes, or reset.
  - What gets saved and the API call are unchanged.
  - `HeldRows.tsx` has its own small `CorrectionDialog`. It gets the same words but keeps its form.
- *Categories page* (`/chart-of-accounts`, `ChartOfAccountsScreen.tsx`, `LedgerForm.tsx`), my call:
  - the Code and "Normal side" columns are hidden behind a "Show accounting details" toggle (remembered in
    `localStorage`);
  - type tabs read "What you own", "Money you owe", "Owner money", "Income", "Expenses";
  - adding a category pre-fills the next free code in that type's range, computed in the UI from the loaded list; the
    code field sits under the same accounting details, so the owner never has to type one;
  - core and the API don't change.
- *Category pickers* show names without codes. When two categories share a name, each shows its type after the name
  ("Office supplies · Expenses"). If they still clash, show the code.

**Text core has already saved.** Cleanup task titles live in `tasks.title`, and the last sync's error in
`mercury_sync_runs.error_message`. My call:
- the server runs the cleanup detectors once at start-up after this upgrade, as normal app work (the same pattern as
  Wave 1's start-up backfill), so open tasks get the new titles before the owner looks;
- resolved and dismissed tasks keep their old titles; that history is exempt from the guard;
- a stored sync error is shown through `plainError` by its code when one is saved, so the old sentence isn't shown.

No data migration rewrites stored text.

**Words that come from core.** In scope, because the owner reads them on screen:
- cleanup task titles and descriptions (`core/cleanup`);
- "Needs you" item text (`core/needs-you`);
- sync problem messages (`syncProblem.message`);
- import check messages (`core/import/gate.ts`);
- close and year-end checklist labels (`core/close`, `core/tax/year-end.ts`);
- the invoice sync note in `core/mercury/invoices-sync.ts` ("Nov 21 export").

**What stays as it is.** Out of scope, because the CPA or a developer reads them:
- every downloaded file: the CPA package README, its file and folder names (`ledger/…`, `corrections/…`), CSV and
  XLSX column headings;
- CLI output, server logs and audit-log text.

**Bank names (owner decision 5).** Each string that mentions the bank is one of three kinds:
1. **About the bank in general** ("matches the bank", "your bank statement"): say "your bank", or the account's own
   name where one account is meant ("{institution} ••{last4}", falling back to the account name). `SourceAccount`
   already has `institution` and `last4`.
2. **About the connection itself** (the token, "Mercury didn't answer", Replace token, Sync from Mercury): keep the
   bank's name, read from one constant. `core/mercury/name.ts` exports `BANK_CONNECTION_NAME = "Mercury"`; core
   messages and the UI both import it. A second bank later adds its own name; this wave adds no abstraction beyond the
   constant.
3. **Mercury Books leftovers** (the comparison, "Mercury Books export"): leave the word; these go on Jan 1. B6 fixes
   the "export" wording now (§5.11).

### 5.4 Help (`/help`)

Title "Help". Subtitle "How Maslow Books works, in plain words." A contents list of the four sections, each with an
`id` so a **?** popover can link to it (`/help#words-category`).

**What do I do each month?**
1. "Open Maslow Books. It syncs with your bank on its own and sorts new transactions into categories."
2. "On Home, approve what's waiting for your OK, and change any category that looks wrong. The app remembers."
3. "Fix anything listed under Needs you."
4. "When the month matches the bank and nothing is left to fix, lock it (Month end → Lock a month)."

**At tax time**
1. "Open Send to my CPA. It lists what's done and what's left for the year."
2. "Check 1099 contractors: anyone you paid {threshold} or more for work may need a 1099." The threshold is read
   from core (`necThresholdCents(year)`, $2,000 for 2026), not typed in.
3. "Download the package and email it to your tax professional."
4. "When your return is filed, mark it in Settings → Taxes (Return filed for {year}). After that, changes to that
   year go in as a Fix in a later month."

**Words we use.** Every glossary entry, in glossary order: the word in bold, its meaning, and, where it has one,
"Your CPA may call this: {cpaWord}."

**If something looks wrong**
- "**Your books don't match the bank.** Open Month end → Check against the bank. It shows the month and the
  difference. A difference that's the same every month usually means a starting balance is missing; the page offers
  the fix."
- "**A transaction is in the wrong category.** Open it and pick another. If it's in a locked month, use Fix in a later
  month."
- "**A sync failed.** The message says what happened and has the button to fix it."
- "**Something is stuck on "Loading".** Maslow Books may have stopped. Start it again, then press Try again."

### 5.5 The **?** popovers

- A small `HelpTerm` component: a "?" button next to a word, `aria-label="What does {term} mean?"`.
- It opens a popover with the meaning and a link "More in Help" (`/help#words-{id}`).
- Enter or Space opens it, Esc closes it and returns focus to the button, and a click outside closes it.
- **Where, at least:**
  - "Category": the Transactions column and the category picker label;
  - "Waiting for your OK": Home's Needs you and the import review;
  - "Matches the bank": the Check against the bank page;
  - "Lock": the Lock a month page;
  - "Starting balance": the account form;
  - "Fix in a later month": its dialog;
  - "Tax category": Tax summary;
  - "1099": 1099 contractors;
  - "Owner money" and "Money you owe": the Balance sheet.

  More is the builder's call. Use at most one **?** per word per page.

### 5.6 Page subtitles (F4)

One line under each page title, in the muted text style.

| Page | Subtitle |
|---|---|
| Home | "What needs you, and how the business is doing." |
| All transactions | "Every dollar in and out, sorted into categories." |
| Add transactions | "Bring in a statement file from a bank or card. Accounts connected to {BANK_CONNECTION_NAME} sync on their own." |
| Receipts | "Attach receipts to transactions so your CPA has the proof." |
| Check against the bank | "Each month your books should match your bank statement. That's how your CPA knows the numbers are right." |
| To fix | "Things the app found that need a decision from you." |
| Lock a month | "Lock a finished month so nothing in it changes by accident. You can unlock it if you need to." |
| Profit & loss | "Money in, money out, and what's left, for the dates you pick." |
| Balance sheet | "What the business owns, what it owes, and what's yours, on one day." |
| Cash flow | "Where cash came from and where it went." |
| Send to my CPA | "Everything your tax professional needs for the year, in one file." |
| Tax money | "Set aside money for taxes using the amounts your CPA gives you. Maslow Books doesn't calculate tax." |
| 1099 contractors | "People you paid for work who may need a 1099 form from you." |
| Tax summary | "Your year's totals, grouped the way your tax return asks for them." |
| Invoices | "Invoices you've sent, and whether they've been paid." |
| Bank & card accounts | "The real accounts your money moves through." |
| Categories | "Your full list of categories. Your CPA sees these on your reports." |
| Rules | "Tell the app how to sort a payee, so you don't have to each time." |
| Settings | "Your business details, connections and data." |
| Help | "How Maslow Books works, in plain words." |
| Journal entries | "Every transaction as debits and credits. For your accountant." |
| General ledger | "Every category's activity, line by line. For your accountant." |
| Trial balance | "Every category's balance on one day. For your accountant." |
| Fixes in a later month | "Corrections to locked months, and the day each was added. For your accountant." |
| Tax categories | "Which tax category each category goes to. For your accountant." |

### 5.7 Empty states (D10, F5)

One sentence and one button. When filters hide everything, say so instead and offer "Clear filters".

| Page | Nothing yet | Filters hide everything |
|---|---|---|
| All transactions | "No transactions yet. Connect your bank or add a statement file." [Add transactions] | "No transactions match these filters." [Clear filters] |
| Rules | "No rules yet. When you categorize the same payee twice, the app offers to make one." [See transactions] | same pattern |
| Receipts | "No receipts yet. Upload a photo or PDF and the app matches it to a transaction." [Upload receipts] | same pattern |
| To fix | "Nothing to fix. The app checks again after every sync." (no button) | same pattern |
| Journal entries | "No entries yet. They appear as transactions are added." (no button) | same pattern |
| Invoices | "No invoices yet. Invoices you send from {BANK_CONNECTION_NAME} appear here after a sync." (no button) | same pattern |
| Categories | "No categories yet. Finish setup to get the standard list." [Continue setup] | same pattern |

### 5.8 Errors with the fix inside (D11, F6, H3)

`ErrorAlert` gains an optional `fix?: { label: string; onClick | to }`. A new `ui/format/plainError.ts` maps an
`ApiError.code` to a plain message and a fix. Codes not in the table keep today's message, with these clean-ups:
amounts shown as dollars, dates as "Oct 3, 2026", and no ids.

| Case | Message | Fix button |
|---|---|---|
| Mercury token revoked or expired | "{BANK_CONNECTION_NAME} stopped accepting the saved token." | "Replace token" (opens the token dialog) |
| A write into a locked month | "{Month} is locked, so this can't change it." | "Fix in a later month" (where an entry is in hand), else "Unlock {Month}" (to `/month-end/lock`) |
| Invoices skipped in a sync | "{n} invoices couldn't be added. {reason in plain words}" | "Open invoices" |
| Server unreachable (H3) | "Can't reach Maslow Books. It may have stopped." | "Try again" (retries the failed request) |

**H3.** A fetch that fails at the network level (no HTTP response) shows the unreachable message instead of
"Loading…" or a blank page, on any screen. One shared loading/error wrapper handles it, so the 54 "Loading…" places
don't each change. The stale-lock half of H3 is Wave 3.

### 5.9 Field hints (F8)

One help line under the field, in the muted style:
- Books start date: "The first day you want in your books. Usually Jan 1 of the year you're working on."
- Starting balance: "What the account held at the start of that day. It's the opening balance on your first
  statement."
- Statement file (Add transactions): "A CSV from your bank or card works best. PDF statements can be read too, but
  check them more carefully."
- Business details: "Your CPA needs your legal name, tax ID and address. The rest is optional."

### 5.10 "What's inside" for the CPA package (F7)

The Send to my CPA download dialog lists, above the button:
- "Profit & loss and balance sheet for {year}"
- "Your year's totals by tax category"
- "Every transaction for the year, for your CPA's detail"
- "Contractors you paid, for 1099 forms (tax IDs masked)"
- "Receipts, if you include them"
- "A note to your CPA saying what's done and what isn't"

And below the button: "Email this file to your tax professional."

### 5.11 Folded-in fixes

The builder re-checks each item against `main` first. Anything Wave 1 already made true is marked done in the plan
and skipped.

**From Wave 1:**
- **N5:** one name for one action. "Post a correction" (`ui/screens/tasks/taskFix.ts:77`) and "Post correcting
  entry" (`EntryDetailPanel.tsx:143`, `EntryPanel.tsx:253`) both become "Fix in a later month".
- **N6:** a link from Home or Needs you that names an item (a task, an import) moves keyboard focus to that item on
  arrival. A link that names no item moves focus to the page title (`h1`, `tabIndex=-1`).

**From the review:**
- **A5 (Year end).**
  - Show "Needs a look", not "✓ 1099 complete", while any payee is unchecked.
  - Label each of the two uncategorized totals so they can't be read as the same number.
  - Home and Year end use one rule for "Business details: Done".
- **A7 (Fix in a later month dialog).** "Your {year} books stay unchanged…" becomes "{Month} stays locked. The fix is
  added on {first open day}, marked as a fix for your CPA." The dialog's new plain form is in §5.3.
- **A8.** Every count in Needs you is all-time. Any count limited to a period says which period.
- **A9.** A re-uploaded file says "Already added on {date}. Nothing new in this file." with "Open that import", and
  starts no review.
- **A10.**
  - "Uncategorized" is never listed as needing a tax category.
  - The uncategorized check links to All transactions filtered to uncategorized, labelled "Categorize {n}
    transactions".
- **A11.**
  - "Apply Mercury's change" shows "{BANK_CONNECTION_NAME} says {X} · your books say {Y} · {Z} apart".
  - Mismatch tasks show "Amount $45.00 → $54.00".
- **A12.** On All transactions, Amount comes right after Description, and the Tags column is hidden until the business
  has a tag.
- **A13 (Home).**
  - "−100% vs prior" becomes "vs {September}".
  - For the month in progress, compare the same days of the month before ("Nov 1–27 vs Oct 1–27").
  - The "compared with" range line goes.
- **B2 (Settings → Your data).**
  - Replaces "Data is stored in the folder set by BOOKS_DATA_DIR…" with the real paths of the books file and the
    receipts folder.
  - Each path has "Copy" and "Show in Finder". "Show in Finder" is a local-only server route running `open -R` on that
    path, and nothing else.
- **B4 (part).** The Mercury Books copy is hidden from the business picker. Deleting it is the Dec 31 checklist.
- **B6.**
  - Invoices shows in the nav only per §5.1.
  - "from the Mercury Books export" becomes "from Mercury", and "Nov 21 export" becomes "added Nov 21".
- **B8.**
  - "Test a run" (AI) goes.
  - The Gemini CLI row goes (unsupported).
  - "Test connection" (Mercury) says what happened: "Connected. {BANK_CONNECTION_NAME} answered." or the §5.8 error.
  - The AI usage and cost table moves behind a collapsed "Usage details".
  - Balance-check rows on reports show only when a check fails, as a "Needs a look" line.
  - Prior-period corrections moves into the accountant group (§5.1).
- **B9.** "Receipts in Mercury" shows only when Mercury is connected.
- **B10.** The "No closed periods" chip is hidden until the first lock; after that it reads "Locked through {date}".
- **D6.** Year end's "Books locked" row gets a button "Lock through Dec 31, {year}" to `/month-end/lock?date={year}-12-31`.
- **D10, D11, F4–F8, H3:** §5.6–§5.10.
- **The words pass E1–E13** also covers:
  - task titles;
  - sync statuses;
  - Rules shown as sentences: "When a {money in | money out} description contains "{text}", put it in {Category}.";
  - setup wording.

### 5.12 The guard test

- **What it checks:** what the owner sees, not source code. Most hits for "Company" or "Ledger" in source are
  identifiers, so a source scan would need an allowlist too large to mean anything.
- **How it works:** a books-ui test mounts each owner route in the existing test harness (`ui/test/helpers.tsx`, fake
  API) with fixture data that fills the page. It then collects visible text plus `aria-label`, `title` and
  `placeholder`, and fails on any retired word, naming the route and the word.
- **Retired list:** built from the glossary's retired column. Matching is case-insensitive on whole words, with these
  exceptions:
  - "credit card" and "debit card" are allowed;
  - "Post" and "Pull" match only in the phrases listed in §5.3;
  - text inside an element marked `data-cpa-word` (Help's "Your CPA may call this…") is skipped.
- **Exempt:** the five accountant routes, the "Accounting view" disclosure, the hidden accounting details on
  Categories, and the history of resolved and dismissed tasks (§5.3).
- **Core text:** a books-core test runs the functions that make owner text (task titles, Needs you items, sync
  problem messages, checklist labels) over their fixtures and applies the same list.
- **When it lands:** first, with a per-route allowlist of the words still to fix. Each slice of the plan removes its
  routes from the allowlist, and the wave is done when the allowlist is empty.

## 6. Constraints

- Standing rules for this repo:
  - never touch `.data/` or `.env`; verify only on a copy with `BOOKS_DATA_DIR` pointing at `<copy>/books.db`;
  - never call the real Mercury API or touch the Keychain without the owner's consent;
  - no real AI providers in tests;
  - never use port 5180;
  - the main checkout stays on main, and merging needs the owner's OK;
  - commits end with `Authored-By: Rakesh David <rakesh@maslow.ai>`.
- Tests that find things by their text (unit and e2e) will change along with the words. That's expected work in each
  slice, not a regression. A test that asserts behaviour must keep asserting the same behaviour.
- No `any` in TypeScript; functions under about 50 lines where practical.
- Accessibility:
  - the **?** popover and the narrow-width menu follow §5.1 and §5.5;
  - every new button has a visible label or `aria-label`;
  - statuses stay text, not colour alone;
  - the narrow-width menu is checked at 375px and 800px.
- The demo business keeps working and gets the same words.

## 7. Left to the builder

- The exact component structure for `HelpTerm`, the Help page and the nav disclosure, provided §5.1 and §5.5 behaviour
  holds.
- Where a **?** goes beyond the minimum list.
- Wording for strings this doc doesn't quote, using the glossary words and the tone of the quoted lines.
- How the guard's fixtures fill each route, and the match details beyond §5.12.
- The breakpoint mechanics (CSS media query or a hook), provided 800px is the switch.
- **Suggested slices for the plan,** in this order:
  1. the guard with its starting allowlist, and the glossary file;
  2. shell and nav (groups, accountant disclosure, narrow-width menu, header alignment, the two new pages, Settings
     reorder);
  3. Help and the **?** popovers;
  4. a words pass per area (transactions and import; month end; reports and home; taxes; setup and settings; core
     text);
  5. subtitles, empty states, errors and H3, field hints, "What's inside";
  6. the remaining folded-in fixes.
