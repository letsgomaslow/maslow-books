# Hosted H2a: route rules

Date: 2026-12-03 · Code: `161ddb6` · Spec: `docs/superpowers/specs/2026-12-01-hosted-multi-business-design.md` §8, §9,
§14

The rule for each of the 156 API routes in `apps/books-local/server`: who may call it, when the hosted app mounts it,
and what it answers to another business's ids. H2a's `ROUTE_RULES` test table is this document in code. A route that is
added, removed or given another role must change both.

## How to read it

- **`C`** is `/api/companies/:companyId`. Other paths are written in full.
- **Kind** is what the caller means to do, not the HTTP method. `read` stores nothing the caller asked to store: every
  GET, plus four POSTs (two previews, the AI provider check, and "Show in Finder").
- **Access** is the lowest role that may call it.
  - viewer < bookkeeper < accountant < owner. A missing role or a missing rule refuses.
  - A member whose role is too low gets 403. Someone who isn't a member gets the 404 described below.
  - `signedIn`: any signed-in person. `approvedCreator`: a signed-in person on the approved list.
  - `localOnly`: the local app only. The hosted app doesn't mount it, and the test asserts that it is absent.
  - The local app always acts as owner, so nothing changes there.
  - HEAD follows its GET.
- **Group** is when the hosted app mounts it. A route goes where everything it needs exists:

| Group | Mounted | Needs |
|---|---|---|
| core | H2a | Only the database, and gives a right answer in a business with no files and no Mercury token |
| files | H3 | The file store, or a batch or receipt that only an upload creates |
| mercury | H4 | A business's Mercury token, or data that only a sync creates. The sync also needs H3's file store |
| none | never | `localOnly` |

- **Foreign ids** are the ids it accepts besides `:companyId`: `p` path, `q` query, `b` body. `–` means none.
- **A's URL, B's ids, today**: the answers in the order the ids are listed, each with the other ids being A's own.
  - A bare 404 is `NOT_FOUND`. Bold marks an answer that looks wrong.
  - This is the gate's second suite, which 83 routes have. After every call it also checks that B's rows are unchanged.
- **The gate's first suite, B's URL,** needs no column. Every scoped route must answer a non-member, a revoked person
  and a Clerk member without a row with the same 404 as an unknown business (spec §14). Today there is no membership
  check, so B's URL simply works.

**How the answers were found.** I called every route that has foreign ids through `createApp`, in process, without
listening: an in-memory database, three businesses, no network. I hashed every table that has a `company_id` before and
after each call, and no call changed another business's rows. Three answers rest partly on reading the code:
- `providers/:id/test` was read only.
- For `einToken` and `mercuryId` I sent an id nobody has. The code looks both up by business, so a real one of B's reads
  the same.

The 156 rows were compared with a walk of the running router, in both directions. A second check listed the routes
again from the source and re-ran the same scripts, with the same answers. It added runs of undo and of a parent loop.

**Since then, H2a Task 3** put this table in code (`apps/books-local/server/test/route-rules.ts`; its test walks the app
and compares), split the routers below and changed three answers: `parentKey`, a rule's `match.sourceAccountId` and
`ledgerForUnmapped`. Their rows and notes show the new answers.

**Since H2a Task 6** the gate (`apps/books-cloud/server/test/gate/`) proves this table on every run: each role on every
route, and each foreign answer with a real id of B's of the right kind, the `einToken` and `mercuryId` ones included. It
changed none of them. Each is also the answer for an id that nobody has, so it doesn't say whether B's exists.

## Tally

| Access | core | files | mercury | none | Total | of which write |
|---|---|---|---|---|---|---|
| viewer | 49 | 5 | 1 | – | **55** | – |
| bookkeeper | 37 | 21 | 4 | – | **62** | 60 |
| accountant | 8 | 1 | – | – | **9** | 9 |
| owner | 4 | – | 8 | – | **12** | 11 |
| signedIn | 1 | – | – | – | **1** | – |
| approvedCreator | 1 | – | – | – | **1** | 1 |
| localOnly | – | – | – | 16 | **16** | 9 |
| **Total** | **100** | **27** | **13** | **16** | **156** | **90** |

## Routers to split

| File | What it mixes | Split |
|---|---|---|
| `mercury.ts` | Three database-only reads; the Mercury client's routes, including `invoices/sync` and `entries/:entryId/mercury-attachments`; five local-only routes | core reads / mercury / local |
| `imports.ts` | `GET /imports` and the rest | core list / files |
| `receipts.ts` | `GET /receipts` and the rest | core list / files |
| `companies.ts` | Two routes outside any business, two that belong in the scope, and the demo | unscoped / scoped / local |

Keep the mount order: `/invoices/unmatched-deposits` and `/reconciliation/accounts` before the routes with a parameter
in that place. In `imports.ts`, only `POST /imports`, `csv-preview`, `mapping` and `read-with-ai` take the file store.
In `receipts.ts`, only the upload and `extract` do.

## Routes

### Businesses (`companies.ts`; the first three are outside the scope)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `/api/companies`[^list] | read | signedIn | core | – | – |
| POST | `/api/companies`[^creator] | write | approvedCreator | core | – | – |
| POST | `/api/companies/demo`[^demo] | write | localOnly | none | – | – |
| PUT | `C/name`[^outside] | write | owner | core | – | – |
| POST | `C/onboarding/complete`[^outside] | write | owner | core | – | – |

### Transactions, entries, journal (`transactions.ts`, `entries.ts`, `journal.ts`, `lines.ts`)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `C/transactions` | read | viewer | core | q `ledgerId`, `sourceAccountId`, `batchId`, `tags[]` | 200, no rows |
| GET | `C/line-entries` | read | viewer | core | q `ledgerId` | 404 |
| GET | `C/entries/:entryId` | read | viewer | core | p `entryId` | 404 |
| PUT | `C/entries/:entryId/categorization` | write | bookkeeper | core | p `entryId`; b `splits[].ledgerId`, `splits[].tagIds[]` | 404; 422 `UNKNOWN_LEDGER`, 422 `UNKNOWN_TAG` |
| POST | `C/entries/:entryId/categorization/restore`[^restore] | write | bookkeeper | core | p `entryId`; b `entryId`, `splits[].ledgerId`, `splits[].tagIds[]` | 404; ignored (204), 422 `UNKNOWN_LEDGER`, 422 `UNKNOWN_TAG` |
| POST | `C/entries/categorize` | write | bookkeeper | core | b `entryIds[]`, `ledgerId` | 404, 422 `UNKNOWN_LEDGER` |
| POST | `C/entries/categorize/undo` | write | bookkeeper | core | b `prior[].entryId`, its ledger and tag ids, `ruleId` | 404, 422 `UNKNOWN_LEDGER`, 422 `UNKNOWN_TAG`, 404 |
| POST | `C/entries/review` | write | bookkeeper | core | b `entryIds[]` | 404 |
| GET | `C/journal-entries` | read | viewer | core | – | – |
| POST | `C/journal-entries` | write | bookkeeper | core | b `lines[].ledgerId` | 422 `UNKNOWN_LEDGER` |
| PUT | `C/journal-entries/:id` | write | bookkeeper | core | p `id`; b `lines[].ledgerId`, `lines[].tagIds[]` | 404; 422 `UNKNOWN_LEDGER`, 422 `UNKNOWN_TAG` |
| DELETE | `C/journal-entries/:id` | write | bookkeeper | core | p `id` | 404 |
| POST | `C/corrections` | write | accountant | core | b `correctsEntryId`, `lines[].ledgerId` | 404, 422 `UNKNOWN_LEDGER` |

### Categories and reports (`ledgers.ts`, `reports.ts`, `dashboard.ts`)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `C/ledgers` | read | viewer | core | – | – |
| POST | `C/ledgers`[^parent] | write | bookkeeper | core | b `parentKey` | 422 `UNKNOWN_LEDGER` |
| PUT | `C/ledgers/:id`[^parent] | write | bookkeeper | core | p `id`; b `parentKey` | 404; 422 `UNKNOWN_LEDGER` |
| POST | `C/ledgers/:id/archive` | write | bookkeeper | core | p `id` | 404 |
| GET | `C/reports/balance-sheet` | read | viewer | core | – | – |
| GET | `C/reports/profit-and-loss` | read | viewer | core | – | – |
| GET | `C/reports/cash-flow` | read | viewer | core | – | – |
| GET | `C/reports/trial-balance` | read | viewer | core | – | – |
| GET | `C/reports/prior-period-corrections` | read | viewer | core | – | – |
| GET | `C/reports/prior-period-corrections.csv`[^link] | read | viewer | core | – | – |
| GET | `C/dashboard` | read | viewer | core | – | – |

### Home, tasks, card payments, closing (`needs-you.ts`, `tasks.ts`, `card-payments.ts`, `close.ts`)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `C/needs-you`[^getwrites] | read | viewer | core | – | – |
| GET | `C/tasks` | read | viewer | core | – | – |
| POST | `C/tasks/refresh` | write | bookkeeper | core | – | – |
| PATCH | `C/tasks/:id` | write | bookkeeper | core | p `id` | 404 |
| GET | `C/card-payments` | read | viewer | core | – | – |
| GET | `C/card-payments.csv`[^link] | read | viewer | core | – | – |
| POST | `C/card-payments/preview`[^preview] | read | bookkeeper | core | b `taskIds[]`, `cardSourceAccountId` | 404, 404 |
| POST | `C/card-payments/paid`[^later] | write | bookkeeper | core | b `taskIds[]`, `cardSourceAccountId` | 404, 404 |
| GET | `C/close/checklist`[^getwrites] | read | viewer | core | – | – |
| POST | `C/close` | write | accountant | core | – | – |
| POST | `C/close/reopen` | write | accountant | core | – | – |
| PUT | `C/taxes-filed-through`[^filed] | write | owner | core | – | – |

### Invoices (`invoices.ts`; the last one is in `mercury.ts`)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `C/invoices` | read | viewer | core | q `customerId` | 200, no rows |
| GET | `C/invoices/unmatched-deposits` | read | viewer | core | – | – |
| GET | `C/invoices/:invoiceId` | read | viewer | core | p `invoiceId` | 404 |
| GET | `C/invoices/:invoiceId/suggestions` | read | viewer | core | p `invoiceId` | 404 |
| GET | `C/invoices/:invoiceId/match-preview` | read | viewer | core | p `invoiceId`; q `bankTransactionId` | 404; 404 |
| POST | `C/invoices/:invoiceId/payments`[^unmapped] | write | bookkeeper | core | p `invoiceId`; b `bankTransactionId`, `ledgerForUnmapped` | 404; 404, 422 `UNKNOWN_LEDGER` |
| DELETE | `C/invoices/:invoiceId/payments/:applicationId` | write | bookkeeper | core | p `invoiceId`, `applicationId` | 404, 404 |
| POST | `C/invoices/sync`[^mixed] | write | bookkeeper | mercury | – | – |

### Tags and rules (`tags.ts`, `rules.ts`)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `C/tags` | read | viewer | core | – | – |
| POST | `C/tag-groups` | write | bookkeeper | core | – | – |
| PATCH | `C/tag-groups/:groupId` | write | bookkeeper | core | p `groupId` | 404 |
| DELETE | `C/tag-groups/:groupId` | write | bookkeeper | core | p `groupId` | 404 |
| POST | `C/tags` | write | bookkeeper | core | b `groupId` | 404 |
| PATCH | `C/tags/:tagId` | write | bookkeeper | core | p `tagId`; b `groupId` | 404; 404 |
| DELETE | `C/tags/:tagId` | write | bookkeeper | core | p `tagId` | 404 |
| POST | `C/entries/tags`[^lockedok] | write | bookkeeper | core | b `entryIds[]`, `add[]`, `remove[]` | 404, 422 `UNKNOWN_TAG`, 422 `UNKNOWN_TAG` |
| GET | `C/rules` | read | viewer | core | – | – |
| POST | `C/rules`[^rule] | write | bookkeeper | core | b `ledgerId`, `match.sourceAccountId` | 422 `UNKNOWN_LEDGER`, 404 |
| POST | `C/rules/reorder` | write | bookkeeper | core | b `ids[]` | 404 |
| POST | `C/rules/preview`[^preview] | read | bookkeeper | core | b `match.sourceAccountId` | 200, count 0 |
| PUT | `C/rules/:id`[^rule] | write | bookkeeper | core | p `id`; b `ledgerId`, `match.sourceAccountId` | 404; 422 `UNKNOWN_LEDGER`, 404 |
| DELETE | `C/rules/:id` | write | bookkeeper | core | p `id` | 404 |
| POST | `C/rules/:id/apply` | write | bookkeeper | core | p `id` | 404 |
| GET | `C/entries/:entryId/rule-suggestion` | read | viewer | core | p `entryId` | 404 |

### Business details and accounts (`business-profile.ts`, `source-accounts.ts`)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `C/business-profile`[^ein] | read | viewer | core | – | – |
| PUT | `C/business-profile`[^profile] | write | accountant | core | – | – |
| GET | `C/books-start-date` | read | viewer | core | – | – |
| PUT | `C/books-start-date` | write | owner | core | – | – |
| GET | `C/source-accounts` | read | viewer | core | – | – |
| POST | `C/source-accounts` | write | bookkeeper | core | – | – |
| PUT | `C/source-accounts/:id` | write | bookkeeper | core | p `id` | 404 |
| GET | `C/source-accounts/:id/starting-balance-fix` | read | viewer | core | p `id` | 404 `UNKNOWN_ACCOUNT` |

### Taxes and payees (`tax.ts`, `payees.ts`)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `C/tax/catalog` | read | viewer | core | – | – |
| GET | `C/tax/mapping` | read | viewer | core | – | – |
| PUT | `C/tax/mapping` | write | accountant | core | b `ledgerId` | 404 |
| GET | `C/tax/summary` | read | viewer | core | – | – |
| GET | `C/tax/summary.csv`[^link] | read | viewer | core | – | – |
| GET | `C/tax/year-end` | read | viewer | core | – | – |
| GET | `C/tax/estimated` | read | viewer | core | – | – |
| GET | `C/tax/money` | read | viewer | core | – | – |
| GET | `C/tax/money/settings` | read | viewer | core | – | – |
| PUT | `C/tax/money/settings` | write | accountant | core | b `taxAccountId` | 400 `VALIDATION_ERROR` |
| PUT | `C/tax/money/paid` | write | accountant | core | – | – |
| GET | `C/payees` | read | viewer | core | – | – |
| GET | `C/payees/candidates` | read | viewer | core | – | – |
| POST | `C/payees` | write | bookkeeper | core | – | – |
| PUT | `C/payees/:id` | write | bookkeeper | core | p `id` | 404 |
| POST | `C/payees/:id/reveal-tin`[^tin] | write | accountant | core | p `id` | 404 |
| GET | `C/contractors` | read | viewer | core | – | – |

### Reconciliation (`reconciliation.ts`)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `C/reconciliation/accounts` | read | viewer | core | – | – |
| GET | `C/reconciliation/:sourceAccountId` | read | viewer | core | p `sourceAccountId` | 404 `UNKNOWN_ACCOUNT` |
| GET | `C/reconciliation/:sourceAccountId/register` | read | viewer | core | p `sourceAccountId` | 404 `UNKNOWN_ACCOUNT` |
| GET | `C/reconciliation/:sourceAccountId/differences` | read | viewer | core | p `sourceAccountId` | 404 `UNKNOWN_ACCOUNT` |
| PUT | `C/reconciliation/:sourceAccountId/statement`[^lockedok] | write | bookkeeper | core | p `sourceAccountId` | 404 `UNKNOWN_ACCOUNT` |
| POST | `C/reconciliation/:sourceAccountId/reconciled`[^lockedok] | write | bookkeeper | core | p `sourceAccountId` | 404 `UNKNOWN_ACCOUNT` |
| DELETE | `C/reconciliation/:sourceAccountId/reconciled`[^lockedok] | write | bookkeeper | core | p `sourceAccountId` | 404 `UNKNOWN_ACCOUNT` |

### Statement imports (`imports.ts`: mixes core and files)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| POST | `C/imports`[^upload] | write | bookkeeper | files | q `sourceAccountId` | 404 |
| GET | `C/imports`[^emptylist] | read | viewer | core | q `sourceAccountId` | 200, no rows |
| GET | `C/imports/:batchId`[^dbonly] | read | viewer | files | p `batchId` | 404 |
| GET | `C/imports/:batchId/csv-preview` | read | viewer | files | p `batchId` | 404 |
| PUT | `C/imports/:batchId/mapping` | write | bookkeeper | files | p `batchId` | 404 |
| PUT | `C/imports/:batchId/balances`[^dbonly] | write | bookkeeper | files | p `batchId` | 404 |
| POST | `C/imports/:batchId/acknowledge`[^dbonly] | write | bookkeeper | files | p `batchId` | 404 |
| POST | `C/imports/:batchId/rows`[^dbonly] | write | bookkeeper | files | p `batchId` | 404 |
| PATCH | `C/imports/:batchId/rows/:rowId`[^dbonly] | write | bookkeeper | files | p `batchId`, `rowId`; b `ledgerId` | 404, 404; 422 `UNKNOWN_LEDGER` |
| PUT | `C/imports/:batchId/rows/:rowId/transfer`[^dbonly] | write | bookkeeper | files | p `batchId`, `rowId`; b `counterpartId` | 404, 404; 409 `NOT_A_TRANSFER_CANDIDATE` |
| POST | `C/imports/:batchId/groups`[^dbonly] | write | bookkeeper | files | p `batchId`; b `ledgerId` | 404; 422 `UNKNOWN_LEDGER` |
| POST | `C/imports/:batchId/held/:rowId/dismiss`[^dbonly] | write | bookkeeper | files | p `batchId`, `rowId` | 404, 404 |
| POST | `C/imports/:batchId/held/:rowId/correction`[^dbonly][^held] | write | accountant | files | p `batchId`, `rowId`; b `ledgerId` | 404, 404; 422 `UNKNOWN_LEDGER` |
| POST | `C/imports/:batchId/read-with-ai`[^ai] | write | bookkeeper | files | p `batchId` | 404 |
| POST | `C/imports/:batchId/suggest-categories`[^ai][^dbonly] | write | bookkeeper | files | p `batchId` | 404 |
| POST | `C/imports/:batchId/post`[^dbonly] | write | bookkeeper | files | p `batchId` | 404 |
| POST | `C/imports/:batchId/discard`[^dbonly] | write | bookkeeper | files | p `batchId` | 404 |
| POST | `C/imports/:batchId/undo`[^dbonly][^undo] | write | bookkeeper | files | p `batchId` | 404 |

### Receipts, files, CPA package (`receipts.ts` mixes core and files; `files.ts`, `cpa-package.ts`)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| POST | `C/receipts`[^upload][^ai][^lockedok] | write | bookkeeper | files | – | – |
| GET | `C/receipts`[^emptylist] | read | viewer | core | – | – |
| GET | `C/receipts/:id`[^dbonly] | read | viewer | files | p `id` | 404 |
| PUT | `C/receipts/:id`[^dbonly][^lockedok] | write | bookkeeper | files | p `id` | 404 |
| POST | `C/receipts/:id/extract`[^ai][^lockedok] | write | bookkeeper | files | p `id` | 404 |
| POST | `C/receipts/:id/attach`[^dbonly][^lockedok] | write | bookkeeper | files | p `id`; b `entryId` | 404; 404 |
| POST | `C/receipts/:id/detach`[^dbonly][^lockedok] | write | bookkeeper | files | p `id` | 404 |
| POST | `C/receipts/:id/apply-category`[^dbonly] | write | bookkeeper | files | p `id` | 404 |
| POST | `C/receipts/:id/dismiss`[^dbonly] | write | bookkeeper | files | p `id` | 404 |
| GET | `C/files/:fileId`[^link] | read | viewer | files | p `fileId` | 404 |
| GET | `C/cpa-package`[^getwrites] | read | viewer | files | – | – |

### Mercury (`mercury.ts`: mixes core, mercury and none)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `C/mercury/connection`[^mxreads] | read | viewer | core | – | – |
| GET | `C/mercury/accounts`[^mxreads] | read | viewer | core | – | – |
| GET | `C/mercury/sync/status`[^mxreads] | read | viewer | core | – | – |
| PUT | `C/mercury/token` | write | owner | mercury | – | – |
| DELETE | `C/mercury/token` | write | owner | mercury | – | – |
| POST | `C/mercury/connection/test` | write | owner | mercury | – | – |
| GET | `C/mercury/profile-suggestion`[^eintoken] | read | owner | mercury | – | – |
| POST | `C/mercury/profile-suggestion/apply`[^eintoken] | write | owner | mercury | b `einToken` | 409 `EIN_TOKEN_EXPIRED` |
| POST | `C/mercury/accounts/refresh`[^nocaller] | write | owner | mercury | – | – |
| PUT | `C/mercury/accounts/:mercuryAccountId/mapping` | write | owner | mercury | p `mercuryAccountId`; b `sourceAccountId` | 404 `UNKNOWN_MERCURY_ACCOUNT`; 404 |
| POST | `C/mercury/accounts/:mercuryAccountId/detect-sign`[^nocaller] | write | owner | mercury | p `mercuryAccountId` | 404 `UNKNOWN_MERCURY_ACCOUNT` |
| POST | `C/mercury/sync` | write | bookkeeper | mercury | – | – |
| POST | `C/mercury/changes/:mercuryId/apply`[^later] | write | bookkeeper | mercury | p `mercuryId` | 409 `NO_MERCURY_CHANGE` |
| POST | `C/mercury/statements/load`[^nocaller] | write | bookkeeper | mercury | – | – |
| GET | `C/entries/:entryId/mercury-attachments`[^mixed] | read | viewer | mercury | p `entryId` | 404 |
| POST | `C/mercury/token/import-env` | write | localOnly | none | – | – |
| GET | `C/mercury/comparison` | read | localOnly | none | – | – |
| POST | `C/mercury/comparison/:entryId/use-mercury` | write | localOnly | none | p `entryId` | 404 |
| POST | `C/mercury/comparison/:entryId/keep-ours`[^keepours] | write | localOnly | none | p `entryId` | **200, writes in A** |
| POST | `C/mercury/books-pull` | write | localOnly | none | – | – |

### AI settings and this Mac (`ai.ts`, `data-location.ts`, outside the scope)

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids, today |
|---|---|---|---|---|---|---|
| GET | `/api/ai/providers`[^aiall] | read | localOnly | none | – | – |
| GET | `/api/ai/settings`[^aiall] | read | localOnly | none | – | – |
| PUT | `/api/ai/settings`[^aiall] | write | localOnly | none | – | – |
| PUT | `/api/ai/providers/:id/key`[^aiall] | write | localOnly | none | – | – |
| DELETE | `/api/ai/providers/:id/key`[^aiall] | write | localOnly | none | – | – |
| POST | `/api/ai/providers/:id/test`[^aiall][^aitest] | write | localOnly | none | b `companyId` | **runs, writes in B** |
| POST | `/api/ai/providers/:id/check`[^aiall] | read | localOnly | none | – | – |
| GET | `/api/ai/usage`[^aiall] | read | localOnly | none | – | – |
| GET | `/api/data-location` | read | localOnly | none | – | – |
| POST | `/api/data-location/reveal` | read | localOnly | none | – | – |

### Hosted only (`apps/books-cloud`, H2a Task 5)

Not among the 156: the local app doesn't have these. Their test table is `HOSTED_ROUTE_RULES`
(`apps/books-cloud/server/test/route-rules.ts`). The hosted app also has its own handlers for `GET` and `POST
/api/companies`, whose rows are above: the list holds only the caller's businesses, with their role.

| Method | Path | Kind | Access | Group | Foreign ids | A's URL, B's ids |
|---|---|---|---|---|---|---|
| GET | `/api/me` | read | signedIn | core | – | – |
| POST | `/api/webhooks/clerk`[^webhook] | write | webhook | core | – | – |
| GET | `C/people`[^people] | read | viewer | core | – | – |
| POST | `C/people/invites`[^sent] | write | owner | core | – | – |
| POST | `C/people/:memberId/resend`[^sent] | write | owner | core | p `memberId` | 404 |
| PUT | `C/people/:memberId/role` | write | owner | core | p `memberId` | 404 |
| DELETE | `C/people/:memberId`[^lastowner] | write | owner | core | p `memberId` | 404 |

## Rules I think are wrong, or need a second look

The table above follows the decisions as given. These are the ones I would change, most important first.

1. **`POST C/imports/:batchId/undo` = bookkeeper.** *Adopted in H2a Task 3.* Undo also deletes the corrections posted from the batch's held rows,
   which only an accountant may post (run: a held row's correction disappears from the corrections report). Keep
   bookkeeper, but answer 403 to one when any entry the undo would remove has `prior_period_correction` set. Check it in
   core, in the undo's own transaction after the write lock, the same way as the later-month check. That flag also
   covers a Mercury reversal that a sync batch's undo takes with it.
2. **`PUT C/business-profile` = owner.** *Adopted in H2a Task 3; the table above has the new rule.* It also holds the tax classification, which picks the form that `PUT
   C/tax/mapping` (accountant) maps to. An accountant could map a form but not correct which form it is. Let the
   accountant change `taxClassification` alone, and keep the other fields owner. That makes the route's marker
   accountant, with a check in the route that refuses a body with any other field below owner. Settings sends only the
   fields that changed (`patchOf`), so its form still saves.
3. **`POST C/mercury/accounts/refresh` and `…/detect-sign` = owner.** `POST C/mercury/sync` (bookkeeper) does the same
   work first (`planAccounts`, `mercury/sync.ts`): it refreshes the accounts, checks signs, and can map an undecided
   account by its overlap with the books. So the owner rule protects nothing, but no screen calls either route, so it
   costs nothing either. The real question is whether a bookkeeper's sync may map an account. I would allow it: it maps
   only to the books account that already holds the same transactions, and the manual mapping stays owner.

## Not in the table yet

- **No route exists for the time zone.** H2 adds one; it is owner, like the name and the start date.
- **No route deletes a business.** It is owner when it comes (H5).
- Closed-month editing and "propose taxes filed" are H2c.

## Notes

[^list]: Today it lists every business in the database. Hosted, it lists only those where the person has an active
    `company_members` row.

[^creator]: The person must be on the app's approved list. They become the business's owner.

[^demo]: There is one demo per database, and `reset: true` deletes whoever's it is. It also needs the file store.

[^outside]: Was mounted before `companyScope`, where no membership check would reach it. H2a Task 3 moved both into the
    scoped router; the URLs didn't change. Onboarding is owner because only the creator is there to finish it.

[^restore]: The path's entry id replaces the body's, so a foreign id in the body alone does nothing: the call restores
    A's own entry. Pin 204.

[^parent]: Nothing of B's is read. Both were a 500 before H2a Task 3: an unknown key is now 422 `UNKNOWN_LEDGER`, and a
    parent that would make a loop (A's own ids) 422 `LEDGER_PARENT_LOOP` (`ledger/upsert.ts`). The key can be a code or
    an external id, and one that A also has resolves to A's own ledger.

[^link]: A plain link or image URL in the client, which can't carry a Bearer token. H2b fetches it instead.

[^getwrites]: A read for the role rule, but it writes rows. `needs-you` and `close/checklist` can create, update and
    settle cleanup tasks (with audit rows as `cleanup`); `cpa-package` writes `cpa_package.download`. So the gate's "a
    viewer can't write" is a check of this table, not a check that no row changed.

[^preview]: A POST that stores nothing. It stays bookkeeper, not viewer: it is the confirm step of a bookkeeper's write.

[^later]: **A bookkeeper may not post into a later month for a locked entry.** The role marker alone can't tell, because
    it depends on the entry. The route passes `allowPriorPeriod` and core refuses where the plan turns into a correction:
    `planPayment` (`cleanup/card-payments.ts`, action `correct`) and `reverse` (`mercury/changes.ts`, `prior`). The whole
    request is 403 `PRIOR_PERIOD_NOT_ALLOWED` before anything posts. Accountant and owner pass. A card payment that only
    settles its task (`resolveOnly`) is allowed. `planPayment` also serves `card-payments/preview`, which refuses the
    same, so the dialog never offers what `paid` then refuses.

[^filed]: The accountant's "propose" is a new route in H2c.

[^unmapped]: A `ledgerForUnmapped` that isn't one of A's ledgers is refused whether or not an invoice line needs one
    (H2a Task 3; it was 409 or ignored before). A's own ledger is ignored when no line needs one, and must be a revenue
    ledger when one does (409 `LINE_NEEDS_LEDGER`).

[^mixed]: Lives in `mercury.ts` because it needs the Mercury client, so it goes with that group whatever its path says.
    With no token it answers `notConnected` (or `notMercury`).

[^lockedok]: Allowed in a locked month, for a bookkeeper too: tags, receipts and reconcile marks don't change any amount
    or category. Uploading, editing or re-reading a receipt can attach it to a locked entry by itself (`settleMatch`).
    `receipts/:id/apply-category` does change a category, and is refused there (`CLOSED_PERIOD`).

[^rule]: `saveRule` checks `match.sourceAccountId` after the ledger (H2a Task 3). Before, A kept B's account id in its
    own rule, which then never matched.

[^profile]: Below owner, a body with any field other than `taxClassification` is 403. The check is in the route.

[^ein]: **EIN masked below accountant:** `maskEin` for viewer and bookkeeper (`business-profile.ts`). Of the nine
    reads I searched for a saved EIN, only this one returned it. The CPA package masks it already (`tax/package.ts:83`).

[^tin]: The only way a contractor's full number leaves the server. Audited.

[^upload]: Reads a body of up to 20 MB inside the route. The role check must run before `rawUpload()`.

[^emptylist]: Database only, and right (an empty list) in a business with no files yet. Core screens call it on load:
    `GET /receipts` in the Questions badge, `GET /imports` in onboarding. So it goes in a small core router of its own.

[^dbonly]: Doesn't touch the file store, but needs a batch or receipt, and hosted none can exist before H3. It stays in
    files so the flow arrives whole. It could move to core without a code change beyond the router split.

[^held]: "Fix in a later month" for a held row. It posts a prior-period correction, so the corrections rule wins over
    the imports rule.

[^undo]: Also deletes corrections posted from the batch's held rows, so a bookkeeper is refused (403
    `PRIOR_PERIOD_NOT_ALLOWED`) when the undo would remove one. See the first rule I would change.

[^ai]: Works without AI but does nothing useful: `suggest-categories` answers 409 `NO_PROVIDER`, `read-with-ai` is
    refused, an uploaded or re-read receipt waits for typed figures. The hosted registry must stay empty until H4,
    because AI settings and keys are still global.

[^mxreads]: Database only, and right ("not connected", no accounts) with no token. Home, the header, the menu and
    onboarding ask for `connection` on load, so it must be core. The other two are asked for only once connected, so
    they could wait for H4; they are core because they need nothing more. H2b must hide the Connect, Sync and upload
    buttons until their groups are mounted. Build the hosted routes without `envFilePath`, so `envFileExists` is always
    false.

[^nocaller]: No client method or screen calls it today; the sync does this work.

[^eintoken]: The token is held in one process's memory for 10 minutes (`ein-tokens.ts`), bound to the business that
    asked. On Vercel the second call may reach another instance. H4 fixes that.

[^keepours]: `keepOurs` (`mercury/shadow.ts:295`) never loads the entry. Any text as an id writes a decision and an
    audit row in A; B is untouched. Harmless when hosted, where the route is absent.

[^aiall]: One set of settings, keys and usage for every business. H4 replaces it with per-business routes and their own
    rows here. Until then `GET /api/ai/settings` is missing when hosted, and the import review and the receipt upload
    page ask for it on load (`useAiSettings`). Both cope with a failed read: the AI button and note stay hidden. H2b
    must hide Settings' AI section, and shouldn't ask for the settings at all when hosted.

[^aitest]: `companyId` comes from the body and is only checked to exist, so it writes an `ai_runs` row in B. Read in
    `ai.ts`, not run (the probe had no provider). It has no foreign case in `ROUTE_RULES`, on purpose: the id names the
    business to work in, as `:companyId` does elsewhere, and it is local only, where the one person owns every business.
    The gate's `absent.test.ts` checks that the hosted app never has it. A hosted version must be a route of a business.

[^webhook]: Signed by Clerk, not called by a person, so it runs before the sign-in check and reads its own body. Mounted
    only when the app is given its handlers (Task 8).

[^people]: Includes people who were removed, because History needs their names.

[^sent]: The invite is stored first, then sent. When sending fails the answer is still a success, with `sent: false`.

[^lastowner]: An owner may remove themselves or lower their own role, unless they are the last one (409 `LAST_OWNER`).
