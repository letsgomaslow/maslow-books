import { ROLES, type Role, roleAtLeast } from "@maslow/books-core";
import express, { type RequestHandler } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "../errors.ts";
import { access, actorOf, type Caller, companyOf, localCaller, requireRole, roleOf, routeRule } from "../scope.ts";
import { call, type ErrorBody, type Reply, serve } from "./helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const NOTHING: RequestHandler = (_req, _res, next) => next();

/** What a scope does: names the business and the caller, and never says the rule was checked. */
const scope =
  (caller?: Partial<Caller>): RequestHandler =>
  (_req, res, next) => {
    res.locals.company = { id: "b-1" };
    if (caller) res.locals.caller = caller;
    next();
  };

/** The answer of a GET route made of `handlers`, after `before`. A 500 is expected here, so its log is silenced. */
async function answer(before: RequestHandler, ...handlers: RequestHandler[]): Promise<Reply<ErrorBody>> {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const app = express();
  app.use(before);
  app.get("/route", ...handlers);
  app.use(errorHandler);
  const served = await serve(app);
  try {
    return await call<ErrorBody>(served, "GET", "/route");
  } finally {
    await served.close();
  }
}

const ok = () => vi.fn<RequestHandler>((_req, res) => void res.json({ ok: true }));
const INTERNAL = { status: 500, body: { error: { code: "INTERNAL_ERROR", message: "Internal server error" } } };
const REFUSED = {
  status: 403,
  body: { error: { code: "ROLE_NOT_ALLOWED", message: "Your role in this business can't do that." } },
};

describe("roleAtLeast", () => {
  it("orders viewer, bookkeeper, accountant, owner", () => {
    expect(ROLES).toEqual(["viewer", "bookkeeper", "accountant", "owner"]);
    for (const [i, role] of ROLES.entries()) {
      for (const [j, min] of ROLES.entries()) expect(roleAtLeast(role, min), `${role} ≥ ${min}`).toBe(i >= j);
    }
  });

  it("refuses anything that isn't a role, on either side", () => {
    for (const bad of [undefined, null, "", "admin", "Owner", "org:admin"]) {
      expect(roleAtLeast(bad as unknown as Role, "viewer")).toBe(false);
      expect(roleAtLeast("owner", bad as unknown as Role)).toBe(false);
    }
  });
});

describe("requireRole", () => {
  it("a bookkeeper on an accountant's route is 403, and the handler never runs", async () => {
    const handler = ok();
    const r = await answer(scope({ actor: "a", role: "bookkeeper" }), requireRole("accountant"), handler);
    expect(r).toEqual(REFUSED);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(["accountant", "owner"] as const)("lets %s through, and then the route may name the caller", async (role) => {
    const r = await answer(scope({ actor: "user-1", role }), requireRole("accountant"), (_req, res) => {
      res.json({ actor: actorOf(res), role: roleOf(res), company: companyOf(res).id });
    });
    expect(r).toEqual({ status: 200, body: { actor: "user-1", role, company: "b-1" } });
  });

  it("with no caller set the request fails with 500, and the handler never runs", async () => {
    const handler = ok();
    expect(await answer(scope(), requireRole("viewer"), handler)).toEqual(INTERNAL);
    expect(handler).not.toHaveBeenCalled();
  });

  it("a caller with no role is refused", async () => {
    const handler = ok();
    expect(await answer(scope({ actor: "a" }), requireRole("viewer"), handler)).toEqual(REFUSED);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("a route without a marker", () => {
  const named: Record<string, RequestHandler> = {
    companyOf: (_req, res) => void companyOf(res),
    actorOf: (_req, res) => void actorOf(res),
    roleOf: (_req, res) => void roleOf(res),
  };

  it.each(Object.entries(named))("answers 500 at %s, and nothing after it runs", async (_name, name) => {
    const after = vi.fn();
    const r = await answer(scope({ actor: "a", role: "owner" }), (req, res, next) => {
      void name(req, res, next);
      after();
      res.json({ ok: true });
    });
    expect(r).toEqual(INTERNAL);
    expect(after).not.toHaveBeenCalled();
  });

  it("isn't saved by the local caller", async () => {
    expect(await answer(localCaller, (_req, res) => void res.json({ actor: actorOf(res) }))).toEqual(INTERNAL);
  });
});

describe("access", () => {
  it("only marks: the route runs, but with no caller it can't name an actor, a role or a business", async () => {
    const handler = ok();
    expect((await answer(NOTHING, access("signedIn"), handler)).status).toBe(200);
    expect(handler).toHaveBeenCalledOnce();
    for (const read of [actorOf, roleOf, companyOf]) {
      expect(await answer(NOTHING, access("signedIn"), (_req, res) => void res.json(read(res)))).toEqual(INTERNAL);
    }
  });

  it("with the local caller, the actor is the local app's owner", async () => {
    const r = await answer(localCaller, access("localOnly"), (_req, res) => {
      res.json({ actor: actorOf(res), role: roleOf(res) });
    });
    expect(r).toEqual({ status: 200, body: { actor: "local-user", role: "owner" } });
  });
});

describe("routeRule", () => {
  it("reads a marker's rule, and nothing from any other handler", () => {
    expect(routeRule(requireRole("accountant"))).toEqual({ min: "accountant" });
    expect(routeRule(access("webhook"))).toEqual({ access: "webhook" });
    for (const other of [NOTHING, localCaller, undefined, null, "owner"]) expect(routeRule(other)).toBeUndefined();
  });
});
