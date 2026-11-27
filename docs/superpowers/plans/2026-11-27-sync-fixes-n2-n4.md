# Sync fixes N2–N4: plan

**Spec:** `docs/superpowers/specs/2026-11-27-sync-fixes-n2-n4-design.md`. The owner approved it on 2026-11-27 ("OK, build it").
**Branch:** `fix/sync-n2-n4`, from main `e6a35ff`.

Every task is test-first, and each test is proved red before its fix. Red and green runs are logged under the shared
notes folder (`sync-n2-n4-logs/`).

## Task 1: N4, Mercury's status decides "closed"

**Code:**
- `mercury/accounts.ts`:
  - `fetchListed` keeps every in-scope account, whatever its status.
  - A new export `isEndedStatus` holds the set closed, archived and deleted.
  - A new export `NOT_LISTED`.
  - `unlisted()` marks a row `notListed`, and leaves rows that are already ended or already `notListed` alone.
  - An empty listing writes nothing.
  - An account first seen already ended is not inserted.
  - `awaitsMapping` excludes ended and `notListed` accounts.
  - `statusText` gets a prefix when the status isn't active.
- `needs-you.ts`: switch to `isEndedStatus`, and don't offer a `notListed` account as new.

**Tests:**
- `mercury-accounts.test.ts`:
  - a frozen card is stored as frozen;
  - a missing account becomes `notListed` and is not looked at to map;
  - an empty listing changes nothing;
  - an account Mercury reports as `deleted` is stored as `deleted`;
  - the old M3 test is rewritten.
- `needs-you.test.ts`: frozen and `notListed` accounts get no Archive item, and a `notListed` account is not new.
- `test/support/mercury-world.ts`: accounts take an optional `status`.

## Task 2: N3, isolating per-account statement refusals

**Code:**
- `statement-history.ts`:
  - `readAccount` catches `refusesAccount`;
  - a 404 is still reported as `notListed`, and a 400 gets the skip reason `refused`;
  - the result gains `refused[]`.
- `sync.ts`: `loadStatements` merges the refused accounts into `steps.unanswered` with step `"statements"`.
- `accounts.ts`: `UnansweredAccount.step` widens to include `"statements"`.
- UI types: add `refused` to the skip reasons.

**Tests:**
- `mercury-statement-history.test.ts`: a 400 account is reported `refused`, and the others still load.
- `mercury-sync.test.ts`:
  - the step-2 refusal is recorded next to a step-1 entry, with no `statementsError`;
  - the next sync retries the full history load for that account.

## Task 3: N2 and the Needs-you items for the list of refusals

**Code:**
- `sync-status.ts`: add `lastUnansweredOf(run)`, guarding the shape of the counts.
- `needs-you.ts`, reading the last good run:
  - a `SIGN_UNANSWERED` item (fix `retryOrSkip`) for a mapped account, not archived and not ended, whose sign is
    still unchecked;
  - a `STATEMENTS_UNANSWERED` item (fix `tryAgain`).
- `SyncFix` gains `retryOrSkip`, mirrored in the UI types.

**Tests:**
- `needs-you.test.ts`:
  - both items appear;
  - the latest run being a failed one doesn't hide them;
  - an account now archived, ended or with evidence shows no N2 item;
  - an old run that stored a bare array shows nothing.
- `mercury-sync.test.ts`: after a refused sign check, Needs you shows the account; the next sync, with Mercury
  answering, sets the sign and the item is gone.

## Task 4: UI for `retryOrSkip`

**Code:** `NeedsYouList.tsx`:
- `retryOrSkip` renders the Try again button plus a "Don't sync" link to the account's Settings row;
- Try again gets an account-specific accessible name when the item names an account.

**Test:** the books-ui test for `NeedsYouList`.

## Task 5: Verify and write the outcome

- Run every suite: core, books-ui, books-local, typecheck, lint and e2e.
- Write the outcome doc `docs/superpowers/plans/2026-11-27-sync-fixes-n2-n4-outcome.md`, with the N4 ruling.
- Ask the owner to merge.
