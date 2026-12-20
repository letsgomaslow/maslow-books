# Bank File Import (OFX, QFX, QBO): outcome

> **Status (2026-12-19):** built, reviewed and checked on the branch. The owner steps (the walkthrough on a copy,
> the real Mercury `.qbo` on a copy) and "merge" are **pending**. Nothing is pushed and no PR is open.
> `CLAUDE.md`'s typical-counts line and `docs/project-history.md`'s counts, PR number and merge commit are **not**
> updated yet on purpose: H2a merges into `main` first, this branch then rebases onto it, and the counts are re-taken
> after that rebase (Task 15 Steps 6–7).

**Plan:** `docs/superpowers/plans/2026-12-19-bank-file-import-ofx.md`. **Spec:**
`docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md` (§4; the plan's rulings R4, R5, R8, R10
and R17 correct it). **Branch:** `feature/ofx-import`. **Merge order:** H2a first, then this branch rebases onto
`main` (owner, 2026-12-19).

## What shipped

The owner's bank's QuickBooks or Quicken file (`.qbo`, `.qfx`, `.ofx`) comes in through the Import screen for a bank
or card account, through the same review, tie-out and Add steps as a CSV, and a second or overlapping download adds
nothing twice. 24 commits on `feature/ofx-import` from base `161ddb6`: 4 spec and plan commits, 15 task commits (Tasks 1–14,
Task 7 split into 7a and 7b), 2 per-task review fixes (`99ca403`, `96928b7`) and 3 whole-branch review fixes
(`8501a97`, `167f9df`, `00cec77`), before this outcome commit. No new dependency and no migration.

**For the owner:**
- The two existing choices on the Import screen ("Bank account statement", "Credit card statement") now name the
  bank's QuickBooks or Quicken file, and the upload accepts `.qbo`, `.qfx` and `.ofx` (R17). Help has a glossary
  entry with "OFX" as the accountant's word.
- The first file for an account shows a "Check this file" line ("This file is for the account ending {last4}. Check
  it is {account name} before adding."). Adding it makes the account stick; undoing every import of it forgets it
  again (R5, R6).
- A file already added to another account, a card file chosen as bank (or the reverse), a file holding several
  accounts that can't be told apart, an investment or non-dollar statement, a web page saved under the bank file's
  name, and a `.qbo` that is really a CSV are all refused with plain words that say what to do (R2, R5, R14, R15,
  R23).
- The ending balance comes from the file when its date fits the statement; the beginning balance comes from the
  books, so a missing row shows "Off by" (R4). Otherwise the owner types both, as for a CSV without balances.
- Bringing the same file in again, or an overlapping download, is matched by the bank's own transaction id (same
  date and amount too) and then by the usual date, amount and description match (R8, R21).

**In the code:**
- `packages/books-core/src/import/ofx/`: `sniff.ts`, `decode.ts`, `tokenize.ts` (one tolerant tokenizer for the
  tag-style 1.x and the XML 2.x files, capped at depth 32, 200,000 elements and 4,096 characters a leaf), `fields.ts`
  (dates, amounts, period), `read.ts` and `messages.ts` (blocks, rows, balances, warnings, every sentence in one
  file), `extract.ts` and `accounts.ts` (`ofxExtractor`: pick the block, the account memory, the books-based
  beginning).
- `"ofx"` as an `ImportFormat` and `Extractor` everywhere one is checked (`schema.ts`, `stage.ts`, `review.ts`,
  `types.ts`); `formatOf` follows the sniffed type first (R2). `createBatch` stores the account memory inside its
  transaction (R6).
- `import/dedupe.ts`: the FITID path, scoped to the same account's earlier `ofx` batches, with the fingerprint matcher
  as the fallback; the "same id, different amount" warning is computed live in the review (R8).
- `packages/books-core/src/synth/ofx.ts`: a made-up OFX writer for tests and e2e (R12); `test/ofx-fixtures.ts` builds
  the quirk cases. No bank file is checked in.
- Server (`apps/books-local/server/upload.ts`, `routes/imports.ts`): sniffs OFX before the CSV fallback, routes it to
  the reader, and gives the bank-file and web-page 415s.
- UI (`packages/books-ui/src/screens/imports/`, `help/glossary.ts`, onboarding's "Bring your data"): accepted file
  types, words, the "Check this file" panel, no "Change columns" for bank files.
- Guards: the core and UI plain-words tests cover every new sentence and fail on a bare "OFX" on the import pages
  (Task 11).
- Tests: core `ofx-sniff`, `ofx-tokenize`, `ofx-fields`, `ofx-read`, `ofx-synth`, `ofx-extract`, `ofx-import` (an
  ordered add, repeat, overlap and undo scenario), plus additions to `dedupe`, `import-batch`, `import-gate` and
  `plain-words-core`; server `imports` and `receipts`; UI `imports` and `plain-words`; e2e onboarding test 5 brings a
  `.qbo` in through the import screen.
- Docs (Task 14): README "Import statements", `docs/project-history.md` (lines with counts pending), the hosted H1
  plan's H5 row and the hosted design point at this reader, and a note under the local-AI spec's §4.

## Rulings

R1–R20 are copied from the plan. Rulings made during the build follow as R21 and up. Paths use the plan's aliases:
`CORE` is `packages/books-core/src`, `CORE-T` is `packages/books-core/test`, `SRV` is `apps/books-local/server`, `UI`
is `packages/books-ui/src`.

- **R1: Hand-written parser, no package.**
  - `ofx-js` (the only maintained candidate) fails on unclosed empty leaves and strips the dots from `INTU.BID`.
  - Its header parsing is case-sensitive and breaks on a one-line header.
  - It handles no charsets, numeric entities, dates, amounts or `STATUS`.
  - We would still write about 70% of the work and also patch around its bugs.
- **R2: Content decides, not the extension.**
  - OFX bytes named `.csv` are read as OFX.
  - A `.qbo`, `.qfx` or `.ofx` whose bytes sniff as `text/csv` gets a 415 that names the problem. This name check
    applies **only when the sniffed type is `text/csv`**, the same scope as today's `.pdf` check
    (`SRV/routes/imports.ts:62`). HTML gets its own 415 (below), and `application/pdf` goes through as a PDF.
  - HTML (a bank's login or error page saved under the bank file's name) gets its own 415: "This is a web page, not
    your bank's file. Download it again from your bank."
  - **The batch's format follows the sniffed type first** (`formatOf`, Task 1): `application/pdf` gives `pdf`,
    `application/x-ofx` gives `ofx`. The name is used only when the type is generic (`text/csv` or none), so OFX bytes
    named `statement.pdf` are `ofx` (no AI offer), and a real PDF named `.qbo` stays `pdf`.
- **R3: The statement period.**
  - `periodStart` is the date part of `DTSTART`, or the first row's date if that is earlier.
  - `periodEnd` is the date part of `DTEND`, less one day when `DTEND` has no time or is exactly midnight (it is
    exclusive). If the last row is later, the last row's date wins.
  - With no `BANKTRANLIST` dates, use the rows' minimum and maximum dates, as the CSV reader does
    (`CORE/import/csv/parse.ts:98-110`).
  - With no rows, the period is `DTSTART`..`DTEND` as above. With no rows and no dates, the period is null and both
    balances are null (R4).
  - `startsMidDay` is true when `DTSTART` has a time that isn't midnight (for example `20261219103000`). R4 then
    leaves the balances to the owner, because rows earlier that day may already be in the books.
  - **Except a date-only convention:** when every date in the block (`DTSTART`, `DTEND`, each `DTPOSTED`, `DTASOF`)
    carries the same time of day, and there is at least one date besides `DTSTART`, the time is a convention, not a
    mid-day start, and `startsMidDay` is false. Some
    banks (Chase, by community reports) write every date as `YYYYMMDD120000[0:GMT]` so the date reads the same in
    every zone. Don't hard-code `120000`: a genuine local noon start among rows at other times must still count as
    mid-day.
  - **A date-only `DTEND` is read as exclusive** (the day before), as OFX says. A bank that means it as the inclusive
    last day, with no row on that day, gets a `periodEnd` one day early; see R18.
- **R4: Balances.**
  - **Ending:** `endingCents` is `LEDGERBAL/BALAMT` only when `DTASOF` fits the statement:
    - **Lower bound:** its date (the first 8 digits) is no earlier than the last row's date (with no rows, no earlier
      than `periodStart`).
    - **Upper bound, compared as date and time, not date alone:** compare the literal `YYYYMMDDHHMMSS` digits (missing
      time parts are zero; zones are ignored, as in R9). Accept `DTASOF ≤ DTEND`, where a `DTASOF` at exactly
      midnight (or date-only) on `DTEND`'s day counts as the end of the previous day. With an exclusive (midnight or
      date-only) `DTEND`, a `DTASOF` later on `DTEND`'s day is **after** the window: with `DTEND=20260201` and
      `DTASOF=20260201083000`, the balance can include Feb 1 postings the file leaves out. With no `DTEND`, the
      upper bound is `periodEnd`'s date.

    Then the bank had no posting between the two, or it would be in the file. Otherwise the ending is null, with one
    of two warnings:
    - `DTASOF` after the window: "Your bank's file gives its balance on {day}, after this statement ends. Type the
      ending balance from your statement."
    - `DTASOF` before the last row (a bank that snapshots the balance at the prior day's close): "Your bank's file
      gives its balance on {day}, before its last transaction. Type the ending balance from your statement."
  - **A mid-day start:** when `startsMidDay` (R3), both balances are null with the warning "Your bank's file starts
    part-way through {day}, so its balances can't be checked against your books. Type the beginning and ending
    balances from your statement." Rows from earlier that day may already be in the books but are not in the file, so
    a books-based beginning would show a false "Off by".
  - **No period:** with no rows and no dates, both balances are null.
  - **Beginning:** when the ending is set, the beginning is the books' balance in statement terms the day before
    `periodStart` (`ledgerBalanceBefore`, `CORE/import/gate.ts:85-93`). The tie-out then checks the books plus the
    file against the bank's own ending. A missing row, or a gap in the books, shows "Off by".
  - **Never** derive the beginning as `ending ∓ Σ rows`.
  - **Source label:** `balanceSource` is `"file"`, because the gate-relevant figure is the bank's. A warning always
    says so: "The bank's file gives only the ending balance. The beginning balance is your books' balance on {day}."
  - **No usable ending:** with no usable ending, both balances are null (`NEEDS_BALANCES`, `CORE/import/review.ts:282`)
    and the owner types them in the existing tie-out panel.
  - **When it is computed:** at upload. If an earlier statement is added afterwards, the review's continuity line shows
    the gap and the owner can retype the balance.
  - **The first import into an account with no starting balance:** after the owner types the beginning, the review
    offers the starting-balance fix (`startingBalanceFix`, `CORE/import/review.ts:385-398`). It must be applied (or the
    account's starting balance set), because typing a beginning changes only that statement
    (`CORE/import/edits.ts:91-117`) and posting never creates an opening (`CORE/import/post.ts:75-95`). Otherwise the
    next file's books-based beginning lacks it and comes out "Off by".
- **R5: Which block, and the first-time confirmation.** The owner still picks the account before upload. The key of a
  block is `sha256(kind | ACCTID)` (R7). A key is "confirmed" for an account when a *posted* batch of that account
  carries its profile. The reader filters, then picks:
  - **Error blocks first (R14):** a `STMTTRNRS`/`CCSTMTTRNRS` whose `STATUS` is an error usually has no
    `STMTRS`/`CCSTMTRS`, so no `ACCTID`. Its kind comes from the message set it sits in (`BANKMSGSRSV1` gives bank,
    `CREDITCARDMSGSRSV1` gives card). Error blocks with no `ACCTID` are dropped before every step below, and the
    steps count only usable blocks. Only when no usable block of the chosen kind is left, and an error block of that
    kind exists, is the file refused with the bank's message (R14). An error block never appears in a "holds {n}
    accounts" list and is never "the only block left".
  0. **The same account twice:** if two blocks of the chosen kind share a key (a bank that splits a long range into
     two `STMTTRNRS`), refuse (`unrecognized`): "This file holds the account ending {last4} twice. Download one date
     range at a time." The last 4 is never listed twice as if it were two accounts.
  1. **Filter:** drop blocks of the other kind, and drop blocks whose key is confirmed for a *different* account in
     this company.
  2. **If no blocks were left before filtering of the chosen kind** (only the other kind exists): refuse like
     `ACCOUNT_KIND_MISMATCH` (words below).
  3. **If every same-kind block was dropped as confirmed elsewhere:** refuse (`unrecognized`): "This file is for
     {account name} ••{last4}. Discard this try, then choose that account, or undo its earlier import first."
  4. **Pick from what remains**, in order:
     - a block whose key is confirmed for this account;
     - exactly one block whose `ACCTID` ends in the account's `last4`;
     - the only block left.
  5. **Otherwise** (several remain, none matching): refuse, listing them: "This file holds {n} accounts: ••1234
     (checking), ••5678 (savings). Discard this try, add the last 4 digits to each account, then bring the file in
     once for each."

  **A refusal stays in the queue.** A refused file is staged as a parse failure, and `earlierBatchOf`
  (`CORE/import/stage.ts:279-300`) counts staged batches, so the same bytes uploaded again into the same account
  return that refused batch (`sameFile: "waiting"`) without reading the file again (`stage.ts:320-323`). That is why
  each refusal says "Discard this try" first. `earlierBatchOf` is not changed: a CSV waiting for its columns
  (`needsMapping`) or a PDF waiting for "Read with AI" is fixed in place, and must keep returning its batch.

  So a two-account file whose first block was added to account A can still be brought in under account B, which gets
  the second block.

  Whenever the picked key is not yet confirmed for this account, the batch gets a `mustAcknowledge` line:
  "This file is for the account ending {last4}. Check it is {account name} before adding." Acknowledging it is the
  owner's first-time confirmation, and adding (posting) makes it stick. Undoing every batch that carries the profile
  un-confirms it on its own. The review shows these lines under "Check this file", not "Skipped lines" (Task 10).

  A file whose only blocks are the other kind is refused like `ACCOUNT_KIND_MISMATCH`: "This is a credit card file.
  Choose Credit card statement and the card." (or the reverse).

  **Why one batch per upload:** staging several batches from one upload would mean a new route result, new chooser
  steps and a different `earlierBatchOf` (`stage.ts:279-300`). `earlierBatchOf` is per account, so the same file
  brought in for a second account is allowed and reads that account's block. The spec's "suggest the account" becomes
  "check the account"; a pre-upload peek is backlog.
- **R6: The account memory reuses `import_profiles`.**
  - `header_signature = "ofx:" + acctKey`. A CSV signature is bare hex, so `findProfile`'s exact match
    (`CORE/import/csv/profiles.ts:59`) can't return it, and Task 7a pins that.
  - `mapping = { kind: "ofx", last4, acctType }`.
  - `source_account_id` is the chosen account.
  - The full account number is never stored, only the hash and the last 4. The hash is unkeyed sha256, so it is a
    lookup key, not a protection: with the last 4 beside it, the number can be recovered by guessing (backlog).
  - Written at stage time, **inside `createBatch`'s transaction** (after its `loadWritableCompany`), never by the
    extractor. The extractor only returns the block's `{key, last4, acctType}` as `ofxAccount` on its rows result. So
    a file that fails to stage (a bad date, a read-only company, or H2a's in-transaction "same file again" re-check)
    leaves no orphan profile or audit row.
  - Confirmed by a posted batch with that `profile_id`.
- **R7: The key is the statement kind and the account id, not the institution.** `ACCTID` is trimmed and upper-cased.
  The same card downloaded as `.qbo` (with `INTU.BID`) and as `.ofx` (with only `FI/ORG`, or a different one) must
  give the same key, or the second download escapes both the confirmation and the "confirmed for a different account"
  refusal. `institution` (`BANKID` for bank blocks; else `INTU.BID`, then `FI/FID`, then `FI/ORG`, then `""`) is kept
  on the block for display only. Cost: two accounts of the same kind at two banks with the same `ACCTID` in one
  company would share a key; the R5 refusal then names the other account and the owner can undo.
- **R8: FITID.**
  - `bankRef = "ofx:" + FITID`. The prefix keeps it away from any Mercury-id reader, such as `linkedByMercury`
    (`CORE/import/transfers.ts:325-327`).
  - Dedupe compares `bank_ref` only with earlier `format = 'ofx'` batches of the same `source_account_id`: "earlier"
    means `created_at` before this batch's own `created_at`, so a posted batch's review never warns about a later
    batch that reuses its ids. Several earlier batches can hold the same `bank_ref` (per-file numbering), so the
    same-date and same-amount rule below is applied to each hit before the hits are keyed by this batch's row id.
  - A match counts as `duplicate` only when the amount is equal **and the date is the same**. A 3-day window is not
    enough: banks that number FITIDs per file (Citi-style; Task 5 keeps those ids, Task 6 renders them as
    `perFileSequence`) reuse "FITID 2" for a different transaction in the next download. With recurring $5 charges on
    Jan 28, 29 and 30, file 2's FITID 2 (Jan 30) would match file 1's FITID 2 (Jan 29) inside 3 days; FITID hits win
    the greedy `assign` at score 3 ahead of fingerprint pairs (`CORE/import/dedupe.ts:247-260`), duplicates still
    count in the tie-out (`CORE/import/review.ts:140-149`), so the file would tie out and the Jan 30 charge would
    never reach the books. With the same-date rule, a same-id row on another date falls through to the fingerprint
    matcher (±3 days, by fingerprint and occurrence), which is the existing safe path. Cost: a bank that changes a
    transaction's date between downloads is matched by fingerprint, not by id.
  - If the amount differs on the same date, it isn't a duplicate: the row falls back to fingerprint matching, with a
    warning. A same-id row on a different date never raises it, so shifted ids don't warn on every row. The
    warning is **computed live in `getBatchReview`** (`CORE/import/review.ts:445`, beside `newlyHeldWarnings`), never
    stored: dedupe only writes row fields (`CORE/import/dedupe.ts:282-291`) and `import_batches.warnings` is written
    once, by `createBatch` (`CORE/import/stage.ts:184-215`), while analyses re-run on every change. Words: "Your
    bank's file has a transaction on {day} with the same id as one brought in earlier, but a different amount. Check
    which is right."
  - A missing or blank (trimmed) `FITID` gives `bankRef` null for that row only, and the row is left out of the repeat
    check below.
  - If FITIDs repeat **inside one statement block** (one `STMTRS`/`CCSTMTRS`), every row's `bankRef` in that block is
    null and a warning says "Your bank reuses its transaction ids, so matching uses date, amount and description."
    FITIDs are unique per account (OFX 1.0 §3.2.1), so the same FITID in two different blocks of one file is not a
    repeat.
  - `post.ts:87` is unchanged, so `ext_bank_id` stays Mercury-only.
- **R9: Dates.** The first 8 digits, literally, checked as a real calendar date. The time, zone and milliseconds are
  ignored. `00000000`, or anything shorter than 8 digits, makes the row unreadable (the whole file is `unreadable`,
  naming the row).
  - **Chosen knowingly:** a bank that writes real GMT times, such as `20260201033000[0:GMT]` for a charge on the
    evening of Jan 31 in the US, gets that row on Feb 1. The same transaction from the account's CSV (Jan 31) then
    has a different fingerprint (the fingerprint includes the date, `CORE/import/dedupe.ts:107`), so CSV↔OFX overlap
    can come out as `probableDuplicate` (same amount, 1 day apart) rather than `duplicate`, and the row can cross a
    statement boundary. Converting zones would break the far more common date-only and noon-GMT files. Pinned in
    Tasks 4 and 8.
  - **`DTPOSTED`, never `DTUSER`, also chosen knowingly.** `DTUSER` (the day the customer made the transaction) is
    ignored. A card's CSV often carries that day (a "Transaction Date" column), so the same charge from the card's
    CSV and from its OFX file can be a day or two apart, and CSV↔OFX overlap then comes out as `probableDuplicate`,
    not `duplicate`: the same cost as the GMT case above. `DTPOSTED` is required by OFX and is what the bank's
    balance follows. Pinned in Task 8.
- **R10: Card signs.**
  - Rows are not flipped: OFX signs from the customer's side, which is `NormalizedRow`'s convention.
  - A negative card `BALAMT` is negated into the amount owed. A positive one is kept, and the tie-out judges it. In
    OFX a positive card balance means the card is in credit, but some issuers write the amount owed as positive
    while their rows follow OFX; nothing in the file tells the two apart. So a positive card `LEDGERBAL` also raises
    a warning: "Your card's file gives its balance as a positive number. Check the ending balance against your
    statement." Pinned in Task 5 for both cases (an issuer writing the amount owed as positive: ties out, with the
    warning; a card in credit: "Off by", with the warning).
  - **"Most"** in both sign checks below means: at least 3 rows counted, and strictly more than half of them. With
    fewer than 3, no sign warning is raised.
  - **Unsigned files:** some files write every `TRNAMT` unsigned and use `TRNTYPE` for direction. If most rows
    whose `TRNTYPE` is in the money-out set are positive, `read.ts` warns (never flips): "The signs in your bank's
    file look wrong: money out shows as money in. Discard this file and bring in your bank's CSV instead." The
    money-out set depends on the block's kind:
    - **bank:** `DEBIT`, `PAYMENT`, `CHECK`, `ATM`, `FEE`, `SRVCHG`;
    - **card:** `DEBIT`, `FEE`, `SRVCHG` only. On a card, `PAYMENT` (and `CREDIT`) is the owner paying the card,
      which is money in (`CORE/import/types.ts:15`; the CSV card heuristic agrees, `CORE/import/csv/detect.ts:226-237`),
      so a correct card file of mostly payments must never be told to discard itself.
  - If most rows are positive and the rows that look like payments (`TRNTYPE` `PAYMENT`, or a name containing
    "PAYMENT" or "THANK YOU") are negative, a warning says "The signs in this card file look reversed: charges show as
    money in. Discard this file and bring in your card's CSV instead." The tie-out will normally fail too, and
    "Change columns" is CSV-only, so discarding is the owner's way out. An owner-confirmed "flip the signs" action is a
    backlog item (Task 14).
- **R11: Descriptions.**
  - Start with `EXTDNAME`; otherwise `NAME`, or `PAYEE/NAME`.
  - Then add ` · {MEMO}` unless MEMO is empty, equals the name, or is contained in it (case-insensitive, spaces
    collapsed).
  - `CHECKNUM` (and `REFNUM` when there is no CHECKNUM) is put first as `Check {n} · `, or as `Check {n}` alone when
    there is no name.
  - `normalizeDescription` (`CORE/import/dedupe.ts:17-26`) strips runs of 4 or more digits, so most check numbers
    don't upset fingerprints. A 1–3 digit check number stays in the fingerprint, which is correct: it is the same
    check in both files.
  - With no name, memo or number, use the `TRNTYPE` in words: `CHECK` gives "Check", `INT` "Interest", `FEE` and
    `SRVCHG` "Bank fee", `DEP` and `DIRECTDEP` "Deposit", `ATM` "Cash machine", `XFER` "Transfer"; otherwise "Bank
    transaction".
- **R12: Fixtures are made in code.** That matches every other reader here: `CORE/synth/` and inline builders in the
  tests. The repo has no checked-in statement files (`CORE-T/fixtures/` holds only `ai/` and `mercury-export-mini/`).
- **R13: Rows that never become rows.**
  - **Pending** (`STMTTRNP`): skipped without a note.
  - **Zero or `null` amounts:** skipped, and named in `warnings`.
  - **`CORRECTFITID`/`CORRECTACTION` rows:** skipped and listed in `mustAcknowledge` ("The bank's file corrects an
    earlier transaction ({action}, {date}, {amount}). Check it by hand."). Posting waits until they are acknowledged.
  - **Rows in another currency:** a `STMTTRN` carrying a `CURRENCY` aggregate has its `TRNAMT` in that currency (it
    must be multiplied by `CURRATE`). It is skipped and listed in `mustAcknowledge` ("Your bank's file has a
    transaction on {day} in another currency ({code}). Add it by hand in dollars."). It is never converted. A row
    carrying `ORIGCURRENCY` reads normally: its amount is already in the statement's currency.
- **R14: `STATUS`.**
  - If the sign-on `STATUS` has `SEVERITY` `ERROR` (or has no `SEVERITY` and a `CODE` other than 0), the file is
    `unreadable`: "Your bank's file says: {MESSAGE}". With no message: "Your bank's file reports an error (code
    {CODE}). Download it again." A non-zero `CODE` with `SEVERITY` `INFO` or `WARN` (for example 1, "client is
    up-to-date", or 15000, "must change password") still reads. This is the same `SEVERITY` rule as for blocks.
  - If the chosen kind has no usable block and its `STMTTRNRS` has `SEVERITY` `ERROR`, the result is the same (R5).
  - Other blocks' errors are ignored. A non-numeric `CODE` must not crash.
- **R15: `CREDITLINE` inside `BANKACCTFROM`** is a bank block (the aggregate decides, as ofxparse does). Investment
  only: `unrecognized`, "This file is from an investment account. Only bank and credit card files can be brought in."
  **A statement in another currency:** a block whose `CURDEF` is present and isn't `USD` (trimmed, case-insensitive)
  is refused the same way as a wrong-kind block when it is the chosen block: `unrecognized`, "This statement is in
  {code}, not US dollars. Only dollar statements can be brought in." A missing `CURDEF` means USD.
- **R16 (plan review, ruled out): `CORRECTACTION=REPLACE` rows stay skipped and acknowledged, not read as normal
  rows.** The owner is not stuck: the acknowledge line says to check it by hand, and the review can add a row
  (`addRow`, `CORE/import/edits.ts:170`). Reading REPLACE as a row would double-count when the replaced transaction
  was added from an earlier file. Cost if wrong: one hand-added row per correction, on a rare file.
- **R17 (corrects spec §4.2): no separate chooser entry.** The spec asks the import chooser to list "Bank's
  QuickBooks or Quicken file (.qbo, .qfx, .ofx)" on its own
  (`docs/superpowers/specs/2026-12-19-local-ai-and-quickbooks-files-design.md:147`). The owner must still choose the
  account kind (bank or card) before upload, and the reader refuses the other kind (R5), so the file type is named in
  both existing choices instead (Task 10). Cost if wrong: an owner who looks for a "QuickBooks file" button finds it
  as words inside the two choices.
- **R18 (plan review, partly ruled out): a date-only `DTEND` meant as inclusive.** The review asked to handle banks
  that write `DTEND=20260131` for January. The instant rule in R4 already keeps the balance right: `DTASOF=20260131`
  counts as the end of Jan 30, no posting lies between, and the tie-out is correct. The only residue is `periodEnd`
  landing on Jan 30 when no row falls on Jan 31. Telling the two meanings apart is not possible from the file, so the
  plan keeps OFX's exclusive reading and pins the residue with a test (Task 5). Cost if wrong: that statement's entry
  in reconciliation ends one day early.
- **R19 (plan review, partly ruled out): UTF-16 bank files are not decoded.** A UTF-16 file sniffs as `text/csv` on
  the server (`SRV/upload.ts:48-64`), and `sniffStatementText` (latin-1 view) gives `null` for it. That is not
  silent for a bank-file name: Task 9's rule 3 sends a `text/csv` `.qbo`/`.qfx`/`.ofx` to the bank-file-name 415.
  Only UTF-16 OFX bytes named `.csv` reach the CSV mapping step, where they fail to map. Task 2 pins `null` for a
  UTF-16 BOM, and Task 9 pins the 415. Decoding UTF-16 OFX is backlog. Cost if wrong: an owner with a UTF-16 bank
  file is told to download it again or use the CSV.
- **R20 (plan review, partly ruled out): no time-zone math to judge midnight.** The review offered computing the
  time of day in the stated zone to judge midnight and mid-day. A `[0:GMT]` stamp such as `20260101050000[0:GMT]`
  (local midnight in New York, written in GMT) carries no local zone, so that math can't find local midnight either.
  The behaviour is pinned instead (Tasks 4 and 5): such bounds, and bounds stamped with the download time, give
  `startsMidDay: true` (both balances typed by the owner), and a GMT-written exclusive `DTEND` gives a `periodEnd`
  one day late. Which real banks hit this is backlog (Task 14). Cost if wrong: owners of those banks type both
  balances on every file, and reconciliation shows that statement's period one day longer.

- **R21 (Task 8, build): per-file FITID numbering on recurring charges gives "probable", not "new".** The plan's R8
  example said file 2's Jan 30 $5 charge comes out new. In the code, FITID 2 is Jan 29 in file 1, so there is no id
  match (R8's same-date rule works as planned), and the row falls through to the existing fingerprint matcher, which
  pairs it with Jan 28's $5 charge two days back (±3 days, same words) and calls it `probableDuplicate` with no
  decision. The owner chooses **Post anyway** or **Skip**; the charge is never a skipped duplicate, which is the
  guarantee R8 asked for. Pinned in `packages/books-core/test/dedupe.test.ts` ("per-file numbering on recurring
  charges never skips the new charge (R8)"). Cost: one question for the owner on such a file.
- **R22 (whole-branch review): a `CURRENCY` row in the statement's own currency reads normally.** R13 read literally
  held every row with a `CURRENCY` aggregate, so a USD statement row with `<CURSYM>USD` told the owner it was "in
  another currency (USD)". A row is now held only when its `CURSYM` (trimmed, upper-cased) differs from the block's
  `CURDEF` (USD when missing); a `CURRENCY` with no `CURSYM` is still held. Pinned in `ofx-read.test.ts`.
- **R23 (whole-branch review): at most 50 statement blocks per file.** Nothing else limited the blocks, and the
  extractor looks each one's account up, so a 3.5 MB file of 50,000 tiny blocks froze the app. `readOfx` now refuses
  a file with more than `MAX_BLOCKS` (50) statement responses before reading any: "This file holds more accounts
  than can be brought in at once. Download one account at a time." The extractor looks up only blocks of the chosen
  kind, finds a repeated account in one pass, and FITID dedupe groups the earlier rows by id. A statement of the
  chosen kind with no `ACCTID` is refused with its own words ("doesn't say which account it is for"), never as the
  other kind of file.
- **R24 (whole-branch review): the file's own text is cut short in sentences.** The bank's `MESSAGE` is cut to 200
  characters, `CODE` and `CORRECTACTION` to 12, `ACCTTYPE` to 12 when read, and a currency code is shown only when it
  is three letters (else "another currency"). The same sentence can come twice (two rows on one day held for the same
  reason); the review keys its lists by text and occurrence, so both lines show.
- **R25 (Task 7a, build): R5's exact refusal sentences win over the plan's "start with 'Discard this try'".** Task
  7a's Step 1 said the refusal words start with "Discard this try", but R5's own sentences start with "This file holds…"
  or "This file is for…" and say "Discard this try" partway through. The sentences follow R5, and the tests check that
  the refusal contains "Discard this try". Why: R5 is the ruling the owner reads; the Step 1 phrase was shorthand.
  (The implementer proposed this as "R21"; R21 had already gone to the Task 8 finding, so it is R25 here.)
- **R26 (Task 13, build; proposed, owner to confirm): an e2e failure that also fails at the branch base, under the
  same browser, is not counted against the branch.** This machine has no Playwright Chromium (`~/Library/Caches/ms-playwright` is missing), and
  installing one is a download nobody approved, so Task 13 ran e2e from its copy with a throwaway config (never
  committed, deleted with the copy) that set `channel: "chrome"` to use the installed Google Chrome. Under it,
  workflows #8 ("keyboard only: Tab to the grid") fails, alone and at base `161ddb6` too. Why: the failure comes from
  the browser, not this branch. It must be re-checked on the real Playwright Chromium (owner: `npx playwright install
  chromium`) before merge.

### Build notes (no ruling needed)

- **Process:** Task 5 was not built test-first (its Step 2, "run and see it fail", was skipped). The Task 5 reviewer
  confirmed its tests assert concrete values, and the Task 5 fixes (`96928b7`) were test-first.
- **Task 2 (decode):** the plan's header regex can't split a one-line header with no separators, so the decoder reads
  the known 1.x field names and stops a value at whitespace, `<` or the next known name. A 2.x file's `<?xml
  encoding>` is honoured like a 1.x `CHARSET`. `ISO-8859-1` is decoded with `TextDecoder("iso-8859-1")`, which the
  Encoding Standard treats as windows-1252; only control bytes differ. Only the first 4 KB is read for the header.
- **Task 4 (fields):** an unreadable `DTASOF` never "fits" (warning `UNREADABLE_BALANCE_DATE`); an empty window never
  lets `periodEnd` fall before `periodStart`; with no rows and only one of `DTSTART`/`DTEND`, there is no period.
  `ofxAmount` also rejects `$`, parentheses, a trailing minus, CR/DR and inner spaces.
- **Task 6 (writer):** `NAME` carries the full description, beyond OFX's 32 characters, so it reads back exactly;
  the "repeated" numbering gives pairs of rows the same id.
- **Task 7a/7b (extractor):** `OfxAccount` is a named, exported interface; `ofxExtractor` takes `DbOrTx` (wider than
  the plan's `BooksDb`); the bank-side wrong-kind words are "This is a bank account file. Choose Bank account
  statement and the account."; a block with no `ACCTTYPE` (every card block) is listed as "credit card" or "bank
  account". The "{day}" in R4's beginning-balance sentence is the day before `periodStart`.
- **Task 8 (dedupe):** "earlier" uses a strict `created_at <`; two batches with the same timestamp fall back to the
  fingerprint matcher (safe). The test helper `fit` was renamed `withId` (Biome's focused-test rule).
- **Task 9 (server):** the bank-file name pattern exists twice (the route's, and a private one in `stage.ts`); they
  behave the same today.
- **Task 10 (UI):** the bare-"OFX" check went into `plain-words.test.tsx`, for `/import` pages only, so Help is not
  checked. Bank-file batches still render `AiOfferAction` when editable, but the server gives them no AI offer.
- **Task 12 (scenario):** reconciliation is checked before the undo, not last as the plan said, because undo takes
  January out. The test is one ordered scenario: don't run a single step with `-t`.
- **Task 13 (e2e):** the optional CSV-then-`.qbo` overlap test was not added.
- **Task 14 (docs):** the local-AI spec's §4 heading is at `:122`, not the plan's `:119`; the note went under the
  actual heading. The README's new sentences say "brought into" and "added", not "posted".
- **Throughout:** the worktree shows a mode-bit change on `packages/books-core/src/cli.ts` (644 to 755) that predates
  this branch. It was never staged.

## Owner steps

All **pending** (2026-12-19).

1. **Walkthrough on a copy** (plan Task 15 Step 3): **pending.** Recipe below.
2. **A real Mercury `.qbo` on a copy** (Task 15 Step 4, spec §7; needs the owner's consent): **pending.** The owner
   downloads one closed month for one account as a QuickBooks file and brings it in on the walkthrough copy, under a
   test account that does not sync from Mercury. The owner pastes back only summary lines: the period, the row count,
   the money in and out, whether the file's ending balance was used, any warning shown, and whether a bank id looks
   like a Mercury transaction id. Never the file or the account numbers. A bank id equal to the Mercury id goes to
   the backlog as "match bank-file rows to synced rows by id".
3. **e2e on the real Playwright Chromium** (R26): **pending.** `npx playwright install chromium` is a download, so it
   is the owner's call; then re-run e2e from a copy and confirm workflows #8 passes.
4. **"Merge"** after H2a: **pending.** H2a (`feature/hosted-h2a-identity`) merges into `main` first; this branch then
   rebases onto `main` and takes the conflicts listed in the plan's Task 15 Step 6 (`stage.ts`'s `createBatch` runs
   inside H2a's transaction, after its re-check). After the rebase: re-run the full checks, then fill
   `docs/project-history.md`'s "Test suite growth" row (and add the missing `| Hosted H1 | 1400 | 1101 | 431 | 127
   (11-30) |` row before it, and say the core count has two skips), `CLAUDE.md`'s typical-counts line, the PR number,
   the ruling range in project-history's milestone paragraph (R1–R21 there; R1–R26 here), and after merge the merge
   commit and date.

## How to walk through it on a copy

Agents never copy `.data`. The walkthrough runs on port **5191**, never 5180. Until the cutover the owner's real books
are in the CodeVault copy (`/Users/kesh/Documents/CodeVault/maslow-books/.data`).

1. **The owner copies the books.** A live data folder holds `books.db/.books.lock` with the running app's PID, and a
   copy taken while it runs refuses to open. So: stop the app by its PID; `cp -R
   /Users/kesh/Documents/CodeVault/maslow-books/.data "$HOME/ofx-walkthrough-data"`; restart the app.
2. **The agent makes a copy of the branch** (never rsync onto a worktree): `rsync -a --delete --exclude .data
   --exclude .env --exclude '.env.*' <worktree>/ "$HOME/ofx-walkthrough-copy/"`, then `npm install` there.
3. **The owner starts it on the copy**, as one command in one terminal, noting the server's PID. The guard refuses to
   start unless the port and both folders point at the copy; never drop it to "fix" a refusal:

   ```sh
   cd "$HOME/ofx-walkthrough-copy"
   export BOOKS_PORT=5191 \
     BOOKS_DATA_DIR="$HOME/ofx-walkthrough-data/books.db" \
     BOOKS_FILES_DIR="$HOME/ofx-walkthrough-data/files" \
     BOOKS_SECRET_STORE=memory BOOKS_MERCURY_SCHEDULER=off \
     BOOKS_MERCURY_ENV_FILE="$HOME/ofx-walkthrough-data/no-env-file.env" \
     BOOKS_MERCURY_BASE_URL=http://127.0.0.1:9/api/v1 BOOKS_AI_PROVIDERS=fake
   [ "$BOOKS_PORT" = 5191 ] && [ -n "$BOOKS_DATA_DIR" ] && [ "$BOOKS_DATA_DIR" != "${BOOKS_DATA_DIR#$HOME/ofx-walkthrough-data/}" ] && [ -n "$BOOKS_FILES_DIR" ] && [ "$BOOKS_FILES_DIR" != "${BOOKS_FILES_DIR#$HOME/ofx-walkthrough-data/}" ] || { echo "refusing: set BOOKS_PORT=5191, BOOKS_DATA_DIR and BOOKS_FILES_DIR to the copy"; exit 1; }
   npm start
   ```

4. **The agent writes a made-up bank file**, from the branch copy:
   `mkdir -p "$HOME/ofx-walkthrough-files" && node -e 'import("./apps/books-local/e2e/synth-files.ts").then(async (m) => { const f = await m.statementFiles(); await require("node:fs/promises").writeFile(process.env.HOME + "/ofx-walkthrough-files/" + f.checkingQbo.name, f.checkingQbo.buffer); })'`
5. **The owner** opens `http://127.0.0.1:5191`, adds a new test bank account, and brings in
   `$HOME/ofx-walkthrough-files/everyday-checking-2026-01.qbo` under **Bank account statement**. Check:
   - the words on the chooser and the upload step name the bank's QuickBooks file;
   - the "Check this file" panel asks to check the account, and posting waits for it;
   - the tie-out: on this first import the beginning is unknown, so type it, then apply the starting-balance fix the
     review offers (R4), or a later file for the account comes out "Off by";
   - **Add**, then bring the same file in again ("You uploaded this file on …", every row a duplicate);
   - **Undo**, and the Help entry "Bank's QuickBooks file".
6. **Stop the server by its PID** (the owner, or the agent with the owner's one-time OK). Then delete
   `$HOME/ofx-walkthrough-copy`, `$HOME/ofx-walkthrough-files` and, when the owner is done, `$HOME/ofx-walkthrough-data`.

## Backlog

- **A pre-upload peek** that suggests the account before the owner picks it (R5).
- **"Forget this file's account"**: a button to drop the remembered account for a bank file (R5, R6).
- **An index on `import_rows.bank_ref`**, if FITID dedupe gets slow on large books (R8).
- **Whether a Mercury `.qbo` FITID equals the Mercury API id**, which would let a bank file and the Mercury sync
  match by id.
- **Real banks' `DTASOF` habits:** check which banks date their ending balance inside the statement, after it, or at
  the prior day's close (R4).
- **Which real banks hit `startsMidDay`** (GMT-written local midnight, or bounds stamped with the download time; R20),
  so their owners type both balances on every file.
- **Reading UTF-16 bank files** (R19).
- **An owner-confirmed "The signs are reversed: flip them" action** for card files (R10; today the owner discards the
  file and uses the CSV).
- **Letting a refused bank file be read again** without "Discard this try" (R5).
- **Key the account hash** (R6): an HMAC with a per-install secret (local) or a per-company secret (hosted H5), so a
  copy of the books (a backup, or the hosted database) can't be used to recover account numbers from the hash and the
  last 4. Accepted for now: the local books already hold the owner's full statements.
- **Nested same-name unknown wrappers** such as `<X><A>1</A><X><B>2</B></X></X>` are misread by the tokenizer (found
  in the Task 3 review; documented in the tokenizer, no real bank file known to do it).
- **The tokenizer's timing tests** (long whitespace runs, wrapper promotion; Task 3 fix 99ca403) could flake under
  heavy machine load; widen their bounds or move them to a benchmark if they do.
- **Export core's bank-file name pattern** from `CORE/import/stage.ts` so the server route reuses it instead of its
  own copy (Task 9).
- **A CSV-then-`.qbo` overlap e2e test** (optional in Task 13, not added).
- **Install Playwright's Chromium on this machine** and re-run e2e as written (R26).
- **Hide the "Read with AI" action for bank-file batches** in `ReadProblem` outright, instead of relying on the server
  never offering it (Task 10).

## Test counts

Task 15 Step 1, 2026-12-19, on `feature/ofx-import` at `00cec77` (before this outcome commit), against the baseline
taken on this branch before Task 1. Every run exited 0.

| Suite | Baseline | Now | Change |
|---|---|---|---|
| core (`npm test`) | 1400 passed, 2 skipped (101 files + 1 skipped) | 1652 passed, 0 failed, 2 skipped (108 files + 1 skipped) | +252 |
| core on the hosted driver (`npm run test:pg -w @maslow/books-core`) | 1400 passed, 2 skipped | 1652 passed, 0 failed, 2 skipped (108 files + 1 skipped) | +252 |
| ui | 1101 (69 files) | 1110 passed, 0 failed (69 files) | +9 |
| local | 431 (32 files) | 443 passed, 0 failed (32 files) | +12 |
| e2e | 127 | 128 tests: 127 passed, 1 failed (workflows #8, R26) | +1 |
| `npm run typecheck` | exit 0 | exit 0 | |
| `npx biome check packages apps scripts biome.json package.json` | clean | clean (769 files) | |

- The two core skips are the real-export parity test (`parity.real.test.ts`) and the two-migrations-at-once test in
  `migrate.test.ts`, which needs a real Postgres server. `test:pg` needs no outside server: it runs an in-memory
  PGlite behind a socket.
- e2e was not re-run in Step 1. The figure is Task 13's run (`78ad04a`, system Chrome channel, R26); the whole-branch
  review fixes after it changed core and UI code but no e2e file. Re-run it on Playwright's Chromium before merge.
- Core ran 847 s under a load average near 68; no timeout failures.
- **Not yet copied** into `CLAUDE.md` or `docs/project-history.md`: H2a merges first, and the counts are re-taken after
  this branch rebases onto it (see Owner steps, item 4).
