// What each role may do in their own business: less than the route's rule asks is refused, and the rest works. Whoever
// asks, nothing of another business changes or shows.
import { ROLES, type Role, resetDemo, roleAtLeast, schema } from "@maslow/books-core";
import { and, eq, isNotNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CASE_KEYS, prepare, requestFor, ruleOf, SCOPED } from "./cases.ts";
import { type Gate, type Running, startGate, textOf } from "./harness.ts";
import { CHECKING, type Ids, NEW, SHARED_CHANGE, SYNCED_LATER, type UserName } from "./seed.ts";

let g: Gate;
beforeAll(async () => {
  g = await startGate();
});
afterAll(async () => {
  await g.close();
});

const C = "/api/companies/:companyId";
const PEOPLE: Record<Role, UserName> = {
  viewer: "viewerA",
  bookkeeper: "bookkeeperA",
  accountant: "accountantA",
  owner: "ownerA",
};

/**
 * The only routes that can't succeed in the seeded books, with the answer that shows the role was let through. Books
 * with entries keep their start date, and the hosted app has no AI provider (H4 adds them). It must not grow.
 */
const CANT_SUCCEED: Record<string, { status: number; code: string }> = {
  [`PUT ${C}/books-start-date`]: { status: 409, code: "HAS_ENTRIES" },
  [`POST ${C}/imports/:batchId/read-with-ai`]: { status: 409, code: "NO_PROVIDER" },
  [`POST ${C}/imports/:batchId/suggest-categories`]: { status: 409, code: "NO_PROVIDER" },
};

/** Writes that change nothing of the business's but its history: the ones above, and showing a number, which is logged. */
const ONLY_LOGGED = [...Object.keys(CANT_SUCCEED), `POST ${C}/payees/:id/reveal-tin`];

const withoutHistory = (rows: string[]): string[] => rows.filter((r) => !r.startsWith("audit_log "));

const REFUSED = {
  status: 403,
  body: { error: { code: "ROLE_NOT_ALLOWED", message: "Your role in this business can't do that." } },
};

const cases = SCOPED.flatMap((key) => {
  const min = ruleOf(key).rule;
  if (!ROLES.some((r) => r === min)) throw new Error(`${key} is in a business, so its rule must be a role`);
  return ROLES.map((role) => ({ key, role, allowed: roleAtLeast(role, min as Role) }));
});

describe("the gate's own requests", () => {
  it("are for routes that exist, and at most three can't succeed", () => {
    expect(CASE_KEYS.filter((key) => !SCOPED.includes(key))).toEqual([]);
    expect(Object.keys(CANT_SUCCEED).filter((key) => !SCOPED.includes(key))).toEqual([]);
    expect(Object.keys(CANT_SUCCEED).length).toBeLessThanOrEqual(3);
  });

  it("would show a trace of B's in an answer, in JSON and in a zip", async () => {
    await g.fresh(async (app) => {
      for (const path of ["/transactions", "/cpa-package"]) {
        const { status, body } = await app.send<unknown>(requestFor(`GET ${C}${path}`, app.b), g.users.ownerB);
        expect(status).toBe(200);
        expect(g.tracesOfB(body).length, path).toBeGreaterThan(1);
      }
    });
  });
});

describe("a role below the route's", () => {
  it.each(cases.filter((c) => !c.allowed))("$key refuses a $role", async ({ key, role }) => {
    await g.fresh(async (app) => {
      const before = [await app.dump(app.a), await app.dump(app.b)];
      const request = requestFor(key, app.a);
      expect(await app.send(request, g.users[PEOPLE[role]])).toEqual(REFUSED);
      if (request.method === "GET") {
        const head = await app.send({ ...request, method: "HEAD" }, g.users[PEOPLE[role]]);
        expect(head).toEqual({ status: REFUSED.status, body: null });
      }
      expect([await app.dump(app.a), await app.dump(app.b)]).toEqual(before);
      expect(app.mercuryAskedBy()).toEqual([]);
    });
  });
});

describe("the route's role and those above it", () => {
  it.each(cases.filter((c) => c.allowed))("$key works for a $role", async ({ key, role }) => {
    await g.fresh(async (app) => {
      await prepare(key, app.db, app.a);
      const [own, before] = [await app.dump(app.a), await app.dump(app.b)];
      const { status, body } = await app.send(requestFor(key, app.a), g.users[PEOPLE[role]]);
      const answer = { status, code: body?.error?.code };
      const expected = CANT_SUCCEED[key];
      if (expected) expect(answer).toEqual(expected);
      else expect([200, 201, 204], JSON.stringify(answer)).toContain(status);
      expect(g.tracesOfB(body)).toEqual([]);
      expect(await app.dump(app.b)).toEqual(before);
      const after = await app.dump(app.a);
      expect(g.tracesOfB(after)).toEqual([]);
      // A write that does nothing would leave B alone whatever it forgot to check.
      if (ruleOf(key).kind === "write") {
        const changed = withoutHistory(after).join("\n") !== withoutHistory(own).join("\n");
        expect(changed, "changes something of A's").toBe(!ONLY_LOGGED.includes(key));
      }
      expect(["", "A"]).toContain(app.mercuryAskedBy().join());
    });
  });
});

describe("what the owner of A reads is the same when there is no B", () => {
  // A total that counts B's money names nothing of B's, so only this shows it.
  const reads = SCOPED.filter((key) => ruleOf(key).kind === "read");

  /** A business as `resetDemo` deletes one: every row of it, and no other's. */
  const without = async (app: Running, { more: { company } }: Ids) => {
    await app.db.update(schema.companies).set({ isDemo: true }).where(eq(schema.companies.id, company));
    await resetDemo(app.db, company);
  };

  it.each(reads)("%s", async (key) => {
    const answer = (before: (app: Running) => Promise<void>) =>
      g.fresh(async (app) => {
        await before(app);
        const { status, body } = await app.send<unknown>(requestFor(key, app.a), g.users.ownerA);
        // The one thing that is random: each answer comes with a token of its own.
        return { status, text: textOf(body).replace(/"einToken":"[^"]+"/, "") };
      });
    const withB = await answer(async () => {});
    expect(await answer((app) => without(app, app.b))).toEqual(withB);
  });
});

describe("the reads that could be empty in both", () => {
  it.each([
    ["reports/prior-period-corrections", [expect.anything()]],
    ["source-accounts/:id/starting-balance-fix", expect.objectContaining({})],
  ])("%s has something to say of A, and other things of B", async (path, something) => {
    await g.fresh(async (app) => {
      const read = (ids: Ids, owner: string) => app.send<unknown>(requestFor(`GET ${C}/${path}`, ids), owner);
      const [a, b] = [await read(app.a, g.users.ownerA), await read(app.b, g.users.ownerB)];
      expect([a, b]).toEqual([a, b].map(() => ({ status: 200, body: something })));
      expect(a).not.toEqual(b);
    });
  });
});

describe("a Mercury transaction that both businesses have", () => {
  const stateOf = async (app: Running, ids: Ids, mercuryId: string) => {
    const { mercuryTransactions: t } = schema;
    const where = and(eq(t.companyId, ids.more.company), eq(t.mercuryId, mercuryId));
    return (await app.db.select().from(t).where(where))[0]?.state;
  };

  it("is changed as Mercury says in A alone", async () => {
    await g.fresh(async (app) => {
      const b = await app.dump(app.b);
      const states = async () => [await stateOf(app, app.a, SHARED_CHANGE), await stateOf(app, app.b, SHARED_CHANGE)];
      expect(await states()).toEqual(["reviewNeeded", "reviewNeeded"]);
      const valid = requestFor(`POST ${C}/mercury/changes/:mercuryId/apply`, app.a);
      const request = { ...valid, path: valid.path.replace(app.a.mercuryTransaction, SHARED_CHANGE) };
      expect((await app.send(request, g.users.ownerA)).status).toBe(200);
      expect(await states()).toEqual(["posted", "reviewNeeded"]);
      expect(await app.dump(app.b)).toEqual(b);
    });
  });

  it("is settled by A's sync in A alone, and the statement confirms A's signs alone", async () => {
    await g.fresh(async (app) => {
      // As before any check of how Mercury signs amounts, in both.
      const unchecked = { cardSignEvidence: [], signVerifiedOn: null };
      await app.db
        .update(schema.mercuryAccounts)
        .set(unchecked)
        .where(eq(schema.mercuryAccounts.mercuryAccountId, CHECKING));
      const b = await app.dump(app.b);
      const states = async (ids: Ids) => Promise.all(SYNCED_LATER.map((id) => stateOf(app, ids, id)));
      expect([await states(app.a), await states(app.b)]).toEqual([
        [undefined, undefined],
        ["posted", "reviewNeeded"],
      ]);
      const sync = requestFor(`POST ${C}/mercury/sync`, app.a);
      expect(await app.send<unknown>(sync, g.users.ownerA)).toMatchObject({ status: 200, body: { ok: true } });
      expect(await states(app.a)).toEqual(["posted", "reviewNeeded"]);
      const signed = await app.db
        .select()
        .from(schema.mercuryAccounts)
        .where(isNotNull(schema.mercuryAccounts.signVerifiedOn));
      expect(signed.map((r) => [r.companyId, r.mercuryAccountId])).toEqual([[app.a.more.company, CHECKING]]);
      expect(await app.dump(app.b)).toEqual(b);
    });
  });
});

describe("a tag in no group", () => {
  it("may have the name of one of B's in no group", async () => {
    await g.fresh(async (app) => {
      const b = await app.dump(app.b);
      const request = { ...requestFor(`POST ${C}/tags`, app.a), body: { name: NEW.tag, groupId: null } };
      expect((await app.send(request, g.users.bookkeeperA)).status).toBe(201);
      expect(await app.dump(app.b)).toEqual(b);
    });
  });
});

describe("a Mercury account that both businesses connected", () => {
  it.each([
    ["PUT", "mapping", { ignore: true }],
    ["POST", "detect-sign", {}],
  ])("%s %s changes it in A alone", async (method, action, body) => {
    await g.fresh(async (app) => {
      const [a, b] = [await app.dump(app.a), await app.dump(app.b)];
      const valid = requestFor(`${method} ${C}/mercury/accounts/:mercuryAccountId/${action}`, app.a);
      const request = { ...valid, path: valid.path.replace(app.a.mercuryAccount, CHECKING), body };
      expect((await app.send(request, g.users.ownerA)).status).toBe(200);
      expect(await app.dump(app.a)).not.toEqual(a);
      expect(await app.dump(app.b)).toEqual(b);
    });
  });
});

describe("a viewer opening Home", () => {
  // January is over and not locked, so both look for cleanup tasks, and find some that aren't stored yet.
  it.each([`GET ${C}/needs-you`, `GET ${C}/close/checklist`])("%s answers, though it writes", async (key) => {
    await g.fresh(async (app) => {
      await app.db.delete(schema.tasks).where(eq(schema.tasks.companyId, app.a.more.company));
      const before = await app.dump(app.a);
      expect((await app.send(requestFor(key, app.a), g.users.viewerA)).status).toBe(200);
      expect(await app.dump(app.a)).not.toEqual(before);
    });
  });
});
