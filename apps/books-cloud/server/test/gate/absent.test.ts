// What H2a ships: the core routes and the hosted app's own. Routes of the other groups and of the local app aren't there.
import { ROUTE_RULES, type RouteRule, walkRoutes } from "@maslow/books-local/server/test/route-rules.ts";
import type { RequestHandler } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHostedApp, type HostedGroup, type HostedOptions } from "../../hosted-app.ts";
import {
  business,
  type ErrorBody,
  fakeIdentity,
  fakeInviter,
  type Hosted,
  ORIGIN,
  person,
  startHosted,
} from "../helpers.ts";
import { HOSTED_ROUTE_RULES } from "../route-rules.ts";
import { RULES } from "./cases.ts";

const OWNER = "user_owner";
let h: Hosted;
let id: string;
beforeAll(async () => {
  h = await startHosted([person(OWNER)]);
  id = await business(h.db, "Shipped", OWNER);
});
afterAll(async () => {
  await h.close();
});

const webhook: RequestHandler[] = [(_req, res) => void res.status(200).end()];

function routesOf(o: Partial<HostedOptions>): string[] {
  const { identity } = fakeIdentity(new Map());
  const app = createHostedApp(h.db, { origins: [ORIGIN], identity, inviter: fakeInviter(), webhook, ...o });
  return walkRoutes(app)
    .map((r) => r.key)
    .sort();
}

const keysWhere = (wanted: (rule: RouteRule) => boolean, rules = RULES): string[] =>
  Object.entries(rules)
    .filter(([, rule]) => wanted(rule))
    .map(([key]) => key)
    .sort();

const GROUPS: HostedGroup[] = ["core", "files", "mercury"];
const settings = [0, 1, 2, 3, 4, 5, 6, 7].map((bits) => GROUPS.filter((_g, i) => bits & (1 << i)));

describe("the routes of the app as it ships", () => {
  it("are exactly the core ones and the hosted app's own", () => {
    const core = keysWhere((rule) => rule.group === "core", ROUTE_RULES);
    expect(routesOf({})).toEqual([...core, ...Object.keys(HOSTED_ROUTE_RULES)].sort());
  });

  it.each(settings.map((groups) => [groups.join(" and ") || "nothing", groups] as const))(
    "with %s mounted, none is one of the local app's own",
    (_name, groups) => {
      const routes = routesOf({ groups: new Set(groups), mercury: { baseUrl: "http://127.0.0.1:1" } });
      const local = keysWhere((rule) => rule.rule === "localOnly");
      expect(local).toHaveLength(16);
      expect(routes.filter((key) => local.includes(key))).toEqual([]);
    },
  );

  it("the local group can't be turned on", () => {
    const groups = new Set(["core", "local"]) as unknown as ReadonlySet<HostedGroup>;
    expect(() => routesOf({ groups })).toThrow("never mounts the local group");
  });
});

describe("the owner of a business asks for a route that isn't there", () => {
  const absent = keysWhere((rule) => rule.group !== "core");

  it("there are 56 of them", () => {
    expect(absent).toHaveLength(56);
  });

  it.each(absent)("%s is 404", async (key) => {
    const [method = "", pattern = ""] = key.split(" ");
    const path = pattern.replace(":companyId", id).replace(/:\w+/g, "x");
    const body = method === "GET" || method === "DELETE" ? undefined : {};
    const reply = await h.call<ErrorBody>(method, path, { as: OWNER, body });
    expect(reply.status).toBe(404);
    expect(reply.body.error.code).toBe("NOT_FOUND");
    // The app's own answer to an address it doesn't know, except where "demo" is taken for a business's id.
    const unknownRoute = `No route for ${method} ${path.replace("/api", "")}`;
    const notMine = "That business doesn't exist, or you aren't in it.";
    expect(reply.body.error.message).toBe(path === "/api/companies/demo" ? notMine : unknownRoute);
  });

  it.each(["/api/ai/settings", "/api/data-location", "/api/companies/demo"])("GET %s is 404", async (path) => {
    expect((await h.call("GET", path, { as: OWNER })).status).toBe(404);
  });
});
