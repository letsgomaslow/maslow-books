// Nobody gets into a business they aren't in, and what they are told doesn't say whether it exists.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requestFor, SCOPED } from "./cases.ts";
import { type Gate, startGate } from "./harness.ts";
import type { UserName } from "./seed.ts";

let g: Gate;
beforeAll(async () => {
  g = await startGate();
});
afterAll(async () => {
  await g.close();
});

const OUTSIDERS: UserName[] = ["ownerB", "revokedA", "clerkOnlyA", "stranger"];
const NO_SUCH_BUSINESS = "00000000-0000-4000-8000-000000000000";
const REFUSED = {
  status: 404,
  body: { error: { code: "NOT_FOUND", message: "That business doesn't exist, or you aren't in it." } },
};

/** What a HEAD request is answered, next to the same GET's answer. */
const withoutBody = <T extends { status: number }>(reply: T) => ({ status: reply.status, body: null });

describe("every route of a business, for someone who isn't in it", () => {
  it.each(SCOPED)("%s", async (key) => {
    await g.fresh(async (app) => {
      const before = [await app.dump(app.a), await app.dump(app.b)];
      const toA = requestFor(key, app.a);
      const toNone = { ...toA, path: toA.path.replace(app.a.more.company, NO_SUCH_BUSINESS) };
      const nobody = await app.send(toA, undefined);
      expect(nobody).toMatchObject({ status: 401, body: { error: { code: "SIGN_IN_REQUIRED" } } });
      for (const name of OUTSIDERS) {
        const as = g.users[name];
        expect(await app.send(toA, as), name).toEqual(REFUSED);
        expect(await app.send(toNone, as), `${name}, no such business`).toEqual(REFUSED);
        if (toA.method === "GET") {
          expect(await app.send({ ...toA, method: "HEAD" }, as), `${name}, HEAD`).toEqual(withoutBody(REFUSED));
        }
      }
      if (toA.method === "GET") {
        expect(await app.send({ ...toA, method: "HEAD" }, undefined)).toEqual(withoutBody(nobody));
      }
      expect([await app.dump(app.a), await app.dump(app.b)]).toEqual(before);
      expect(app.mercuryAskedBy()).toEqual([]);
    });
  });
});

const get = (path: string) => ({ method: "GET", path, query: {}, body: undefined, headers: {} });

describe("the same people elsewhere", () => {
  it.each(OUTSIDERS)("%s doesn't find the business in their list", async (name) => {
    await g.fresh(async (app) => {
      const { status, body } = await app.send<{ id: string }[]>(get("/api/companies"), g.users[name]);
      expect(status).toBe(200);
      expect(body.map((c) => c.id)).toEqual(name === "ownerB" ? [app.b.more.company] : []);
    });
  });

  it("someone who is removed while they have the app open gets the same answer from then on", async () => {
    await g.fresh(async (app) => {
      const as = g.users.bookkeeperA;
      const home = requestFor("GET /api/companies/:companyId/needs-you", app.a);
      expect((await app.send(home, as)).status).toBe(200);
      const removal = requestFor("DELETE /api/companies/:companyId/people/:memberId", app.a);
      expect((await app.send(removal, g.users.ownerA)).status).toBe(204);
      expect(await app.send(home, as)).toEqual(REFUSED);
    });
  });
});
