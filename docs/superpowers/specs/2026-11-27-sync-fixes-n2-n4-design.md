# Maslow Books: sync fixes N2–N4 (design)

Date: 2026-11-27 · Status: draft for the owner's OK.
Source: Wave 1 backlog (`docs/superpowers/plans/2026-11-26-wave-1-outcome.md`, "Backlog" and "Rulings", N2–N4).
Code facts checked at main `e6a35ff`. Branch: `fix/sync-n2-n4`. Plan: `docs/superpowers/plans/2026-11-27-sync-fixes-n2-n4.md`.

## 1. Intent

Three ways one Mercury account can go wrong quietly. Each should either keep the other accounts working or tell the
owner honestly, and never claim more than Mercury said.

| Bug | Today | After |
|---|---|---|
| **N2** | Mercury refuses an account's first sign check (404/400). The account stays "amounts not checked yet": no evidence, no Needs-you item. It never syncs, and nothing says so. The run records it in `counts.unanswered`, but nothing reads that list. | Needs you shows the account with an honest message, plus **Try again** and **Don't sync**. Every sync re-checks it (already true: `checkSigns` re-runs for any mapped account without a sign). |
| **N3** | The statement-history load (sync step 2) isolates only a 404 (`statement-history.ts` `readAccount`). A 400 from one account throws, so no account gets statements that run (`statementsError`). | A per-account refusal (404 or 400, the existing `refusesAccount`) skips only that account; the others load. The account is named in the run and in Needs you. |
| **N4** | `fetchListed` keeps only `active` accounts, and `refreshMercuryAccounts` marks every stored account the listing lacks `closed`. A frozen card, or a brief empty listing, then shows "X is closed in Mercury" with "Archive it". | Mercury's own status decides. Only a status Mercury reports as ended offers Archive. A frozen or otherwise non-active account, or one missing from a listing, is a quiet state, shown on its Settings row. |

## 2. Non-goals

- No schema change and no migration, so the owner's next start takes no backup.
- No owner-set sign (Goal 8 stays in the backlog).
- No wide copy changes. Wave 2 owns words. New text only where a new Needs-you item needs it, plus one status
  sentence on the Settings row.
- The daily transaction fetch (`sync-fetch.ts`) still lets one account's 404 fail the run. It is out of scope and
  goes to the backlog.

## 3. Design

### 3.1 One "Mercury wouldn't answer" list (N2 and N3)

The run already keeps `counts.unanswered: { mercuryAccountId, step, code }[]` for step 1. This design widens it:

- `step` becomes `"mapping" | "sign" | "statements"`.
- Step 2 (statements) adds its refused accounts to the same list. The two lists are merged; the step-2 list never
  replaces the step-1 list.
- `sync-status.ts` gets `lastUnansweredOf(run)`, a shape-guarded reader like `lastCategorizeOf`, because old runs
  store a bare array.
- Needs you reads the list from the **last good run**. A run in progress has no counts yet, and a failed run writes
  none, so reading the latest run would make the items flicker.
- Each entry is checked against the account as it stands now. It shows only if the account is still mapped, not
  "Don't sync", its books account isn't archived, and Mercury hasn't ended it. A `sign` entry also needs the sign
  still unchecked (no evidence). A `mapping` entry shows nothing new, because that account is already offered under
  "New Mercury account".

New Needs-you items (`kind: "syncProblem"`, one per account, in the sync-problems section):

| code | fix | message |
|---|---|---|
| `SIGN_UNANSWERED` | `retryOrSkip` (new): **Try again** runs a sync; **Don't sync** links to the account's Settings row | "Mercury wouldn't send {name}'s transactions, so we couldn't check how it signs amounts. Nothing was posted for {name}. Each sync asks again." |
| `STATEMENTS_UNANSWERED` | `tryAgain` | "Mercury wouldn't send {name}'s statements, so its months can't be checked against the bank yet. Its transactions still sync, and each sync asks again." |

N3 core change: `readAccount` catches `refusesAccount(e)`. A 404 is still reported as `notListed`, and a 400 gets a
new skip reason `refused` (mirrored in the UI's types). `StatementHistoryResult` gains a
`refused: { mercuryAccountId, code }[]` list. A refused account gets no history mark, so the next sync tries its full
history again. Token, rate-limit, server and network failures still fail the step as before.

UI change: `SyncProblem` renders `retryOrSkip` as the Try again button plus a "Don't sync" link to
`/settings#mercury-account-{id}`. A Try again button that names an account gets an account-specific accessible name,
as the links already do.

### 3.2 Mercury's status decides "closed" (N4), the proposed ruling

**Ruling N4 (proposed):** an account is ended only when Mercury lists it with an ended status (`closed`,
`archived` or `deleted`), and only then does Needs you offer "Archive it".

- **Listed, any status.** `fetchListed` keeps every in-scope account and stores Mercury's own status. In scope means
  a Mercury depository account that isn't Treasury, and any credit account. An account first seen already ended is
  not added.
- **Listed but not active** (frozen, pending, and so on). Nothing changes for syncing. The Settings row says "Mercury
  lists this account as {status}." There is no Needs-you item.
- **Missing from a listing.** The account's status becomes `notListed`, a value this app owns. Its Settings row says
  "Mercury didn't list this account on its last check." There is no Archive item, and an unmapped account is not
  offered to map. When Mercury lists it again, the upsert restores its real status.
- **An empty listing while accounts are stored** changes nothing. A blip doesn't touch any account.
- **One definition of ended:** `isEndedStatus` in `accounts.ts`, used by `awaitsMapping`, the Needs-you new-account
  filter and the Archive item. This replaces both `CLOSED_STATUS` and `ENDED_STATUSES`.
- **No escalation** from "missing for a while" to closed. That would need state (a column, which means a migration,
  or audit rows used as state). Cost if wrong: an account Mercury silently stops listing never gets an Archive
  prompt. The owner can still archive it from Accounts.
- **Rows already marked `closed`.** Since Wave 1, a `closed` status on a stored row could only have come from M3's
  rule. Such a row self-heals on the next refresh where Mercury lists it, with whatever status Mercury gives. One that
  stays unlisted stays `closed`.
- **Tests that change on purpose.** This changes the M3 test "an account Mercury no longer lists is marked closed".

Alternative considered: escalate to closed after the account is missing across runs, at least a day apart. It's more
complete, but it needs persisted state and a migration. Rejected for this batch.

## 4. Tests (each written red first, using the fake Mercury world)

- **N2:**
  - sync: a mapped account whose sign check is refused gets no evidence, and the run's `unanswered` names it;
  - Needs you: shows `SIGN_UNANSWERED` with `retryOrSkip`;
  - the next sync, with Mercury answering, sets the sign and the item is gone;
  - UI: Try again and Don't sync both render.
- **N3:**
  - history load: one account answers 400, another still stores statements, and the first is `refused`;
  - sync: the step-2 refusal is merged into `unanswered` next to a step-1 entry, and no `statementsError` is
    recorded;
  - Needs you: shows `STATEMENTS_UNANSWERED`.
- **N4:**
  - refresh:
    - a frozen card is stored as `frozen`, not `closed`;
    - a missing account becomes `notListed`;
    - an empty listing changes nothing;
    - Mercury's `closed` or `deleted` status on a stored account is stored as-is;
  - Needs you: Archive only for an ended status, nothing for frozen or `notListed`, and `notListed` is not offered
    as new.

All suites must pass: core, books-ui, books-local, typecheck, lint and e2e.
