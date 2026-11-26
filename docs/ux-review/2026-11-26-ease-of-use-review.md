# Maslow Books: ease-of-use review (merged report)

2026-11-26 · code at `main` 79c8cca · 7 reviews, 168 findings (onboarding 22, daily 20, Mercury 23, tax 16, settings 20, help 16, live walkthrough 35). The detail and evidence for every ID are in the area files next to this one (`onboarding.md`, `daily.md`, `mercury.md`, `tax.md`, `settings.md`, `help.md`, `live.md`, plus `shots/`).

The live walkthrough used a throwaway demo copy. No owner data was read.

## Executive summary

1. **One real correctness bug: a missing starting balance.** If a bank account is set up without its starting balance:
   - the import still shows "✓ Ties out";
   - the month still closes;
   - the CPA gets a balance sheet with cash short by that amount.

   Nothing warns, and once the first month is closed the fix is hard. Fix this first (A1).
2. **The daily Mercury sync doesn't run.** The app says it syncs every day, but the sync is off unless the app is started with a special setting. A Mercury token that goes unused for 45 days can expire (A2).
3. **"Unreconciled months" lumps real differences together with months that simply have no statement.** The one month that's really off gets lost in the noise (A3).
4. **The daily loop has too many manual steps.**
   - You categorize, then separately mark the row "reviewed".
   - Picks wait for a second Save.
   - Nothing is remembered from last month.
   - The same uncategorized rows show up three times on Home (C2–C5).
5. **There are dead ends.**
   - A wrong file can't be discarded.
   - Half-finished imports disappear.
   - Four kinds of cleanup task only open a report with nothing to press (D1–D3).
6. **Build and migration leftovers are still on screen**, and some expire on Dec 28 or Dec 31. Examples: the "Plan 2" 404 page, the `.env.local` button, the Mercury mirror, the Mercury comparison (B).
7. **The app speaks like a bookkeeper** (ledger, tie-out, clearing, staged, sign), and there is no Help page or glossary anywhere (E, F).
8. **Navigation follows Mercury's old menu**, not the owner's questions. Month close is buried in Settings, and "send to my CPA" is four levels deep (G).
9. **Starting, stopping, backing up and updating all need a terminal.** An update changes the books with no backup taken first (H).
10. **Verification:**
    - of the 14 findings that "block a task", 10 are confirmed and 4 partly confirmed;
    - of 23 other key findings, 22 are confirmed and 1 partly;
    - none was refuted.

## Top 10 changes, ranked

| # | Change | Why | Wave |
|---|---|---|---|
| 1 | Catch and fix a missing starting balance: a one-click offer on the first import, a warning whenever books ≠ bank, a bank-match line in Year end and the CPA package | Wrong numbers reach the CPA under a "Ties out" label | 0 |
| 2 | Make "daily sync" true: fix the wording now, then sync on a schedule and when the app opens | Books go stale while they look current; the token can expire | 0 / 1 |
| 3 | One-button Sync plus one "Needs you" list on Home, with the additions listed below | Removes about 10 controls and the four-round evening | 1 |
| 4 | Count only real bank mismatches; add "Bank accounts match statements" to Year end and CPA readiness | Today the real alarm is buried in noise | 0 |
| 5 | Picking a category counts as reviewed, saves at once with Undo, and is remembered per payee | The biggest daily time cost | 1 |
| 6 | Never lose an import: Discard a stuck file, show unfinished imports on Import and Home, put Undo next to the import | You hunt for an upload you just made; junk files sit forever | 0 / 1 |
| 7 | Give every cleanup task a real fix button; stop creating a task for each uncategorized row | 4 task kinds dead-end; the same work is counted 3 times | 1 |
| 8 | Remove the leftovers (404 page, `.env.local`, mirror in the switcher, comparison after Dec 31, "export" wording) | They look broken, and they expire anyway | 0–1 + dated |
| 9 | Regroup navigation around owner questions; put month close and "Send to my CPA" where you look | Today you find them only by accident | 2 |
| 10 | A plain-language pass ("Category" everywhere) plus a Help page and glossary | There is jargon on every screen | 2 |

Due soon, though not in the top 10: an automatic backup before every update (Wave 0) and a double-click launcher.

## Decisions for the owner

1. **Should a real books-vs-bank difference block closing the month and mark the CPA package "not ready"?** Today it never blocks (Nov 24 ruling).

   *Recommendation: yes, but only for months that have a statement and don't match, and never for months with no statement. When the gap is the same every month, offer the one-click "set starting balance" fix right there.*
2. **Should sync run on its own by default** (daily, and when the app opens) once a Mercury token is saved, with no special start-up setting?

   *Recommendation: yes.* The app says plainly that it syncs only while Maslow Books is open.
3. **Does choosing a category count as "reviewed"?**

   *Recommendation: yes.* "To review" then means only rows the app categorized by itself (a rule or AI) that you haven't looked at yet.
4. **When do the Mercury Books leftovers go?**

   *Recommendation:*
   - hide the mirror from the business picker now;
   - keep the comparison for you until Dec 31, save a final summary, then remove it on Jan 1;
   - never show either to a new business.
5. **When will a second business use Maslow Books?** The answer sets the scope of Wave 3.

   *Recommendation:*
   - for you, now: a double-click launcher and automatic backups;
   - a packaged Mac app only once a second business is committed;
   - no in-app "import Mercury Books history", since Mercury Books ends Dec 31.
6. **Should navigation be reshaped now or wait for the Coach redesign?**

   *Recommendation: a light regroup now (Wave 2).* It's cheap and reversible, and Coach can replace it later. Don't block on Coach.

Decisions 1–3 shape the one-button Sync design, so they should be settled before it is written.

## The one-button Sync design must absorb these

1. **Starting balances for Mercury accounts.** Accounts created from Mercury get no starting balance (`mercury/accounts.ts:389-392`). The sign check waits until the books plus the waiting rows equal the statement (`sign-gate.ts:28-41`).
   - For such an account, synced rows could wait forever.
   - Sync should seed the starting balance from Mercury's statement at the sync start date.
   - *Your books are fine:* all 181 statement months match to the cent, so your accounts do have the right starting balances.
2. **"Trust bank signs" needs a safety net.** Keep an automatic statement comparison on every sync, and put any difference in "Needs you".
3. **Load statements on every sync.** Reconciliation's 4-step panel goes away. Count reconciliation per statement, not per calendar month.
4. **Sync on a schedule by default, and when the app opens.**
5. **"Needs you" is one ordered list:**
   1. Waiting for your OK (Mercury and CSV imports)
   2. Books ≠ bank
   3. To fix (cleanup, excluding uncategorized)
   4. Needs a category
   5. "[Month] is ready to lock"
   6. "Ready for your CPA: N steps left"

   Months with no statement and zero counts are left out.
6. **Run the cleanup checks after each sync.** This removes "Re-check now", and the invoice sync folds in.
7. **Use the glossary words below.** Retire "staged", "batch", "card sign", "statement check", "Pull", "mirror".
8. **Give each failure its own message with the fix button inside it:** token revoked ("Replace token"), Mercury down, account closed, card ambiguous.
9. **Finish what the review-link fix leaves:**
   - the header indicator still says "see Settings";
   - Home's "Mercury sync" row still links to `/settings`;
   - CSV imports still say "In review".

## Waves

**Wave 0: stop wrong numbers and false promises (about 2 days)**
- Merge the review-link fix.
- Starting-balance offer on the first import, the continuity warning on the first import too, and bank match in Year end and the CPA README (A1).
- Edit account, including the starting balance (D5).
- Daily-sync wording (A2).
- Split "doesn't match" from "no statement" (A3).
- Rule and payee grouping skips bank prefixes like "WIRE IN" (A4).
- One CPA download that shows readiness (A6).
- Discard a stuck file (D1).
- 404 page (B1).
- Copy the database automatically before any migration (H4).

*Then:* a missing starting balance can't slip silently into a locked month or the CPA package, nothing promises a sync that isn't running, a bad file can be thrown away, and an update can't lose the books.

**Wave 1: quick wins, then one-button Sync and "Needs you" (about 2–3 weeks)**
- Small fixes first: A5, A7–A13, B2, B4 (part), B6, B8–B10, D6, H3.
- Then:
  - the Sync (C1, with the list above);
  - unfinished imports (D2);
  - Home goes straight to held items (D4);
  - the categorize flow (C2–C5);
  - real task fixes (D3);
  - auto-mark matching months (C6);
  - import questions it already knows (C7);
  - certain invoice matches (C8).

*Then:* you open the app, it is already synced, Home lists the few things that need you, and each one opens where you finish it. A month is "categorize, fix what's listed, lock the month".

**Wave 2: words, help and navigation (about 1–2 weeks)**
- Plain words and glossary (E).
- Help page, page subtitles, empty states, first-run guidance and tax-time help (F).
- Regrouped nav, month close out of Settings, Settings reordered (G).
- The rest of C, D and B.

*Then:* a non-bookkeeper understands every screen and finds "lock the month" and "send to my CPA" without being told.

**Wave 3: run it without a terminal (scope set by decision 5)**
- Launcher, backups with restore, guided updates.

**Dated checklist (outside the waves)**
- **By Dec 28:**
  - a single `npm run dec28` script (backup + backfill);
  - run it;
  - remove the `.env.local` button and its advice.
- **Dec 31 / Jan 1:**
  - save the final Mercury comparison summary;
  - remove the comparison screen and "Pull again";
  - delete the mirror;
  - remove the "Mercury Books export" and "Nov 21 export" wording;
  - limit the migration-only task kinds to migrated businesses.
- **Until A2 ships:** press Sync now at least every few weeks, or start the app with `BOOKS_MERCURY_SCHEDULER=on npm start`.

---

## Themes in detail

Effort: **S** is half a day or less, **M** is 1–3 days, **L** is more than 3 days. Source IDs point into the area files.

### A. Wrong or risky: fix first

| # | What's wrong | Change | Effort | Sources |
|---|---|---|---|---|
| A1 | **A missing starting balance passes every check.** (1) The tie-out checks the file only against itself (`import/gate.ts:42-55`). (2) The books-vs-statement check is skipped on the first import, exactly when the gap is total (`gate.ts:79,91`, `TieOutPanel.tsx:41`). (3) Later it shows only as grey text with no button. (4) Close doesn't stop (`close/checklist.ts:179-186`). (5) Year end and the CPA README have no bank-match item. (6) It can't be fixed in the app: there is no Edit account UI (an API exists). After the first close, a starting balance dated before it is refused (`source-accounts.ts:303-307`). | One-click "Start [account] at [X]" on the first import; continuity check on the first import; make the "Your books show…" line a fix button; Edit account (D5); bank match in Year end and the CPA README; close behaviour per decision 1; Sync seeds Mercury starting balances | M | LIVE-1, ONB-8, TAX-6, MER-12 |
| A2 | **"Daily sync" is promised but off.** It needs `BOOKS_MERCURY_SCHEDULER=on` (`main.ts:112`). There is also no sync when the app opens, and the token can expire. | Fix the wording now; then on by default plus sync on open (decision 2) | S | LIVE-5, ONB-4, SET-11, MER-17 |
| A3 | **"Unreconciled months" mixes real differences with months that have no statement** (`reconcile.ts:43`), and it is the close checklist's only reconciliation signal | "Doesn't match your bank: N", with missing statements as a quiet separate link; auto-mark zero-difference months; rename the row "Bank statements match" | S–M | LIVE-9, MER-12, DAY-6, HELP-12 |
| A4 | **Payee groups and saved rules key on the bank's first two words** (`rules/suggest.ts:33-35`). One tick sends every future "WIRE IN" to one category, which is tax-relevant. Accents are dropped. | Skip bank prefixes; never save a prefix-only rule; keep accents | S | LIVE-14 |
| A5 | **Year end contradicts itself and Home.** "✓ 1099 complete" sits next to unchecked payees (`year-end.ts:145-158`). There are two unlabeled uncategorized totals. Home's "Business details: Done" uses a different rule. | "Needs a look" while payees are unchecked; label the totals; one rule | S | LIVE-18, ONB-12, ONB-14 |
| A6 | **The CPA package can be downloaded unready from Tax summary with no warning.** Receipts are included by default and may show full card or account numbers. | One download (on Year end) that shows readiness; ask about receipts once | S | LIVE-21, TAX-3, TAX-2 |
| A7 | **The correcting-entry dialog says "Your [year] books stay unchanged" when they don't** | "January stays as closed; the fix is dated Feb 1" | S | LIVE-6 |
| A8 | **Home's "to review" counts only the selected month** (the default is last month), while the other counts are all-time | Make every attention count all-time; label the period | S | LIVE-7, DAY-6, DAY-8 |
| A9 | **A re-uploaded file says "0 duplicates" and starts a 17-row review** | "Already imported on [date]: nothing new" plus "Open that import" | S | LIVE-4 |
| A10 | **The app suggests giving "Uncategorized" a tax line,** and links the uncategorized check to the General ledger | Exclude it from "Unmapped"; link to "Categorize N transactions" | S | LIVE-19, TAX-13 |
| A11 | **"Apply Mercury's change" doesn't say what the change is;** mismatch tasks hide the amounts | Show "Mercury X · books Y · Z off" and "Amount 45.00 → 54.00" | S | DAY-2 |
| A12 | **The amount column is cut off at 1280 px** | Put Amount after Description; hide Tags until one exists | S | LIVE-17, DAY-12 |
| A13 | **A month in progress shows "−100% vs prior"**, and the "compared with" range reads like a bug | "vs September"; compare the same days or hide the % | S | LIVE-8 |

### B. Leftovers to remove

| # | Leftover | Change | Effort | Sources |
|---|---|---|---|---|
| B1 | 404 page: "not built yet — arrives in a later step of Plan 2" | "We can't find that page" with "Back to Home" | S | LIVE-22, HELP-4 |
| B2 | Settings shows "folder set by BOOKS_DATA_DIR" | Real paths with "Show in Finder" | S | LIVE-23, SET-4 |
| B3 | "Import token from .env.local" and the Dec 28 advice (**expires Dec 28**) | Remove after the Dec 28 run | S | ONB-3, MER-1, SET-10 |
| B4 | "(Mercury mirror, read-only)" in the business picker | Hide it now; delete it after Dec 31 | S/M | ONB-2, SET-15, HELP-8 |
| B5 | The Mercury comparison nav item shows for every connected business; "Pull again" stays after Mercury Books ends (**Dec 31**) | Owner-only until Dec 31; save a summary; remove Jan 1 | S | DAY-15, MER-22 |
| B6 | Invoices shows for everyone, says "from the Mercury Books export", "Nov 21 export" | Show only when invoices exist or Mercury is connected; fix the wording | S | LIVE-24, MER-18 |
| B7 | Migration-only task kinds and the card-payment worksheet; worksheet refusals don't link to their fix | Limit to migrated businesses; link each refusal | M | DAY-16, MER-21 |
| B8 | Builder controls: "Re-check now", "Test a run", the AI usage/cost table, "Test connection" with no success message, an unsupported Gemini CLI row, balance-check rows on reports, "Prior-period corrections" in the nav | Remove them or run them automatically; move accountant-only items under "For your accountant" | S | DAY-19, LIVE-10, SET-6, MER-2, SET-7, TAX-12, TAX-14 |
| B9 | "Receipts in Mercury" shows without a Mercury connection | Show only when connected | S | LIVE-16 |
| B10 | "No closed periods" chip from minute one | Hide until the first lock | S | LIVE-27, ONB-20 |
| B11 | Unused profile fields (D-U-N-S, NAICS…) and fixed facts shown as settings | Put them under "More details (optional)" | S | TAX-16, SET-20, ONB-13 |
| B12 | The CLI `tasks` command duplicates the app; `parity` is a test tool | Remove `tasks`; mark `parity` developer-only | S | SET-17 |

### C. Automate or merge

| # | Today | Change | Effort | Sources |
|---|---|---|---|---|
| C1 | About 10 sync controls in three places; saving a token doesn't even list accounts | One-button Sync plus the list above; after the token is saved, "Connected. 3 accounts, 214 transactions waiting for your OK" | L | MER-2–5, 9–11, 17, ONB-6, SET-10, SET-12, DAY-19 |
| C2 | Picking a category doesn't count as reviewed (`ledger/edit.ts:247`); two status systems per row | The pick counts as reviewed; one state per row | S–M | LIVE-11, DAY-9, HELP-16 |
| C3 | Five ways to categorize, two save models; picks lost on reload; no Undo | Every pick saves at once with an Undo toast | M | LIVE-12, DAY-10, LIVE-33 |
| C4 | Last month's choices aren't remembered; the rule offer vanishes | "Same as last time" prefill; offer a rule after the second time; a lasting "Make a rule" | M | LIVE-13, DAY-14 |
| C5 | Every uncategorized row is also a cleanup task, so it counts 3 times on Home and in close | Stop the per-row tasks; one "N need a category" line | S | DAY-5, LIVE-10 |
| C6 | "Mark reconciled" is a click even at zero difference | Mark it automatically, keep "Unmark" | S | MER-11 |
| C7 | Import asks what it knows (which account when there is one; bank or card; Exclude vs Skip) | Preselect; infer; one "Don't import" | S | LIVE-34, ONB-16 |
| C8 | Certain invoice matches still need a click | Match automatically; send the rest to "Needs you" | M | MER-19 |
| C9 | AI setup: 6 providers, 4 selects, a "Check again" gate | One choice: Claude subscription / ChatGPT plan / paste a key | S–M | LIVE-30, SET-7, SET-9 |
| C10 | Receipts need manual matching even at ≥90%; dates are typed as YYYY-MM-DD | Attach automatically at ≥90%; date picker | M | DAY-17 |
| C11 | Tax mapping asks "this year or every year" on every edit and lists $0 accounts | Default to every year; list only what needs a decision | S | TAX-8 |
| C12 | 1099 needs a "Find contractors" press | Ask "Did you pay any of these as contractors?" on the screen | S | TAX-10 |
| C13 | Tax classification is asked twice; step 2 is a 12-field legal profile | Ask once in plain words; move the rest to tax time | S | ONB-12, ONB-13 |
| C14 | CSV and XLSX on every report; no PDF | One "Download" (XLSX) plus "Print / Save as PDF" | S | TAX-15 |
| C15 | "Dismiss" and "Mark resolved" plus two history tabs | One verb; one "Done" tab | S | DAY-4 |
| C16 | Two account filters; the typed-balance form shows even when Mercury supplies it | Drop the duplicate; show the form only when needed | S | DAY-20, MER-16 |

### D. Dead ends and missing next steps

| # | Dead end | Change | Effort | Sources |
|---|---|---|---|---|
| D1 | A non-statement CSV opens column mapping with no Back or Discard; it stays "In review" forever | "This doesn't look like a bank statement" with Discard | S | LIVE-3 |
| D2 | Unfinished imports vanish; Undo lives only under Accounts | "Continue where you left off" on Import and in "Needs you"; one "Past imports" list with Undo | M | LIVE-2, ONB-18, LIVE-31 |
| D3 | Balance tasks offer only "Open" (a read-only report) | A real next step per kind (Reconciliation month, transfer matching, "Add the loan") | M | DAY-1, MER-15 |
| D4 | Mercury holds point to Settings | The review-link fix plus the header and Home rows | S | MER-6, SET-12 |
| D5 | Accounts can't be edited or archived (the API exists, the UI doesn't) | Edit (name, last 4, starting balance) and Archive | S | ONB-8 |
| D6 | Year end's "Books closed" links to the top of Settings; the close date defaults to last month | "Close the books through Dec 31" button on the row | S | TAX-4, LIVE-20 |
| D7 | Loan accounts can be added but never fed | Say so, or hide Loan | S | ONB-7 |
| D8 | "Change later in Settings": the books start date has no Change | Add Change while empty, or drop the promise | S | ONB-11 |
| D9 | Tags must be created in Settings first | "Create a tag" in the picker | S | DAY-12, SET-19 |
| D10 | Empty states with no way forward (Transactions, Rules, Receipts, To fix, Journal, Invoices, Chart) | One sentence and one button each; tell "no data" apart from "filters hide everything" | S | HELP-11, LIVE-7, DAY-13 |
| D11 | Errors without a fix link (revoked token, closed period, skipped invoices) | Put the fix button inside the error | S–M | MER-23, MER-20 |
| D12 | The demo has no "Set up my own business" | Add it to the banner | S | ONB-19 |
| D13 | After an upload during setup, the way back is a small link | Make it the main button | S | ONB-22 |
| D14 | AI-off hints go to a long Settings page and say "Run `claude` in Terminal" | Side panel; copy button for the command | S | SET-8 |
| D15 | The "Taxes filed through" Change is hidden; typed ISO-date confirms | Move it to Year end ("I filed my 2025 return"); checkbox confirm | S | ONB-20, TAX-5 |

### E. Words: plain-language pass

E1–E13 cover these areas (`help.md`, `daily.md`, `tax.md`, `mercury.md`):
- the one "Category" word (today it's Category, Ledger account, Account and Ledger, with codes in pickers);
- import review words;
- task titles;
- sync statuses;
- Home metrics ("Cash coverage", "Not burning", "Monthly build");
- close words;
- the debit/credit correction form, which should become "Fix category in a later month";
- tax words (the 1099 explainer uses the app's own threshold: $2,000 for 2026, not $600);
- reconciliation statuses;
- error messages that leak cents, ISO dates and ids;
- Rules as sentences;
- Company vs Business;
- setup wording.

**Glossary (proposed plain words, for every string and the Help page)**

| Today | Plain wording | One-line meaning |
|---|---|---|
| Ledger / ledger account / account (in pickers) | **Category** | The bucket a transaction is sorted into; your CPA sees these on your reports |
| Chart of accounts | **Categories** | Your full list of categories |
| Accounts (bank/card) | **Bank & card accounts** | The real accounts your money moves through |
| Sort codes (19300…) | hidden (accountant screens only) | |
| Journal entry | **Accounting view** / **Manual entry** | How a transaction is recorded behind the scenes |
| Debit / credit | accountant view only | |
| Opening balance | **Starting balance** | What the account held the day your books start; from your first statement |
| Tie-out | **Matches your statement** | Beginning + transactions = ending |
| Reconcile / unreconciled | **Check against the bank** / **Doesn't match the bank** | |
| Post / posted | **Add** / **Added** | |
| Staged / in review / held batch | **Waiting for your OK** | |
| Held (closed period) | **Too old to add (books locked through [date])** | |
| Card sign | gone | |
| Mirror | **Mercury Books copy (view only)**, until Dec 31 | |
| Clearing balance | **Transfers that don't match up** | |
| Cleanup tasks | **To fix** | |
| Close / closed period | **Lock** / **Locked month** | Stops accidental changes to a finished month |
| Reopen period | **Unlock** | |
| Correcting / prior-period entry | **Fix in a later month** | |
| Taxes filed through | **Return filed for [year]** | |
| Unmapped / tax line | **Needs a tax category** / **Tax category** | |
| Cash coverage / Not burning / Monthly build | **Months of cash left** / **Cash is growing** / **Cash added per month** | |
| Equity | **Owner money (put in or taken out)** | |
| Liability | **Money you owe** | |
| TIN / W-9 | **Tax ID** / **W-9 (the form with a contractor's tax ID)** | |
| CPA package | **Package for your tax professional** | One zip to email your CPA |

### F. Help and guidance

| # | Where | Change | Effort |
|---|---|---|---|
| F1 | No Help page, glossary or "what's this?" anywhere | A "Help" nav item: glossary, "What do I do each month?", "At tax time"; "?" popovers beside the terms | M |
| F2 | First run: 4 equal data options; Import never mentions Mercury; setup ends at the optional "Rules"; no Mercury or AI step | "Where does your money move?" with Mercury first; connecting adds the accounts; a real Done summary; Getting started ends at "Send your CPA package" | M |
| F3 | Home has no "what next", no "All caught up", no month-close prompt, no CPA readiness | The "Needs you" list, "All caught up", "[Month] is ready to lock", "Ready for your CPA? N steps left" | M |
| F4 | Pages have no one-line purpose | A subtitle on each page ("Check each month against your bank statement so your CPA can trust the numbers") | S |
| F5 | Empty states (D10) | Why it's empty, plus one button | S |
| F6 | Errors (E10, D11) | What happened, plus the fix button | M |
| F7 | Tax time: the CPA dialog doesn't say what's inside; "How much should I set aside?" shows four "No amount entered" rows | A 5-line "What's inside" plus "Email this file to your tax professional"; a simplified tax-money card | S–M |
| F8 | Field help (books start date, starting balance, CSV vs PDF, which business details are needed) | One help line under each field | S |

### G. Navigation, organized around the owner's questions

| Owner question | Nav | Comes from |
|---|---|---|
| Where do I stand? What needs me? | **Home** (cards plus "Needs you") | Home |
| What came in and went out? | **Transactions** (add transactions or receipts, past imports, receipts tab) | Transactions, Import, Receipts, Import history |
| Is the month done? | **Month end**: check against the bank · to fix · lock the month | Reconciliation, Cleanup tasks, Settings → Month close |
| How is the business doing? | **Reports**: P&L · Balance sheet · Cash flow | Reports |
| What do I owe, what do I send? | **Taxes & CPA**: send to my CPA (first) · tax money · 1099 · tax summary | Taxes, Settings → Tax money |
| Getting paid | **Invoices** (only when relevant) | Invoices |
| Set up once | **Setup**: bank & card accounts · categories · rules · settings | Accounts, Chart, Rules, Settings |
| For the accountant (collapsed) | Journal entries · General ledger · Trial balance · Prior-period corrections · Tax mapping | Journal, Reports, Taxes |
| How do I…? | **Help** | new |

Also:
- **G2:** Settings ordered as your business · connections · taxes · tags · your data, with a contents list.
- **G3:** month close moves to Home and Month end.
- **G4:** the business switcher loses its clutter.
- **G5:** Reconciliation opens on the problems.
- **G6:** the nav collapses at narrow widths.
- **G7:** keyboard shortcuts move to Tips.

### H. Running without a terminal

| # | Today | Change | Effort |
|---|---|---|---|
| H1 | Node, `npm install` and `npm start` (rebuilds every time); closing the terminal stops the app | For you: a double-click launcher. For the product: a packaged Mac app (decision 5) | S / L |
| H2 | The scheduler needs an environment variable | On by default (decision 2) | S |
| H3 | When the server is down or the books are locked: "Loading…" forever or the browser's own error page; the lock message goes to the terminal only | An in-app "Can't reach Maslow Books" state with Try again; stale-lock handling | S–M |
| H4 | No backup or restore; migrations run with no copy first | Wave 0: automatic copy before migrations. Later: Settings → Your data, with Back up now, automatic weekly copies and Restore | S / M |
| H5 | Updates (git pull, npm install, build) have no guided path | An `update` action that backs up first | M |
| H6 | The Dec 28 migration is a typed sequence of terminal commands | One `npm run dec28` script | S |
| H7 | Mercury Books history import is CLI-only | Don't build it unless other migrators are confirmed | L |

---

## Things that work well (keep these)

- **The close dialog and the Year end checklist.** Each item has a count, a Done or To do status and a link to where it's fixed, and nothing blocks the download outright.
- **The Mercury token dialog.** It has exact steps, says "read only, never moves money", and keeps the token in the Keychain and masked.
- **The import accuracy guards.** The tie-out idea, same-file detection, and the "Discard unsaved changes?" prompt. Keep the logic and soften the words.
- **The demo business.** It is built through the real import pipeline, with a clear banner and Reset.
- **The CPA package.** One zip with a README, the checklist state and masked tax IDs.
- **An honest tax stance.** "Maslow Books doesn't calculate tax and never moves money"; every figure comes from the CPA.
- **Links straight to the work.** Home items open pre-filtered lists, filters live in the URL, bulk "Mark reviewed" works, and XLSX export works.
- **Previews before money moves**, plus owner-word error tables and text-not-colour statuses.

## Verification summary

- **The 14 "blocks a task" findings: 10 confirmed, 4 partly confirmed, 0 refuted.**
  - MER-6: the place to act is the held batch's review page, not Reconciliation.
  - MER-9: duplication is confirmed, but the "overstated wait" part is refuted.
  - MER-21: each refusal names its fix.
  - SET-1: a fresh visit gets the browser's own error page.
- **23 other key findings: 22 confirmed, 1 partly confirmed.** TAX-10's suggested "$600" wording is wrong for 2026; the app uses $2,000.
- **Two new findings from verification:**
  - Mercury-created accounts have no starting balance, so their synced rows can wait forever. Your books are not affected.
  - The first lock freezes a missing starting balance in place.
