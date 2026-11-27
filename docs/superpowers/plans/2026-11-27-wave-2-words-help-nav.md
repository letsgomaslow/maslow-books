# Wave 2: Plain Words, Help and Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a non-bookkeeper understands every owner screen, finds "Lock a month" and "Send to my CPA" without being
told, and the retired words can't creep back.

**Architecture:**
- **Words** are edited where they live (approach A). A new `UI/help/glossary.ts` holds each term once. It feeds the
  Help page, the **?** popovers, and the retired-word matcher (`UI/help/retired.ts`), which both guard tests use.
- **Guard first.** Task 1 lands a rendered-text guard with an allowlist of words still to fix. Each later task deletes
  its entries, and Task 16 proves the allowlist is empty.
- **Shell.** `nav.ts` and `AppShell.tsx` regroup the nav, add an accountant disclosure and a narrow-width menu. Two new
  pages reuse the existing Settings parts. Every existing URL keeps working.
- **Errors.** `UI/format/plainError.ts` maps a few `ApiError` codes to a plain message and a fix. `ErrorAlert` shows
  the fix. A network failure becomes `ApiError(0, "UNREACHABLE")`, and the shell shows one banner for it.

**Tech Stack:** TypeScript (Node ≥ 24.2, ESM, `.ts` imports), React 19 + react-router 7 + TanStack Query, Express,
PGlite + Drizzle, Vitest + Testing Library, Playwright, Biome.

**Spec:** `docs/superpowers/specs/2026-11-27-wave-2-words-help-nav-design.md` (owner-approved 2026-11-27). Read §2
(goals and anti-goals), §3 (decisions) and the §5 section your task names before starting it. Exact copy lives in the
spec; this plan points to it and doesn't repeat it.

**Paths:**

| Alias | Path |
|---|---|
| CORE | `packages/books-core/src` |
| CORE-T | `packages/books-core/test` |
| SRV | `apps/books-local/server` |
| SRV-T | `apps/books-local/server/test` |
| LOCAL | `apps/books-local/src` |
| UI | `packages/books-ui/src` |
| UI-T | `packages/books-ui/test` |
| E2E | `apps/books-local/e2e` |

All paths are relative to `maslow-books/` in the executing worktree.

**Commands:** run them from `maslow-books/`, in the foreground.

| What | Command |
|---|---|
| Core, one file | `npm test -w @maslow/books-core -- test/<file>.test.ts` |
| Server, one file | `npm test -w @maslow/books-local -- server/test/<file>.test.ts` |
| Screens, one file | `npm test -w @maslow/books-ui -- test/<file>.test.tsx` |
| e2e, one spec | `npm run e2e -w @maslow/books-local -- e2e/<spec>.ts` |
| Everything | `npm test && npm run typecheck && npm run lint` |

## Global Constraints

- **Copy only.** Don't rename identifiers, types, API fields, DB columns, route params, components or files.
  `CompanySwitcher` and `LedgerPicker` keep their names (spec §2, anti-goals).
- **Every existing URL keeps working** with its query string. New addresses: `/month-end/lock`, `/taxes/tax-money`,
  `/help`. `/taxes` now sends to `/taxes/year-end` and `/reports` to `/reports/profit-and-loss` (spec §5.1).
- **Accountant routes keep accounting words.** These are `/journal-entries`, `/reports/general-ledger`,
  `/reports/trial-balance`, `/reports/prior-period-corrections` and `/taxes/mapping`, plus the dialogs they open.
- **Downloaded files don't change.** That covers the CPA package README, file names, and CSV and XLSX headings, as
  well as CLI output and audit text (spec §5.3).
- **Bank name.** The connection name comes from `BANK_CONNECTION_NAME` (Task 2), never a literal "Mercury" in new or
  edited owner copy. Text about a bank in general says "your bank" or `{institution} ••{last4}`.
- **Tests change with the words.** A test that finds things by old text is updated to the new text. A test that
  asserts behaviour keeps asserting the same behaviour.
- **Standing rules:**
  - never touch `.data/` or `.env`; verify only on a copy, with `BOOKS_DATA_DIR=<copy>`;
  - never call the real Mercury API or touch the Keychain;
  - no real AI providers in tests;
  - never use port 5180.
- The demo business keeps working and gets the same words.
- No `any`. Functions under about 50 lines where practical. Run `npm run lint` before each commit.
- Commits use Conventional Commits, stage explicit paths, and end with `Authored-By: Rakesh David <rakesh@maslow.ai>`.

## Review Focus

1. **Duplicate category names once codes are hidden.** Two categories named "Office supplies" in different types must
   be told apart in pickers (spec §5.3). Pinned in Task 8.
2. **Deep links that land inside a collapsed accountant group.** Opening `/reports/general-ledger` directly must show
   the group open and the item current, even when `localStorage` says closed. Pinned in Task 3.
3. **The menu panel at 375px when the page has an open dialog or a focused field.** Esc closes the top layer only, and
   focus returns to the Menu button. Pinned in Task 4.
4. **A server that stops mid-session.** Queries already on screen keep their data, the banner appears once (not one
   per query), and Try again clears it when the server answers. Pinned in Task 2.
5. **"Fix in a later month" on an entry with more than one category line, or after editing in Accounting view.** Every
   row needs a category, and an edit in Accounting view wins and is what gets saved. Pinned in Task 10.

---

### Task 1: Glossary, retired-word matcher and the guard

**Files:**
- Create: `UI/help/glossary.ts`, `UI/help/retired.ts`
- Create: `UI-T/plain-words.test.tsx`, `UI-T/fixtures/owner-pages.ts`
- Create: `CORE-T/plain-words-core.test.ts`
- Modify: `UI/index.ts` (export `GLOSSARY`, `findRetiredWords`)

**Interfaces:**
- Produces:
  - `interface GlossaryEntry { id: string; term: string; meaning: string; cpaWord?: string; retired?: string[]; seeAlso?: string[] }`
  - `const GLOSSARY: readonly GlossaryEntry[]` (in Help order)
  - `glossaryEntry(id: string): GlossaryEntry` (throws on an unknown id)
  - `findRetiredWords(text: string): string[]`, which returns each retired word found
  - `UI-T/fixtures/owner-pages.ts` exports `OWNER_PAGES: OwnerPage[]`, where
    `OwnerPage = { path: string; screens: RouteObject[]; routes: () => Record<string, unknown>; ready: string }`.
    `ready` is text that proves the page's main content has rendered.
  - `STILL_TO_FIX: Record<string, string[]>` in `plain-words.test.tsx`, keyed by route path.
- Constraint: `retired.ts` imports only from `./glossary.ts`, and `glossary.ts` imports nothing. No React, no DOM
  types. The core test imports `retired.ts` by relative path
  (`../../books-ui/src/help/retired.ts`), because neither package depends on the other.

- [ ] **Step 1: Write `UI-T/plain-words.test.tsx` matcher cases**

```ts
it("finds retired words, case-insensitively, as whole words", () => {
  expect(findRetiredWords("Open the Ledger")).toEqual(["ledger"]);
  expect(findRetiredWords("Reconciliation is done")).toEqual(["reconciliation"]);
  expect(findRetiredWords("Ledgers")).toEqual([]); // whole words only
});
it("allows credit card and debit card", () => {
  expect(findRetiredWords("Credit card ••4410 and a debit card")).toEqual([]);
  expect(findRetiredWords("Debit 45.00")).toEqual(["debit"]);
});
it("matches Post and Pull only in the retired phrases", () => {
  expect(findRetiredWords("Post office")).toEqual([]);
  expect(findRetiredWords("Post correcting entry")).toContain("post correcting entry");
  expect(findRetiredWords("Pull again")).toEqual(["pull again"]);
});
it("every glossary id is unique and every seeAlso exists", () => { /* … */ });
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `npm test -w @maslow/books-ui -- test/plain-words.test.tsx`. Expected: FAIL, module not found.

- [ ] **Step 3: Write `glossary.ts` and `retired.ts`**
- Glossary entries are the rows of spec §5.3's words table, plus the extra terms listed under it (Sync, Needs you,
  Rule, Receipt, 1099, Send to my CPA), with `term` and `meaning` copied verbatim.
- `retired` holds each row's retired words, lower-cased. Debit and credit are on the list; Equity, Liability and Assets
  are not (they stay, in brackets).
- `cpaWord` is set where the CPA uses another word: Category → "ledger account", Check against the bank →
  "reconciliation", Owner money → "equity", Fix in a later month → "prior-period correction", Lock → "close the
  period".
- The 1099 meaning reads its threshold from a parameter, so make `meaning` either a string or
  `(ctx: { necThreshold: string }) => string`.
- `findRetiredWords`:
  - builds one regex from every `retired` entry, longest first, with `\b` boundaries and the `i` flag;
  - "tin" alone is matched case-sensitively, as `TIN`;
  - strips `credit card` and `debit card` before matching;
  - matches "post" and "pull" only as the phrases in the list.

- [ ] **Step 4: Run it and confirm it passes**

- [ ] **Step 5: Add the rendered guard to the same test file**

```ts
const ACCOUNTANT = ["/journal-entries", "/reports/general-ledger", "/reports/trial-balance",
  "/reports/prior-period-corrections", "/taxes/mapping"];
const STILL_TO_FIX: Record<string, string[]> = { /* filled in Step 7 */ };

describe.each(OWNER_PAGES)("$path speaks plainly", (page) => {
  it("shows no retired word beyond its allowlist", async () => {
    renderInShell(page.path, page.routes(), page.screens);
    await screen.findByText(page.ready, { exact: false });
    const found = visibleWords(document.body).flatMap(findRetiredWords);
    const allowed = new Set(STILL_TO_FIX[page.path] ?? []);
    expect([...new Set(found)].filter((w) => !allowed.has(w))).toEqual([]);
  });
});
```

- `visibleWords(root)` returns the text of every text node plus `aria-label`, `title` and `placeholder`. It skips
  subtrees marked `[data-cpa-word]` and `[hidden]`.
- `OWNER_PAGES` covers:
  - every nav item's path except the accountant ones;
  - `/import/:batchId` (with one batch waiting);
  - `/cleanup-tasks/card-payments`;
  - `/receipts/upload`;
  - `/onboarding`.

  Each page's `routes()` starts from `defaultRoutes()` and adds enough data to fill the page, taken from that
  screen's existing test (move inline fixtures into `UI-T/fixtures/` when you need them twice).

- [ ] **Step 6: Run the guard and collect today's hits**

Run: `npm test -w @maslow/books-ui -- test/plain-words.test.tsx`. Expected: FAIL. Each failure names a path and its
words.

- [ ] **Step 7: Fill `STILL_TO_FIX` with exactly those hits** so the suite passes. Run it again. Expected: PASS.

- [ ] **Step 8: Write `CORE-T/plain-words-core.test.ts` with its own allowlist**

It collects owner text from core over the existing test fixtures. For each source, it asserts
`findRetiredWords(text)` minus `CORE_STILL_TO_FIX[source]` is empty. The sources are:
- `detectCleanupTasks` → every task's `title` and `description` (source `"tasks"`);
- `needsYou` → every item's text fields (`"needsYou"`);
- `yearEndChecklist` → `label` and `detail` (`"yearEnd"`);
- the close checklist → labels (`"close"`);
- the import gate's messages (`"importGate"`).

Fill `CORE_STILL_TO_FIX` with today's hits. Run it: `npm test -w @maslow/books-core -- test/plain-words-core.test.ts`.
Expected: PASS.

- [ ] **Step 9: Commit**: `test(words): glossary, retired-word matcher and plain-words guards`

---

### Task 2: Bank name, plain errors and the unreachable banner

**Files:**
- Create: `CORE/mercury/name.ts`, `UI/format/plainError.ts`, `UI/components/shell/UnreachableBanner.tsx`
- Modify: `CORE/index.ts`, `UI/api/client.ts` (`sender`), `UI/components/ErrorAlert.tsx`,
  `UI/components/shell/AppShell.tsx`, `UI/index.ts`
- Test: `UI-T/plain-error.test.tsx`, `UI-T/shell.test.tsx`, `UI-T/client.test.ts`

**Interfaces:**
- Produces:
  - `BANK_CONNECTION_NAME = "Mercury"` (core, exported).

    *The UI has no core dependency, so it keeps its own `UI/format/bankName.ts` with the same constant and a comment
    naming the core file. Task 16 adds a test asserting the two are equal.*
  - `type ErrorFix = { label: string; to: string } | { label: string; onClick: () => void }`
  - `plainError(error: unknown, ctx?: { month?: string; onReplaceToken?: () => void; onRetry?: () => void }): { message: string; fix: ErrorFix | null }`
  - `ErrorAlert({ message, fix }: { message: string | null | undefined; fix?: ErrorFix | null })`
  - `ApiError` with `status === 0` and `code === "UNREACHABLE"` when `fetch` rejects with anything but an `AbortError`.
  - `<UnreachableBanner />`, rendered once by `AppShell` above the header.

- [ ] **Step 1: Write failing tests**
- In `client.test.ts`, `it("turns a network failure into UNREACHABLE")`: a `fetch` that rejects with
  `TypeError("Failed to fetch")` makes the call reject with `ApiError` `{ status: 0, code: "UNREACHABLE" }`. An
  `AbortError` still rejects as itself.
- In `plain-error.test.tsx`, cases for spec §5.8:
  - `INVALID_TOKEN` → message "Mercury stopped accepting the saved token." and fix label "Replace token";
  - `CLOSED_PERIOD` with `ctx.month = "January"` → "January is locked, so this can't change it." and a fix
    `{ label: "Unlock January", to: "/month-end/lock" }`;
  - `UNREACHABLE` → "Can't reach Maslow Books. It may have stopped." and fix "Try again";
  - an unknown code keeps the server message, but `12345 cents` → `$123.45` and `2026-10-03` → `Oct 3, 2026`, and a
    UUID is removed.
- In `shell.test.tsx`, `it("shows one unreachable banner and clears it on Try again")`:
  - two queries fail as UNREACHABLE → one `role="alert"` with the §5.8 text;
  - the mock is switched to answer, then "Try again" is clicked → the banner is gone and the data from before the
    failure was still shown throughout.
- Before writing the plain-error cases, confirm which code the core client uses for a revoked or expired token
  (read `CORE/mercury/client.ts` and `CORE/mercury/errors.ts`). Map every such code, not only `INVALID_TOKEN`.

- [ ] **Step 2: Run the three files and confirm they fail**

- [ ] **Step 3: Implement**
- `sender` wraps `doFetch` in try/catch.
- `plainError` cleans up unknown messages with three regexes: cents, ISO dates and UUIDs.
- `UnreachableBanner` subscribes to the `QueryCache` for errors whose `code === "UNREACHABLE"`. It shows while any is
  present, and Try again calls `queryClient.refetchQueries({ type: "active" })`.

- [ ] **Step 4: Run the three files and confirm they pass**

- [ ] **Step 5: Commit**: `feat(errors): plain errors with their fix, and one unreachable banner`

---

### Task 3: Navigation regroup

**Files:**
- Modify: `UI/components/shell/nav.ts`, `UI/components/shell/AppShell.tsx` (`NavList`, `useVisibleNav`),
  `UI/theme/app.css`, `LOCAL/routes.tsx` (redirects for `/taxes` and `/reports`, plus placeholder routes for the three
  new pages)
- Test: `UI-T/shell.test.tsx`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `NavItem.when?: "mercuryComparison" | "invoices"`
  - `NavItem.collapsible?: { storageKey: string }`
  - `BOOKS_NAV`, in the exact order and labels of spec §5.1
  - `activeNavItem(items, pathname)`, unchanged
  - `isGroupCurrent(item: NavItem, pathname: string): boolean`
  - the routes `month-end/lock`, `taxes/tax-money` and `help`, which render placeholder screens until Tasks 5 and 7

- [ ] **Step 1: Write failing tests in `shell.test.tsx`**
- `it("lists the nav in the owner's order")` checks the labels top to bottom against spec §5.1, with Invoices shown
  and the accountant group collapsed.
- `it("keeps every existing address")`: each address in the spec §5.1 table renders its screen.
- `it("sends /taxes and /reports to their first item")`: `/taxes` goes to `/taxes/year-end`, and `/reports` to
  `/reports/profit-and-loss`.
- `it("marks Month end current on /reconciliation and /month-end/lock")`.
- `it("opens the accountant group when the current page is inside it")` (Review Focus 2): `localStorage` holds closed,
  and the route is `/reports/general-ledger`. The disclosure is `aria-expanded="true"` and General ledger has
  `aria-current="page"`.
- `it("remembers the accountant group open or closed")`.
- `it("shows Invoices only with an invoice or a Mercury connection")`, in three cases: none, one invoice, connected.

- [ ] **Step 2: Run it and confirm it fails**

- [ ] **Step 3: Implement**
- Group labels stay non-links.
- The collapsible group renders a `<button aria-expanded aria-controls>` in place of the label.
- `useVisibleNav` adds the `invoices` condition, using `useInvoices({ limit: 1 })` (or the cheapest existing count;
  check `UI/api/hooks.ts:258`) and `useMercuryConnection`.

- [ ] **Step 4: Run it and confirm it passes.** Then run the whole UI suite and update the tests that clicked old nav
  labels.

- [ ] **Step 5: Remove the nav-label entries from `STILL_TO_FIX`.** Run `plain-words.test.tsx` and confirm it passes.

- [ ] **Step 6: Commit**: `feat(nav): group the nav around the owner's questions`

---

### Task 4: The nav at narrow widths

**Files:**
- Create: `UI/components/shell/MenuPanel.tsx`, `UI/components/shell/useNarrow.ts`
- Modify: `UI/components/shell/AppShell.tsx`, `UI/theme/app.css`, `UI/components/shell/PeriodPicker.tsx` (the chip)
- Test: `UI-T/shell.test.tsx`, `UI-T/header-layout.test.ts`; Create: `E2E/narrow.spec.ts`

**Interfaces:**
- Produces:
  - `useNarrow(): boolean`, true below 800px, via `matchMedia("(max-width: 799px)")`
  - `<MenuPanel items onClose />`

- [ ] **Step 1: Write failing tests**
- `it("folds the nav into a Menu button below 800px")`: with `matchMedia` stubbed narrow, there is no sidebar, and a
  button named "Open menu" with `aria-expanded="false"`.
- `it("moves focus into the menu and back")`:
  - opening focuses the first link;
  - Tab from the last link wraps to the first;
  - Esc closes it and focuses "Open menu";
  - clicking a link closes it and navigates.
- `it("Esc closes only the top layer")` (Review Focus 3): with a dialog open over the page, Esc closes the dialog and
  leaves the menu state alone. With the menu open, Esc closes the menu.
- `header-layout.test.ts`: the header and the sidebar brand use the same height variable at both widths.
- `E2E/narrow.spec.ts`:
  - at 375×812 and at 800×900, open the menu, go to Lock a month, and confirm the title is visible;
  - the period chip's text is not truncated (`scrollWidth <= clientWidth`).

- [ ] **Step 2: Run the tests and confirm they fail**

- [ ] **Step 3: Implement**
- Use one CSS custom property `--mb-header-height`, shared by `.mb-header` and `.mb-brand`.
- The chip either shows the full month label or wraps under the title.

- [ ] **Step 4: Run the tests and confirm they pass**, including `npm run e2e -w @maslow/books-local -- e2e/narrow.spec.ts`

- [ ] **Step 5: Commit**: `feat(shell): menu button and aligned header at narrow widths`

---

### Task 5: Lock a month and Tax money pages; links repointed

**Files:**
- Create: `UI/screens/month-end/LockMonthScreen.tsx`, `UI/screens/taxes/TaxMoneyScreen.tsx`
- Modify:
  - `UI/screens/settings/SettingsScreen.tsx`: move `MonthCloseSection` out into `UI/screens/month-end/LockMonth.tsx`,
    and stop rendering `TaxMoneySection`;
  - `UI/screens/home/EstimatedTaxCard.tsx` (`TAX_MONEY_SETTINGS` → `"/taxes/tax-money"`);
  - `UI/screens/settings/CloseDialog.tsx` (links);
  - `CORE/tax/year-end.ts`: `closedItem.link` → `/month-end/lock?date=${y}-12-31`. The business item stays
    `/settings#your-business`;
  - `UI/index.ts`, `LOCAL/routes.tsx`;
  - every other link into Settings for month close or tax money. Find them with
    `grep -rn -e '"/settings' -e '`/settings' packages/books-core/src packages/books-ui/src`, which includes the
    "ready to lock" item in `CORE/needs-you` and the close checklist. Links to the Mercury, AI or business sections
    stay.
- Test: `UI-T/lock-month.test.tsx`, `UI-T/settings.test.tsx`, `CORE-T/year-end.test.ts`

**Interfaces:**
- Produces: `LockMonthScreen({ today }: { today?: IsoDate })` and `TaxMoneyScreen({ today }: { today?: IsoDate })`,
  both exported from `UI/index.ts`.
- `?date=YYYY-MM-DD` presets the lock date. An invalid or future date is ignored, and the default is used.

- [ ] **Step 1: Write failing tests**
- `lock-month.test.tsx`:
  - `it("says no month is locked yet")` and `it("says what is locked")`, with the spec §5.2 copy;
  - `it("presets the date from ?date")`;
  - `it("ignores a bad ?date")`;
  - `it("locks and unlocks through the existing dialogs")`: the same API calls as today's Settings tests, moved over.
- `settings.test.tsx`: `it("no longer shows Month close or Tax money")`.
- `CORE-T/year-end.test.ts`: the closed item's link is `/month-end/lock?date=2026-12-31` for 2026.
- Tax money: `it("shows one line when no amounts are entered")`, with the spec §5.2 copy.

- [ ] **Step 2: Run them and confirm they fail**

- [ ] **Step 3: Implement.** Move the code; don't rewrite it. The words inside change in Task 9 (lock) and Task 12
  (tax money), and these tests use the words of spec §5.2 now.

- [ ] **Step 4: Run them and confirm they pass**, then the whole UI and core suites

- [ ] **Step 5: Commit**: `feat(month-end): Lock a month and Tax money get their own pages`

---

### Task 6: Settings order, contents list, and "Your data" (B2)

**Files:**
- Modify: `UI/screens/settings/SettingsScreen.tsx` (section order, `id`s, contents list; `CompanySection` split into
  the "Your business" facts and "Your data"), `UI/screens/settings/Section.tsx` (if the contents list needs titles)
- Create: `SRV/routes/data-location.ts`, `UI/screens/settings/YourDataSection.tsx`
- Modify: `SRV/app.ts` (mount), `UI/api/client.ts` + `UI/api/hooks.ts` (two calls)
- Test: `UI-T/settings.test.tsx`, `SRV-T/data-location.test.ts`

**Interfaces:**
- Produces:
  - `GET /api/data-location` → `{ booksFile: string; receiptsFolder: string }`, absolute paths built from the
    server's `dataDir`;
  - `POST /api/data-location/reveal` with `{ which: "booksFile" | "receiptsFolder" }` → 204. It runs `open -R <path>`
    through `execFile`, with no shell. It accepts only those two values, so no path ever comes from the client;
  - section ids `your-business`, `connections`, `taxes`, `tags`, `your-data`. Keep the existing `mercury` and
    `ai-providers` ids on their sections, since Home links to them.

- [ ] **Step 1: Write failing tests**
- `settings.test.tsx`:
  - `it("orders sections and lists them at the top")`: the h2s in order are Your business, Connections, Taxes, Tags,
    Your data, and the contents links point to `#your-business`…`#your-data`;
  - `it("shows real paths with Copy and Show in Finder")`;
  - `it("points to Tax money's new home until Jan 31, 2027")`, with today 2027-01-31 → shown and 2027-02-01 → gone.
- `data-location.test.ts`:
  - it returns paths under the test `dataDir`;
  - `reveal` with `which: "booksFile"` calls an injected `reveal(path)` once with that path;
  - `which: "../x"` → 400. Inject the runner, and never run `open` in tests.

- [ ] **Step 2: Run them and confirm they fail**

- [ ] **Step 3: Implement.** The server route takes `reveal: (path: string) => Promise<void>` in its options, and
  `main.ts` passes the real one.

- [ ] **Step 4: Run them and confirm they pass**

- [ ] **Step 5: Commit**: `feat(settings): owner order, contents list, and where your data lives`

---

### Task 7: Help page, **?** popovers and page subtitles

**Files:**
- Create: `UI/screens/help/HelpScreen.tsx`, `UI/components/HelpTerm.tsx`
- Modify:
  - `UI/components/shell/PageHeader.tsx`: add `subtitle?: string`, rendered under the title as
    `<p className="mb-page-header__subtitle">`;
  - every screen named in spec §5.6: pass its subtitle;
  - `UI/index.ts`, `LOCAL/routes.tsx` (`help`);
  - `UI/theme/app.css`.
- Test: `UI-T/help.test.tsx`, `UI-T/shared-parts.test.tsx`

**Interfaces:**
- Consumes: `GLOSSARY`, `glossaryEntry` (Task 1). The 1099 threshold comes from the contractors response's
  `thresholdCents` for the current year. If no call returns it, add `necThresholdCents` to an existing tax response.
  Don't type in $2,000.
- Produces:
  - `HelpTerm({ id }: { id: string })` renders the "?" button and its popover;
  - `HelpScreen()`;
  - Help section ids: `each-month`, `tax-time`, `words`, `something-wrong`. Each glossary term gets
    `words-{entry.id}`.

- [ ] **Step 1: Write failing tests**
- `help.test.tsx`:
  - `it("shows the four sections in order")`;
  - `it("lists every glossary term with its meaning")`;
  - `it("marks the CPA's word so the guard skips it")`: each `cpaWord` sits inside `[data-cpa-word]`;
  - `it("reads the 1099 threshold from the API")`: a mock answering 200000 cents shows "$2,000".
- `shared-parts.test.tsx`:
  - `it("HelpTerm opens with Enter and Space, closes with Esc and returns focus")`;
  - `it("HelpTerm links to its Help entry")`: `/help#words-category`;
  - `it("PageHeader shows a subtitle")`.

- [ ] **Step 2: Run them and confirm they fail**

- [ ] **Step 3: Implement**
- Copy the Help text verbatim from spec §5.4 and the subtitles verbatim from spec §5.6.
- Place a **?** at the minimum spots in spec §5.5. Spots on screens that later tasks rename are placed there, not here.

- [ ] **Step 4: Run them and confirm they pass.** Then run `plain-words.test.tsx`, which should still pass: subtitles
  add no retired words.

- [ ] **Step 5: Commit**: `feat(help): Help page, glossary popovers and page subtitles`

---

### Tasks 8–14: The words pass

Each words task follows the same five steps:
1. In the task's test files, change the expected text to the new words, and add the listed new tests.
2. Run them and confirm they fail.
3. Edit the strings in the listed files.
4. Run the task's tests, then the whole UI suite (and core where listed), and update other tests that find things by
   old text. Delete the task's routes from `STILL_TO_FIX` (and its sources from `CORE_STILL_TO_FIX`), and confirm both
   guards pass.
5. Commit.

Words come from spec §5.3, and exact sentences from the spec section named.

### Task 8: Transactions, Add transactions and Receipts

**Files:**
- `UI/screens/transactions/*`
- `UI/screens/imports/*`
- `UI/screens/receipts/*`
- `UI/components/LedgerPicker.tsx`
- `UI/screens/onboarding/*`: words only; the field hints from §5.9

**Changes:**
- Pickers show no codes. When two categories share a name, show `{name} · {type in plain words}`, and the code too if
  they still clash (§5.3).
- `EntryPanel.tsx`'s debit/credit table goes inside a `<details data-cpa-word>` titled "Accounting view", closed by
  default (§5.3).
- A9: a re-uploaded file says "Already added on {date}. Nothing new in this file.", offers "Open that import", and
  starts no review (§5.11).
- A12: the Amount column follows Description, and Tags is hidden until the business has a tag.
- B9: "Receipts in Mercury" shows only when Mercury is connected.
- Add/Added, Waiting for your OK, Matches your statement, Starting balance.
- Field hints: statement file, books start date, starting balance (§5.9).

**New tests:**
- `ledger-picker.test.tsx`: `it("tells same-named categories apart without codes")` (Review Focus 1). Two "Office
  supplies" entries, one Expense and one Asset, show "Office supplies · Expenses" and "Office supplies · What you own".
  Two identical in type and name each show their code.
- `imports.test.tsx`: `it("says a re-uploaded file has nothing new")`.
- `accounts.test.tsx` or `onboarding.test.tsx`: the field hints show.

**Commit:** `feat(words): plain words for transactions, imports and receipts`

### Task 9: Month end (Check against the bank, To fix, Lock a month) and N6

**Files:**
- `UI/screens/reconciliation/*`
- `UI/screens/tasks/*` (except `CorrectionDialog.tsx`, which is Task 10)
- `UI/screens/month-end/*`
- `UI/screens/settings/CloseDialog.tsx`, `ReopenDialog.tsx`, `closeShared.tsx`
- `UI/components/useHashTarget.ts`

**Changes:**
- Lock, Unlock and "Lock through…" (§5.2), Matches the bank and Doesn't match the bank, To fix.
- N5: "Post a correction" (`taskFix.ts:77`) becomes "Fix in a later month".
- A11: "{BANK_CONNECTION_NAME} says {X} · your books say {Y} · {Z} apart", and mismatch tasks show "Amount $45.00 →
  $54.00".
- N6: on arrival at `/cleanup-tasks#task-<id>`, the row with that id (now `tabIndex={-1}`) receives focus. A link that
  names no item focuses the page `h1`. Do this in `useHashTarget`, so Settings anchors get it too.

**New tests:**
- `tasks.test.tsx`:
  - `it("focuses the task named in the link")`;
  - `it("focuses the title when the link names no task")`;
  - `it("names the fix 'Fix in a later month' everywhere")`.
- `reconciliation.test.tsx`: A11 amounts.

**Commit:** `feat(words): plain words for month end, and focus where Home links land`

### Task 10: "Fix in a later month" dialog (owner decision 7, A7, N5)

**Files:**
- Modify: `UI/screens/tasks/CorrectionDialog.tsx`; split it if it passes about 300 lines, into
  `CorrectionPlainRows.tsx` and `CorrectionEditor.tsx`
- Modify: `UI/screens/transactions/EntryPanel.tsx` (button label), `UI/screens/journal/EntryDetailPanel.tsx` (button
  label), `UI/screens/imports/HeldRows.tsx` (words only)
- Test: `UI-T/corrections.test.tsx`

**Interfaces:**
- Consumes: today's `draftLines(detail)` and `toInput(lines)`. The saved payload must equal today's for the same
  choices.
- Produces: the dialog title "Fix in a later month", and the button "Add the fix".

**Steps:**
- [ ] **Step 1: Write failing tests in `corrections.test.tsx`**
- `it("shows one Move row per category line")`: an entry with two non-bank lines shows two rows, "Move $45.00 from
  Office supplies to" and "Move $12.00 from Meals to", each with a category picker.
- `it("enables Add the fix only when every row has a category")` (Review Focus 5).
- `it("says the month stays locked and when the fix is added")`, with the spec §5.3 / A7 sentence and the date
  defaulting to the first open day.
- `it("saves the same entry as the old editor")`: picking Travel for both rows sends exactly the lines today's editor
  sent for the same picks. Compare against a fixture captured from the current test.
- `it("an edit in Accounting view is what gets saved")` (Review Focus 5):
  - open "Accounting view" and change an amount → the plain rows show "Edited in Accounting view", and the save sends
    the edited lines;
  - "Reset" returns to the plain rows.
- `it("keeps debit and credit inside Accounting view only")`: `findRetiredWords` over the dialog, minus
  `[data-cpa-word]`, is empty.

- [ ] **Step 2: Run it and confirm it fails**

- [ ] **Step 3: Implement**
- State is `{ mode: "plain" | "edited"; lines: DraftLine[] }`.
- Plain rows set `ledgerId` on each `-correct` line.
- The editor writes `lines` and sets `mode: "edited"`. "Reset" rebuilds from `draftLines`.

- [ ] **Step 4: Run it and confirm it passes**, then the whole UI suite

- [ ] **Step 5: Remove the matching `STILL_TO_FIX` entries, confirm the guard passes, and commit**:
  `feat(fix): pick a category to fix a locked month; editor kept under Accounting view`

### Task 11: Home and reports

**Files:**
- `UI/screens/home/*`
- `UI/screens/reports/ReportScreen.tsx` and its parts (not the accountant reports)
- `UI/components/shell/CompanySwitcher.tsx` (B10 chip, B4)

**Changes:**
- Metrics become Months of cash left, Cash is growing, Cash added per month.
- Balance sheet headings: "What you own (assets)", "Money you owe (liabilities)", "Owner money (equity)".
- A8: Needs you counts are all-time, and any count limited to a period names the period.
- A13: "vs {September}". For the month in progress, compare the same days ("Nov 1–27 vs Oct 1–27"), and the "compared
  with" line goes. Check whether the dashboard API already returns the comparison range. If it can't do same-day
  ranges, add a `compare: "sameDays"` option to the core dashboard query, with a core test.
- B8: balance-check rows show only when a check fails, as "Needs a look".
- B10: the "No closed periods" chip is hidden until the first lock, then reads "Locked through {date}".
- B4: the Mercury Books copy is not in the business picker.
- "Company" becomes "Business" in visible text.

**New tests:**
- `home.test.tsx`: `it("compares the same days for the month in progress")`, `it("never shows −100%")`.
- `reports.test.tsx`: `it("hides passing balance checks")`.
- `company-switcher.test.tsx`: `it("hides the lock chip until the first lock")`, `it("leaves the Mercury Books copy out")`.

**Commit:** `feat(words): plain words for Home, reports and the business picker`

### Task 12: Taxes & CPA

**Files:**
- `UI/screens/taxes/*` (not `TaxMappingScreen`)
- `UI/screens/settings/TaxesFiledDialog.tsx`
- `CORE/tax/year-end.ts` (labels)
- the CPA download dialog (`package-dialog`)

**Changes:**
- Send to my CPA; Return filed for {year} or Return filed through {date} (§5.3).
- A5: "Needs a look" while any payee is unchecked; label both uncategorized totals; Home and Year end use one "Business
  details: Done" rule. Export the rule from core, or compute it in one UI helper used by both.
- A10: Uncategorized is never "Needs a tax category", and the uncategorized check links to
  `/transactions?category=uncategorized` (use the filter param that exists) as "Categorize {n} transactions".
- D6: the "Books locked" row has the button "Lock through Dec 31, {year}" (link from Task 5).
- "What's inside" (§5.10).
- Help's 1099 line already reads the threshold (Task 7).

**New tests:**
- `contractors.test.tsx` or the year-end test: A5 "Needs a look".
- `package-dialog.test.tsx`: `it("lists what's inside")`.
- `CORE-T/year-end.test.ts`: A10 excludes Uncategorized from unmapped.
- A test for the "Return filed through {date}" case with a mid-year date.

**Commit:** `feat(words): plain words for taxes and the CPA package dialog`

### Task 13: Setup and Settings

**Files:**
- `UI/screens/accounts/*`
- `UI/screens/chart/*`
- `UI/screens/rules/*`
- `UI/screens/settings/**` (Mercury, AI, Business, Tags)
- `UI/screens/invoices/*`

**Changes:**
- Categories page (§5.3): the Code and Normal-side columns sit behind "Show accounting details" (in `localStorage`,
  marked `data-cpa-word` when shown); the tabs read What you own, Money you owe, Owner money, Income, Expenses; adding
  a category pre-fills the next free code in the type's range (computed in the UI from the loaded list).
- Rules as sentences (§5.11).
- B8:
  - "Test a run" and the Gemini CLI row go;
  - "Test connection" says "Connected. {BANK_CONNECTION_NAME} answered." or shows the Task 2 error;
  - the AI usage table goes behind a collapsed "Usage details".
- B6: "from Mercury", and "added Nov 21" (CORE/mercury/invoices-sync.ts).
- Business details field hint (§5.9).
- Skipped invoices: "{n} invoices couldn't be added. {reason}" with "Open invoices" (§5.8).

**New tests:**
- `chart.test.tsx`: `it("hides codes until accounting details are shown")`, `it("pre-fills the next free code")`.
- `rules.test.tsx`: `it("shows a rule as a sentence")`.
- `ai-providers.test.tsx`: `it("has no Test a run or Gemini CLI")`.
- `mercury-settings.test.tsx`: `it("says Test connection worked")`.

**Commit:** `feat(words): plain words for setup and settings`

### Task 14: Words that come from core, and stored text

**Files:**
- `CORE/cleanup/*` (task titles and descriptions)
- `CORE/needs-you/*`
- the sync problem messages (`CORE/mercury/sync*.ts`)
- `CORE/import/gate.ts`
- `CORE/close/*` (checklist labels)
- `SRV/main.ts`: `refreshOpenTaskTitles(db)` after `backfillOwnerPicks`, the same per-working-company loop that logs
  and never throws
- `UI/screens/home/NeedsYouList.tsx` and wherever the last sync error shows: when it has a code, show it through
  `plainError`

**Interfaces:**
- Produces: `refreshOpenTaskTitles(db: BooksDb): Promise<void>` in `SRV/main.ts`. It calls
  `detectCleanupTasks(db, companyId, { asOf: localToday() })` for each working, non-demo company.

**New tests:**
- `CORE-T/plain-words-core.test.ts`: `CORE_STILL_TO_FIX` empty for tasks, needsYou, yearEnd, close and importGate.
- `SRV-T/startup.test.ts` (or the existing server start test):
  - an open task with an old title gets the new title after start-up;
  - a dismissed one keeps its old title;
  - a detection failure is logged and start-up continues.
- `UI-T/plain-words.test.tsx`: the To fix history tab is listed as exempt (resolved and dismissed rows), with a
  comment pointing to spec §5.3.

**Commit:** `feat(words): plain words from core, refreshed on start-up`

### Task 15: Empty states

**Files:** `UI/components/EmptyState.tsx` (create, or extend if one exists; check `UI/components`). Then the seven
screens in spec §5.7.

**Interfaces:** `EmptyState({ message, action }: { message: string; action?: { label: string; to: string } | { label: string; onClick: () => void } })`.

- [ ] **Step 1: Write failing tests.** For each of the seven screens, in its own test file:
  - `it("says why it's empty and offers the next step")`, using the spec §5.7 copy;
  - `it("says filters hide everything and offers Clear filters")`, where the screen has filters.
- [ ] **Step 2: Run them and confirm they fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run them and confirm they pass**
- [ ] **Step 5: Commit**: `feat(empty): one sentence and one next step on every empty page`

### Task 16: Close out

**Files:**
- `UI-T/plain-words.test.tsx`, `CORE-T/plain-words-core.test.ts`
- `E2E/*.spec.ts` (words)
- Create: `UI-T/bank-name.test.ts`, `docs/superpowers/plans/2026-11-27-wave-2-outcome.md`

- [ ] **Step 1: Add the closing tests:**
  - `it("has nothing left to fix")`: `expect(STILL_TO_FIX).toEqual({})`, and the same for `CORE_STILL_TO_FIX`;
  - `bank-name.test.ts`: the UI `BANK_CONNECTION_NAME` equals core's. Read core's file as text, because the packages
    don't depend on each other.

  Run them. Expected: PASS. If they fail, the leftover entries name the task that missed them; fix those words.
- [ ] **Step 2: Update the e2e specs that find things by old text,** then run the whole e2e suite
  (`npm run e2e -w @maslow/books-local`). Expected: all pass.
- [ ] **Step 3: Run `npm test && npm run typecheck && npm run lint` from `maslow-books/`.** Expected: all green.
  Record the counts per suite.
- [ ] **Step 4: Walk through the app on a copy.**
  - Copy `.data/` to a temporary folder, without opening or reading the original beyond the copy.
  - Start the app with `BOOKS_DATA_DIR=<copy>` on a port other than 5180.
  - Screenshot every owner page at 1280px and the menu at 375px, and check them against spec §5.6 and §5.7.
  - Use no Mercury token and no AI.
- [ ] **Step 5: Write the outcome doc** in the format of `2026-11-26-wave-1-outcome.md`: what shipped, test counts,
  rulings made, and the backlog. The backlog includes the review items left out by spec §2, the stale-lock half of H3,
  and anything deferred here.
- [ ] **Step 6: Commit**: `docs(wave-2): outcome, verification and backlog`
