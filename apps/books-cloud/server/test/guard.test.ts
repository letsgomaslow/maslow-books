import { request } from "node:http";
import { closeDatabase, openDatabase } from "@maslow/books-core";
import { errorHandler } from "@maslow/books-local/server/errors.ts";
import { serve } from "@maslow/books-local/server/test/helpers.ts";
import express, { type RequestHandler } from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHostedApp } from "../hosted-app.ts";
import { myCompanyRoutes } from "../routes/companies.ts";
import { meRoutes } from "../routes/me.ts";
import {
  type Call,
  type ErrorBody,
  fakeIdentity,
  fakeInviter,
  type Hosted,
  ORIGIN,
  person,
  send,
  startHosted,
} from "./helpers.ts";

let h: Hosted;
beforeAll(async () => {
  h = await startHosted([person("pat")], { origins: [ORIGIN, "http://localhost:5191"] });
});
afterAll(async () => {
  await h.close();
});

const answer = async (method: string, c: Call, path = "/api/companies") => {
  const { status, body } = await h.call<ErrorBody>(method, path, c);
  return [status, body.error?.code];
};

const SIGN_IN = [401, "SIGN_IN_REQUIRED"];
const FOREIGN = [403, "FORBIDDEN_ORIGIN"];
const COOKIE = "__session=test:pat";

describe("signing in", () => {
  it.each([
    ["no Authorization", undefined],
    ["Basic", "Basic dGVzdDpwYXQ="],
    ["an empty Bearer", "Bearer "],
    ["a token with no scheme", "test:pat"],
  ])("%s is 401, even with a good cookie", async (_what, authorization) => {
    for (const method of ["GET", "POST", "OPTIONS"]) {
      expect(await answer(method, { headers: { authorization, cookie: COOKIE } }), method).toEqual(SIGN_IN);
    }
  });

  it("a Bearer token nobody knows is 401, and a good cookie beside it doesn't help", async () => {
    expect(await answer("GET", { as: "nobody" })).toEqual(SIGN_IN);
    expect(await answer("GET", { as: "nobody", headers: { cookie: COOKIE } })).toEqual(SIGN_IN);
  });

  it("covers every path, so a route that doesn't exist says nothing to a stranger", async () => {
    for (const path of ["/", "/api/nothing", "/api/companies/x/people", "/api/webhooks/clerk"]) {
      expect(await answer("POST", {}, path), path).toEqual(SIGN_IN);
    }
  });

  it("no identity code ever sees a cookie", async () => {
    const db = await openDatabase();
    const seen = vi.fn();
    const look: RequestHandler = (req, _res, next) => {
      seen(req.headers.cookie);
      next();
    };
    const { identity } = fakeIdentity(new Map([person("pat")]));
    const o = { origins: [ORIGIN], identity: { ...identity, middleware: [look] }, inviter: fakeInviter() };
    const served = await serve(createHostedApp(db, o));
    const headers = { authorization: "Bearer test:pat", cookie: COOKIE };
    const status = await new Promise((resolve) => {
      request(`${served.base}/api/me`, { headers }, (res) => resolve(res.resume().statusCode)).end();
    });
    expect(status).toBe(200);
    expect(seen.mock.calls).toEqual([[undefined]]);
    await served.close();
    await closeDatabase(db);
  });
});

describe("a route outside any business", () => {
  it("checks by itself that someone is signed in, should it ever run without the guard", async () => {
    const { identity, profile } = fakeIdentity(new Map([person("pat")]));
    const app = express().use("/api", meRoutes(), myCompanyRoutes(h.db, identity)).use(errorHandler);
    const served = await serve(app);
    for (const [method, path] of [
      ["GET", "/api/me"],
      ["GET", "/api/companies"],
      ["POST", "/api/companies"],
    ] as const) {
      const r = await send<ErrorBody>(served.base, method, path, { as: "pat" });
      expect([r.status, r.body.error.code], `${method} ${path}`).toEqual(SIGN_IN);
    }
    expect(profile).not.toHaveBeenCalled();
    await served.close();
  });
});

describe("nothing reads the body of a request that is refused", () => {
  it("2 MB with no token is 401, and with one it is the body that is refused", async () => {
    const body = JSON.stringify({ name: "x".repeat(2_000_000) });
    expect(await answer("POST", { body })).toEqual(SIGN_IN);
    expect(await answer("POST", { body, as: "nobody" })).toEqual(SIGN_IN);
    expect(await answer("POST", { body, as: "pat" })).toEqual([400, "VALIDATION_ERROR"]);
  });

  it.each([
    ["no token", {}, 401],
    ["an unknown token", { authorization: "Bearer test:nobody" }, 401],
    ["a foreign Origin", { authorization: "Bearer test:pat", origin: "https://evil.example" }, 403],
  ])("%s is answered before the body has arrived", async (_what, extra, status) => {
    const headers = { origin: ORIGIN, "content-type": "application/json", "content-length": "2000000", ...extra };
    const got = await new Promise((resolve) => {
      const req = request(`${h.base}/api/companies`, { method: "POST", headers }, (res) => {
        resolve(res.statusCode);
        req.destroy();
      });
      req.on("error", () => {}); // destroying it is an error of its own
      req.flushHeaders();
    });
    expect(got).toBe(status);
  });
});

describe("Origin", () => {
  it.each([
    "https://evil.example",
    "null",
    `${ORIGIN}.evil.example`,
    `${ORIGIN}:8443`,
    "http://books.example.com",
    "http://localhost:5192",
  ])("%s is 403 for a read and a write", async (origin) => {
    expect(await answer("GET", { as: "pat", headers: { origin } })).toEqual(FOREIGN);
    expect(await answer("POST", { as: "pat", headers: { origin } })).toEqual(FOREIGN);
  });

  it("a write needs one; a read doesn't", async () => {
    const headers = { origin: undefined };
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      expect(await answer(method, { as: "pat", headers }), method).toEqual(FOREIGN);
    }
    expect((await h.call("GET", "/api/companies", { as: "pat", headers })).status).toBe(200);
    expect((await h.call("HEAD", "/api/companies", { as: "pat", headers })).status).toBe(200);
  });

  it("each listed one works, whatever the Host", async () => {
    for (const origin of [ORIGIN, "http://localhost:5191"]) {
      const headers = { origin, host: "books.example.com" };
      expect((await h.call("GET", "/api/me", { as: "pat", headers })).body).toEqual({ userId: "pat" });
      expect(await answer("POST", { as: "pat", headers, body: {} })).toEqual([403, "NOT_APPROVED"]);
    }
  });
});

describe("createHostedApp refuses to start", () => {
  const { identity } = fakeIdentity(new Map());
  const base = { origins: [ORIGIN], identity, inviter: fakeInviter() };

  it.each([
    [[]],
    [[""]],
    [["*"]],
    [["books.example.com"]],
    [["http://books.example.com"]],
    [["http://localhost"]],
    [["http://127.0.0.1:5191"]],
    [["http://localhost.evil.example:5191"]],
    [[`${ORIGIN}/`]],
    [[`${ORIGIN}/app`]],
    [[ORIGIN, "ftp://books.example.com"]],
  ])("with the origins %j", (origins) => {
    expect(() => createHostedApp(h.db, { ...base, origins })).toThrow(/origin/i);
  });

  it("with the local group, or with Mercury's and no address for it", () => {
    const local = new Set(["core", "local"]) as unknown as ReadonlySet<"core">;
    expect(() => createHostedApp(h.db, { ...base, groups: local })).toThrow(/local/);
    expect(() => createHostedApp(h.db, { ...base, groups: new Set(["core", "mercury"]) })).toThrow(/mercury/i);
  });
});
