// The rules of the routes only the hosted app has, as the "Hosted only" table of
// docs/superpowers/plans/2026-12-03-hosted-h2a-route-rules.md gives them. The routes it shares with the local app are in
// that app's `ROUTE_RULES`.
import type { ForeignCase, RouteRule } from "@maslow/books-local/server/test/route-rules.ts";

const rule = (kind: RouteRule["kind"], access: RouteRule["rule"], ...foreign: ForeignCase[]): RouteRule => ({
  rule: access,
  kind,
  group: "core",
  foreign,
});

const MEMBER: ForeignCase = { in: "path", field: "memberId", kind: "member", status: 404, code: "NOT_FOUND" };

export const HOSTED_ROUTE_RULES: Record<string, RouteRule> = {
  "GET /api/me": rule("read", "signedIn"),
  "POST /api/webhooks/clerk": rule("write", "webhook"),
  "GET /api/companies/:companyId/people": rule("read", "viewer"),
  "POST /api/companies/:companyId/people/invites": rule("write", "owner"),
  "POST /api/companies/:companyId/people/:memberId/resend": rule("write", "owner", MEMBER),
  "PUT /api/companies/:companyId/people/:memberId/role": rule("write", "owner", MEMBER),
  "DELETE /api/companies/:companyId/people/:memberId": rule("write", "owner", MEMBER),
};
