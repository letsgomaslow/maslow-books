import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.ts";
import { inInvoiceOrder } from "../src/invoices/line-order.ts";

const MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));
const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});

/** A copy of `drizzle/` whose journal lists only the first `count` migrations (the schema as it was then). */
async function migrationsUpTo(count: number): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "books-migrations-"));
  dirs.push(dir);
  await cp(MIGRATIONS, dir, { recursive: true });
  const file = join(dir, "meta/_journal.json");
  const journal = JSON.parse(await readFile(file, "utf8")) as { entries: { tag: string }[] };
  if (journal.entries.length <= count) throw new Error(`expected more than ${count} migrations`);
  journal.entries = journal.entries.slice(0, count);
  await writeFile(file, JSON.stringify(journal));
  return dir;
}

/** A database at the schema of the first `count` migrations, seeded by `seed` (raw SQL), then migrated fully. */
async function upgradeFrom(count: number, seed: (db: ReturnType<typeof drizzle>) => Promise<void>) {
  const client = new PGlite();
  const old = drizzle(client);
  await migrate(old, { migrationsFolder: await migrationsUpTo(count) });
  await seed(old);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return { db, close: () => client.close() };
}

/** The owner's shape of data: the two Mercury companies, a closed 2025 with an entry in it, a source account. */
async function seedPlan2Books(db: ReturnType<typeof drizzle>): Promise<void> {
  await db.execute(sql`insert into companies (id, name, books_start_date, kind, close_date) values
    ('w', 'Working books', '2025-01-01', 'working', null),
    ('m', 'Mercury mirror', '2025-01-01', 'mirror', '2026-03-31'),
    ('o', 'Some other books', '2025-01-01', 'working', null)`);
  await db.execute(sql`insert into ledgers (id, company_id, sort_code, name, type, sub_type, normal_side, financial_account_type) values
    ('l-cash', 'w', '1101', 'Checking', 'asset', 'currentAssets', 'debit', 'bankAccount'),
    ('l-card', 'w', '2101', 'Card', 'liability', 'currentLiabilities', 'credit', 'creditCard')`);
  await db.execute(sql`insert into source_accounts (id, company_id, name, ledger_id, origin, normal_side)
    values ('sa-1', 'w', 'Mercury Checking', 'l-cash', 'mercury', 'debit')`);
  await db.transaction(async (tx) => {
    await tx.execute(sql`insert into journal_entries (id, company_id, entry_date, description, creation_source)
      values ('e1', 'w', '2025-06-01', 'Card payment', 'transaction')`);
    await tx.execute(sql`insert into journal_lines (id, company_id, journal_entry_id, ledger_id, amount_cents) values
      ('j1', 'w', 'e1', 'l-card', 5000), ('j2', 'w', 'e1', 'l-cash', -5000)`);
  });
  // Closed after the entry is in, as the importer does (the period lock refuses inserts into a closed period).
  await db.execute(sql`update companies set close_date = '2025-12-31' where id = 'w'`);
}

/** Plan 2 books plus a Mercury-export bank transaction on the closed-period entry. */
async function seedWithBankFeed(db: ReturnType<typeof drizzle>): Promise<void> {
  await db.execute(
    sql`insert into companies (id, name, books_start_date, kind) values ('w', 'Working books', '2025-01-01', 'working')`,
  );
  await db.execute(sql`insert into ledgers (id, company_id, sort_code, name, type, sub_type, normal_side, financial_account_type) values
    ('l-cash', 'w', '1101', 'Checking', 'asset', 'currentAssets', 'debit', 'bankAccount'),
    ('l-card', 'w', '2101', 'Card', 'liability', 'currentLiabilities', 'credit', 'creditCard')`);
  await db.execute(sql`insert into source_accounts (id, company_id, name, ledger_id, origin, normal_side)
    values ('sa-1', 'w', 'Mercury Checking', 'l-cash', 'mercury', 'debit')`);
  await db.execute(sql`insert into bank_transactions (id, company_id, source_account_id, ext_bank_id, amount_cents, description)
    values ('bt-1', 'w', 'sa-1', 'mercury-ext-1', -5000, 'Card payment')`);
  await db.transaction(async (tx) => {
    await tx.execute(sql`insert into journal_entries (id, company_id, entry_date, description, creation_source)
      values ('e1', 'w', '2025-06-01', 'Card payment', 'transaction')`);
    await tx.execute(sql`insert into journal_lines (id, company_id, journal_entry_id, ledger_id, amount_cents, bank_transaction_id) values
      ('j1', 'w', 'e1', 'l-card', 5000, null), ('j2', 'w', 'e1', 'l-cash', -5000, 'bt-1')`);
  });
  await db.execute(sql`update companies set close_date = '2025-12-31' where id = 'w'`);
}

/** Plan 2 books plus an exported customer, its invoice with a line and the payment application on `j2`. */
async function seedExportedInvoice(db: ReturnType<typeof drizzle>): Promise<void> {
  await seedWithBankFeed(db);
  await db.execute(sql`insert into ledgers (id, company_id, sort_code, name, type, normal_side)
    values ('l-sales', 'w', '41000', 'Sales Revenue', 'revenue', 'credit')`);
  await db.execute(sql`insert into customers (id, company_id, name, email, ext_books_id)
    values ('c1', 'w', 'Example Customer LLC', 'billing@example.com', 'books-c1')`);
  await db.execute(sql`insert into invoices (id, company_id, reference_number, customer_id, effective_date, due_date,
      status, gross_cents, remaining_cents, ext_books_id)
    values ('i1', 'w', 'INV-0001', 'c1', '2025-06-01', '2025-06-30', 'paid', 5000, 0, 'books-i1')`);
  await db.execute(sql`insert into invoice_lines (id, company_id, invoice_id, ledger_id, description, amount_cents)
    values ('il1', 'w', 'i1', 'l-sales', 'Design services', 5000)`);
  await db.execute(sql`insert into payment_applications (id, company_id, invoice_id, journal_line_id, matched_cents, status)
    values ('pa1', 'w', 'i1', 'j2', 5000, 'applied')`);
}

/** The exported invoice with five more lines, inserted in an order that is neither the line order nor id order. */
async function seedMultiLineInvoice(db: ReturnType<typeof drizzle>): Promise<void> {
  await seedExportedInvoice(db);
  await db.execute(sql`insert into invoice_lines (id, company_id, invoice_id, ledger_id, description, amount_cents) values
    ('il-y', 'w', 'i1', 'l-sales', 'Hosting', 1000),
    ('il-0', 'w', 'i1', null, 'Design services', 5000),
    ('il-x', 'w', 'i1', 'l-sales', null, 5000),
    ('il-z', 'w', 'i1', 'l-sales', 'Retainer', 20000),
    ('il-w', 'w', 'i1', 'l-sales', 'Additional work', 5000)`);
}

/** Every row of the tables 0033 changes or that hold the entries, as JSON, in id order. */
async function booksRows(db: ReturnType<typeof drizzle>): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {};
  for (const table of ["companies", "audit_log", "ledgers", "source_accounts", "journal_entries", "journal_lines"]) {
    const rows = await db.execute<{ row: Record<string, unknown> }>(
      sql`select to_jsonb(t) as row from ${sql.identifier(table)} t order by t.id`,
    );
    out[table] = rows.rows.map((r) => r.row);
  }
  return out;
}

describe("migrations upgrade a database that already holds books", () => {
  it("members: 0033 leaves a business, its entries and its audit rows as they were, and gives nobody access", async () => {
    let before: Awaited<ReturnType<typeof booksRows>> = {};
    const { db, close } = await upgradeFrom(33, async (old) => {
      await seedPlan2Books(old);
      await old.execute(sql`insert into audit_log (company_id, actor, action, entity_type, entity_id, "after") values
        ('w', 'local-user', 'entry.post', 'journal_entry', 'e1', '{"description": "Card payment"}'),
        ('w', null, 'company.create', 'company', 'w', null)`);
      before = await booksRows(old);
    });
    try {
      expect(before).toMatchObject({ companies: [{ id: "m" }, { id: "o" }, { id: "w" }], audit_log: [{}, {}] });
      expect(await booksRows(db)).toEqual({
        ...before,
        companies: before.companies?.map((r) => ({ ...r, clerk_org_id: null })),
        audit_log: before.audit_log?.map((r) => ({ ...r, actor_role: null })),
      });
      expect((await db.execute(sql`select 1 from company_members`)).rows).toEqual([]);
      expect((await db.execute(sql`select 1 from approved_creators`)).rows).toEqual([]);
    } finally {
      await close();
    }
  });

  it("business_profile_duns: 0031 applies over 0030 with a profile row", async () => {
    const { db, close } = await upgradeFrom(31, async (old) => {
      await seedExportedInvoice(old);
      await old.execute(sql`insert into business_profiles (company_id, legal_name) values ('w', 'Acme')`);
    });
    try {
      const rows = await db.execute(sql`select legal_name, duns from business_profiles`);
      expect(rows.rows).toEqual([{ legal_name: "Acme", duns: null }]);
      await db.execute(sql`update business_profiles set duns = '041234567' where company_id = 'w'`);
      for (const bad of ["12345678", "1234567890", "04-123-4567", "12345678X"]) {
        await expect(
          db.execute(sql`update business_profiles set duns = ${bad} where company_id = 'w'`),
        ).rejects.toThrow();
      }
    } finally {
      await close();
    }
  });

  it("payment_application_matches: 0030 orders a multi-line exported invoice's lines by the one line order", async () => {
    const { db, close } = await upgradeFrom(30, seedMultiLineInvoice);
    try {
      const res = await db.execute<{
        id: string;
        sort_order: number;
        description: string | null;
        ledger_id: string | null;
        cents: string;
      }>(
        sql`select id, sort_order, description, ledger_id, amount_cents::text as cents from invoice_lines order by sort_order`,
      );
      // Amount descending, then description (none last), then ledger (none last): never id or insertion order.
      expect(res.rows.map((r) => [r.id, r.sort_order])).toEqual([
        ["il-z", 0],
        ["il-w", 1],
        ["il1", 2],
        ["il-0", 3],
        ["il-x", 4],
        ["il-y", 5],
      ]);
      // The importer and the sync order new lines with the same rule.
      const lines = res.rows.map((r) => ({
        id: r.id,
        description: r.description,
        ledgerId: r.ledger_id,
        amountCents: BigInt(r.cents),
      }));
      const shuffled = [...lines].reverse();
      expect(inInvoiceOrder(shuffled).map((l) => [l.id, l.sortOrder])).toEqual(
        res.rows.map((r) => [r.id, r.sort_order]),
      );
    } finally {
      await close();
    }
  });

  it("payment_application_matches: 0030 applies over 0029 with the mini import's applications", async () => {
    const { db, close } = await upgradeFrom(30, seedExportedInvoice);
    try {
      const apps = await db.execute(sql`select id, matched_cents::text as cents, status, method, journal_entry_id,
        prior_lines, prior_method, prior_status, created_at is not null as stamped from payment_applications`);
      expect(apps.rows).toEqual([
        {
          id: "pa1",
          cents: "5000",
          status: "applied",
          method: "import",
          journal_entry_id: null,
          prior_lines: null,
          prior_method: null,
          prior_status: null,
          stamped: true,
        },
      ]);
      const lines = await db.execute(sql`select id, sort_order from invoice_lines`);
      expect(lines.rows).toEqual([{ id: "il1", sort_order: 0 }]);
      // Imported data may carry several applications on one bank line; the owner matches a line only once.
      await db.execute(sql`insert into payment_applications (id, company_id, invoice_id, journal_line_id, matched_cents)
        values ('pa2', 'w', 'i1', 'j2', 1)`);
      await db.execute(sql`insert into payment_applications (id, company_id, invoice_id, journal_line_id, matched_cents,
          method, journal_entry_id, prior_lines) values ('pa3', 'w', 'i1', 'j2', 1, 'user', 'e1', '[]'::jsonb)`);
      await expect(
        db.execute(sql`insert into payment_applications (id, company_id, invoice_id, journal_line_id, matched_cents, method)
          values ('pa4', 'w', 'i1', 'j2', 1, 'user')`),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`insert into payment_applications (id, company_id, invoice_id, journal_line_id, matched_cents,
            journal_entry_id) values ('pa5', 'w', 'i1', 'j1', 1, 'no-such-entry')`),
      ).rejects.toThrow();
      const index = await db.execute(sql`select indexdef from pg_indexes
        where tablename = 'journal_lines' and indexname = 'journal_lines_bank_transaction_idx'`);
      expect(index.rows).toEqual([{ indexdef: expect.stringContaining("(bank_transaction_id)") }]);
    } finally {
      await close();
    }
  });

  it("reconciliations: 0029 applies over 0028 with rows; one row per account and end date", async () => {
    const { db, close } = await upgradeFrom(29, seedExportedInvoice);
    try {
      expect((await db.execute(sql`select count(*)::int as n from reconciliations`)).rows).toEqual([{ n: 0 }]);
      expect((await db.execute(sql`select count(*)::int as n from invoices`)).rows).toEqual([{ n: 1 }]);
      // Allowed on or before the close date: a reconciliation is metadata, not an entry.
      await db.execute(sql`insert into reconciliations (company_id, source_account_id, end_date, typed_ending_cents)
        values ('w', 'sa-1', '2025-06-30', 123456)`);
      const row = await db.execute(sql`select typed_ending_cents::text as typed, reconciled_at, reconciled_by,
        reconciled_ledger_cents, reconciled_statement_cents, reconciled_source, updated_at is not null as stamped
        from reconciliations`);
      expect(row.rows).toEqual([
        {
          typed: "123456",
          reconciled_at: null,
          reconciled_by: null,
          reconciled_ledger_cents: null,
          reconciled_statement_cents: null,
          reconciled_source: null,
          stamped: true,
        },
      ]);
      await expect(
        db.execute(sql`insert into reconciliations (company_id, source_account_id, end_date)
          values ('w', 'sa-1', '2025-06-30')`),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`insert into reconciliations (company_id, source_account_id, end_date)
          values ('w', 'no-such-account', '2025-07-31')`),
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });

  it("invoice_sync: 0028 applies over 0027 with exported invoices; one Mercury id per company", async () => {
    const { db, close } = await upgradeFrom(28, seedExportedInvoice);
    try {
      const inv = await db.execute(sql`select reference_number, status, gross_cents::text as gross,
        remaining_cents::text as remaining, ext_books_id, ext_ar_id, ar_status, ar_payments, ar_updated_at from invoices`);
      expect(inv.rows).toEqual([
        {
          reference_number: "INV-0001",
          status: "paid",
          gross: "5000",
          remaining: "0",
          ext_books_id: "books-i1",
          ext_ar_id: null,
          ar_status: null,
          ar_payments: null,
          ar_updated_at: null,
        },
      ]);
      const cust = await db.execute(sql`select name, ext_books_id, ext_ar_id from customers`);
      expect(cust.rows).toEqual([{ name: "Example Customer LLC", ext_books_id: "books-c1", ext_ar_id: null }]);
      const kids = await db.execute<{ n: number }>(
        sql`select (select count(*) from invoice_lines)::int + (select count(*) from payment_applications)::int as n`,
      );
      expect(kids.rows[0]?.n).toBe(2);
      // Many unsynced rows (null) may coexist; a Mercury id is unique within a company, not across companies.
      await db.execute(sql`insert into customers (id, company_id, name) values ('c2', 'w', 'Typed in')`);
      await db.execute(sql`update invoices set ext_ar_id = 'ar-1', ar_payments = '[]'::jsonb where id = 'i1'`);
      await db.execute(sql`update customers set ext_ar_id = 'ar-c1' where id = 'c1'`);
      await expect(
        db.execute(sql`insert into invoices (id, company_id, ext_ar_id) values ('i2', 'w', 'ar-1')`),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`insert into customers (id, company_id, name, ext_ar_id) values ('c3', 'w', 'Dup', 'ar-c1')`),
      ).rejects.toThrow();
      await db.execute(sql`insert into companies (id, name, books_start_date) values ('o', 'Other', '2025-01-01')`);
      await db.execute(sql`insert into invoices (id, company_id, ext_ar_id) values ('i3', 'o', 'ar-1')`);
      await db.execute(
        sql`insert into customers (id, company_id, name, ext_ar_id) values ('c4', 'o', 'Same', 'ar-c1')`,
      );
    } finally {
      await close();
    }
  });

  it("payees: empty tables on books at 0025; one alias per key, same-company payee, a TIN needs its type", async () => {
    const { db, close } = await upgradeFrom(26, async (old) => {
      await seedWithBankFeed(old);
      await old.execute(sql`insert into ledger_tax_lines (company_id, ledger_id, form, tax_year, line_key)
        values ('w', 'l-cash', 'schedule_c', null, 'balanceSheet')`);
    });
    try {
      expect((await db.execute(sql`select count(*)::int as n from payees`)).rows).toEqual([{ n: 0 }]);
      expect((await db.execute(sql`select count(*)::int as n from payee_aliases`)).rows).toEqual([{ n: 0 }]);
      expect((await db.execute(sql`select count(*)::int as n from ledger_tax_lines`)).rows).toEqual([{ n: 1 }]);
      await db.execute(sql`insert into payees (id, company_id, name) values ('p1', 'w', 'Ada')`);
      await db.execute(
        sql`insert into payee_aliases (company_id, payee_id, alias_key) values ('w', 'p1', 'ADA CONTRACTING')`,
      );
      // One payee per key in a company.
      await db.execute(sql`insert into payees (id, company_id, name) values ('p2', 'w', 'Other')`);
      await expect(
        db.execute(
          sql`insert into payee_aliases (company_id, payee_id, alias_key) values ('w', 'p2', 'ADA CONTRACTING')`,
        ),
      ).rejects.toThrow();
      // The payee must belong to the same company.
      await db.execute(sql`insert into companies (id, name, books_start_date) values ('o', 'Other', '2025-01-01')`);
      await expect(
        db.execute(sql`insert into payee_aliases (company_id, payee_id, alias_key) values ('o', 'p1', 'ADA')`),
      ).rejects.toThrow();
      await expect(
        db.execute(sql`insert into payees (id, company_id, name, tin) values ('p3', 'w', 'No type', '000-00-0000')`),
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });

  it("ledger_tax_lines: an empty table on books at 0024; one choice per ledger, form and year (every year = null)", async () => {
    const { db, close } = await upgradeFrom(25, seedWithBankFeed);
    try {
      const n = await db.execute<{ n: number }>(sql`select count(*)::int as n from ledger_tax_lines`);
      expect(n.rows[0]?.n).toBe(0);
      const lines = await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_lines`);
      expect(lines.rows[0]?.n).toBe(2);
      await db.execute(sql`insert into ledger_tax_lines (company_id, ledger_id, form, tax_year, line_key)
        values ('w', 'l-cash', 'schedule_c', null, 'balanceSheet'), ('w', 'l-cash', 'schedule_c', 2026, 'review')`);
      // NULLS NOT DISTINCT: a second every-year row for the same ledger and form is a duplicate.
      await expect(
        db.execute(sql`insert into ledger_tax_lines (company_id, ledger_id, form, tax_year, line_key)
          values ('w', 'l-cash', 'schedule_c', null, 'review')`),
      ).rejects.toThrow();
      // The ledger must belong to the same company.
      await db.execute(sql`insert into companies (id, name, books_start_date) values ('o', 'Other', '2025-01-01')`);
      await expect(
        db.execute(sql`insert into ledger_tax_lines (company_id, ledger_id, form, tax_year, line_key)
          values ('o', 'l-cash', 'schedule_c', 2025, 'review')`),
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });

  it("import_batches_acknowledge: existing batches have nothing to acknowledge", async () => {
    const { db, close } = await upgradeFrom(21, async (old) => {
      await seedWithBankFeed(old);
      await old.execute(sql`insert into import_batches (id, company_id, source_account_id, statement_kind, format, extractor, warnings)
        values ('b1', 'w', 'sa-1', 'bank', 'csv', 'csv', '["Line 3 skipped: no date"]')`);
    });
    try {
      const rows = await db.execute(sql`select id, warnings, must_acknowledge, acknowledged_at from import_batches`);
      expect(rows.rows).toEqual([
        { id: "b1", warnings: ["Line 3 skipped: no date"], must_acknowledge: null, acknowledged_at: null },
      ]);
    } finally {
      await close();
    }
  });

  it("import_profiles: an empty table; staged batches and their mappings are untouched", async () => {
    const { db, close } = await upgradeFrom(20, async (old) => {
      await seedWithBankFeed(old);
      await old.execute(sql`insert into import_batches (id, company_id, source_account_id, statement_kind, format, extractor, csv_mapping, parse_reason)
        values ('b1', 'w', 'sa-1', 'bank', 'csv', 'csv', '{"preview":{"headers":["Date"],"sampleRows":[]}}', 'needsMapping')`);
    });
    try {
      expect((await db.execute(sql`select count(*)::int as n from import_profiles`)).rows).toEqual([{ n: 0 }]);
      const batches = await db.execute(sql`select id, parse_reason, profile_id, csv_mapping from import_batches`);
      expect(batches.rows).toEqual([
        {
          id: "b1",
          parse_reason: "needsMapping",
          profile_id: null,
          csv_mapping: { preview: { headers: ["Date"], sampleRows: [] } },
        },
      ]);
      await db.execute(sql`insert into import_profiles (id, company_id, source_account_id, header_signature, mapping)
        values ('p1', 'w', 'sa-1', 'sig', '{}')`);
      const [profile] = (
        await db.execute(sql`select last_used_at, created_at is not null as created from import_profiles`)
      ).rows;
      expect(profile).toEqual({ last_used_at: null, created: true });
    } finally {
      await close();
    }
  });

  it("import_rows_dismissed: rows dismissed before the column existed are backfilled; others are not", async () => {
    const { db, close } = await upgradeFrom(14, async (old) => {
      await seedWithBankFeed(old);
      await old.execute(sql`insert into import_batches (id, company_id, source_account_id, statement_kind, format, extractor)
        values ('b1', 'w', 'sa-1', 'bank', 'csv', 'csv')`);
      await old.execute(sql`insert into import_rows (id, batch_id, company_id, idx, date, description, amount_cents, status, decision, posted_entry_id)
        values ('r1', 'b1', 'w', 0, '2025-06-01', 'Card payment', -5000, 'held', 'skip', null),
               ('r2', 'b1', 'w', 1, '2025-06-02', 'Rent', -9000, 'held', 'skip', 'e1'),
               ('r3', 'b1', 'w', 2, '2025-06-03', 'Fee', -100, 'held', null, null),
               ('r4', 'b1', 'w', 3, '2026-02-03', 'Sale', 4500, 'new', 'post', null)`);
    });
    try {
      // Before 0014, a held row decided skip with no correction could only mean "dismissed".
      const rows = await db.execute(sql`select id, dismissed from import_rows order by id`);
      expect(rows.rows).toEqual([
        { id: "r1", dismissed: true },
        { id: "r2", dismissed: false },
        { id: "r3", dismissed: false },
        { id: "r4", dismissed: false },
      ]);
    } finally {
      await close();
    }
  });

  it("rules: an empty table; the books, batches and matches are untouched", async () => {
    const { db, close } = await upgradeFrom(13, seedWithBankFeed);
    try {
      const n = await db.execute<{ n: number }>(sql`select count(*)::int as n from rules`);
      expect(n.rows[0]?.n).toBe(0);
      const lines = await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_lines`);
      expect(lines.rows[0]?.n).toBe(2);
      const closed = await db.execute<{ close_date: string }>(sql`select close_date from companies where id = 'w'`);
      expect(closed.rows[0]?.close_date).toBe("2025-12-31");
    } finally {
      await close();
    }
  });

  it("transfer_matches: an empty table on books that already have bank transactions and batches", async () => {
    const { db, close } = await upgradeFrom(12, async (old) => {
      await seedWithBankFeed(old);
      await old.execute(sql`insert into import_batches (id, company_id, source_account_id, statement_kind, format, extractor, status)
        values ('b1', 'w', 'sa-1', 'bank', 'csv', 'csv', 'posted')`);
    });
    try {
      const n = await db.execute<{ n: number }>(sql`select count(*)::int as n from transfer_matches`);
      expect(n.rows[0]?.n).toBe(0);
      const batches = await db.execute(sql`select id, status from import_batches`);
      expect(batches.rows).toEqual([{ id: "b1", status: "posted" }]);
      const bts = await db.execute<{ n: number }>(sql`select count(*)::int as n from bank_transactions`);
      expect(bts.rows[0]?.n).toBe(1);
    } finally {
      await close();
    }
  });

  it("import_batches: existing bank transactions and entries keep their data, with no batch or fingerprint", async () => {
    const { db, close } = await upgradeFrom(11, seedWithBankFeed);
    try {
      const bts = await db.execute(
        sql`select id, ext_bank_id, amount_cents::text as cents, import_batch_id, fingerprint, fingerprint_occurrence from bank_transactions`,
      );
      expect(bts.rows).toEqual([
        {
          id: "bt-1",
          ext_bank_id: "mercury-ext-1",
          cents: "-5000",
          import_batch_id: null,
          fingerprint: null,
          fingerprint_occurrence: null,
        },
      ]);
      const entries = await db.execute(sql`select id, entry_date::text as d, import_batch_id from journal_entries`);
      expect(entries.rows).toEqual([{ id: "e1", d: "2025-06-01", import_batch_id: null }]);
      for (const table of ["files", "import_batches", "import_rows"]) {
        const n = await db.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)}`);
        expect(n.rows[0]?.n).toBe(0);
      }
      const lines = await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_lines`);
      expect(lines.rows[0]?.n).toBe(2);
    } finally {
      await close();
    }
  });

  it("company_onboarding_tax_category: defaults, Mercury roles by name, data untouched", async () => {
    const { db, close } = await upgradeFrom(9, seedPlan2Books);
    try {
      const rows = await db.execute<{
        id: string;
        is_demo: boolean;
        onboarded_at: unknown;
        mercury_role: string | null;
      }>(sql`select id, is_demo, onboarded_at, mercury_role from companies order by id`);
      expect(rows.rows).toEqual([
        { id: "m", is_demo: false, onboarded_at: expect.anything(), mercury_role: "mirror" },
        { id: "o", is_demo: false, onboarded_at: expect.anything(), mercury_role: null },
        { id: "w", is_demo: false, onboarded_at: expect.anything(), mercury_role: "working" },
      ]);
      const ledgerRows = await db.execute<{ tax_category: string | null }>(sql`select tax_category from ledgers`);
      expect(ledgerRows.rows.every((r) => r.tax_category === null)).toBe(true);
      const lines = await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_lines`);
      expect(lines.rows[0]?.n).toBe(2);
      const closed = await db.execute<{ close_date: string }>(sql`select close_date from companies where id = 'w'`);
      expect(closed.rows[0]?.close_date).toBe("2025-12-31");
    } finally {
      await close();
    }
  });

  it("source_account_kind: existing source accounts keep their data, with no kind and not archived", async () => {
    const { db, close } = await upgradeFrom(10, seedPlan2Books);
    try {
      const rows = await db.execute(
        sql`select id, name, ledger_id, origin, kind, institution, last4, archived from source_accounts`,
      );
      expect(rows.rows).toEqual([
        {
          id: "sa-1",
          name: "Mercury Checking",
          ledger_id: "l-cash",
          origin: "mercury",
          kind: null,
          institution: null,
          last4: null,
          archived: false,
        },
      ]);
    } finally {
      await close();
    }
  });
});
