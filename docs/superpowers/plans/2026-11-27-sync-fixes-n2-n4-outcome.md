# Sync fixes N2–N4: outcome

- **Branch:** `fix/sync-n2-n4`, from main `e6a35ff`.
- **Spec:** `docs/superpowers/specs/2026-11-27-sync-fixes-n2-n4-design.md`. The owner approved it on 2026-11-27.
- **Plan:** `docs/superpowers/plans/2026-11-27-sync-fixes-n2-n4.md`.

## What shipped

| Bug | What the owner gets | Tests (red first, then green) |
|---|---|---|
| **N2** | An account whose sign check Mercury refuses shows in Needs you: "Mercury wouldn't send {name}'s transactions… Nothing was posted for {name}. Each sync asks again." It offers **Try again**, which runs the sync, and **Don't sync**, which opens the account's Settings row. When a later sync gets an answer, the sign is set and the item goes away. | `mercury-sync.test.ts` "…first sign check Mercury refuses…(N2)"; `needs-you.test.ts` "…wouldn't answer for…(N2, N3)"; `home.test.tsx` "…Try again and Don't sync…(N2)" |
| **N3** | The statement-history load skips only the account Mercury refuses (404 or 400); every other account still loads. The account is named in the run's `unanswered` list (step `statements`) and in Needs you: "Mercury wouldn't send {name}'s statements… Its transactions still sync, and each sync asks again." It gets no full-history mark, so the next sync reads its whole history once Mercury answers. A 403, 429, 5xx or network failure still fails the step, as before. | `mercury-statement-history.test.ts` "a 400 account is reported refused…(N3)"; `mercury-statements-load.test.ts` "…refuses (400)…(N3)"; `mercury-sync.test.ts` "…statements Mercury refuses (400)…(N3)" |
| **N4** | Mercury's own status decides whether an account has ended (ruling below). A frozen card keeps the status Mercury gives it. An account missing from a listing becomes `notListed`. Neither one shows "Archive it". Each shows a quiet line on its Settings row. An empty listing changes nothing. | `mercury-accounts.test.ts`: four N4 tests (one rewrites the old M3 test); `needs-you.test.ts` "only an ended status offers Archive…(N4)" |

## Rulings made on the owner's behalf

- **Ruling N4** (the owner approved it in the design):
  - Archive is offered only when Mercury lists the account as `closed`, `archived` or `deleted`.
  - A listed account keeps Mercury's own status, whatever it is.
  - A stored account missing from a listing becomes `notListed`. That status is quiet: no Needs-you item, and an
    unmapped one is not offered to map. The next listing that includes it restores Mercury's status.
  - An empty listing writes nothing.
  - An account first seen already ended is never added.
  - Nothing escalates from "missing" to "closed", because that would need a migration.
  - Cost if wrong: an account Mercury silently stops listing never prompts Archive. The owner can still archive it
    from Accounts.
- **Ruling: Needs you reads `unanswered` from the last good run, not the latest one.** A run in progress has no
  counts yet, and a failed run records none, so the latest run would make the items flicker. Each entry is checked
  against the account as it stands now:
  - it must still be mapped and not "Don't sync";
  - its books account must not be archived;
  - Mercury must not have ended it;
  - for a `sign` entry, the sign must still be unchecked.

  A `mapping` entry adds nothing, because that account is already offered under "New Mercury account". Cost if
  wrong: an item lingers until the next good sync after Mercury starts answering.
- **Ruling: a refused sign check gets its own fix, `retryOrSkip`**, instead of reusing `seeWhy`. There is no evidence
  for a Settings row to show. A Try again button that names an account now has an account-specific accessible name,
  as the account links already did.
- **Ruling: two old tests change on purpose.**
  - M3's "an account Mercury no longer lists is marked closed" now expects `notListed`.
  - The statements-load "a 400 fails the load" test now uses a 403, because a 400 is now one account's refusal.
- **Ruling: the Settings row's status text gets a short prefix when Mercury's status isn't `active`.** Either
  "Mercury lists this account as {status}." or "Mercury didn't list this account on its last check." This is the one
  copy change outside the new Needs-you items.

## Verification (at fix commit 2131956)

| Suite | Before (main e6a35ff) | After |
|---|---|---|
| core | 1333 passed, 1 skipped | 1343 passed, 1 skipped |
| books-ui | 553 | 554 |
| books-local | 420 | 420 |
| typecheck, lint | clean | clean |
| e2e | 27/27 | 27/27 |

How the checks ran:
- **Dependencies:** installed with `npm ci` using a private npm cache, because the shared `~/.npm` has a
  root-owned-files problem.
- **Logs:** written to the shared notes folder `sync-n2-n4-logs/`.
- **e2e, sandbox:** the sandbox blocks Chromium (`bootstrap_check_in … Permission denied`), so e2e ran outside it.
  It used only temp data directories and ports 5199 and up: never `.data/`, `.env` or port 5180.
- **e2e, worktree path:** inside this worktree (`…/.claude/worktrees/…`), 20 of the 27 e2e tests fail. The cause is
  the path, not this change:
  - the server sends `index.html` with `res.sendFile(<absolute path>)`;
  - Express's `send` refuses any path that has a dot-folder in it;
  - so every deep-linked page gets a 404, which the error mapper reports as "Request body could not be read".
- **e2e, where the result comes from:** a copy of the branch at a path with no dot-folder, and two full runs there.
  - The first run gave 26/27. Onboarding test 1 timed out waiting for "Account name", a screen this branch doesn't
    touch. Run alone, its spec passed 4/4.
  - The second full run gave 27/27.
- **No real Mercury, Keychain or AI:** none was touched. Every sync path is tested against the fake Mercury world.

## Notes for after merge

- Under the old M3 rule a stored row could be marked `closed` (a frozen card, say). It heals on the next refresh
  where Mercury lists it, because the listing now includes every status. A row Mercury never lists again stays
  `closed`, and so still offers Archive.
- Wave 1 runs already store `counts.unanswered` with `sign` entries, and Needs you reads the last good run. So if
  Mercury refused an account's sign check on the owner's machine, the new "Mercury wouldn't send {name}'s
  transactions" item can appear on the first page load after the merge, before any new sync. That is the fix
  working; the item names an account that was silently not syncing.
- No migration, so the next `npm start` takes no backup.

## Backlog (found here, not fixed)

- If one ready account's daily transaction fetch (`sync-fetch.ts` `readAccount`) gets a 404 or 400, the whole sync
  fails. Steps 1 and 2 now isolate such refusals; this step doesn't. It is unchanged by this branch: a mapped account
  Mercury stops listing kept syncing before this branch too.
- The N2 item's "Don't sync" opens the account's Settings row, which still says "Mapped; amounts not checked yet".
  This is a Wave 2 copy candidate.
- e2e can't run from a worktree under `.claude/`, because `res.sendFile` refuses dot-folder paths. Passing
  `{ dotfiles: "allow" }`, or `root`, to `sendFile` in `server/app.ts` would fix it.
