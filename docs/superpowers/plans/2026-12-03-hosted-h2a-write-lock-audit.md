# Hosted H2a: per-business write lock audit

**Read at:** `161ddb6`. Paths are under `packages/books-core/src` unless they start with `apps/`.
**Method:** every `db.transaction`, every insert, update and delete (Drizzle and raw SQL), and every caller of
`loadWritableCompany` and `loadMercuryCompany` was read, then checked again from scratch by a second reader. Nothing was
run. The interleavings are reasoned from Postgres
READ COMMITTED rules, so the concurrency tests in section 9 must prove the important ones.

## 1. The rule

**Every transaction that writes a business's rows takes that business's `companies` row lock as its first statement,
before any read its result depends on and before any other row lock.** The lock is `FOR NO KEY UPDATE`: one writer per
business, while child inserts (which take `KEY SHARE` on `companies` through their foreign key) and plain reads carry
on. Under READ COMMITTED each later statement sees what the previous writer committed, so anything read after the lock
is current and anything read before it may be stale. A read made outside the transaction counts as a read before the
lock. The lock lasts until the outermost transaction ends, so it is never held across a network call, an AI call or file
storage, and one transaction locks at most one business. Append-only rows and single atomic statements that decide
nothing from earlier reads may skip it, and section 3 says which and why.

## 2. Which loader to use

Do not put `.for("no key update")` in `loadCompany`: it also serves the read paths, `getCloseDate` and `lockedThrough`.
Do not only put it in `loadWritableCompany` either: the importer needs the lock on a mirror, which that function
refuses, and several functions must answer `NOT_FOUND` for the record before `READ_ONLY_COMPANY` for the mirror
(`test/edit.test.ts:164-171`). Split `ledger/company-state.ts` like this:

| Function | Locks | Use |
|---|---|---|
| `loadCompany(db: DbOrTx, id)` | No | Reads, as today. Make an unknown id a `NotFoundError` (today a plain `Error`, so a 500); `renameCompany`, `completeOnboarding` and `setBooksStartDate` answer 404 today and must keep doing so once the lock is first |
| `lockCompany(tx: Tx, id): CompanyState` (new) | **Yes** | The first statement of a write transaction. No kind check |
| `assertWorking(state, id)` (new, no query) | No | The mirror refusal, at the point where it happens today |
| `loadWritableCompany(tx: Tx, id)` | **Yes** | `lockCompany` then `assertWorking`. Existing callers that already call it first don't change |
| `assertWritableCompany(db: DbOrTx, id)` (new) | No | "Is it writable?" outside a transaction, before AI or network work, and in previews. It returns the `CompanyState` |
| `loadMercuryCompany(tx: Tx, id)` | **Yes** | `loadWritableCompany` plus the demo check |
| `assertMercuryCompany(db: DbOrTx, id)` (new) | No | The same checks, unlocked |

**Type the locking functions `Tx`, not `DbOrTx`.** `BooksDb` has no `rollback`, so it is not assignable to `Tx`, and
every call in section 4 becomes a compile error. `detectInTransaction`, `planCardPaid` and `writeCloseDate` then need
`Tx` too; `writeCloseDate` becomes `lockCompany` plus the update.

"Lock first" below means: make `await lockCompany(tx, companyId)` the first statement of the transaction and keep the
other checks in their present order, using its result in place of the later `loadWritableCompany`.

## 3. Every write transaction

**Verdicts.** OK: locks before its dependent reads. LATE: reads (or writes) first, then locks. NO LOCK: never takes it.
OUTSIDE TRANSACTION: calls the loader on `db`, where the lock is released at once; those calls are in section 4, so a
function that checks outside and then writes has a row in each section. File:line is the function; the lock or the
offending read is in the text. "Leave" means no change is needed. OK rows become safe once the loader locks.

### Ledger and company

| Function | File:line | Verdict | Two writers today, or after a bare one-line fix | Fix |
|---|---|---|---|---|
| `postEntry` | `ledger/post.ts:26` | OK | Today an entry can post into a month being locked | Leave (`:36` is first) |
| `recategorizeEntry` | `ledger/edit.ts:325` | LATE | `bankAndOtherLines` reads the entry (`:264`) before the lock (`:265`). Lines are read after it, so they are safe, but the date, method and review status are stale: a moved date passes the closed check in code (the trigger still catches it), and the returned snapshot makes Undo restore the wrong state | Lock first in `bankAndOtherLines`; then `loadEntryRow`, `assertWorking`, `assertDateOpen`. `guardEditable` takes the state instead of loading it |
| `restoreCategorization` | `ledger/edit.ts:372` | LATE | The same path: an Undo overwrites a newer choice and audits the wrong "before" | Fixed by the row above. Whether an old Undo should refuse after a newer edit is a product question, not a lock one |
| `setReviewStatus` | `ledger/edit.ts:413` | LATE | Rows are read at `:423-429`, the lock is at `:431`. A row another writer just changed is skipped, or audited with the wrong "before"; one deleted meanwhile is counted as updated | Lock first; keep NOT_FOUND before the mirror check |
| `updateManualEntry` | `ledger/edit.ts:489` | LATE | `loadManualEntry` reads the entry (`:467`) before the lock (`:468`). **The doubled-lines bug is fixed by the lock alone**, because the old lines are read at `:472`. Still wrong: updating an entry the other writer deleted inserts lines for a missing entry, a raw foreign-key 500 | Lock first in `loadManualEntry` |
| `deleteManualEntry` | `ledger/edit.ts:531` | LATE | The second of two deletes finds a stale entry, removes nothing and writes a second `entry.delete` audit row | Same fix |
| `setCloseDate` | `ledger/close.ts:35` | OK | Today two changes can pass the taxes-filed floor against old values | Leave |
| `reopenBooks` | `ledger/close.ts:47` | OK | As above | Leave |
| `setTaxesFiledThrough` | `ledger/close.ts:74` | OK | Today the filed date can end up after a close date another writer moves back | Leave |
| `writeCloseDate` | `ledger/company-state.ts:33` | NO LOCK | Safe under `setCloseDate`. From the importer it reads the close date unlocked (`:35`) | Use `lockCompany` inside |
| `setBooksStartDate` | `ledger/books-start.ts:71` | NO LOCK | `lockOf` (an unrelated name: it is a plain select) finds no entries, a post commits, and the start date moves after entries exist | Lock first in `setBooksStartDate`, not in `lockOf`, which the GET status shares |
| `postPriorPeriodCorrection` | `ledger/corrections.ts:48` | OK | Today the default date can land in a month just locked | Leave |
| `applyLedgerUpserts` via `upsertLedgers` | `ledger/upsert.ts:157`, `ledger/chart.ts:40` | NO LOCK | The transaction inside reads the whole chart (`:210`) after the outside check has let the lock go. Two upserts of one code end in a raw unique error; two parent moves can make a cycle that neither check sees | Wrap `upsertLedgers` in `db.transaction` with `loadWritableCompany(tx)` first. `applyLedgerUpserts` stays lock-free: its other callers hold the lock. Nothing in the app calls `upsertLedgers` (the importer uses the inner one) |
| `createLedger` | `ledger/chart-edit.ts:14` | OK | Today two creates of one code: raw unique error | Leave |
| `updateLedger` | `ledger/chart-edit.ts:42` | LATE | The row is read at `:50`, the lock is at `:55`. A patch that omits name, type or side writes the stale values back, undoing the other edit | Lock first, then the row, then `assertWorking` |
| `archiveLedger` | `ledger/chart-edit.ts:80` | LATE | The row is read at `:82`, the lock is at `:87`. Two archives audit twice. The children and balance checks come after the lock, so they are safe | Lock first |
| `createCompany` | `ledger/company.ts:69` | NO LOCK | None: nobody can see the row until it commits | Leave. In H2 write the owner's membership in the same transaction |
| `renameCompany` | `ledger/company.ts:158` | LATE | The summary is read at `:166`, the lock is at `:167`. Two renames audit the wrong "before"; renaming back to the old name is dropped as "no change" | Lock first, then `companySummary` (needs the 404 above) |
| `completeOnboarding` | `ledger/company.ts:184` | LATE | Read at `:186`, lock at `:187`: two calls set the date and audit twice | Lock first |
| `approveEarlierOwnerPicks` | `ledger/owner-picks.ts:17` | LATE | The picks are read on `db` (`:28`), then approved by `setReviewStatus`. A row changed to a rule's category in between is approved anyway; one deleted or locked in between fails the whole batch | Leave. It runs only in the local app, before the server listens, so there is no second writer, and it must not run when hosted (section 8) |

### Settings, profile, demo

| Function | File:line | Verdict | Two writers today, or after a bare one-line fix | Fix |
|---|---|---|---|---|
| `updateAiSettings` | `settings/app-settings.ts:90` | NO LOCK | App-wide JSON, read at `:94` and written whole: one of two patches is lost. A business lock can't help, because the row isn't a business's | Insert the row with on-conflict-do-nothing, then select it `FOR UPDATE` before reading; insert the defaults, so a patch that changes nothing still reads the same. Never lock every business here. The hosted spec makes these settings per business; then use `lockCompany` |
| `setProviderKey` | `settings/app-settings.ts:111` | NO LOCK | The upsert's own row lock orders two saves, but the secret store is called inside the transaction (section 6) | Leave until settings are per business |
| `removeProviderKey` | `settings/app-settings.ts:135` | NO LOCK | A remove racing the first save can leave a "last 4" with no secret. Rare, and saving again repairs it | Same |
| `markOwnerPicksBackfilled` | `settings/app-settings.ts:172` | NO LOCK | One JSON array shared by all businesses: two instances lose each other's mark, so a later backfill approves again | Leave: the same local startup job |
| `updateBusinessProfile` | `profile/business-profile.ts:65` | OK | Today a lost update of other fields | Leave |
| `resetDemo` | `demo/reset.ts:84` | NO LOCK | It deletes from about 40 tables and takes the company row last. A live writer holding the lock and waiting on one of those rows is a **deadlock**; a child inserted meanwhile makes the final delete fail | Make the first select `.for("update")`, the one place for the stronger lock: the delete needs it, and it stops child inserts at once (every `company_id` has a foreign key to `companies`). A second reset that waited then finds no row and answers NOT_FOUND; `openDemo` (`apps/books-local/server/routes/companies.ts:33`) should treat that as already reset |
| `createDemoBusiness` | `demo/seed.ts:201` | NO LOCK | `findDemoCompany` (`:208`) then create: two clicks build two demos. There is no business to lock yet | Per-user demo work in H2: a unique key on the demo's owner, or `pg_advisory_xact_lock` around find and create. Each later step is its own locked transaction |
| `findMercuryCompany` | `cli.ts:66` | NO LOCK | One autocommit update of `mercury_role`, from a CLI that holds the data folder's file lock | Leave. Local only |

### Imports

| Function | File:line | Verdict | Two writers today, or after a bare one-line fix | Fix |
|---|---|---|---|---|
| `stageRows` (`createBatch`) | `import/stage.ts:241` | OK | Today two staged batches don't see each other's rows as duplicates | Leave (`:191` is first) |
| `stageStatement` | `import/stage.ts:308` | LATE | `earlierBatchOf` (`:322`) runs on `db`, before reading the file. Two uploads of one file both pass and stage two batches; the second's rows are flagged as duplicates, so nothing doubles unless the owner overrides it | Check again inside the final transaction (`:344`): lock, `earlierBatchOf(tx)`, return the earlier batch if there is one, else `createBatch`. The pre-check at `:316` becomes `assertWritableCompany(db)` |
| `acknowledgeSkipped` | `import/edits.ts:77` | OK | Today it can acknowledge a batch being posted | Leave. `editing` (`:46`) locks first for all six here |
| `setBalances` | `import/edits.ts:91` | OK | Today balances can change under a post that already checked them | Leave |
| `editRow` | `import/edits.ts:146` | OK | Today a row can change after it posted | Leave |
| `addRow` | `import/edits.ts:170` | OK | Today two rows get one index, or a row joins a posted batch | Leave |
| `setTransfer` | `import/edits.ts:209` | OK | Today one counterpart is chosen twice | Leave |
| `categorizeGroup` | `import/edits.ts:295` | OK | Today it can race a post | Leave |
| `saveProfile` | `import/csv/profiles.ts:66` | NO LOCK | Safe inside `applyMapping`. Called alone (it is exported) two saves insert two profiles: the index is not unique | `loadWritableCompany(tx)` first |
| `applyMapping` | `import/csv/profiles.ts:203` | OK | The file bytes are read before the lock, but a stored file never changes, and the batch is loaded again after it (`:215`) | Leave |
| `reextractWithAi` | `import/ai/statement.ts:206` | OK | Two transactions, each locking first, with the AI call between them and no lock held. The second repeats both checks. **The pattern for every AI or network write** | Leave. The first may use `assertWritableCompany`, since the second decides |
| `postBatch` | `import/post.ts:180` | OK | Today the same statement posts twice | Leave: `assertCanPost` locks at `:128`, before the batch at `:129`. The second post gets `BATCH_NOT_STAGED` |
| `undoBatch` | `import/undo.ts:105` | LATE | Batch, entries and corrections are read at `:112-118`, the lock is at `:39`. The second undo still sees `posted`: it lowers the rule counts twice, moves re-pointed entries back over anything newer and audits twice. A correction added in between makes the delete fail on its foreign key | Lock first, then load; pass the state to `assertUndoable` |
| `discardBatch` | `import/undo.ts:147` | OK | Today it can discard a batch being posted | Leave |
| `dismissHeldRow` | `import/held.ts:100` | OK | Today it can dismiss a row being corrected | Leave: `loadHeldRow` locks at `:67`, before its reads |
| `postHeldRowAsCorrection` | `import/held.ts:136` | OK | Today a double click posts two corrections | Leave: same lock. The plain `loadCompany` at `:147` runs under it |
| `importMercuryExport` | `import/mercury-export/load.ts:112` | NO LOCK | `companyCloseDate` uses the plain loader (`:676`), and the run sets `books.bypass_lock`, so the trigger doesn't protect it either. Against an edit it compares and loads over moving data; two runs collide on unique keys | In `companyCloseDate` use `lockCompany`, **not** `loadWritableCompany`: a mirror is a valid target |

### Rules and categorizing

| Function | File:line | Verdict | Two writers today, or after a bare one-line fix | Fix |
|---|---|---|---|---|
| `saveRule` | `rules/rules.ts:137` | OK | Today equal priorities, lost edits | Leave |
| `deleteRule` | `rules/rules.ts:167` | OK | Today a double audit | Leave |
| `reorderRules` | `rules/rules.ts:184` | OK | Today a mixed order | Leave |
| `applyRuleToExisting` | `rules/apply.ts:158` | LATE | The rule (`:164`) and its matches (`:166`) are read on `db`. After the lock only "still unreviewed" is checked, so a row someone categorized without reviewing it is **overwritten by the rule**; a rule edited meanwhile applies its old category; one match that now pays an invoice fails the whole run | Move `listRules` and `matchingExisting` inside, after the lock; widen `matchingExisting` and `listTransactions` to `DbOrTx`. Then drop the `still` query |
| `writeEntry` (from `categorizeWaiting`) | `categorize/categorize.ts:75` | LATE | `stillWaiting` takes `FOR UPDATE OF e` (`categorize/waiting.ts:93`) and only then the business lock: **a deadlock** with any writer that holds the business and needs that entry (section 5) | `loadWritableCompany(tx)` before `stillWaiting`. Drop `for update of e` (every writer of an entry now holds the business lock) or keep it, in that order |
| `categorizeEntries` | `categorize/owner-pick.ts:89` | LATE | `bankTotals` (`:97`) is read before the first lock. If Mercury's change to an amount lands in between, the splits don't balance and the pick is refused for no visible reason | Lock first, with `lockCompany`: NOT_FOUND still comes before the mirror refusal |
| `undoCategorizeEntries` | `categorize/owner-pick.ts:113` | LATE | The first entry is read before the lock, as in `restoreCategorization` | Lock first, with `lockCompany` |

### Tags, accounts, reconciling, closing, cleanup

| Function | File:line | Verdict | Two writers today, or after a bare one-line fix | Fix |
|---|---|---|---|---|
| `createTagGroup` | `tags/tags.ts:90` | OK | Today duplicate names | Leave |
| `renameTagGroup` | `tags/tags.ts:114` | OK | Same | Leave |
| `deleteTagGroup` | `tags/tags.ts:140` | OK | Today a tag joins the group being deleted: raw foreign-key error | Leave |
| `createTag` | `tags/tags.ts:161` | OK | Today duplicate names | Leave |
| `updateTag` | `tags/tags.ts:205` | OK | Today lost edits | Leave |
| `deleteTag` | `tags/tags.ts:230` | OK | Today a tag in use fails with a raw error | Leave |
| `setEntryTags` | `tags/tags.ts:361` | OK | Today duplicate inserts | Leave |
| `createSourceAccount` | `accounts/source-accounts.ts:237` | OK | Today two accounts pick one ledger code: raw unique error | Leave |
| `updateSourceAccount` | `accounts/source-accounts.ts:388` | LATE | The row is read at `:396`, the lock is at `:401`. The patch is compared with the stale row, so setting a value back is dropped as "no change". The opening balance is read after the lock, so it is safe | Lock first |
| `setTypedStatementBalance` | `reconcile/reconcile.ts:112` | OK | Today it can drop a mark being made | Leave: `begin` (`:66`) locks first for all three |
| `markReconciled` | `reconcile/reconcile.ts:173` | OK | Today it can mark a month whose books are changing | Leave |
| `unmarkReconciled` | `reconcile/reconcile.ts:210` | OK | As above | Leave |
| `autoMarkReady` | `reconcile/auto-mark.ts:54` | LATE | The periods and the owner's unmarks are read on `db` (`:59-66`). `markReconciled` re-checks the balance but not "the owner just unmarked or marked it", so the sync re-marks an unmarked month, or puts its name over the owner's | Add an `auto` option to `markReconciled`: after `begin`, return without writing if the row is already marked or the latest unmark has this balance |
| `setTaskStatus` | `cleanup/lifecycle.ts:59` | LATE | The task is read at `:67`, the lock is at `:72`, and its whole `detail` is written back: what another writer just added (`paidCard`, `resolvedByCorrection`, new amounts) is **lost** | Lock first, then the task, then `assertWorking` |
| `detectCleanupTasks` | `cleanup/detectors.ts:290` | OK | Today two runs fight over auto-resolve | Leave: `detectInTransaction` locks at `:300` |
| `recordCardPaid` | `cleanup/card-payments.ts:724` | OK | Today a double click posts two corrections | Leave: `planCardPaid` locks at `:615`; give it the state for the preview (section 7) |
| `closeBooks` | `close/checklist.ts:280` | OK | Today a post slips between the checklist and the lock | Leave |
| `closeChecklist` | `close/checklist.ts:232` | LATE | A GET that writes tasks. The close date is read at `:240`, the lock comes at `:241`, so the window can be old | Section 7 |
| `firstClosableDate` | `close/checklist.ts:258` | LATE | The same, at `:266-267`, from `GET /needs-you` | Section 7 |

### Invoices and tax

| Function | File:line | Verdict | Two writers today, or after a bare one-line fix | Fix |
|---|---|---|---|---|
| `matchInvoicePayment` | `invoices/match.ts:224` | OK | Today two deposits on one invoice lose one update of `remainingCents` | Leave: `loadMatchable` locks at `:80` |
| `unmatchInvoicePayment` | `invoices/match.ts:293` | OK | Today a double unmatch adds the money back twice | Leave |
| `autoMatchInvoices` | `invoices/auto-match.ts:70` | LATE | The certain pairs and "the owner hasn't decided" (`appMayRebook`) are read on `db` (`:72`). The match re-checks the invoice and deposit, not the owner's decision, so a category the owner just chose is replaced | In `matchInvoicePayment` with `method = "auto"`, after the lock, re-read the entry's review status and method and refuse if the owner decided |
| `updateTaxMoneySettings` | `tax/tax-money.ts:260` | OK | Today a wrong audit "before" | Leave |
| `setInstallmentPaid` | `tax/tax-money.ts:300` | OK | Same | Leave |
| `setLedgerTaxLine` | `tax/mapping.ts:291` | OK | Today a year's choice survives an every-year change | Leave |
| `savePayee` | `tax/payees.ts:248` | OK | Today mixed aliases or a raw unique error | Leave |
| `revealTin` | `tax/payees.ts:268` | NO LOCK | It writes only an audit row | Leave: append-only, and it must work on the mirror |
| `buildCpaPackage` | `tax/package.ts:344` | NO LOCK | Only an audit row (`:372`), after the files are built. Its many reads can straddle another write, so two files may disagree; the write lock is the wrong tool | Leave. If it matters, read in one REPEATABLE READ, READ ONLY transaction |

### Receipts, files, AI runs

| Function | File:line | Verdict | Two writers today, or after a bare one-line fix | Fix |
|---|---|---|---|---|
| `markUnread` | `receipts/receipts.ts:54` | NO LOCK | A bare update after the AI call. If someone attached or dismissed the receipt meanwhile, its status returns to `needsReview` **with the attachment still there** | A transaction: lock, reload the row, and skip the write if it is now `matched`, became `dismissed` since the read began, or its `extraction` changed since then. **Not "skip if `dismissed`":** Read again is offered on a dismissed receipt (`books-ui` `ReceiptCard.tsx`), and must keep working |
| `storeReading` | `receipts/receipts.ts:62` | NO LOCK | The AI's fields replace what the owner typed while it was reading, or change a receipt already attached | The same three checks (pass in the status and `extraction` from when the read began). Don't compare the status alone: recovery moves `extracting` to `needsReview` under a slow read, and that reading is still good |
| `recoverInterruptedReceipts` | `receipts/receipts.ts:145` | NO LOCK | One atomic update. Without `only` it covers every business in one transaction, and when hosted it would reset reads still running on another instance | With `only`: lock that business first. The global form is for local startup only (section 8) |
| `auditFailedRead` | `receipts/receipts.ts:174` | NO LOCK | Audit row only | Leave: append-only |
| `insertReceipt` | `receipts/receipts.ts:187` | NO LOCK | The unique (business, file) key settles a double upload | Leave: one guarded insert and its audit row |
| `updateReceipt` | `receipts/receipts.ts:285` | OK | Today lost edits. Its `settleMatch` runs in a second transaction | Leave |
| `dismissReceipt` | `receipts/receipts.ts:312` | OK | Today it can dismiss a receipt being attached | Leave |
| `attachReceipt` | `receipts/attach.ts:48` | OK | Today one receipt can attach to two entries | Leave |
| `detachReceipt` | `receipts/attach.ts:67` | OK | Today it can race an attach | Leave |
| `settleMatch` | `receipts/attach.ts:93` | NO LOCK | It reads the receipt and candidates, then attaches: it can attach one the owner just dismissed, or add a second attachment. Its insert into an entry being undone makes that undo fail on a foreign key | `loadWritableCompany(tx)` first. It runs after the AI call, in its own transaction, so nothing slow is under the lock |
| `applySuggestedCategory` | `receipts/attach.ts:127` | LATE | The receipt is read at `:129`, the lock is at `:110` (`categoryTarget`). If the receipt moved to another entry, the **wrong entry** is recategorized | Lock first |
| `FileStore.put` | `files/store.ts:87` | NO LOCK | The unique (business, sha256) key and on-conflict-do-nothing settle it | Leave. Never call it under the lock: it writes a file, and later Blob storage |
| `recordRun` | `ai/run.ts:61` | NO LOCK | An insert after the AI call | Leave: append-only |

### Mercury

| Function | File:line | Verdict | Two writers today, or after a bare one-line fix | Fix |
|---|---|---|---|---|
| `storeToken` | `mercury/token.ts:75` | OK | Today two saves can mix row and secret. The secret store is called under the lock (`:101`) | Leave the order; see section 6 before H3 |
| `removeMercuryToken` | `mercury/token.ts:149` | OK | As above (`:171`) | Same |
| `testMercuryConnection` (its write) | `mercury/org.ts:108` | NO LOCK | After the network probe it writes "connected" over a token removed or replaced meanwhile | `loadMercuryCompany(tx)` first, and write only if `tokenLast4` and `connectedAt` are unchanged since before the probe |
| `applyMercuryProfile` | `mercury/org.ts:200` | OK | Today mixed fields | Leave |
| `refreshMercuryAccounts` (its write) | `mercury/accounts.ts:293` | OK | Two refreshes: the later listing wins, which is harmless | Leave: it locks at `:294` and reads the stored rows again |
| `proposeMapping` | `mercury/accounts.ts:424` | LATE | `unmapped` is read at `:432`, before the network calls, and its stale rows are written at `:441-446`. A mapping the owner confirmed in between is **reset** to auto or to a suggestion | After the lock (`:438`) read the rows again and skip any that no longer `awaitsMapping` |
| `confirmMapping` | `mercury/accounts.ts:506` | OK | Today two accounts can map to one | Leave |
| `detectCardSign` (`store`) | `mercury/card-sign.ts:210` | NO LOCK | The sign is worked out from the old source account over the network, then stored over one just remapped: later rows post with the **wrong sign** | Lock, reload the account, and skip if `sourceAccountId` or `cardSign` changed since `:248` |
| `signGate` (`markVerified`) | `mercury/sign-gate.ts:42` | NO LOCK | It can mark a sign verified after a remap cleared it, which opens auto-posting | Lock, reload, and write only if the source account and sign equal `a`'s and `tiesOut` (run on `tx`) still holds. Return whether it wrote: `signGate` (`:81-82`) must put a refused account in `awaiting`, not `postable` |
| `run` (the run row) | `mercury/sync.ts:265` | NO LOCK | One insert (`:266`) | Leave: append-only. Cross-instance exclusion is in section 8 |
| `resolveSyncStart` | `mercury/sync.ts:217` | NO LOCK | Reads the connection and the latest exported entry, then writes `syncStart`: against an import it can store an old day | `loadMercuryCompany(tx)` first |
| `recordCategorize` | `mercury/sync.ts:373` | NO LOCK | It reads and rewrites the counts of its own run; no other code touches a finished run | Leave: one owner per row |
| `finish` | `mercury/sync.ts:570` | LATE | It updates the run, the statements, the sync state and the connection, then locks at `:615`: **a deadlock** (section 5). `storeStatementChecks` also uses each account's ledger from before the network reads, and the connection is set to "connected" (or "unauthorized") even if the token was removed or replaced during the run | `loadWritableCompany(tx)` first, on failed runs too. Drop the checks of accounts whose mapping or sign changed. Write the connection status only if `tokenLast4` and `connectedAt` are as when the run began |
| `applyTransitions` | `mercury/sync-store.ts:170` | LATE | `knownTxns` is read at `:172` and `unstage` updates rows at `:184`, both before `stageRows` locks: stale states, and **a deadlock** with any import edit. With nothing to stage it never locks, so a row can be excluded while it posts. The accounts, and the sign already applied to each amount, are from before the fetch: after a remap the rows are staged on the **old account with the old sign** | `loadWritableCompany(tx)` first. Then load the Mercury accounts again and leave out the snapshots booked to (`bookTo`) an account whose source account or `cardSign` changed. Nothing is recorded for them, so the next sync reads them again |
| `reconcile` (sync) | `mercury/sync-store.ts:245` | NO LOCK | Outcomes are read at `:247`, then written. If an undo lands in between, its `pending` is overwritten with `posted`, and the last statement turns that into `skipped`: **the transaction never comes back to the sync** | `loadWritableCompany(tx)` first |
| `applyMercuryChange` | `mercury/changes.ts:101` | OK | Today a double click posts two reversals | Leave: it locks at `:103` |
| `seedOne` (from `seedStartingBalances`) | `mercury/seed-opening.ts:152` | LATE | "No starting balance, no lines, not seeded before" is read on `db` (`:188-193`), and `updateSourceAccount` replaces whatever is there: a starting balance the owner types in between is **deleted** | In `seedOne`: lock first, then check all three again, and that the Mercury account still has this source account and sign; return false if any changed |
| `stopPull` | `mercury/books-pull.ts:141` | NO LOCK | A read-then-write day counter (`:147-150`): two syncs can miscount, and three counted days end Books for good | `loadMercuryCompany(tx)` first |
| `recordBooksPullError` | `mercury/books-pull.ts:158` | NO LOCK | It can write an error over another run's good result. Display only | Same |
| `pullMercuryBooks` (its write) | `mercury/books-pull.ts:193` | NO LOCK | Upserts ordered by the API reply: two runs can deadlock on rows | Same |
| `backfillFromMirror` (its write) | `mercury/books-pull.ts:280` | NO LOCK | It can overwrite a row the daily pull just stored ("missing" was read at `:266`) | Lock the **working** business only, then read the mirror rows inside. CLI only |
| `useMercuryCategorization` | `mercury/shadow.ts:280` | OK | Today it races a recategorize | Leave |
| `keepOurs` | `mercury/shadow.ts:295` | OK | None worth naming | Leave |
| `storeReads` (both statement loaders) | `mercury/statement-history.ts:166` | LATE | It locks at `:179`, but every statement carries the ledger and sign from before the network reads. After a remap it stores balances against the **old** ledger | After the lock, load the Mercury accounts again and drop reads whose source account, ledger or sign changed, **with their `fullLoads` marks**: a mark kept without its statements means that history is never read if the account is mapped back |
| `syncMercuryInvoices` (audit) | `mercury/invoices-sync.ts:100` | NO LOCK | Audit row only (`:108`) | Leave: append-only |
| `applyInvoicing` (from `runInvoiceSync`) | `mercury/invoices-sync.ts:247` | NO LOCK | It sums the applied payments and writes `remainingCents` and `status` (`booksFigures`, `:462`). A match that commits in between is lost, so a **paid invoice looks open and can be paid again** | `loadMercuryCompany(tx)` as its first statement. All the fetching is done before it (`:132`). Two invoice syncs at once are in section 8 |

### Code inside somebody else's transaction (not counted)

These inherit the caller's lock and must not be called without it: `uncategorizedLedger`, `analyzeBatch`,
`refreshOtherBatches`, `reanalyzeOtherBatches`, `insertRows`, `replaceRows`, `replaceReading`, `settleTransfer`,
`repointToClearing`, `reverseRepoints`, `resyncMercuryRows`, `addRuleHits`, `recordRuleCategory`,
`releaseEntryReceipts`, `resolveCorrectedTasks`, `detectInTransaction` (locks again, harmlessly), `retireKinds`,
`storeStatementChecks`, `storeCategorizations`, `recordPull`, `flagBookedDifferences`, `settleHandled`, `reopenRaised`,
`leaveOpeningRows`, `clearMirror`, `removeDroppedLedgers` and `writeAudit`. A lock taken in a savepoint
(`db.transaction` on a `Tx`) lasts until the outer transaction ends, unless that savepoint rolls back. No code here
catches a failed savepoint and carries on in the same transaction; keep it that way.

These orchestrators write only through the rows above: `categorizeWaiting`, `autoPost`, `seedStartingBalances`,
`loadMercuryStatementHistory`, `loadNewStatements`, `syncMercury`, `uploadReceipt`, `extractReceipt`, `addReceipts`.
`autoPost` reads the review on `db`, but `postBatch` computes the same blockers again under the lock and a refusal is
already handled, so it can stay.

## 4. Checks outside any transaction

Here the lock is taken and dropped in one statement. It protects nothing, and it makes the caller wait behind a long
import just to learn that the business is writable. **All of them should use the non-locking check; none should become a
locking transaction, because most are followed by a network or AI call.**

| Call site | Followed by | Verdict | Fix |
|---|---|---|---|
| `upsertLedgers`, `ledger/chart.ts:46` | Its own write transaction | OUTSIDE TRANSACTION | The exception: wrap it in a transaction and lock (section 3) |
| `uploadReceipt`, `receipts/receipts.ts:222` | File storage, then AI | OUTSIDE TRANSACTION | `assertWritableCompany(db)` |
| `extractReceipt`, `receipts/receipts.ts:247` | AI | OUTSIDE TRANSACTION | `assertWritableCompany(db)`. The status check at `:249` is repeated by the `storeReading` fix |
| `testProviderRun`, `ai/run.ts:145` | AI | OUTSIDE TRANSACTION | `assertWritableCompany(ctx.db)` |
| `syncMercury`, `mercury/sync.ts:139` | The whole sync | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `runInvoiceSync`, `mercury/invoices-sync.ts:128` | Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `refreshMercuryAccounts`, `mercury/accounts.ts:290` | Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `proposeMapping`, `mercury/accounts.ts:430` | Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)`, which must return `closeDate` |
| `detectCardSign`, `mercury/card-sign.ts:247` | Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `seedStartingBalances`, `mercury/seed-opening.ts:187` | Reads, then `seedOne` | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `pullMercuryBooks`, `mercury/books-pull.ts:176` | Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `backfillFromMirror`, `mercury/books-pull.ts:260` | Reads of the mirror | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `testMercuryConnection`, `mercury/org.ts:103` | Secret store, Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `importTokenFromEnvFile`, `mercury/token.ts:139` | Reading a file | OUTSIDE TRANSACTION | `assertMercuryCompany(db)`; `storeToken` locks |
| `loadMercuryStatementHistory`, `mercury/statement-history.ts:223` | Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `loadNewStatements`, `mercury/statement-history.ts:257` | Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `runNow`, `apps/books-local/server/mercury-scheduler.ts:63` | Secret store, the sync | OUTSIDE TRANSACTION | `assertMercuryCompany(db)`; export it from the package |
| `POST /mercury/statements/load`, `apps/books-local/server/routes/mercury.ts:203` | Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |
| `POST /invoices/sync`, `apps/books-local/server/routes/mercury.ts:247` | Mercury | OUTSIDE TRANSACTION | `assertMercuryCompany(db)` |

## 5. Lock order

A **read** before the lock gives stale data. A **write or row lock** before it can deadlock, and these four do:

| First | Then | Deadlocks with | Fix |
|---|---|---|---|
| `writeEntry`: the entry, `FOR UPDATE` (`categorize/waiting.ts:93`) | The business (`ledger/edit.ts:191`) | Any writer that holds the business and updates that entry or inserts a line, task or attachment for it (a foreign key needs `KEY SHARE`, which `FOR UPDATE` blocks). The owner working in the list while the sync categorizes is enough | Business first |
| `finish`: the run, statements, sync state and connection | The business (`mercury/sync.ts:615`) | `storeToken`, `removeMercuryToken` and `storeReads`, which take the business first and then those rows | Business first |
| `applyTransitions`: `import_rows`, through `unstage` | The business, through `stageRows` | `editRow`, `categorizeGroup`, `postBatch`, `undoBatch` | Business first |
| `resetDemo`: rows in about 40 tables | The `companies` row, for the delete | Any writer in the demo | `FOR UPDATE` on the business first |

With the one-line fix alone `importMercuryExport` would be a fifth: it writes ledgers and entries first and the
`companies` row last, through `writeCloseDate`. Its row in section 3 (`lockCompany` at the start) covers it, and only
the CLI runs it. Deadlocks that exist today without the lock (`reconcile` against `undoBatch`, both updating
`mercury_transactions` and `tasks` in different orders) go away once both lock first.

- **Order from now on:** the business, then everything else. With one writer per business, the order inside doesn't
  matter.
- **Two businesses.** No transaction locks two. These touch more than one and must not start to: `updateAiSettings`,
  `setProviderKey` and `removeProviderKey` (an audit row in every business, which takes only `KEY SHARE`), the global
  `recoverInterruptedReceipts`, and `backfillFromMirror` (reads the mirror, writes the working books). If one ever needs
  two locks, take them in id order.
- **App-wide rows** (`app_settings`, `ai_provider_keys`) have their own row locks. Don't take a business lock while
  holding one.
- **Errors.** Nothing maps Postgres codes today, so a deadlock is a 500. Map `40P01` and `55P03` (lock timeout) to a 409
  "Someone else is changing these books. Try again." Look for the code along `e.cause`, because drizzle wraps the
  driver's error. `guardTokenWrite` (`routes/mercury.ts:73`) and `guardKeyWrite` (`routes/ai.ts:57`) turn every unknown
  error into a 500, so they need the mapping too. Don't retry automatically around anything that calls a secret store.
- **Pool.** A waiting writer keeps its connection, and the pool holds 5 (`db/postgres.ts:64`). Five people waiting on
  one business stall every business on that instance. Set a `lock_timeout` of about 10 s on the hosted database
  role (`set local` in `lockCompany` would add a query to every nested `postEntry`). Not on the migrator's connection:
  its advisory lock is meant to wait.
- **The timeout must not throw away finished work.** The writes that follow an AI or Mercury call (`markUnread`,
  `storeReading`, `settleMatch`, the second half of `reextractWithAi`, `stageStatement`'s final write, and the sync's
  writes, above all `finish`) need a longer one, for example `set local lock_timeout = '60s'` at their start. Otherwise
  a long import ahead of them costs a paid reading, leaves a receipt in `extracting` (`markUnread` is itself the
  fallback), or leaves a sync run unfinished.
- **Second connections.** No transaction body here asks the pool for a second connection: a scan found none that uses
  the outer `db`. Keep it that way (section 6).

## 6. Network, AI and other slow calls

**No AI or Mercury call runs while the lock is held, today or after these fixes.** Statement and receipt reading,
automatic categories, the connection test, invoices, statements, signs and mappings all fetch first and write in a later
transaction. What remains:

- **Secret store calls inside transactions:** `storeToken` (`mercury/token.ts:101`) and `removeMercuryToken` (`:171`),
  under the business lock; `setProviderKey` (`settings/app-settings.ts:129`) and `removeProviderKey` (`:149`), under a
  settings row. With the Keychain this is a short local call. The hosted `DbSecretStore` (H3) must take the caller's
  `tx`: on its own connection it would not roll back with the row, and with the pool full of waiters it would wait for a
  connection that only the lock holder can free. A remote vault must be written before or after the transaction, never
  inside.
- **Functions that call out but accept `DbOrTx`:** `refreshMercuryAccounts`, `proposeMapping`, `detectCardSign`,
  `testMercuryConnection`, `aiSuggester` and `AiRunContext.db`. No caller passes a transaction today. If one did, it
  would hold the lock across the call. State "never inside a transaction" on each. Narrowing them to `BooksDb` documents
  it but may not enforce it, since a Drizzle transaction extends the database type.
- **Long database work under the lock:** `postBatch` and `undoBatch` (several statements per row, then every other
  staged batch, then detection), `importMercuryExport`, `applyRuleToExisting` and `applyMapping` (also parses the CSV).
  Over a network to Neon a big statement can hold the lock for many seconds. Accept it in H2, measure it in H3.

## 7. Read-only paths that would take the lock

| Path | How | Fix |
|---|---|---|
| `GET /needs-you` (Home and Questions) | `lockItems` → `firstClosableDate` → `detectInTransaction` (`close/checklist.ts:267`), when an ended month is still open | Below |
| `GET /close/checklist` | `closeChecklist` → `detectInTransaction` (`close/checklist.ts:241`) | Below |
| `GET /invoices/:id/match-preview` | `previewInvoiceMatch` → `loadMatchable` (`invoices/match.ts:80`) | Give `loadMatchable` the `CompanyState`; the preview gets it from `assertWritableCompany`, the match from `loadWritableCompany` |
| `POST /card-payments/preview` | `previewCardPaid` → `planCardPaid` (`cleanup/card-payments.ts:615`) | The same split in `planCardPaid` |

**The two detecting GETs** really write tasks, so they need the lock, but Home must not wait behind an import, and an
import must not wait while Home works out a checklist. So:

1. Run detection in its own short transaction, before the checklist, and commit it.
2. There, try the lock with `.for("no key update", { skipLocked: true })`. If no row comes back, skip detection. The
   tasks shown are then as of the last detection, and the next GET catches up: posting, undo and sync detect inside
   their own transaction, and the entry, journal, invoice, card and close routes call `redetect` after theirs.
3. Then load the company and compute the checklist without the lock. One transaction gave no single snapshot anyway,
   since READ COMMITTED takes a new one per statement.

`closeBooks` keeps the waiting lock through detection, checklist and close: that one must be exact. `POST
/tasks/refresh` and `redetect` are writes and may wait. The simpler choice for H2 is to let both GETs wait; then at
least do step 1, so they hold the lock only for detection.

## 8. Importer, mirror, CLI and startup

- **Importer and mirror.** `importMercuryExport` is the only writer of a mirror, and needs `lockCompany`. It runs with
  the period trigger off, so the lock is its only protection. It reads the export folder before its transaction. In the
  app nothing calls it; the CLI does.
- **CLI** (`import`, `tasks`, `backfill`, `changes`, `parity`). It opens PGlite under the data folder's file lock, so
  there is never a second writer. It gets the fixes through the shared functions and needs none of its own.
- **Startup** (`apps/books-local/server/main.ts`: `recoverReceipts`, `backfillOwnerPicks`, `refreshOpenTaskTitles`).
  Each loops over every business. Hosted, "startup" is every cold start of every instance, so none of them may run
  there: the global receipt recovery would cancel reads in progress elsewhere, and the rest would queue on every
  business's lock. Move recovery to the per-business form with `olderThan`. `refreshOpenTaskTitles` uses one locked
  transaction per business, which is right for a job.
- **Sync exclusion.** `singleFlight` (`mercury/sync.ts:105`) is a map in one process, so two instances can sync one
  business at once. The lock makes each step safe, and a second post is refused and handled, but both runs do the
  network work. Even in one process it covers only `syncMercury`: the routes for `invoices/sync`, `books-pull`,
  `statements/load` and `accounts/refresh` can run beside a sync. For invoices an older fetch can then overwrite a newer
  one until the next change in Mercury (`applyInvoicing` could skip an invoice whose stored `arUpdatedAt` is later). The
  hosted sync needs a lease in the database (a row per business and job, with an expiry) that those routes take too.
  Never hold the business lock for a whole sync.
- **PGlite.** One session, so `FOR NO KEY UPDATE` never waits and nothing changes for the local app.

## 9. Order of work and tests

1. The helpers in section 2, typed `Tx`, and the 404 for an unknown business. The compiler then lists section 4.
2. The four deadlocks in section 5. **In the same commit as the lock, not after it:** the lock makes them
   possible.
3. The LATE and NO LOCK rows that can damage the books: `undoBatch`, `setBooksStartDate`, `applyRuleToExisting`,
   `applyInvoicing`, `categorizeEntries`, `applySuggestedCategory`, `seedOne`, the sync's `reconcile`, `detectCardSign`,
   and the entry functions in `ledger/edit.ts`. Then the rest.
4. Section 7, then the error mapping and the lock timeout.

**Tests** need real connections: `test/pg-server.ts` puts every connection on one PGlite session, so it can't show any
of this. On a `postgres:17` service, hold one transaction open, start the second writer, commit the first, and check the
outcome: post twice; post against close; edit an entry twice; delete then edit; undo twice; match two deposits to one
invoice; match against the invoice sync; the start date against a first post; a task status against `recordCardPaid`;
apply a rule against an owner's pick; `writeEntry` against an owner's recategorize and `finish` against
`saveMercuryToken` (no `40P01`); a remap between the fetch and `applyTransitions`; "Read again" on a dismissed receipt
(still stores the reading); and `GET /needs-you` while a writer holds the lock (answers without waiting). Add a
guard test that fails when a new `.transaction(` in core doesn't start with a locking loader and isn't on a short list
of the exceptions marked "Leave" above.

## 10. Counts

A row is one transaction (or one bare write), or in section 4 one call site, so a function that checks outside a
transaction and then writes is counted once in each. Code inside somebody else's transaction is not counted.

| Verdict | Rows | What to do |
|---|---|---|
| OK: locks before its dependent reads | 55 | Nothing, once the loader locks |
| LATE: reads or writes first | 28 | 27 change: lock first, or move the outside reads in; the two checklist GETs follow section 7. `approveEarlierOwnerPicks` stays (local startup only) |
| NO LOCK | 36 | 22 change; 14 stay as they are (append-only, settled by a unique key, one owner, app-wide, local startup or CLI only) |
| OUTSIDE TRANSACTION: the lock does nothing | 19 | 18 become the non-locking check (15 in core, 3 in the local server); `upsertLedgers` gets a transaction |
| **Total** | **138** | |

Also: 4 lock-order deadlocks (section 5), 4 read-only paths that would take the lock (section 7), no AI or Mercury call
under the lock, and 4 secret-store calls inside a transaction, 2 of them under the business lock (section 6).
