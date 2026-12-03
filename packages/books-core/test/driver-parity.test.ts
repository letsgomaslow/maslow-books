import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { bankTransactions, journalEntries, journalLines, sourceAccounts } from "../src/db/schema.ts";
import { resetDemo } from "../src/demo/reset.ts";
import { createCompany } from "../src/ledger/company.ts";
import { postEntry } from "../src/ledger/post.ts";
import { trialBalance } from "../src/reports/index.ts";
import { newTestDb, seedBasicCompany } from "./helpers.ts";

// Runs on whichever driver `newTestDb` picks (PGlite, node-postgres over the socket, or a real Postgres), so each
// assertion is what the engine relies on from every driver.

let db: BooksDb;

beforeEach(async () => {
  db = await newTestDb();
});

afterEach(async () => {
  await closeDatabase(db);
});

describe("driver parity", () => {
  it("int8 sums come back exact", async () => {
    const s = await seedBasicCompany(db);
    const cents = 9_007_199_254_740_993n; // 2^53 + 1: not a safe JS number
    await postEntry(
      db,
      s.companyId,
      {
        date: "2026-01-05",
        description: "Huge",
        creationSource: "manual",
        lines: [
          { ledgerId: s.cash, amountCents: cents },
          { ledgerId: s.revenue, amountCents: -cents },
        ],
      },
      "test",
    );
    const tb = await trialBalance(db, s.companyId, { asOf: "2026-01-31" });
    expect(tb.totalDebits).toBe(9007199254740993n);
    const { rows } = await db.execute<{ n: unknown }>(sql`select count(*) as n from journal_lines`);
    // PGlite returns a safe int8 as a number; node-postgres is given the same parser.
    expect(typeof rows[0]?.n).toBe("number");
    expect(rows[0]?.n).toBe(2);
    // A raw read of the stored unsafe int8 goes through the driver's int8 parser (no ::text cast on the way).
    const stored = await db.execute<{ a: unknown }>(
      sql`select amount_cents as a from journal_lines where amount_cents > 0`,
    );
    expect(stored.rows[0]?.a).toBe(9007199254740993n);
    const computed = await db.execute<{ v: unknown }>(sql`select ${"9007199254740993"}::int8 + 0 as v`);
    expect(computed.rows[0]?.v).toBe(9007199254740993n);
  });

  it("date columns stay YYYY-MM-DD; timestamptz keeps its instant", async () => {
    const s = await seedBasicCompany(db);
    const postedAt = new Date("2026-12-31T23:30:00Z");
    const read = await db.transaction(async (tx) => {
      await tx.execute(sql`set local time zone 'Pacific/Kiritimati'`);
      const zone = await tx.execute<{ z: string }>(sql`select current_setting('TimeZone') as z`);
      const { id } = await postEntry(
        tx,
        s.companyId,
        {
          date: "2026-12-31",
          description: "Year end",
          creationSource: "manual",
          lines: [
            { ledgerId: s.cash, amountCents: 100n },
            { ledgerId: s.revenue, amountCents: -100n },
          ],
        },
        "test",
      );
      const [built] = await tx
        .select({ d: journalEntries.entryDate })
        .from(journalEntries)
        .where(eq(journalEntries.id, id));
      const { rows } = await tx.execute<{ d: unknown }>(
        sql`select entry_date as d from journal_entries where id = ${id}`,
      );
      const [account] = await tx
        .insert(sourceAccounts)
        .values({ companyId: s.companyId, name: "Checking", origin: "manual" })
        .returning({ id: sourceAccounts.id });
      if (!account) throw new Error("no source account");
      const [txn] = await tx
        .insert(bankTransactions)
        .values({ companyId: s.companyId, sourceAccountId: account.id, amountCents: 100n, postedAt })
        .returning({ id: bankTransactions.id });
      if (!txn) throw new Error("no bank transaction");
      const [back] = await tx
        .select({ at: bankTransactions.postedAt })
        .from(bankTransactions)
        .where(eq(bankTransactions.id, txn.id));
      return { zone: zone.rows[0]?.z, built: built?.d, raw: rows[0]?.d, at: back?.at };
    });
    expect(read.zone).toBe("Pacific/Kiritimati");
    expect(read.built).toBe("2026-12-31");
    expect(read.raw).toBe("2026-12-31");
    expect(read.at?.getTime()).toBe(Date.parse("2026-12-31T23:30:00Z"));
  });

  it("a raw unbalanced entry is rejected at commit", async () => {
    const s = await seedBasicCompany(db);
    const entryId = crypto.randomUUID();
    let reachedCommit = false;
    const err = await db
      .transaction(async (tx) => {
        await tx.insert(journalEntries).values({
          id: entryId,
          companyId: s.companyId,
          entryDate: "2026-01-05",
          description: "Unbalanced",
          creationSource: "manual",
        });
        await tx.insert(journalLines).values([
          { companyId: s.companyId, journalEntryId: entryId, ledgerId: s.cash, amountCents: 100n, sortOrder: 0 },
          { companyId: s.companyId, journalEntryId: entryId, ledgerId: s.revenue, amountCents: -99n, sortOrder: 1 },
        ]);
        reachedCommit = true;
      })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    // node-postgres: drizzle wraps the failed `commit` as "Failed query: commit" with the trigger's error on `cause`.
    // PGlite: its own transaction runs the commit, so the trigger's error arrives unwrapped. Either way, it is named.
    expect(reachedCommit).toBe(true);
    expect(err).toBeInstanceOf(Error);
    const cause = (err as Error).cause;
    const named = cause instanceof Error ? cause.message : (err as Error).message;
    expect(named).toMatch(/journal entry .* does not balance/);
  });

  it("set local bypass does not leak", async (ctx) => {
    const { id } = await createCompany(db, { name: "Demo", booksStartDate: "2025-01-01", isDemo: true });
    const backendPid = async (on: Pick<BooksDb, "execute">): Promise<unknown> =>
      (await on.execute<{ p: unknown }>(sql`select pg_backend_pid() as p`)).rows[0]?.p;
    // Record the backend inside resetDemo's own transaction, to compare with the follow-up query's backend.
    const pids: unknown[] = [];
    const transaction = db.transaction.bind(db);
    const spy = vi.spyOn(db, "transaction").mockImplementation(((run, config) =>
      transaction(async (tx) => {
        pids.push(await backendPid(tx));
        return run(tx);
      }, config)) as typeof db.transaction);
    try {
      await resetDemo(db, id);
    } finally {
      spy.mockRestore();
    }
    const { rows } = await db.execute<{ v: string | null; p: unknown }>(
      sql`select current_setting('books.bypass_lock', true) as v, pg_backend_pid() as p`,
    );
    expect(pids).toHaveLength(1);
    // Behind a transaction pooler the follow-up may run on another backend, which proves nothing: say so, don't pass.
    if (pids[0] !== rows[0]?.p) ctx.skip("not exercised: the follow-up query ran on another backend than the reset");
    expect([null, ""]).toContain(rows[0]?.v);
  });
});
