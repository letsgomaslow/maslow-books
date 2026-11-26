# Maslow Books: Wave 0, trust fixes (design)

Date: 2026-11-26 · Status: scope and decisions owner-approved 2026-11-26 (D1, D2, D4 below are final).
Source: the ease-of-use review of 2026-11-26 (`docs/ux-review/2026-11-26-ease-of-use-review.md`, themes A1–A3, A6, B1,
B4, D1, D5, H4). The review folder is not committed with this design, so everything the builder needs from it is
restated here. Code facts were re-checked at `main` ce4d89f. Plan: `docs/superpowers/plans/2026-11-26-wave-0-trust-fixes.md`.

## 1. Intent

Stop wrong numbers and false promises before anything else changes.

Today a bank account set up without its starting balance passes every check:
- the import says "✓ Ties out", because the tie-out checks the file only against itself (`import/gate.ts:42-55`);
- the books-vs-statement check is skipped on the first import, exactly when the gap is total (`gate.ts:79,91`;
  `TieOutPanel.tsx:41` hides it); later it is a grey line with no button;
- the month closes, because "Accounts reconciled" never blocks (`close/checklist.ts:179-186`);
- Year end and the CPA package README say nothing about the bank;
- there is no Edit account screen to fix it (the `PUT /source-accounts/:id` API exists, `useUpdateSourceAccount` is
  unused), and after the first close a starting balance dated before it is refused (`source-accounts.ts:303-307`).

The CPA then gets a balance sheet with cash short by the missing amount, under a "Ties out" label.

Also:
- the app promises a daily Mercury sync that is off unless started with `BOOKS_MERCURY_SCHEDULER=on`
  (`server/main.ts:112-113`, `mercury-scheduler.ts:49-50`); a token unused for 45 days can expire;
- "unreconciled months" mixes real differences with months that have no statement (`reconcile/reconcile.ts:43`), so
  the one month that's really off is lost;
- the CPA package can be downloaded from Tax summary with no readiness shown, receipts included by default;
- a wrong CSV opens column mapping with no way out and stays "In review" forever;
- the 404 page says "not built yet, arrives in a later step of Plan 2";
- the Mercury mirror is offered in the business picker;
- an update runs migrations with no copy of the books taken first.

## 2. Goals, non-goals, anti-goals

**Goals (Wave 0):**
1. **A1, starting balance.** A missing or wrong starting balance is caught on the first import, offered as a one-click
   fix wherever it shows, blocks the close (D1), and marks Year end and the CPA package "not ready".
2. **D5, Edit account.** Rename, institution, last 4, starting balance (while its date is open), archive.
3. **A2/D2, sync that's true.** Sync runs by default once a Mercury token is saved: when the app starts (if the last
   good run is old) and daily while it runs. Every "daily" promise says "while Maslow Books is open".
4. **A3, real mismatches only.** "Doesn't match your bank: N" counts statement months whose difference isn't zero.
   Months with no statement are a separate, quiet line.
5. **A6, one CPA download.** On Year end only, with readiness beside it; Tax summary links there; "Include receipts" is
   asked, never assumed.
6. **D1 (stuck file).** Discard on the column-mapping step and for waiting file imports in Import history.
7. **B1.** A real 404 page. **B4 (part).** The mirror is out of the business picker.
8. **H4 (part).** A copy of the database before any pending migration runs.
9. **A4 (controller-added, from the review's Wave 0 list).** Import groups and "Save as a rule" skip leading bank
   prefixes (`WIRE IN`, `ACH DEBIT`, `CHECKCARD 1104`…) and fold accents, so one tick never sends every wire to one
   category. The 1099 payee key is unchanged.

**Non-goals (later waves or dated work):**
- everything decided for Wave 1: category counts as reviewed, one-button Sync, the "Needs you" list, navigation;
- seeding starting balances for Mercury-created accounts from Mercury's statements (one-button Sync design);
- auto-marking zero-difference months reconciled (C6);
- the glossary pass beyond the strings this wave touches; the "Tie-out" heading keeps its name until Wave 2;
- restore from a backup in the app, a launcher, deleting the mirror (after Dec 31).

**Anti-goals (must not happen):**
- the books change without the owner pressing a button: the starting balance is offered, never set silently;
- a month with no statement blocks a close, or counts as a problem;
- an import is refused for a books-vs-statement gap (the close is where D1 blocks);
- the starting-balance fix is offered for a one-off mismatch, such as a missing transaction (it would break every
  month that matches today);
- a test, e2e run or builder touches `.data/`, the real Keychain, real Mercury, or real AI;
- a backup overwrites or prunes an earlier backup.

## 3. Owner decisions (2026-11-26, final, verbatim)

- **D1** Closing a month is blocked when a month that HAS a statement doesn't match the bank (never for a missing
  statement); the CPA package shows "not ready" in that case; when the gap is constant, offer the one-click "set
  starting balance" fix right there. (Partly reverses the 2026-11-24 ruling that unreconciled months never block.)
- **D2** Sync runs on its own by default once a Mercury token is saved — daily and when the app opens — no env var (an
  env var may still turn it OFF for tests/dev); the app says it syncs while Maslow Books is open.
- **D4** Hide the Mercury mirror from the business picker now (keep the company; reachable another way only if
  something needs it — check).
- Wave-1 decisions (category counts as reviewed, one-button Sync, Needs-you list, nav) are OUT of scope.

D2 authorizes the owner's first restart after this merge to sync the real books on its own. Nobody re-gates that with a
dry run. Every check of the real books at merge (the 181 statement months matched to the cent on 2026-11-26) is
evidence that D1's block does not trap the owner today.

## 4. Approaches considered

### A1: catching a missing starting balance

1. **Offer the fix, computed in books-core, applied through the existing `PUT /source-accounts/:id`
   (`openingBalance`).** The engine decides when a gap is a starting-balance gap, which date and amount fix it, and
   whether that date is locked. The UI only shows the offer and sends the PUT. **Picked:** date math, the close date and
   the "constant gap" rule stay server-side where they can be tested; no new write path; the owner's click is the
   consent.
2. Refuse to post the first import until a starting balance is set. Rejected: a new account that really starts at
   zero, or an owner who wants to post first, is stopped at the wrong step; D1 puts the block at the close.
3. Set the starting balance silently from the first statement. Rejected: it changes the books without a click, and it
   would hide a gap that is really a missing transaction.

**The rule (one engine function, every surface uses it):**
- A **gap** is books minus statement, in statement terms (a bank balance, or a card's amount owed).
- **The offer's date** is the account's existing starting-balance date. With none, it is the day before the earlier of
  the account's first ledger line and the statement's first day. For a first import that is the day before the
  statement period. `continuity` counts entries strictly before the period start, so that date connects.
- **The offer's amount** is the current starting balance (0 if none) minus the gap.
- **It is offered only when:**
  - the gap isn't zero;
  - the account is a bank or card account with its own ledger;
  - no shared opening entry touches its ledger. The Mercury export can carry one opening entry across many accounts;
    replacing "the account's own" opening would then double-count;
  - every stored statement period of the account ending on or after the offer's date shows that same gap.
- **On import,** the statement's beginning balance is the evidence: books before the period vs the statement's start.
- **On reconciliation, close and Year end,** it needs either:
  - at least two statement periods, all with the same non-zero difference; or
  - exactly one, when it is a posted statement file whose beginning balance already shows that gap at its start.

  One month off on its own is never offered.
- **Locked:** when the offer's date is on or before the close date, the offer says so and how to unlock, instead of a
  button that would be refused with `CLOSED_PERIOD`.

### D2: sync on by default

1. **Server-side.** The scheduler starts unless `BOOKS_MERCURY_SCHEDULER=off` (or under Vitest). At start-up it runs each
   connected working business whose last good sync is 20 hours old or more ("when the app opens"). An hourly check
   runs the same rule while the app stays open. **Picked:** the app is the server (`npm start`), the hourly timer
   already catches up after the Mac sleeps, and there is one trigger, so no race with "Sync now".
2. Browser-triggered: the UI asks for a sync when it loads. Rejected: a second trigger racing the first; the server
   already knows when it started.
3. An OS job (launchd). Rejected: needs installing; Wave 3 (running without a terminal).

**20 hours, not 24:** an owner who opens the app each morning at about the same time gets a sync at start, not an hour
later.

## 5. Behaviour and exact copy

Money as the app formats it (`1,000.00`). `{date}` is "Feb 28, 2026"; `{day}` is "Feb 28". Card amounts add " owed".

### A1: the import review (Tie-out panel)
- The status line: `✓ Matches your statement` replaces `✓ Ties out`. The other status lines are unchanged; the
  heading stays "Tie-out".
- **Continuity line,** shown on every import including the first:
  - books meet the statement: `Starts where your books leave off` (replaces "Connects to your last statement");
  - a gap: `Your books show {books} on {day}; this statement starts at {beginning}`. Shown as a warning, not grey text.
  - nothing to compare (no period start or no beginning balance): no line.
- **The fix,** under a gap, when the review is editable and the engine offers one:
  - no starting balance yet: button `Start {account} at {amount} on {date}`;
  - one exists: button `Change {account}'s starting balance to {amount}`;
  - under the button: `You can change it later under Accounts → Edit.`;
  - on success: toast `{account} now starts at {amount} on {date}.` The review refreshes, and the line becomes
    `Starts where your books leave off`.
- **Locked:** `{account}'s starting balance would be dated {date}, inside months locked through {closeDate}. Unlock the
  books from {date} to change it.`
- A gap never blocks posting.

### A1/A3: the fix on Reconciliation and in the close dialog
- **Explanation line:** `Every statement for {account} is off by the same {amount}. That usually means its starting
  balance is missing or wrong.`
- Then the same button (or the locked text) as on the import.

### A3: counts
- **Home, "Needs attention":**
  - the "Reconciliation · N unreconciled months" row becomes `Doesn't match your bank` with the count, linking to
    `/reconciliation`;
  - when months have no statement, a quiet muted line below the list: `No statement yet for {n} month(s)`, with the link
    `Add statements` → `/reconciliation`;
  - the mirror still shows neither.
- **Reconciliation:**
  - `ready` reads `Matches your statement`; `different` reads `Doesn't match your bank`; the other statuses keep their
    words;
  - the no-statements note opens with: `A month with no statement isn't counted as a problem; it just can't be checked
    yet.` (replaces "…counts as unreconciled…").
- **What counts:**
  - "Doesn't match" = a period with a statement and a non-zero difference (`different`, and `stale` with a non-zero
    difference);
  - "no statement" = `noStatement`;
  - `ready` and `reconciled` are neither;
  - archived accounts are left out, as today.

### D1: the close checklist
- **`Bank statements match`** (blocks) replaces "Accounts reconciled":
  - count text: `{n} month(s) don't match your bank`, or `0`;
  - link: `Check against the bank` → `/reconciliation`;
  - under it, one fix (or locked text) per account the engine offers one for.
- **`Months with no statement`** (never blocks):
  - count text: `{n} month(s)`;
  - the existing ` · Doesn't block closing`;
  - link: `Add statements` → `/reconciliation`.
- The window is the periods ending after the current close date and on or before the chosen date.

### A1/A6: Year end and the CPA package
- **New Year-end item,** after "Transfers clear to zero": `Bank accounts match statements through Dec 31`.
  - It fails when a statement period ending in the year has a non-zero difference.
  - Detail when it passes: `Every {y} statement matches your bank`, plus ` · No statement yet for {n} month(s)` when
    there are any (through the end of last month).
  - Detail when it fails: `Doesn't match your bank: {Account} ({Mon YYYY}, {Mon YYYY}); {Account} ({Mon YYYY})`.
  - Link: `/reconciliation?account={first failing account id}&year={y}`.
- **README:** the CPA package prints it through the existing checklist lines. A failing item makes the package
  `Year-end checklist: not ready`.
- **One download:**
  - Tax summary drops its package button for the link `Get the CPA package` → `/taxes/year-end?year={y}`;
  - Year end's button keeps "Download CPA package" / "Download anyway (not ready)".
- **The dialog:**
  - it shows `Ready for your CPA` or `Not ready: {n} check(s) still to do. The README inside says so too.`;
  - it asks `Include receipts?` with two radios, `Leave receipts out` and `Include receipts`, neither chosen. Download
    can't be pressed until one is chosen;
  - the note becomes: `Tax ID numbers in the files Maslow Books writes show only the last 4 digits. Receipts are copied
    exactly as you uploaded them: check them for full card, account or tax ID numbers before you send this file.`

### D5: Edit account (Accounts screen)
- **The row:** each account row gains `Edit` (hidden on the mirror), which opens a side panel titled `Edit account`.
- **The fields:** Name, Institution, Last 4, Starting balance (amount and date), and `Archive account` (or
  `Unarchive account` for an archived one). The kind is shown, not editable.
- **Saving:** sends only the fields that changed. The toast says `Saved {name}.`
- **Clearing a starting balance:** clearing both fields removes it.
- **Starting balance in locked months** (its date on or before the close date): it shows read-only, with
  `The books are closed through {closeDate}, so this starting balance can't change here.`
- **Shared starting balance** (a shared opening entry): it shows read-only, with
  `Set together with other accounts' starting balances, so it can't change here.`

### A2/D2: sync copy
- **Settings → Mercury → "Daily sync":** a first line, `Syncs every day while Maslow Books is open.`
- **Token steps:** `Mercury deletes a token that goes unused for 45 days. Maslow Books syncs every day while it's open,
  which keeps the token in use.`
- **Setup "Connect Mercury":** `If you bank with Mercury, connect it to bring transactions in every day while Maslow
  Books is open.`
- **Server console:** `Mercury daily sync: on` (as today), or `Mercury daily sync: off (BOOKS_MERCURY_SCHEDULER=off)`.
- **README:** the "off by default" paragraph is replaced. Sync is on once a token is saved, at start when it's due and
  daily while running; `BOOKS_MERCURY_SCHEDULER=off` turns it off for development.

### D1 (stuck file)
- **Column-mapping step (first reading, not "Change columns"):**
  - the help line: `If this file isn't a bank or card statement, discard it and download the CSV from your bank's
    statements page.`;
  - the button `Discard this file`, which goes to `/import` with the toast `Discarded {file}.`
- **Import history:**
  - a waiting statement-file import (CSV or PDF) shows `Waiting for your OK` (replaces "In review"; Mercury batches
    already say it), with `Continue` and `Discard`;
  - Discard asks `Discard {file}?` / `Nothing from this file is in your books. You can upload it again later.` /
    Cancel · Discard.
- **The review screen:** a waiting file import shows `Waiting for your OK` too.

### B1, B4, H4
- **404:** h1 `We can't find that page`, the line `The link may be old, or the page may have moved.`, and the link
  `Back to Home` → `/`. The Plan 2 placeholder is deleted.
- **Business picker:** it lists real businesses and demos, never the mirror.
  - A stored choice of the mirror falls back to the first working business. The mirror is picked only when no working
    business exists.
  - **Checked:** nothing in the app needs to open the mirror. The Mercury comparison reads it server-side, and the Dec
    28 refresh is the CLI. Its read-only rules stay as they are (unit tests and the API refuse its writes).
- **Copy before migrations:**
  - when an existing data folder has at least one migration applied and at least one pending, the folder is copied
    before migrating to `<parent>/backups/<folder>-before-<first pending tag>-<YYYY-MM-DD-HHMMSS>`. If that name exists,
    `-2`, `-3`… is added;
  - the console line: `books: saved a copy of your books at {path} before updating them`;
  - the lock is held throughout; the lock file isn't copied; if the copy fails, nothing is migrated and the error is
    shown;
  - an up-to-date folder, a new folder and the in-memory database get no copy. Old copies are never deleted.
  - **Restore,** stop the app and put the copy in the folder's place. This goes in the README.

### A4: import groups and saved rules
- Import review groups use a separate group key that skips leading bank-prefix words and folds accents
  (`WIRE IN ACME CORP` → `ACME CORP`, `Café Rouge` → `CAFE ROUGE`). The 1099 payee key (`payeeKey`, which keys saved
  payee aliases, contractor totals and card-payment grouping) does not change.
- A saved rule's terms match a description under either the old normalization or the accent-folded one, so rules the
  owner already saved keep firing.
- Saving a rule from a group whose key is only bank-prefix words is skipped: the rows are still categorized, the result
  and its audit row carry `ruleSkipped: "tooGeneral"`, and the UI says
  `Not saved as a rule: "{key}" would match too many different payments.`

## 6. Constraints

- **Project rules:**
  - no `any`; functions about 50 lines or fewer; no `new Date("YYYY-MM-DD")`;
  - books-ui never imports books-core at runtime;
  - every write is audited, and the mirror refused;
  - every new served shape is pinned in `apps/books-local/contract/api-contract.ts`;
  - any new core error code is mapped in `server/errors.ts` and pinned.
- **No migration is expected.** If one turns out to be needed it is `0032` (the highest today is `0031`).
- **Real data in mind:**
  - 18 Mercury-native accounts, whose openings came from the Mercury export (possibly a shared entry);
  - books closed through 2025-12-31;
  - Mercury statements (card cycles end mid-month);
  - a mirror company;
  - the data folder `.data/books.db`.

## 7. Left to the builder

- Layout and styling inside the existing tokens: where the fix button sits beside its line, and the Edit panel's field
  order beyond the list above.
- Internal helper names not fixed by the plan's Interfaces.
- Test fixture shapes, as long as the named tests and their assertions hold.
