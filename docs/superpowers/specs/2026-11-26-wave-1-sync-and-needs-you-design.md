# Maslow Books: Wave 1, one Sync and "Needs you" (design)

Date: 2026-11-26 · Status: scope and decisions owner-approved in conversation on 2026-11-26. The design doc is awaiting
the owner's approval.

Sources:
- the ease-of-use review (`docs/ux-review/2026-11-26-ease-of-use-review.md`: "The one-button Sync design must absorb
  these", and themes C1–C6, C8, D2–D4, D11);
- owner decisions 2, 3 and 7 (§3);
- the Wave 0 outcome (`docs/superpowers/plans/2026-11-26-wave-0-outcome.md`, backlog).

Code facts were checked at `main` 1e97e5b. Every path is relative to `packages/books-core/src` (core),
`apps/books-local/server` (server) or `packages/books-ui/src` (ui), unless it says otherwise.

## 1. Intent

The owner is a busy, easily distracted entrepreneur who doesn't know bookkeeping. They want to open the app and find
it already synced, every new transaction already in a category, and one short list of what needs them. They approve
the categories in one go, change the few that look wrong, and every change teaches the app. Months that match the bank
are marked done without them. They never categorize or reconcile by hand day to day.

Owner, verbatim intent: "eliminate any redundancies or inefficiencies… don't put more pressure on the end user"; "where
is my quality of life [if] I have to manually reconcile them?"

**Today:**
- There are about 10 sync controls in three places:
  - Settings → Mercury: Sync now, Refresh accounts, the account mapping, the review list;
  - Reconciliation: Refresh accounts, Check signs, Load statements, a 4-step panel, Mark reconciled;
  - Cleanup: Re-check now.
- New Mercury rows post as Uncategorized unless a rule matches (`import/post.ts:61-65`).
- AI runs only from a click inside a file import's review, and only on staged batches (`import/ai/suggest.ts:89`,
  ruling P17).
- Picking a category leaves the row "To review" (`ledger/edit.ts:251`).
- Nothing remembers a payee's last category.
- Each uncategorized row is also a cleanup task, so it is counted three times.
- Reconciled months are marked only by a click (`reconcile/reconcile.ts:167`).

What Sync already does in one call (`mercury/sync.ts`):
1. refresh accounts;
2. check new card signs;
3. stage rows and apply rules;
4. auto-post batches that tie out;
5. read a window of closed statements (89 days at most);
6. the Mercury Books comparison;
7. invoices;
8. cleanup detectors.

Not in Sync: loading statement history (`mercury/statement-history.ts:120`), any categorizing beyond rules, and any
reconciliation marking.

## 2. Goals, non-goals, anti-goals

**Goals:**
1. **One Sync.**
   - One "Sync" control in the header. It also runs on its own at start-up and every 20 h while the app is open; that
     part already ships.
   - Each run, in the binding order of §5.1:
     1. accounts and signs;
     2. new statements;
     3. starting balances seeded;
     4. transactions, posted;
     5. auto-mark matching months;
     6. invoices, with certain matches applied;
     7. cleanup checks;
     8. "Synced", then categorize.
   - The separate buttons go (§5.1).
2. **Categorize for you.** Every posted bank row still in Uncategorized is categorized automatically, in this order:
   1. the owner's rules (already applied at staging);
   2. "Same as last time", meaning the category the owner last approved for that payee;
   3. AI, grouped by payee.

   Each row is posted and counts in the numbers at once, marked "Waiting for your OK".
3. **Approve everything.** This is the owner's decision. Every row the app categorized, by rule, by "Same as last
   time", by AI or by an import, waits for the owner's OK. Nothing is auto-approved.
   - "Approve all" approves a whole group in one click.
   - Choosing or changing a category counts as approving it (decision 3).
4. **Teach.** A change remembers the category for that payee, which becomes the next "Same as last time". An "Always do
   this" box on the change makes a rule. Rules are never made silently.
5. **One "Needs you" list** on Home, built once in the engine. The header count comes from the same function. The
   order is in §5.3. Items with nothing to show are hidden. With nothing at all it says "All caught up".
6. **Auto-mark matching months.** After each sync, every period whose books equal the statement ending balance to the
   cent (status `ready`) is marked reconciled by the app. "Unmark" stays. A marked month whose numbers later change
   (`stale`) goes on the list.
7. **Seed Mercury starting balances.** An account created from Mercury with no starting balance gets one from
   Mercury's statement at the sync start date, so its rows never wait forever at the sign check (`sign-gate.ts:28-41`).
   - **Cards: seed at once.** A card statement's balance is taken as Mercury states it, independent of the
     transaction sign (`expectedOf`, `mercury/statements-check.ts:106-109`). The next statement's tie-out therefore
     still tests the sign. Seeding keeps the C2-4 safeguard intact.
   - **Checking and savings: PENDING OWNER ANSWER.** Their statement balance follows the account's assumed sign. So an
     opening seeded from it would let the next tie-out pass whichever sign is right: the check would only confirm that
     no rows are missing. Today a flipped depository account is paused, so in practice Mercury's sign is always used
     as-is (same comment). Recommended: trust Mercury's sign for checking and savings, and seed at once. The
     alternative is a one-question "Money in shows as + / −?" choice in "Needs you" for each new account before
     seeding.
8. **Failures with their fix.** Each sync failure is its own "Needs you" item with the fix button inside it:
   - token revoked or expired: Replace token;
   - Mercury didn't answer: Try again;
   - account closed in Mercury: Archive it;
   - card sign unclear: a one-question choice;
   - a new Mercury account: Add it or Don't sync.
9. **Real fixes for cleanup tasks** (D3). Every task kind gets a button that opens where the owner finishes it.
   Uncategorized rows stop making one task each (C5); "N need a category" replaces them.
10. **Unfinished imports** (D2). A staged file or Mercury batch that waits on a decision shows as "Continue where you
    left off" in the list and on Import.
11. **Certain invoice matches apply automatically** (C8). The rest go on the list.
12. **After the token is saved,** the first sync starts at once. Settings then says "Connected. N accounts, M
    transactions waiting for your OK" (C1).

**Non-goals:**
- the review's ~15 small Wave 1 fixes (A5, A7–A13, B2, B4 part, B6, B8–B10, D6, H3, m19). They are a separate quick
  batch;
- the glossary, Help and navigation pass (Wave 2), beyond the strings this wave writes;
- auto-approving anything ("Trust repeats" was offered and declined);
- receipts auto-attach (C10), import inference (C7), AI setup simplification (C9);
- running without a terminal (Wave 3); the Dec 28 script; the Jan 1 removals.

**Anti-goals (must not happen):**
- AI, "Same as last time" or a rule changes a row in a locked (closed) period, or a row the owner already approved or
  categorized themself;
- a row the app categorized (rule, match, "Same as last time", AI, import) is approved without the owner's click. The
  one-time backfill in §3 is not an exception: it applies decision 3 to categories the owner picked themself in import
  review;
- AI receives anything beyond what it gets today: payee key, count, total and the ledger names. No descriptions, dates,
  account names or amounts per row;
- a slow, signed-out or rate-limited AI delays, fails or rolls back the bank part of a sync;
- AI runs when the owner has not switched AI on, or has turned "Categorize with AI" off;
- a month is marked reconciled when its books differ from the statement by any amount;
- a new manual step appears that the app could do itself;
- a test, e2e run or builder touches `.data/`, the real Keychain, real Mercury or a real AI provider.

## 3. Owner decisions (verbatim or as approved)

- **Decision 2 (2026-11-26):** sync runs on its own by default once a token is saved, daily and when the app opens, and
  says it syncs only while the app is open. Shipped in Wave 0; Wave 1 keeps it.
- **Decision 3 (2026-11-26):** "Picking a category counts as reviewed. 'To review' then means only rows the app
  categorized itself (a rule or AI) that the owner hasn't seen."
- **Decision 7 (2026-11-26):** "AI categorizes by default." Every new transaction is categorized automatically; the
  owner only looks over and approves, and changes any that look wrong.
  1. rules, then the payee's previous category, then AI;
  2. "N categorized for you: check and approve", with Approve all and an inline change; less-sure rows first;
  3. a change teaches the payee or rule;
  4. months that match the bank are marked automatically.

  This decision is the owner's consent for AI to run without a click for this one task. It overrides ruling P17 for
  category suggestions only. Every other AI task still needs a click.
- **"Approve everything" (2026-11-26, in conversation):** every app-categorized row waits for the owner's OK. "Trust
  repeats" was offered and declined.
- **Playback approved (2026-11-26):**
  - categorized rows count in the numbers at once, marked "Waiting for your OK";
  - a month can't be locked while any of its rows waits (already true: the close checklist blocks on unreviewed);
  - list order: unsure AI, AI, "Same as last time", rule;
  - AI unavailable means the rows show as "Needs a category";
  - the Sync steps and removed buttons in §5.1;
  - the first sync after the update runs the categorize step over the existing waiting rows.
- **Approach B (2026-11-26):** post first, then categorize. See §4.
- **Decision 3 applied to rows already posted (controller ruling, from the builder check).** Today every imported row
  posts `unreviewed`, including categories the owner chose in import review: method `user`, or `ai` when the owner
  applied a "Suggest categories" answer (`import/post.ts:67-72`). Those were the owner's picks, so under decision 3 the
  first Wave 1 sync marks them `reviewed`, audited with actor `wave-1-backfill`. They do not go on the owner's list.
  Rows still waiting are those categorized by a rule (`rule`), a match (`matched`), with no method, or in Uncategorized.
  To keep one meaning per stored value, categories the app chooses use new method values: `auto-ai` for AI and `payee`
  for "Same as last time". `ai` keeps meaning "the owner applied a suggestion".
- **Invoice auto-match (C8) was approved in the Sync playback.** It overrides, for the case in §5.6 only, the code's
  stated rule that "the owner confirms every match" (`invoices/suggest.ts:2`, `mercury/invoices-sync.ts:3`). The
  matched entry still waits for the owner's OK, like any other app choice.

## 4. Approaches considered

**A. Categorize before posting, inside Sync** (between `applyTransitions` and `autoPost`, `mercury/sync.ts`).
- For: a row never shows Uncategorized.
- Against:
  - each sync waits on AI (CLI calls up to `RUN_TIMEOUT_MS` 120 s, plus a 15 s `claude auth status` probe);
  - an AI failure holds bank data;
  - the rows already posted need a second path anyway.

**B. Post first, then one categorize step. Chosen.**
- Sync posts exactly as today. Then `categorizeWaiting` runs over every posted, unlocked, unreviewed bank row still in
  Uncategorized:
  1. "Same as last time";
  2. AI by payee group.
- It is the same step for new rows and the one-time backfill.
- AI runs outside every sync transaction. Its failure leaves rows "Needs a category", and the next sync retries.
- Cost:
  - a row is Uncategorized for seconds to minutes;
  - each app categorization is an audited `recategorizeEntry`, an honest trail.

**C. A persistent job queue with retries.**
- For: it survives a restart mid-run.
- Against: machinery a one-person local app doesn't need, because the next sync retries for free.

Rejected: A has two paths and lets AI delay bank data; C is unneeded machinery.

## 5. Behaviour and exact copy

The words follow the glossary: "Category", "Waiting for your OK", "Lock the month", "Matches the bank". Never write
"staged", "batch", "card sign", "statement check", "Pull" or "mirror" in new strings.

### 5.1 The Sync

- **Header.**
  - The Sync button shows "Synced 2 h ago", or "Syncing…" while a run is going.
  - The button is `aria-disabled` while syncing, following the Wave 0 pattern.
  - A failed run says "Sync stopped. See Needs you".
  - The header shows "Needs you · N", linking to Home's list.
- **Order inside one press** (one `singleFlight`; the owner sees one Sync). This order is binding. The playback listed
  categorize as part of "pull transactions"; it was moved last after the builder check, because a categorized deposit
  can no longer be matched to an invoice, and a slow AI must not hold up the bank part.
  1. accounts and signs (as today);
  2. **new statements:** `loadMercuryStatementHistory`, made incremental. It fetches only statements ending after the
     latest one stored per account, so a sync never re-downloads history;
  3. **seed starting balances** for Mercury-created accounts that have none, under goal 7's per-type rule. This
     runs before the sign gate (`mercury/sync.ts:263`), so seeded accounts post in the same sync;
  4. transactions are staged, rules applied, signs gated and auto-posted (as today);
  5. **auto-mark** `ready` periods reconciled, with actor `sync`;
  6. invoices: certain matches applied (§5.6);
  7. cleanup detectors (as today), without the per-row uncategorized task;
  8. the run is recorded ("Synced"). The header now shows "Categorizing…";
  9. **categorize** (§5.2), outside every sync transaction. When it ends, the cleanup detectors run once more and the
     header returns to "Synced {time}". A categorize failure never marks the sync failed.
- **The scheduler** (`server/mercury-scheduler.ts`) gets the AI registry, so step 9 runs in scheduled runs too. Steps
  1–8 already run there.
- **Removed controls:**
  - Refresh accounts (Settings and Reconciliation);
  - Check signs;
  - Load statements from Mercury;
  - the Reconciliation 4-step panel;
  - Mark reconciled. Unmark stays;
  - Re-check now on Cleanup;
  - Sync now in Settings and onboarding, which become the header Sync.

  Settings → Mercury keeps: the token (Replace and Disconnect), the last-sync line, the accounts list with "Don't
  sync", and "Categorize new transactions with AI" (§5.2).
- **Token saved:** a first sync starts at once. Settings shows:

  > Connected. {N} accounts, {M} transactions waiting for your OK.

  Below it, the button "See what needs you".

### 5.2 Categorize for you (`categorizeWaiting`)

- **Which rows.** Posted entries that meet all of these:
  - they have a bank-linked line;
  - they are `unreviewed`;
  - their category is Uncategorized Cash Inflow or Outflow;
  - their date is after the close date;
  - they belong to a real (non-mirror, non-demo) company;
  - they are not a deposit with an open invoice-match proposal. Those stay in Uncategorized Cash Inflow so the matcher
    can still find them (`invoices/suggest.ts`, `DEPOSIT_SHAPE`), and they show under "To fix" as "Match a payment to
    an invoice".

  Rows the owner categorized (method `user` or `ai`) or approved are never touched.
- **"Same as last time".**
  - For the row's `groupKey` (the Wave 0 key, bank prefixes stripped), take the category of the most recent
    `reviewed` entry with the same key and the same direction (money in or money out).
  - Apply it with method `payee`.
  - The backfill marks the owner's earlier import picks `reviewed` first (§3), so they become this history.
  - With no reviewed history, fall through to AI.
- **AI.**
  - The remaining rows are grouped by `groupKey` and direction. One call carries up to 100 groups.
  - The prompt and its privacy limits are as in `suggestionPrompt` today.
  - The schema gains `sure: boolean`. "Not sure" rows sort first.
  - A suggestion is applied with method `auto-ai`; a null or unknown ledger leaves the row Uncategorized.
  - Each call is recorded in `ai_runs` (cost visible as today).
  - The provider is `overrides.categorySuggestion ?? defaultProvider` (`ai/run.ts`).
- **When AI runs:** only if AI is enabled with a provider, and the new setting "Categorize new transactions with AI" is
  on.
  - The setting defaults to on when a provider is enabled. It is a switch in Settings → Mercury and in Settings → AI.
  - With AI off or failing (`NO_PROVIDER`, `DISABLED`, `NOT_SIGNED_IN`, `RATE_LIMITED`, `TIMEOUT`, or a parse error),
    rows stay Uncategorized and the run logs the error code only. The sync itself succeeds. The outcome (done, skipped
    because AI is off, or failed with its code) is stored with the sync run, so `needsYou` can read it. Refusals before
    a call (`NO_PROVIDER`, `DISABLED`) may never reach `ai_runs`.
  - One quiet line goes in the list: "AI couldn't categorize this time ({reason}). These are below as 'Needs a
    category'." It has a button to the AI settings when the reason is sign-in.
- **Writing.** Every write is an audited `recategorizeEntry(..., { method })`, one entry at a time or in one
  transaction per group. Review status stays `unreviewed`; the owner approves.
  - `RecategorizeOptions.method` is already `string | null` and `categorization_method` is plain text
    (`ledger/edit.ts:220`, `db/schema.ts:182`), so the new values `auto-ai` and `payee` need no migration.
- **Backfill.** The first sync after the update does two things, in this order:
  1. it marks the owner's earlier import picks (`user`, `ai`) `reviewed` (§3);
  2. it runs the categorize step over every remaining qualifying row.

  Rows that are still waiting with a category (`rule`, `matched`, or no method) are not touched. They appear in "check
  and approve" as they are.
- **Approving.**
  - Choosing or changing a category on a waiting row, anywhere (the list, Transactions, the entry panel), sets it
    `reviewed` in the same write. This changes `recategorizeEntry`'s documented "review status is unchanged" for user
    picks.
  - "Approve" (one row) and "Approve all {N}" (one group) set `reviewed` without a change.
  - Each pick saves at once and shows an Undo toast (C3).
- **Teaching.** A change stores nothing new: the next "Same as last time" reads the latest reviewed entry. The change
  has an "Always do this" box. Ticked, it saves a rule from the row (`ruleFromCategorization`). Rules already carry the
  money direction (`rules/suggest.ts:124-128`, honoured in `rules/apply.ts:43-44`), so a rule made from a refund never
  catches the vendor's charges. The list groups by payee key and direction together, so a client who is also a vendor
  shows as two groups.
- **Locked months:** never categorized or recategorized by the app. A waiting row in a locked month is shown read-only
  in the list as "In a locked month. Unlock to change".

### 5.3 "Needs you" (`needsYou(db, companyId, today)`)

One engine function returns an ordered list of typed items. Home renders it, and the header count is its length.
Order:

1. **Sync problems.** Each failure with its fix (goal 8).
2. **Waiting for your OK.** Mercury and CSV imports that wait on a decision ("Continue where you left off: {file or
   account}, {N} rows"). New Mercury accounts: "Add {account}" or "Don't sync".
3. **Books ≠ bank.** Each mismatched statement month (Wave 0 `bankMatch`), plus marked months now `stale`: "{Account},
   {Month}: books ${x}, bank ${y}". The [Fix] button opens Reconciliation on that month; the starting-balance offer
   appears there when it applies.
4. **To fix.** Open cleanup tasks, excluding uncategorized, each with its real button (§5.5).
5. **Check and approve.** "{N} categorized for you: check and approve", grouped by payee:
   - one line per group: payee, count, total, category, and a source label:
     - "AI · not sure" or "AI" (`auto-ai`);
     - "Same as last time" (`payee`);
     - "Your rule" (`rule`);
     - "Matched" (`matched`, including invoice auto-matches, "Matched to invoice {number}");
     - "Imported" (no method);
   - buttons per group: [Approve {count}] and [Change];
   - groups ordered by source as listed, then by total size;
   - [Approve all {N}] at the top;
   - a group with one row shows the date.
6. **Needs a category.** "{N} need a category", grouped by payee, each with a category picker. A pick approves.
7. **Ready to lock.** "{Month} is ready to lock" with [Lock {Month}]. It shows for the earliest month after the close
   date whose close checklist passes.
8. **CPA readiness.** "Ready for your CPA: {N} steps left" opens Year end. It shows from Jan 1 until the year's taxes
   are marked filed. It reuses Year end's readiness.

Months with no statement and items with a zero count are left out. With an empty list:

> All caught up. Synced {time}.

Home keeps its Cash, Expenses, Revenue and tax cards below the list. The old "Needs attention" counter card is
replaced by the list.

### 5.4 Auto-mark

- After each sync, each period with status `ready` is marked reconciled through `markReconciled`, actor `sync`. The
  `NOT_BALANCED` guard is unchanged, so only an exact match is marked.
- The Reconciliation screen shows "Matches the bank ✓ (marked by Sync)" with Unmark.
- A period the owner unmarked is not re-marked by the app until its numbers change. `unmarkReconciled` keeps nothing
  today (`reconcile/reconcile.ts:201-216`). The builder either reads the unmark from the audit log (period and the
  ending balance it had) or adds an additive column. Either way the "until its numbers change" test compares the
  balance at unmark with the balance now.

### 5.5 Real fixes per cleanup task kind (D3)

Each kind's button and destination:
- `cardPaymentToCardPayable`: the card-payments screen;
- `clearingBalanceNonZero`: transfer matching, filtered to that account;
- `debtWithoutOrigination`: "Add the loan", the Accounts add form prefilled;
- `automatedEquityCategorization`: the entry panel for the entry;
- `mercuryChangedAfterPost`: the entry panel with Mercury's version shown;
- `mercuryStatementMismatch`: Reconciliation on that month.

`uncategorizedBalance` is no longer created per row. Existing open ones are resolved by the first Wave 1 sync, audited.

### 5.6 Invoices (C8)

- The matcher has no tiers; it scores each pair (`scoreFor`, `invoices/suggest.ts:169-179`). The scores are:
  - 1.0 for Mercury's own payment link;
  - 0.6 for an amount equal to `remainingCents`;
  - 0.3 for a fuzzy name match;
  - 0.1 for a date near the due date.
- A deposit is matched automatically only when all of these hold:
  - Mercury links it to the invoice (`mercuryMatched`);
  - its amount equals that invoice's `remainingCents` exactly;
  - no other open invoice or deposit is a candidate for the pair.

  A fuzzy name match is never enough.
- The match books through `matchInvoicePayment`, as an owner match does, and its entry stays `unreviewed`. It shows in
  "check and approve" as "Matched to invoice {number}", and the owner's Undo is the existing unmatch.
- Every other proposal goes to "To fix" as "Match a payment to an invoice".

## 6. Constraints

- Never touch `.data/` or `.env`. Verify only against a copy.
- The real Mercury API is read-only and called only on a copy with the owner's consent. The real Keychain and real AI
  providers are not used by tests or builders.
- Tests:
  - use `BOOKS_AI_PROVIDERS=fake` and `ai/fake.ts` answers;
  - the scheduler stays off under `VITEST`;
  - with no provider, or AI off, the categorize step is skipped. Every other step runs, and every row it would have
    touched stays Uncategorized and shows under "Needs a category";
  - the contract test (`apps/books-local/contract/api-contract.ts`) covers new and changed routes.
- Core:
  - money is bigint cents;
  - every write is audited;
  - AI calls run outside DB transactions;
  - `singleFlight` stays the only sync entry.
- books-ui never imports core at runtime.
- Interactive controls that wait use `aria-disabled`, not native `disabled` (Wave 0 pattern).
- The e2e suite stays green and gains:
  - a sync-then-approve journey (fake Mercury, fake AI);
  - an "All caught up" journey.
- Migrations, if any turn out to be needed, are additive. The Wave 0 backup runs before them.
- The owner's live app runs on port 5180 from the main checkout. Copy runs use another port and a cloned data folder.

## 7. Left to the builder

- Whether the Needs-you list is a new route (`GET /needs-you`) or folded into the dashboard response. One engine
  function either way.
- The exact Undo mechanics, as long as Undo restores category and review status in one audited write.
- How "Approve all" handles hundreds of rows: one transaction per group, and progress if it's slow.
- The incremental-statement boundary and the start-date rule for seeding starting balances, from Mercury's statement
  data.
- The layout of the list on narrow screens. The Maslow design tokens and the existing Home card styles apply.
