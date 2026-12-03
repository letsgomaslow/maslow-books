# Maslow Books (hosted, multi-business): Design

Date: 2026-12-01 · Status: approved by the owner. **Read §14 first:** some Clerk and engine facts below were wrong (corrected 2026-12-03).
Background:
- The original local design is in `2026-11-21-maslow-books-local-design.md`. Its §1 already said a hosted version would come later, on Clerk + Neon + Plaid.
- The 2026-12-01 readiness research is summarised in §11.

## 1. Intent

Friends who own small businesses have asked to use Maslow Books. Today it runs only on the owner's Mac, for one person and one set of books. This build makes it a hosted web app where:

- a person signs in and can keep books for **several businesses**;
- they can **invite their team** to a business by email;
- they can **invite their accountant** to review the books or get ready for tax season. One accountant can serve several businesses with one login.

The audience and the plain-words Coach interface stay the same: owners who don't want to do bookkeeping.

## 2. Goals

1. **Safe sharing first.** A person can only ever see the businesses they belong to, and can only do what their role allows. This is enforced on every request and proven by tests.
2. **Same engine, same correctness.** The ledger, its database-enforced rules (balanced entries, locked periods), the 33 migrations and the ~1381 core tests carry over unchanged.
3. **The local app keeps working.** The owner's own books stay on the local app until the owner decides otherwise. Both run from one codebase.
4. **Phase 1:** something friends can use now:
   - several businesses per person;
   - email invites and roles;
   - file import (CSV, PDF, the Mercury export, and a new OFX/QFX importer);
   - **live Mercury sync** for friends who bank there;
   - Coach screens;
   - the CPA package export.
5. **Phase 2:** live bank feeds through Plaid, starting on Plaid's free Trial (10 bank connections).
6. Low running cost: about $25–40/month before Plaid.

## 3. Non-goals (this build)

- Rewriting the engine for Convex, or any other non-SQL store.
- Billing or charging friends. This is a free beta. Pricing comes later and stays below Mercury Books' $35/month.
- Tax filing or tax preparation. The app lets a business's own accountant in; it does not prepare returns.
- Plaid Statements, Auth, or payments of any kind. The app stays read-only toward banks.
- Moving the owner's own books into the hosted app (a separate, explicit decision later, see §10).
- The Classic / accountant shell (still parked), forecasts, and SOC 2.

## 4. Anti-goals (failure even if it works)

- Any person seeing or changing a business they don't belong to, even once.
- Bank tokens, Mercury tokens or AI keys stored in plain text, or anywhere other than the encrypted secret store.
- The owner's Mercury Books cutover (due 2026-12-31) slipping because of this work.
- The local app or its tests breaking.
- Friends' bank data flowing through the owner's personal AI subscriptions (the Claude Code, Codex and Gemini CLIs).
- A restore for one business rolling back everyone else's books.

## 5. Constraints

- **Hosting:** Vercel **Pro** ($20/month). The free Hobby plan is non-commercial only, and friends' businesses count as commercial. Region: US East (`iad1`).
- **Database:** Neon Postgres on the **Launch** plan in `aws-us-east-1`, installed through the Vercel integration. The Launch plan has 7-day point-in-time restore; the free plan's 6-hour window is too short for real books.
  - The driver must support interactive transactions and `SELECT … FOR UPDATE`. The engine has 110 transaction call sites and uses deferred constraint triggers. So: `node-postgres` or the `neon-serverless` WebSocket Pool. **Never the HTTP driver.**
- **Login:** Clerk on the free plan with the free B2B Organizations add-on. That allows 100 businesses with 20 members each. Custom Clerk roles are a $100/month add-on and are **not** used.
- **Money:** integer cents (`bigint`) end to end, as today.
- **Main checkout:** the main checkout stays on `main`. All work happens in worktrees on feature branches, and nothing merges without the owner's OK (repo rules).
- **Mercury Books deadline:** the parity test and the cutover for the owner's own books come before Phase 1 work, or run in parallel with it, never behind it.

## 6. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| **A** | **Vercel Pro + Neon Postgres + Clerk + Plaid; keep Drizzle and the engine** | Mostly a driver and infrastructure swap. Keeps the tests and the database-enforced rules. Work goes into identity, tenancy, files, secrets and background jobs. | **Chosen by the owner (2026-12-01)** |
| B | Rewrite the ledger on Convex (+ Clerk + Plaid) | The stack the owner has used before. But Convex has no SQL aggregation, caps a query at about 32k documents and 1 s, and can't enforce double-entry in the database. It means rewriting the engine and its tests. The 2026-11-21 spec already rejected it for financial data. | Rejected |
| C | Run today's app unchanged in one container (Railway or Fly) with a disk | A quick pilot. But it is still single-user with no logins, so it doesn't solve the real problem. The research skeptic judged it overstated. | Rejected |

## 7. Architecture

```
Browser (Coach SPA, Vite build on Vercel CDN)
   │  Clerk session → Bearer token on every /api call (books-ui api/client.ts is the single sender)
   ▼
Vercel Function: Express 5 API (bundled with esbuild)
   ├─ clerkMiddleware (networkless JWT check, authorizedParties = app origins)  ← replaces loopbackOnly
   ├─ companyScope: company exists AND caller is a member  → req.role
   ├─ requireRole(...) on each mutating route
   └─ books-core (unchanged engine API, takes companyId + actor)
          │
          ├─ Neon Postgres (Drizzle, same schema + migrations, run at deploy)
          ├─ Vercel Blob (receipts, statements, CPA zip) via a FileStore interface
          └─ DbSecretStore (envelope-encrypted rows; key-encryption key in Vercel env)
Vercel Cron → /api/cron/* (bank syncs, scheduled work) with a DB lease row per company
Plaid (Phase 2) → webhooks → /api/plaid/webhook → stageRows()
```

**One codebase, two ways to run it.**
- `BooksDb` becomes generic over Postgres drivers: PGlite locally and in tests, `node-postgres` or Neon in the cloud.
- The local app keeps PGlite, its lock, its folder backups, `loopbackOnly` and the Keychain store.
- The hosted entry point swaps in the hosted versions of each of those. *Builder's call:* a new `apps/books-cloud` that reuses the route modules, or a mode flag inside `apps/books-local`. Either way, no route logic is duplicated.

**What changes, from the codebase audit (sizes S/M/L):**

| Area | Today | Hosted | Size |
|---|---|---|---|
| Data layer | PGlite folder, `.books.lock`, migrate-on-open with folder copy (`db/client.ts`, `db/backup.ts`) | Neon; migrations as a deploy step; no lock. Restore comes from Neon point-in-time restore plus a nightly `pg_dump` | M |
| Identity | None. `ACTOR = 'local-user'` in 101 places; `companyScope` checks only that the company exists | Clerk user id + role as the actor. A membership-checked `companyScope`. `GET /api/companies` lists only the caller's businesses. Rename and onboarding routes go through the scope | M |
| Global state | Demo business is a database-wide singleton; AI settings and usage are app-wide; startup loops run over every company | A demo per user (or no demo when hosted); AI settings and usage per business; startup work moves to cron | M |
| Files | Local disk paths, "Show in Finder" | `FileStore` with a Blob implementation; direct browser uploads (Vercel's 4.5 MB body limit); CPA zip by signed URL | M |
| Secrets | macOS Keychain (`secret-store/keychain.ts`) | `DbSecretStore`, encrypted, scoped per business | S |
| Dates | `localToday()` uses the machine clock (~35 call sites) | `localToday(company.timeZone)`; time zone chosen at onboarding | M |
| Background work | In-process scheduler and `WeakMap` single-flight | Vercel Cron + a lease row per (company, job) | M–L |
| AI | Anthropic/OpenAI/Gemini API keys + 3 local-CLI providers | API-key providers only; CLI providers are hidden in the hosted build | S–M |
| Owner-only features | Mercury mirror, shadow comparison, Books pull, CLI, Show in Finder | Hidden in the hosted build | S |
| Bank feeds (Phase 2) | Mercury API sync; a generic `stageRows()` entry point | A `plaidApi` source plus `plaid_items`, `plaid_accounts` and `plaid_transactions`; webhooks; Plaid Link | L |

## 8. Businesses, people and roles

- **One business = one Clerk Organization.** It is created along with the `companies` row and linked to it by `companies.clerk_org_id`. Clerk's org switcher handles moving between businesses, including an accountant moving between clients.
- **The app is the source of truth for roles.** A new `company_members` table holds `company_id`, `clerk_user_id` (null while invited), `email`, `role`, `invited_by` and timestamps. Clerk's built-in roles are used only so the owner can manage members: owner = `org:admin`, everyone else = `org:member`. The membership row is written when the invite is sent, and bound to the user by Clerk's membership webhook or on their first request.
- **`app_settings` and `ai_provider_keys`** gain owner or business scope. They are the only 2 of 42 data tables without `company_id` today.
- **People are managed only in the app (builder-check call, made by me).**
  - The app has its own Invite and People screens. They call Clerk's invitation and membership APIs. Clerk's built-in member-management UI is not exposed.
  - **Access requires an active `company_members` row.** That row is the only thing `companyScope` checks.
  - The `:companyId` in the URL decides which business a request acts on. The business selected in Clerk's org switcher is only a UI convenience and grants nothing.
  - Removing a person revokes their row immediately. The Clerk membership webhook is reconciled: a deletion on Clerk's side also revokes the row.
  - The tenancy gate proves both directions: a revoked person gets 403, and a person who is a Clerk member but has no row gets 403.
- **Time zone:** `companies.timezone` already exists (default UTC). Onboarding sets it, and `localToday()` reads it.
- **Restoring one business** always restores into a **new copy**, which the owner then switches to. It never overwrites a live business in place (my call; see §4).

**Roles (the accountant powers were confirmed by the owner, 2026-12-01):**

| | Owner | Bookkeeper (team) | Accountant | Viewer |
|---|---|---|---|---|
| See everything, run reports, export the CPA package | ✓ | ✓ | ✓ | ✓ |
| Import, categorize, receipts, reconcile, invoices | ✓ | ✓ | ✓ | – |
| Post adjusting entries / reclassify **inside a closed month** | ✓ | – | ✓ | – |
| Move the close date | ✓ | – | ✓ | – |
| Mark "taxes filed through" (the hard lock) | ✓ | – | proposes; the owner confirms | – |
| Connect or disconnect banks, manage people, delete the business | ✓ | – | – | – |
| Counts as a paid seat (later) | – | – | never, as in QuickBooks Online | never |

Every accountant change inside a closed period is recorded in the audit log and shown to the owner on Home.

## 9. Security minimum before any friend's real data

- **MFA is optional in Phase 1** (owner, 2026-12-01). Enforcing MFA is a Clerk Pro feature ($25/month, verified 2026-12-01), and Phase 1 stays on the free plan. **Revisit before Plaid (Phase 2).** Bank tokens raise the stakes. CSRF protection and `authorizedParties` replace the cross-site and DNS-rebinding defence that `loopbackOnly` gives today.
- **A tenancy test suite as a release gate.** User A calls every route (about 150, about 92 of them mutating) with business B's ids and must get 403 or 404. Role tests check that a viewer can't write and a bookkeeper can't manage people or banks.
- Postgres row-level security on `company_id` as a backstop (Phase 3; the app-level check comes first).
- Secrets encrypted at rest. Plaid `/item/remove` is called on disconnect and on business deletion.
- Backups:
  - Neon's 7-day point-in-time restore, plus a nightly `pg_dump` to separate storage (R2 or S3).
  - A **per-business export and restore**, tested once. Neon's restore is whole-database, so it can't bring back one business on its own.
- Paperwork: a privacy policy and terms that list AI and Plaid as subprocessors, and a one-page security program (GLBA Safeguards style; Plaid asks for one).

## 10. Decisions

**Made by the owner (2026-12-01)**

- **Approach A.**
- **Repo:** private `letsgomaslow/maslow-books`, and it is the **place of record**.
  - Work moves to a clone of it, with pull requests into `main`, and Vercel deploys `main`.
  - The owner's local app runs from that clone. The CodeVault copy is frozen.
  - `maslow-books/CLAUDE.md` gets updated in the first PR: GitHub remote, PR merges, still never touch `.data/` or `.env`.
- **Live Mercury sync is in Phase 1.**
  - Friends paste a read-only Mercury token, stored in the encrypted `DbSecretStore`.
  - Syncs run on Vercel Cron with lease rows.
  - The Mercury routes are opened per business.
  - We apply for Mercury OAuth early.
- **Invite-only.** Only emails the owner approves can create a business, through a Clerk allowlist plus an app-side approved list. Invited accountants and teammates can join businesses, but can't create their own unless the owner approves them.
- **AI is bring-your-own-key.**
  - Each business can enter its own Anthropic, OpenAI or Gemini key on a per-business screen, stored encrypted.
  - Without a key, AI features are hidden and PDF import uses local extraction only.
  - AI usage is tracked per business. The CLI providers are never offered in the hosted app.
  - The privacy policy says transaction text goes to the provider whose key the business entered.
- **Accountant** posts adjusting entries in closed months and moves the close date, as in the §8 table. "Taxes filed through" still needs the owner to confirm.
- **MFA is optional on Clerk's free plan in Phase 1.** Revisit before Plaid.

**Proposed by me (the owner can override)**

- The owner's own books stay on the local app.
- The hosted build is a free beta and US-only.

**Open (blocks Phase 2 only)**

- Does Maslow AI already have a Plaid team created before 2026-04-15? If so, the free 10-Item Trial isn't available.

## 11. Research basis (2026-12-01)

A workflow produced this: four recon tracks (codebase audit, hosting and database, auth and teams, Plaid), then a skeptic. The skeptic confirmed these points:

- Vercel Hobby is non-commercial.
- Convex's limits make it a poor fit for the ledger.
- Clerk's free B2B limits: 100 businesses, 20 members each, custom roles $100/month.
- Neon Launch pricing and its 7-day restore window.
- The terms of Plaid's Trial.

Not yet verified: exact Plaid per-Item prices beyond the Trial, and whether `@clerk/express` works on Express 5 on Vercel. Phase 1 starts with three **spikes**:

1. Run the core test suite against a Neon branch through the chosen driver.
2. Deploy `@clerk/express` on Express 5 to Vercel.
3. Check the esbuild bundle size and cold start.

## 12. Phases

0. **Now → 2026-12-31:**
   - The owner's Mercury parity test and cutover (local app).
   - The private repo (done).
   - The three spikes.
1. **Hosted foundation (owner + 1–2 friends):**
   - Generic `BooksDb` and Neon.
   - Clerk, memberships, invites and roles.
   - The tenancy test gate.
   - FileStore on Blob, the encrypted secret store, per-business time zone.
   - Cron + leases.
   - Owner-only features hidden.
   - An OFX/QFX importer.
   - Live Mercury sync per business (pasted read-only token, encrypted).
   - Invite-only sign-up.
   - A per-business bring-your-own AI key screen.
   - The repo move: the clone becomes the place of record; `CLAUDE.md` updated; Vercel wired to `main`.
   - Backups and per-business export.
   - The privacy policy, terms and security program.
2. **Bank feeds pilot:**
   - Plaid Transactions on the Trial (`/transactions/sync` + webhooks into `stageRows()`), for 3–5 businesses.
   - Compare against Teller's free tier.
   - Decide on required MFA (Clerk Pro) before the first Plaid connection.
3. **Open up:**
   - Plaid Production (pay-as-you-go).
   - Row-level security.
   - A restore drill.
   - Cost per business (`ai_runs.cost_micro_usd`, Plaid Items).
   - A support and offboarding process.
   - Pricing, with lawyer-reviewed terms before charging.

Each phase gets its own plan, its own build, and its own outcome doc, as in earlier work.

## 13. Left to the builder

- `apps/books-cloud` vs a mode flag.
- `node-postgres` vs the Neon WebSocket Pool, chosen after the spike.
- Vercel Blob vs R2.
- The cron schedule.
- Test infrastructure for the tenancy gate.
- How the hosted build hides owner-only screens.

## 14. Corrections (2026-12-03)

Checked against Clerk's and Vercel's current docs and against the code while planning H2. Where this section and the text above disagree, this section is right. The owner decisions it reopens are listed in the H2a plan, with a suggested default for each.

| Where | What it said | What is true |
|---|---|---|
| §9, §10 | Optional MFA is free; only enforcing it needs Clerk Pro | In production, MFA and passkeys need Clerk Pro ($25/month, $20 billed yearly), even when optional. [Clerk: sign-up and sign-in options](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options), [pricing](https://clerk.com/pricing) |
| §10 | Invite-only through a Clerk allowlist | The allowlist needs a paid plan in production and doesn't apply in Invite-only mode. Clerk's **Invite-only** access mode plus our own approved list does the job. It looks free; confirm it in the dashboard. [Clerk: restricting access](https://clerk.com/docs/guides/secure/restricting-access) |
| §5 | 100 businesses with 20 members each, free | The 100 counts organizations with two or more members that are active in a month. The member limit starts at 5 and must be raised to 20. [Clerk: organizations](https://clerk.com/docs/guides/organizations/configure) |
| §7 | Every `/api` call carries a Bearer token from one sender | Seven links and images use plain URLs, which can't carry one. They become fetched files in H2b |
| §7, §9 | `authorizedParties` replaces `loopbackOnly` | It checks only a claim inside the token. Clerk also accepts its cookie. The hosted app must itself require the Bearer header and check `Origin` |
| §8 | Clerk's org switcher moves between businesses | It also shows Clerk's own member screens, which §8 forbids. The app's own switcher does this |
| §8 | A revoked person gets 403 | They get the same 404 as for a business that doesn't exist, so the answer never reveals that it exists |
| §8 | In Clerk, an owner is `org:admin` | Nobody is. An admin could remove people through Clerk's own API, and the app would follow. Everyone is `org:member`, and the app's own table holds the real role |
| §8 | The app's list is reconciled with Clerk's | Only a signed removal event from Clerk revokes someone. Being absent from Clerk's list doesn't, because some valid members never join it |
| §2, §7 | The engine carries over unchanged | It assumes one writer at a time, which PGlite guarantees and Postgres does not. Two people (or a double click) could post one statement twice. H2a adds a lock per business |
| not mentioned | Domain | Production Clerk keys need a domain the owner owns. `*.vercel.app` works only with development keys. [Clerk: deploying](https://clerk.com/docs/guides/development/deployment/vercel) |
| not mentioned | Tax IDs | Contractors' SSNs and EINs and the business's EIN are stored as plain text. Encrypt them before any friend's real data goes in (with H3's secret store) |
