import { closeDatabase, openDatabase } from "@maslow/books-core";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { routeRule } from "../scope.ts";
import { ROUTE_RULES, walkRoutes } from "./route-rules.ts";

// Building the app calls nothing, so the database can be closed before the routes are read.
const db = await openDatabase();
const routes = walkRoutes(createApp(db));
await closeDatabase(db);

const ACCESS_KINDS = ["signedIn", "approvedCreator", "webhook", "localOnly"];

describe("every route says who may call it", () => {
  it("the app's routes and ROUTE_RULES are the same 156", () => {
    expect(routes.map((r) => r.key).sort()).toEqual(Object.keys(ROUTE_RULES).sort());
    expect(routes).toHaveLength(156);
  });

  it.each(routes.map((r) => [r.key, r.first] as const))("%s starts with its marker", (key, first) => {
    const rule = ROUTE_RULES[key]?.rule ?? "";
    expect(routeRule(first)).toEqual(ACCESS_KINDS.includes(rule) ? { access: rule } : { min: rule });
  });

  it("a write that a viewer may make is never listed", () => {
    const open = Object.entries(ROUTE_RULES).filter(([, r]) => r.kind === "write" && r.rule === "viewer");
    expect(open).toEqual([]);
  });
});
