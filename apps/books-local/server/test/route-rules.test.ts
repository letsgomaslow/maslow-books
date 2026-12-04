import { closeDatabase, openDatabase } from "@maslow/books-core";
import express, { type RequestHandler } from "express";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { routeRule } from "../scope.ts";
import { ROUTE_RULES, walkMiddleware, walkRoutes } from "./route-rules.ts";

// Building the app calls nothing, so the database can be closed before the routes are read.
const db = await openDatabase();
const app = createApp(db);
const routes = walkRoutes(app);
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

  it("no other handler could answer: these are all there are", () => {
    expect(walkMiddleware(app)).toEqual([
      "/ loopbackOnly",
      "/ jsonParser",
      "/api/companies localCaller",
      "/api/ai localCaller",
      "/api/data-location localCaller",
      "/api/companies/:companyId (unnamed)", // `companyScope`
      "/api notFoundHandler",
      "/ (unnamed)", // `createErrorHandler`
    ]);
  });
});

describe("what could answer without a rule is seen", () => {
  const answer: RequestHandler = (_req, res) => void res.json({});

  it("a handler given to `use`, at any depth, and an app in an app", () => {
    const inner = express.Router().use("/deep", answer);
    const stray = express().use("/api/x", answer).use("/api/y", inner).use("/api/z", express());
    expect(walkRoutes(stray)).toEqual([]);
    expect(walkMiddleware(stray)).toEqual(["/api/x answer", "/api/y/deep answer", "/api/z mounted_app"]);
  });

  it("a handler for a parameter, on the app or a router in it", () => {
    const onRouter = express.Router();
    onRouter.param("id", (_req, res) => void res.json({}));
    expect(() => walkRoutes(express().use("/api", onRouter))).toThrow('router.param("id") under "/api"');
    const onApp = express();
    onApp.param("companyId", (_req, res) => void res.json({}));
    expect(() => walkRoutes(onApp)).toThrow('router.param("companyId")');
  });
});
