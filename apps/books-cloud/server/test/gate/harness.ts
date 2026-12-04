// Runs the hosted app over the two seeded businesses, with every group on. A call is made inside a transaction that is
// rolled back, so each case starts from the same books.
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type BooksDb,
  closeDatabase,
  createFileStore,
  createMemorySecretStore,
  mercuryTokenAccount,
  openDatabase,
  type SecretStore,
} from "@maslow/books-core";
import { serve } from "@maslow/books-local/server/test/helpers.ts";
import express, { type Express } from "express";
import { strFromU8, unzipSync } from "fflate";
import { serveWorld } from "../../../../../packages/books-core/test/support/mercury-world.ts";
import { type MercuryMock, startMercuryMock } from "../../../../../packages/books-core/test/support/mock-server.ts";
import { createHostedApp } from "../../hosted-app.ts";
import { type ErrorBody, fakeIdentity, fakeInviter, ORIGIN, person, type Reply, send } from "../helpers.ts";
import { type Request, urlOf } from "./cases.ts";
import {
  B_MARK,
  type Ids,
  organizationOf,
  type Seeded,
  type SeededIds,
  seedTwoBusinesses,
  tokenOf,
  worldNow,
} from "./seed.ts";

/** The app for one case, and what it can touch. */
export interface Running {
  /** The case's transaction. */
  db: BooksDb;
  a: Ids;
  b: Ids;
  inviter: ReturnType<typeof fakeInviter>;
  /** The answer to `request` by this person; nobody, when undefined. */
  send<T = ErrorBody>(request: Request, as: string | undefined): Promise<Reply<T>>;
  /** Everything of a business's: its rows in every table, its stored files, its Mercury token. */
  dump(ids: Ids): Promise<string[]>;
  /** Whose tokens Mercury was asked with, each once. */
  mercuryAskedBy(): string[];
}

export interface Gate extends Seeded {
  /** Runs `work` with the app over the seeded books, and puts them back as they were. */
  fresh<T>(work: (app: Running) => Promise<T>): Promise<T>;
  /** What an answer says of B: ids of B's rows, and names of B's things. */
  tracesOfB(body: unknown): string[];
  close(): Promise<void>;
}

/** Thrown to roll a case back. */
class Rollback extends Error {}

/** What `work` makes of the books, which are then put back as they were. */
async function rolledBack<T>(db: BooksDb, work: (tx: BooksDb) => Promise<T>): Promise<T> {
  const done: T[] = [];
  const run = db.transaction(async (tx) => {
    done.push(await work(tx));
    throw new Rollback();
  });
  await run.catch((e: unknown) => {
    if (!(e instanceof Rollback)) throw e;
  });
  return done[0] as T;
}

interface TableRow extends Record<string, unknown> {
  name: string;
  has_company: boolean;
  /** Each foreign key as `[own column, parent, parent column][]`. */
  keys: [string, string, string][][] | null;
}

interface DumpQuery {
  of(companyId: string): string;
  /** The tables whose rows belong to a business, by `company_id` or through another table. */
  scoped: string[];
}

/**
 * One query for all the rows of a business, from the database's own catalog: a new table is in it by itself. A table's
 * rows are found by `company_id`, or through the table they point to; those of a table with neither are all listed, as
 * no business may change them.
 */
export async function dumpQuery(db: BooksDb): Promise<DumpQuery> {
  const { rows } = await db.execute<TableRow>(`
    select c.relname as name,
      exists (select 1 from pg_attribute where attrelid = c.oid and attname = 'company_id' and not attisdropped)
        as has_company,
      (select json_agg((select json_agg(json_build_array(own.attname, p.relname, far.attname))
          from unnest(k.conkey, k.confkey) as pair(o, f)
          join pg_attribute own on own.attrelid = k.conrelid and own.attnum = pair.o
          join pg_attribute far on far.attrelid = k.confrelid and far.attnum = pair.f))
        from pg_constraint k join pg_class p on p.oid = k.confrelid
        where k.conrelid = c.oid and k.contype = 'f' and k.confrelid <> c.oid) as keys
    from pg_class c where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace order by 1`);
  const tables = new Map(rows.map((t) => [t.name, t]));
  const whereOf = (name: string): string | null => {
    const table = tables.get(name);
    if (name === "companies") return "id = $id";
    if (table?.has_company) return "company_id = $id";
    const through = (table?.keys ?? []).flatMap((key) => {
      const parent = key[0]?.[1] ?? "";
      const where = whereOf(parent);
      const columns = (at: 0 | 2) => key.map((k) => `"${k[at]}"`).join(", ");
      return where ? [`(${columns(0)}) in (select ${columns(2)} from "${parent}" where ${where})`] : [];
    });
    return through.length > 0 ? through.join(" or ") : null;
  };
  const selects = rows.map(({ name }) => {
    const where = whereOf(name) ?? "true";
    return `select '${name} ' || to_jsonb(t)::text as row from "${name}" t where ${where}`;
  });
  const query = `${selects.join(" union all ")} order by 1`;
  return {
    of: (companyId) => query.replaceAll("$id", `'${companyId}'`),
    scoped: rows.map((t) => t.name).filter((name) => whereOf(name) !== null),
  };
}

/** Each stored file of a business, by its path and a hash of what is in it. */
async function filesOf(dir: string, companyId: string): Promise<string[]> {
  const found = await readdir(join(dir, companyId), { recursive: true, withFileTypes: true });
  const paths = found.filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
  const hash = async (path: string) =>
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
  return Promise.all(paths.sort().map(async (path) => `file ${path} ${await hash(path)}`));
}

const sideOf = (authorization = ""): string => {
  if (authorization === `Bearer ${tokenOf("alpha")}`) return "A";
  return authorization === `Bearer ${tokenOf("bravo")}` ? "B" : "someone else";
};

/** Mercury as A's token sees it. The one thing that B's token ever asks for is B's own organization. */
function serveMercury(mock: MercuryMock): void {
  serveWorld(mock, worldNow());
  mock.on("GET", "/organization", (req) => ({
    body: { organization: organizationOf(sideOf(req.authorization) === "B" ? "bravo" : "alpha") },
  }));
  mock.on("GET", "/transaction/:id", { attachments: [] });
}

async function secretsOf({ a, b }: Seeded): Promise<SecretStore> {
  const secrets = createMemorySecretStore();
  await secrets.set(mercuryTokenAccount(a.more.company), tokenOf("alpha"));
  await secrets.set(mercuryTokenAccount(b.more.company), tokenOf("bravo"));
  return secrets;
}

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
const idsIn = (text: string): string[] => [...new Set(text.match(UUID))];

/** An answer as text: JSON, or what is in a zip. */
export const textOf = (body: unknown): string => {
  if (!(body instanceof Uint8Array)) return JSON.stringify(body) ?? "";
  return Object.entries(unzipSync(body))
    .map(([name, bytes]) => name + strFromU8(bytes))
    .join("\n");
};

/** The ids in B's rows that aren't in A's too (both came from one export, so they share its ids), and B's mark. */
function tracer(rowsOfA: string[], rowsOfB: string[]): Gate["tracesOfB"] {
  const shared = new Set(idsIn(rowsOfA.join("\n")));
  const onlyB = new Set(idsIn(rowsOfB.join("\n")).filter((id) => !shared.has(id)));
  return (body) => {
    const text = textOf(body);
    const marks = text.toLowerCase().includes(B_MARK) ? [B_MARK] : [];
    return [...idsIn(text).filter((id) => onlyB.has(id)), ...marks];
  };
}

/** An EIN token as this app instance hands it out: it holds them in memory. */
async function withEinToken(base: string, ids: SeededIds, owner: string): Promise<Ids> {
  const path = `/api/companies/${ids.more.company}/mercury/profile-suggestion`;
  const { body } = await send<{ einToken: string | null }>(base, "GET", path, { as: owner });
  if (!body.einToken) throw new Error("Mercury's suggestion came with no EIN token");
  return { ...ids, einToken: body.einToken };
}

/** Both businesses in an in-memory database, and the hosted app with the core, files and Mercury routes. */
export async function startGate(): Promise<Gate> {
  const db = await openDatabase();
  const dir = await mkdtemp(join(tmpdir(), "books-gate-"));
  const mock = await startMercuryMock();
  const seeded = await seedTwoBusinesses(db, createFileStore(dir, db));
  serveMercury(mock);
  const rowsOf = await dumpQuery(db);
  const { identity } = fakeIdentity(new Map(Object.values(seeded.users).map((id) => person(id))));
  let current: Express | undefined;
  // One server for all the cases: each has an app of its own, over its own transaction.
  const served = await serve(express().use((req, res) => current?.(req, res)));

  const dumpOf = async (from: BooksDb, companyId: string) =>
    (await from.execute<{ row: string }>(rowsOf.of(companyId))).rows.map((r) => r.row);

  async function running(tx: BooksDb): Promise<Running> {
    const [secrets, inviter] = [await secretsOf(seeded), fakeInviter()];
    const groups = new Set(["core", "files", "mercury"] as const);
    const mercury = { baseUrl: mock.baseUrl };
    const store = createFileStore(dir, tx);
    current = createHostedApp(tx, { origins: [ORIGIN], identity, inviter, groups, store, secrets, mercury });
    const a = await withEinToken(served.base, seeded.a, seeded.users.ownerA);
    const b = await withEinToken(served.base, seeded.b, seeded.users.ownerB);
    mock.requests.length = 0;
    return {
      db: tx,
      a,
      b,
      inviter,
      send: (r, as) => send(served.base, r.method, urlOf(r), { as, body: r.body, headers: r.headers }),
      dump: async ({ more: { company } }) => {
        const token = await secrets.get(mercuryTokenAccount(company));
        return [...(await dumpOf(tx, company)), ...(await filesOf(dir, company)), `token ${token}`];
      },
      mercuryAskedBy: () => [...new Set(mock.requests.map((r) => sideOf(r.authorization)))],
    };
  }

  return {
    ...seeded,
    tracesOfB: tracer(await dumpOf(db, seeded.a.more.company), await dumpOf(db, seeded.b.more.company)),
    fresh: (work) => rolledBack(db, async (tx) => work(await running(tx))),
    close: async () => {
      await served.close();
      await mock.close();
      await closeDatabase(db);
      await rm(dir, { recursive: true, force: true });
    },
  };
}
