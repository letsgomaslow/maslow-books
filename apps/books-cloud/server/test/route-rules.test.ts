import { closeDatabase, openDatabase } from "@maslow/books-core";
import { routeRule } from "@maslow/books-local/server/scope.ts";
import {
  ROUTE_RULES,
  type RouteRule,
  walkMiddleware,
  walkRoutes,
} from "@maslow/books-local/server/test/route-rules.ts";
import type { RequestHandler } from "express";
import { describe, expect, it } from "vitest";
import { createHostedApp, type HostedOptions } from "../hosted-app.ts";
import { fakeIdentity, fakeInviter, ORIGIN } from "./helpers.ts";
import { HOSTED_ROUTE_RULES } from "./route-rules.ts";

// Building the app calls nothing, so the database can be closed before the routes are read.
const db = await openDatabase();
const appOf = (o: Partial<HostedOptions>) =>
  createHostedApp(db, {
    origins: [ORIGIN],
    identity: fakeIdentity(new Map()).identity,
    inviter: fakeInviter(),
    ...o,
  });
const webhook: RequestHandler[] = [(_req, res) => void res.status(200).end()];
const mercury = { baseUrl: "http://127.0.0.1:1" };
const full = appOf({ webhook, mercury, groups: new Set(["core", "files", "mercury"]) });
const all = walkRoutes(full);
const asShipped = appOf({ webhook });
const shipped = walkRoutes(asShipped);
await closeDatabase(db);

const RULES: Record<string, RouteRule> = { ...ROUTE_RULES, ...HOSTED_ROUTE_RULES };
const keysOf = (...groups: RouteRule["group"][]) =>
  Object.keys(RULES)
    .filter((key) => groups.includes((RULES[key] as RouteRule).group))
    .sort();

describe("every hosted route says who may call it", () => {
  it("with every group on, they are the rules of those groups and the hosted ones, and no more", () => {
    expect(all.map((r) => r.key).sort()).toEqual(keysOf("core", "files", "mercury"));
    expect(all).toHaveLength(140 + Object.keys(HOSTED_ROUTE_RULES).length);
  });

  it("unless told otherwise, only the core ones are there", () => {
    expect(shipped.map((r) => r.key).sort()).toEqual(keysOf("core"));
  });

  it.each([
    ["with every group on", full],
    ["as it ships", asShipped],
  ])("no other handler could answer, %s: these are all there are", (_name, app) => {
    expect(walkMiddleware(app)).toEqual([
      "/ (unnamed)", // `hostedGuard`
      "/ (unnamed)", // `signIn`
      "/ jsonParser",
      "/api/companies/:companyId (unnamed)", // `memberScope`
      "/api notFoundHandler",
      "/ (unnamed)", // `createErrorHandler`
    ]);
  });

  it.each(all.map((r) => [r.key, r.first] as const))("%s starts with its marker", (key, first) => {
    const rule = RULES[key]?.rule ?? "";
    const kinds = ["signedIn", "approvedCreator", "webhook"];
    expect(routeRule(first)).toEqual(kinds.includes(rule) ? { access: rule } : { min: rule });
  });
});
