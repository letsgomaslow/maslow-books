# Prototype status — Nov 23, 2026

**Done:** full working prototype v1, published privately at https://claude.ai/artifact/VPryWWiE8NctDcfJHNR2us. Local: `design-lab/prototype/` (serve with the `ux-lab` launch config, open `/prototype/`).

## Done
- Research: `research/current-ui-audit.md`, `ux-trends-2026.md`, `roadmap-and-goals.md`, `feature-inventory.md`, `mercury-parity.md`
- Core (lead): tokens + base CSS (Maslow palette, Manrope, logo), store with undo/audit/rules, seed data, report engine, simulated AI, shell/router/⌘K/notifications
- Screens: Today (lead); setup/onboarding/import; inbox/transactions/receipts/Mercury comparison; reports/journal/chart; accounts/reconcile/invoices/rules; close/tax center; settings/AI/Ask
- Integration fixes applied to core from builder reports (dialog arrays, confirm, transitions, canClose, tax summary signs, cash-flow rules, focus, CSS variables, inbox de-dupe, sheet beforeClose, corrections resolve tasks, logo ids, AI labels, receipts during setup)
- Close rule fix: clearing ledgers pass when they net to zero at month end (prior-period corrections no longer block)
- Verification: tour 432 renders clean (night + day); e2e story 11/11; single-file build smoke-tested

- Two more high-level directions for the ICP, on a design canvas: B Coach and C Money map (https://claude.ai/artifact/W3DNurGCuuH4cDx5bmU3Dp; source in `directions/project/`)

- The owner picked B, Coach. Did AI CFO research, ideation and critique (`research/ai-cfo/01–06`); added 5 Coach v2 screens to the canvas's "Coach v2: CFO habits" page; fixed the v1 Coach copy (Jordan, $2,000 1099 line, card ••4021, CPA-sourced tax estimate, Search instead of Ask)
- **Decided (Nov 23): S-corp first.** Build order is in `research/ai-cfo/06-concept-set-v2.md`: Tax money (extend Plan 4 Task 8), then the letter, the ranked check-in, Ahead, Check a purchase, and year-end facts for the CPA. Diaz/Schedule C is deferred.
- Added "data through" lines to Tax money and Check a purchase
- Open: "Ahead" vs "Money"; weekly email; a paper test with 5–8 owners

## Known gaps (prototype-level)
- AI, Mercury sync, invites and file reading are simulated
- General ledger has no paging; journal has no paste-from-spreadsheet; no XLSX export
- A partial invoice payment still categorizes the whole deposit
- The Summit card shows a small credit balance by design (seeded card-payment mistakes); resolving the tasks fixes it

## Next (suggested)
- Walk through it and mark what to keep, change or cut
- Decide the open design questions: dark-first vs system theme; celebration level; whether Ask ships in v1
- Turn approved screens into implementation plans for `packages/books-ui`
