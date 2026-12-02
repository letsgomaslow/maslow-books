import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { newTestDb } from "./helpers.ts";

let db: BooksDb;

beforeEach(async () => {
  db = await newTestDb();
});

afterEach(async () => {
  await closeDatabase(db);
});

async function seed(closeDate: string | null = null) {
  const companyId = crypto.randomUUID();
  const cash = crypto.randomUUID();
  const revenue = crypto.randomUUID();
  await db.execute(sql`insert into companies (id, name, books_start_date, close_date)
    values (${companyId}, 'Acme', '2024-01-01', ${closeDate})`);
  await db.execute(sql`insert into ledgers (id, company_id, sort_code, name, type, normal_side)
    values (${cash}, ${companyId}, '1000', 'Cash', 'asset', 'debit'),
           (${revenue}, ${companyId}, '4000', 'Revenue', 'revenue', 'credit')`);
  return { companyId, cash, revenue };
}

/**
 * Drizzle wraps statement errors as `Failed query`; the Postgres message is on `cause`. A deferred trigger fails the
 * commit: PGlite raises that error unwrapped, node-postgres as `Failed query: commit` with it on `cause`.
 */
async function expectPgError(run: Promise<unknown>, pattern: RegExp) {
  const err = await run.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(Error);
  const cause = (err as Error).cause;
  expect(`${(err as Error).message} ${cause instanceof Error ? cause.message : ""}`).toMatch(pattern);
}

type Seed = Awaited<ReturnType<typeof seed>>;

async function insertEntry(s: Seed, entryDate: string, amounts: bigint[], entryId = crypto.randomUUID()) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`insert into journal_entries (id, company_id, entry_date, description, creation_source)
      values (${entryId}, ${s.companyId}, ${entryDate}, 'test', 'manual')`);
    for (const [i, amount] of amounts.entries()) {
      await tx.execute(sql`insert into journal_lines (id, company_id, journal_entry_id, ledger_id, amount_cents, sort_order)
        values (${crypto.randomUUID()}, ${s.companyId}, ${entryId}, ${i % 2 === 0 ? s.cash : s.revenue}, ${amount}, ${i})`);
    }
  });
  return entryId;
}

describe("balance invariant", () => {
  it("rejects an unbalanced entry at commit", async () => {
    const s = await seed();
    await expectPgError(insertEntry(s, "2026-01-05", [1000n, -999n]), /journal entry .* does not balance/);
  });

  it("accepts a balanced entry", async () => {
    const s = await seed();
    await expect(insertEntry(s, "2026-01-05", [1000n, -1000n])).resolves.toBeTypeOf("string");
  });

  it("rejects a single-line entry", async () => {
    const s = await seed();
    await expectPgError(insertEntry(s, "2026-01-05", [1000n]), /at least two lines/);
  });

  it("rejects zero-amount lines", async () => {
    const s = await seed();
    await expect(insertEntry(s, "2026-01-05", [0n, 0n])).rejects.toThrow(/amount_cents|check/i);
  });

  it("rejects an entry with no lines at commit", async () => {
    const s = await seed();
    await expectPgError(
      db.transaction(async (tx) => {
        await tx.execute(sql`insert into journal_entries (id, company_id, entry_date, description, creation_source)
          values (${crypto.randomUUID()}, ${s.companyId}, '2026-01-05', 'empty', 'manual')`);
      }),
      /at least two lines/,
    );
  });

  it("commits an entry inserted together with two balanced lines", async () => {
    const s = await seed();
    await expect(insertEntry(s, "2026-01-05", [250n, -250n])).resolves.toBeTypeOf("string");
  });

  it("allows deleting a whole entry (lines then entry) in one transaction", async () => {
    const s = await seed();
    const id = await insertEntry(s, "2026-01-05", [1000n, -1000n]);
    await db.transaction(async (tx) => {
      await tx.execute(sql`delete from journal_lines where journal_entry_id = ${id}`);
      await tx.execute(sql`delete from journal_entries where id = ${id}`);
    });
    const r = await db.execute(sql`select count(*)::int as n from journal_entries`);
    expect(r.rows[0]).toEqual({ n: 0 });
  });
});

describe("period lock", () => {
  it("rejects an entry dated on the close date", async () => {
    const s = await seed("2025-12-31");
    await expectPgError(insertEntry(s, "2025-12-31", [1000n, -1000n]), /closed period/);
  });

  it("accepts an entry dated after the close date", async () => {
    const s = await seed("2025-12-31");
    await expect(insertEntry(s, "2026-01-01", [1000n, -1000n])).resolves.toBeTypeOf("string");
  });

  it("rejects updating or deleting lines of a closed-period entry", async () => {
    const s = await seed("2025-12-31");
    // Load locked history the way the importer does: with the bypass on.
    const id = crypto.randomUUID();
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local books.bypass_lock = 'on'`);
      await tx.execute(sql`insert into journal_entries (id, company_id, entry_date, description, creation_source)
        values (${id}, ${s.companyId}, '2025-06-01', 'old', 'import')`);
      await tx.execute(sql`insert into journal_lines (id, company_id, journal_entry_id, ledger_id, amount_cents, sort_order)
        values (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.cash}, 500, 0),
               (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.revenue}, -500, 1)`);
    });
    await expectPgError(
      db.execute(sql`update journal_lines set memo = 'x' where journal_entry_id = ${id}`),
      /closed period/,
    );
    await expectPgError(db.execute(sql`delete from journal_lines where journal_entry_id = ${id}`), /closed period/);
  });

  it("rejects moving an entry's date into a closed period", async () => {
    const s = await seed("2025-12-31");
    const id = await insertEntry(s, "2026-02-01", [1000n, -1000n]);
    await expectPgError(
      db.execute(sql`update journal_entries set entry_date = '2025-11-01' where id = ${id}`),
      /closed period/,
    );
  });

  it("allows the bypass setting to skip the lock", async () => {
    const s = await seed("2025-12-31");
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local books.bypass_lock = 'on'`);
      const id = crypto.randomUUID();
      await tx.execute(sql`insert into journal_entries (id, company_id, entry_date, description, creation_source)
        values (${id}, ${s.companyId}, '2025-01-01', 'old', 'import')`);
      await tx.execute(sql`insert into journal_lines (id, company_id, journal_entry_id, ledger_id, amount_cents, sort_order)
        values (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.cash}, 500, 0),
               (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.revenue}, -500, 1)`);
    });
  });
});

describe("company isolation", () => {
  /** One balanced entry for `entryCompany` whose lines carry the given company and ledger ids. */
  async function insertMixed(entryCompany: string, lines: { companyId: string; ledgerId: string; cents: bigint }[]) {
    await db.transaction(async (tx) => {
      const entryId = crypto.randomUUID();
      await tx.execute(sql`insert into journal_entries (id, company_id, entry_date, description, creation_source)
        values (${entryId}, ${entryCompany}, '2026-01-05', 'mixed', 'manual')`);
      for (const [i, l] of lines.entries()) {
        await tx.execute(sql`insert into journal_lines (id, company_id, journal_entry_id, ledger_id, amount_cents, sort_order)
          values (${crypto.randomUUID()}, ${l.companyId}, ${entryId}, ${l.ledgerId}, ${l.cents}, ${i})`);
      }
    });
  }

  it("rejects a line booked to another company's ledger", async () => {
    const a = await seed();
    const b = await seed();
    await expectPgError(
      insertMixed(a.companyId, [
        { companyId: a.companyId, ledgerId: a.cash, cents: 100n },
        { companyId: a.companyId, ledgerId: b.revenue, cents: -100n },
      ]),
      /foreign key|violates/i,
    );
  });

  it("rejects a line whose company differs from its entry's", async () => {
    const a = await seed();
    const b = await seed();
    await expectPgError(
      insertMixed(a.companyId, [
        { companyId: a.companyId, ledgerId: a.cash, cents: 100n },
        { companyId: b.companyId, ledgerId: b.revenue, cents: -100n },
      ]),
      /foreign key|violates/i,
    );
  });
});

describe("ledger structure lock", () => {
  /** A closed-period entry (loaded with the bypass, as the importer does) between cash and revenue. */
  async function closedEntry(s: Seed) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local books.bypass_lock = 'on'`);
      const id = crypto.randomUUID();
      await tx.execute(sql`insert into journal_entries (id, company_id, entry_date, description, creation_source)
        values (${id}, ${s.companyId}, '2025-06-01', 'old', 'import')`);
      await tx.execute(sql`insert into journal_lines (id, company_id, journal_entry_id, ledger_id, amount_cents, sort_order)
        values (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.cash}, 500, 0),
               (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.revenue}, -500, 1)`);
    });
  }

  it("rejects changing the type, side or report flags of a ledger with closed-period lines", async () => {
    const s = await seed("2025-12-31");
    await closedEntry(s);
    const changes = [
      sql`type = 'equity'`,
      sql`sub_type = 'otherIncome'`,
      sql`normal_side = 'debit'`,
      sql`report_cash_flow = true`,
      sql`required_purpose = 'retainedEarnings'`,
      sql`parent_id = ${s.cash}`,
    ];
    for (const change of changes) {
      await expectPgError(db.execute(sql`update ledgers set ${change} where id = ${s.revenue}`), /closed period/);
    }
  });

  it("rejects re-typing a parent ledger whose children carry closed-period lines", async () => {
    const s = await seed("2025-12-31");
    const group = crypto.randomUUID();
    await db.execute(sql`insert into ledgers (id, company_id, sort_code, name, type, normal_side)
      values (${group}, ${s.companyId}, '4900', 'Revenue group', 'revenue', 'credit')`);
    await db.execute(sql`update ledgers set parent_id = ${group} where id = ${s.revenue}`);
    await closedEntry(s);
    await expectPgError(db.execute(sql`update ledgers set type = 'expense' where id = ${group}`), /closed period/);
  });

  it("allows renames and sort-code changes, open-period ledgers, and the bypass", async () => {
    const s = await seed("2025-12-31");
    await closedEntry(s);
    await db.execute(sql`update ledgers set name = 'Sales', sort_code = '4001' where id = ${s.revenue}`);
    const spare = crypto.randomUUID();
    await db.execute(sql`insert into ledgers (id, company_id, sort_code, name, type, normal_side)
      values (${spare}, ${s.companyId}, '5000', 'Spare', 'expense', 'debit')`);
    await insertEntry({ ...s, revenue: spare }, "2026-02-01", [100n, -100n]);
    await db.execute(sql`update ledgers set type = 'asset', sub_type = 'currentAssets' where id = ${spare}`);
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local books.bypass_lock = 'on'`);
      await tx.execute(sql`update ledgers set sub_type = 'otherIncome' where id = ${s.revenue}`);
    });
    const r = await db.execute<{ name: string; sub_type: string }>(
      sql`select name, sub_type from ledgers where id = ${s.revenue}`,
    );
    expect(r.rows[0]).toEqual({ name: "Sales", sub_type: "otherIncome" });
  });
});

describe("period lock on stored closed-period entries", () => {
  /** A closed-period entry loaded with the bypass on, as the importer does; returns its id. */
  async function closedEntry(s: Seed): Promise<string> {
    const id = crypto.randomUUID();
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local books.bypass_lock = 'on'`);
      await tx.execute(sql`insert into journal_entries (id, company_id, entry_date, description, creation_source)
        values (${id}, ${s.companyId}, '2025-06-01', 'old', 'import')`);
      await tx.execute(sql`insert into journal_lines (id, company_id, journal_entry_id, ledger_id, amount_cents, sort_order)
        values (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.cash}, 500, 0),
               (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.revenue}, -500, 1)`);
    });
    return id;
  }

  it("rejects updating or deleting the entry row itself", async () => {
    const s = await seed("2025-12-31");
    const id = await closedEntry(s);
    await expectPgError(
      db.execute(sql`update journal_entries set description = 'x' where id = ${id}`),
      /closed period/,
    );
    await expectPgError(
      db.execute(sql`update journal_entries set entry_date = '2026-02-01' where id = ${id}`),
      /closed period/,
    );
    await expectPgError(db.execute(sql`delete from journal_entries where id = ${id}`), /closed period/);
  });

  it("rejects adding lines to an existing closed entry", async () => {
    const s = await seed("2025-12-31");
    const id = await closedEntry(s);
    await expectPgError(
      db.transaction(async (tx) => {
        await tx.execute(sql`insert into journal_lines (id, company_id, journal_entry_id, ledger_id, amount_cents, sort_order)
          values (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.cash}, 100, 2),
                 (${crypto.randomUUID()}, ${s.companyId}, ${id}, ${s.revenue}, -100, 3)`);
      }),
      /closed period/,
    );
  });

  it("SET LOCAL books.bypass_lock ends with its transaction", async () => {
    const s = await seed("2025-12-31");
    await closedEntry(s);
    const setting = await db.execute<{ v: string | null }>(sql`select current_setting('books.bypass_lock', true) as v`);
    expect(setting.rows[0]?.v ?? "").not.toBe("on");
    await expectPgError(insertEntry(s, "2025-06-02", [1000n, -1000n]), /closed period/);
    const n = await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_entries`);
    expect(n.rows[0]?.n).toBe(1);
  });
});
