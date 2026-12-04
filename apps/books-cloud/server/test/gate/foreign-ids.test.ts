// Someone in A, at A's own address, sends ids of B's: each gets the answer pinned in the route rules, which is the one for
// an id that nobody has, and nothing of B's changes.
import { type BooksDb, schema } from "@maslow/books-core";
import type { ForeignCase, IdKind } from "@maslow/books-local/server/test/route-rules.ts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Reply } from "../helpers.ts";
import { idFieldsOf, idsFor, type Request, requestFor, ruleOf, SCOPED, withForeign } from "./cases.ts";
import { dumpQuery, type Gate, type Running, startGate } from "./harness.ts";
import type { Ids } from "./seed.ts";

let g: Gate;
beforeAll(async () => {
  g = await startGate();
});
afterAll(async () => {
  await g.close();
});

const cases = SCOPED.flatMap((key) =>
  ruleOf(key).foreign.map((f) => ({ key, f, where: `${f.in} ${f.field}`, want: `${f.status} ${f.code ?? ""}`.trim() })),
);
const several = SCOPED.filter((key) => ruleOf(key).foreign.length > 1);

const NOBODYS = "11111111-1111-4111-8111-111111111111";

type Answer = { error?: { code?: string }; rows?: unknown[]; count?: number; total?: number } | unknown[] | null;

/** How many rows a list, a page or a preview has; undefined for any other answer. */
function countOf(body: Answer): number | undefined {
  if (Array.isArray(body)) return body.length;
  return body?.rows ? Math.max(body.rows.length, body.total ?? 0) : body?.count;
}

const codeOf = (body: Answer): string | undefined => (Array.isArray(body) ? undefined : body?.error?.code);

/** The answer with the id that was sent taken out: some name it. */
const without = (reply: Reply<Answer>, id: string): unknown =>
  JSON.parse(JSON.stringify(reply).replaceAll(id, "the id"));

/** Sends what must be refused, as A's owner, and checks that nothing changed, in B nor (when it was refused) in A. */
async function attempt(app: Running, request: Request): Promise<Reply<Answer>> {
  const [a, b] = [await app.dump(app.a), await app.dump(app.b)];
  const reply = await app.send<Answer>(request, g.users.ownerA);
  expect(await app.dump(app.b)).toEqual(b);
  if (reply.status !== 204) expect(await app.dump(app.a)).toEqual(a);
  expect(["", "A"]).toContain(app.mercuryAskedBy().join());
  for (const call of Object.values(app.inviter)) expect(call).not.toHaveBeenCalled();
  return reply;
}

function expectPinned({ status, body }: Reply<Answer>, f: ForeignCase): void {
  expect({ status, code: codeOf(body) }).toEqual({ status: f.status, code: f.code });
  if (f.empty) expect(countOf(body)).toBe(0);
}

describe("one id of B's among A's own", () => {
  it.each(cases)("$key with $where: $want", async ({ key, f }) => {
    const ofB = await g.fresh(async (app) => {
      const id = idsFor(key, app.b)[f.kind];
      const reply = await attempt(app, withForeign(key, requestFor(key, app.a), app.a, f, id));
      expectPinned(reply, f);
      return without(reply, id);
    });
    const ofNobody = await g.fresh(async (app) => {
      return without(await attempt(app, withForeign(key, requestFor(key, app.a), app.a, f, NOBODYS)), NOBODYS);
    });
    expect(ofB).toEqual(ofNobody);
  });

  it.each(cases.filter(({ f }) => f.empty))("$key with $where finds something for A's own", async ({ key }) => {
    await g.fresh(async (app) => {
      const { body } = await app.send<Answer>(requestFor(key, app.a), g.users.ownerA);
      expect(countOf(body)).toBeGreaterThan(0);
    });
  });
});

// With only one of them foreign, a check that is missing could be hidden by the next: B's batch, but not its row.
describe("a whole request of B's at A's address", () => {
  it.each(several)("%s", async (key) => {
    await g.fresh(async (app) => {
      const toB = requestFor(key, app.b);
      const request = { ...toB, path: toB.path.replace(app.b.more.company, app.a.more.company) };
      const reply = await attempt(app, request);
      const refusals = ruleOf(key).foreign.filter((f) => f.status >= 400 || f.empty);
      const answers = refusals.map(({ status, code }) => ({ status, code }));
      expect(answers).toContainEqual({ status: reply.status, code: codeOf(reply.body) });
      if (reply.status === 200) expect(countOf(reply.body)).toBe(0);
    });
  });
});

describe("the cases themselves", () => {
  /** Every id in `ids`, but the business's own. */
  const valuesOf = ({ more, ...ids }: Ids): Set<string> => {
    const { company: _company, payeeKey: _payeeKey, ...others } = more;
    return new Set([...Object.values(ids), ...Object.values(others)]);
  };

  it("there is one for every id that a request carries", async () => {
    await g.fresh(async (app) => {
      const own = valuesOf(app.a);
      const unlisted = SCOPED.flatMap((key) => {
        const listed = ruleOf(key).foreign.map((f) => `${f.in} ${f.field}`.replace(/^(query .*)\[\]$/, "$1"));
        const found = idFieldsOf(requestFor(key, app.a), own);
        return found.filter((field) => !listed.includes(field)).map((field) => `${key}: ${field}`);
      });
      expect(unlisted).toEqual([]);
    });
  });

  it("B really has an id of every kind, and A has another", async () => {
    await g.fresh(async (app) => {
      const { more: _a, ...a } = app.a;
      const { more: _b, ...b } = app.b;
      const kinds = [...new Set(cases.map(({ f }) => f.kind))].sort();
      expect(Object.keys(b).sort()).toEqual(kinds);
      const [rowsOfA, rowsOfB] = [(await app.dump(app.a)).join("\n"), (await app.dump(app.b)).join("\n")];
      for (const kind of kinds.filter((k) => k !== "einToken")) {
        expect(rowsOfB, kind).toContain(b[kind]);
        expect(rowsOfA, kind).not.toContain(b[kind]);
        expect(rowsOfA, kind).toContain(a[kind as IdKind]);
      }
      // In the app's memory, not in a row: B's own owner can use it, so the refusal in A isn't because it is spent.
      const apply = requestFor("POST /api/companies/:companyId/mercury/profile-suggestion/apply", app.b);
      expect(await app.send<Answer>(apply, g.users.ownerB)).toMatchObject({ status: 200, body: { applied: ["ein"] } });
    });
  });
});

describe("the comparison of B before and after", () => {
  /** What only the local app's comparison with Mercury Books writes. */
  const LOCAL_ONLY = ["mercury_books_categorizations", "shadow_decisions"];

  const tablesOf = (rows: string[]) => new Set(rows.map((r) => r.slice(0, r.indexOf(" "))));
  const scopedTables = async (db: BooksDb) => {
    const { rows } = await db.execute<{ table_name: string }>(
      "select table_name from information_schema.columns where table_schema = 'public' and column_name = 'company_id'",
    );
    return rows.map((r) => r.table_name);
  };

  it("has rows of every table with a business's rows, its files and its token", async () => {
    await g.fresh(async (app) => {
      const seen = tablesOf(await app.dump(app.b));
      const missing = [...(await scopedTables(app.db)), "companies", "file", "token"].filter((t) => !seen.has(t));
      expect(missing.sort()).toEqual(LOCAL_ONLY);
    });
  });

  it("sees a change to a row, and takes in a new table by itself, with or without a company_id", async () => {
    await g.fresh(async (app) => {
      const { company, postedBatch } = app.b.more;
      const before = await app.dump(app.b);
      await app.db.update(schema.companies).set({ name: "Changed" }).where(eq(schema.companies.id, company));
      expect(await app.dump(app.b)).not.toEqual(before);

      await app.db.execute("create table gate_own (company_id text, note text)");
      await app.db.execute("create table gate_child (batch_id text references import_batches(id), note text)");
      for (const ids of [app.a, app.b]) {
        await app.db.execute(`insert into gate_own values ('${ids.more.company}', 'own')`);
        await app.db.execute(`insert into gate_child values ('${ids.more.postedBatch}', 'child')`);
      }
      const { rows } = await app.db.execute<{ row: string }>((await dumpQuery(app.db))(company));
      const added = rows.map((r) => r.row).filter((r) => r.startsWith("gate_"));
      expect(added).toHaveLength(2);
      expect(added[0]).toContain(postedBatch);
      expect(added[1]).toContain(company);
    });
  });
});
