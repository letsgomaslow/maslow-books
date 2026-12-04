# Clerk spike: sign-in with Express 5 on Vercel

**Status:** not run on Vercel yet. The test app is built and passes its local tests. The results below are empty until the
owner deploys it.
**Verdict:** open.

## Purpose

Find out, before the real adapter is written, whether Clerk works with Express 5 on Vercel, and whether an organization
invitation lets a new person in when the application is Invite-only. Check 8 decides whether Clerk organizations are kept.

## Versions

| What | Version |
|---|---|
| `@clerk/express` | 2.1.102 (brings `@clerk/backend` 3.36.0) |
| `express` | 5.3.0 |
| Node | 24.x on Vercel; local tests on 24.23.0 |
| Vercel CLI | 68.5.0 |
| `clerk-js` in the browser | 6.x, loaded from Clerk; the page reports the exact version |

## Results

| # | Check | Expected | Result |
|---|---|---|---|
| 0 | Clerk's own settings, read by the server | Sign-up mode `restricted`; people can't create organizations | |
| 1 | Health | 200, Node 24, `iad1` | |
| 2 | No token; garbage token; token signed with another key | 401, our JSON | |
| 3 | A listed and an unlisted `Origin` | 200 and 403 | |
| 4 | Signed in: GET and POST with the token | 200, and the JSON body comes back | |
| 5 | Signed in: the cookie alone | 401 | |
| 6 | The same deployment at its other URL, not listed | 401 | |
| 7 | Webhook: bad signature; Clerk's own test event | 400 and 200 | |
| 7a | Webhook sent through Vercel: signed body with odd spacing; one byte changed | 200 and 400 | |
| 8 | Organization invitation to a new address, Invite-only, through to membership | Pass or fail decides the design | |
| 9 | Organization made by the server with no `createdBy`, then an `org:member` invited with no `inviterUserId` | Works | |
| 10 | Deleting an organization with two members, and deleting a user: which events, in what order | Recorded | |
| 11 | Inviting the same new address again while the first invitation is pending | Status and code recorded | |

**What "pass" means for check 8:** Clerk says the application is Invite-only; the invitation ends as `accepted`; the person's account was created after the
invitation; the invited address is on that account and verified; and they are a member with the role `org:member`.

## Known before the deployment

**From local tests** (generated keys, network blocked):

- With `CLERK_JWT_KEY` set, checking a session token makes no network call. The key works with real line breaks, with `\n`
  written out, and on one line.
- `clerkMiddleware` accepts every kind of Clerk token. On its own, it calls Clerk's API before it answers for opaque
  tokens starting with `ak_`, `mt_` or `oat_`, even with `CLERK_JWT_KEY` set. So a stranger could make the server send
  requests. It makes no call for JWTs, including OAuth and machine ones. The spike refuses anything that isn't shaped like
  a JWT first, which stops all three. Task 8 should too.
- A token from an unlisted address is refused with the reason `token-invalid-authorized-parties`.
- The middleware adds `x-clerk-auth-*` headers to refused requests. The spike removes them.
- Clerk keeps its own reference to `fetch` when it loads, so a test that blocks the network must do it before importing
  Clerk.
- Parsing the webhook body as JSON before checking it breaks the signature for a body with unusual spacing.

**From the docs and published packages** (checked 2026-12-03, not seen working):

- An invitation with a `redirectUrl` lands on our page with `__clerk_ticket` and `__clerk_status` (`sign_up`, `sign_in` or
  `complete`), and the page must finish it
  ([docs](https://clerk.com/docs/guides/development/custom-flows/organizations/accept-organization-invitations)).
- Clerk's sign-up form (`@clerk/ui` 1.47.2) shows itself in Invite-only mode when the address has a ticket. So check 8
  depends on Clerk's server, not on the form.
- The ticket is in the page's address, so it can show up in request logs. It works only once.
- The server can read Clerk's application-wide settings from `GET /v1/environment` on the Frontend API: the sign-up mode
  (`user_settings.sign_up.mode`) and whether people can create organizations (`user_settings.actions.create_organization`).
  On a Development instance it first needs a token from `POST /v1/dev_browser`, which anyone can get. Both come from Clerk's
  [published description](https://github.com/clerk/openapi-specs). The spike refuses to create or invite if either setting
  is wrong or can't be read. A user's own `createOrganizationEnabled` is only recorded, because it can be overridden for
  one person.
- Webhook events can arrive twice and in any order
  ([docs](https://clerk.com/docs/guides/development/webhooks/overview)).

## What Vercel needed

To be filled in, including whether `NODEJS_HELPERS=0` was needed.

## Rulings

To be filled in: check 8 (keep organizations or not), whether deleting an organization also sends
`organizationMembership.deleted`, and how Task 8 resends an invitation (check 11).
