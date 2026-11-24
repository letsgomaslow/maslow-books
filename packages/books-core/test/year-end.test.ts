import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { ledgers } from "../src/db/schema.ts";
import {
  type BusinessProfileInput,
  createCompany,
  createSourceAccount,
  postEntry,
  savePayee,
  setCloseDate,
  setReviewStatus,
  updateBusinessProfile,
  type YearEndChecklist,
  type YearEndItem,
  yearEndChecklist,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

let db: BooksDb;
let companyId: string;
let byCode: Map<string, string>;
let checking: { id: string; ledgerId: string };

function ledger(code: string): string {
  const id = byCode.get(code);
  if (!id) throw new Error(`No ledger ${code}`);
  return id;
}

/** A posted, unreviewed bank-feed entry: `cents` negative is money out of checking, to `code`. */
async function bank(date: string, text: string, cents: bigint, code: string): Promise<string> {
  const btId = crypto.randomUUID();
  await db.execute(sql`insert into bank_transactions (id, company_id, source_account_id, amount_cents, description)
    values (${btId}, ${companyId}, ${checking.id}, ${cents}, ${text})`);
  const { id } = await postEntry(
    db,
    companyId,
    {
      date,
      description: text,
      creationSource: "transaction",
      lines: [
        { ledgerId: checking.ledgerId, amountCents: cents, bankTransactionId: btId },
        { ledgerId: ledger(code), amountCents: -cents },
      ],
    },
    "test",
  );
  return id;
}

/** A manual entry (no bank line, so nothing to review). */
async function post(date: string, debit: string, credit: string, cents: bigint): Promise<void> {
  await postEntry(
    db,
    companyId,
    {
      date,
      description: `${debit} from ${credit}`,
      creationSource: "manual",
      lines: [
        { ledgerId: ledger(debit), amountCents: cents },
        { ledgerId: ledger(credit), amountCents: -cents },
      ],
    },
    "test",
  );
}

const COMPLETE: BusinessProfileInput = {
  legalName: "Acme Studio, Inc.",
  taxClassification: "s_corp_1120s",
  ein: "00-0000123",
  addressStreet: "1 Test Way",
  addressCity: "Sampletown",
  addressState: "OR",
  addressZip: "97000",
};

function item(c: YearEndChecklist, key: YearEndItem["key"]): YearEndItem {
  const found = c.items.find((i) => i.key === key);
  if (!found) throw new Error(`No item ${key}`);
  return found;
}

const check = () => yearEndChecklist(db, companyId, { taxYear: 2026 });

beforeEach(async () => {
  db = await newTestDb();
  ({ id: companyId } = await createCompany(
    db,
    { name: "Acme", booksStartDate: "2025-01-01", chart: "starter" },
    "test",
  ));
  const rows = await db
    .select({ id: ledgers.id, code: ledgers.sortCode })
    .from(ledgers)
    .where(eq(ledgers.companyId, companyId));
  byCode = new Map(rows.map((r) => [r.code, r.id]));
  const a = await createSourceAccount(db, companyId, { name: "Checking", kind: "checking" }, "test");
  if (!a.ledgerId) throw new Error("no ledger");
  checking = { id: a.id, ledgerId: a.ledgerId };
});

afterEach(async () => {
  await closeDatabase(db);
});

describe("year-end checklist", () => {
  it("lists the seven items in order, with labels and app links", async () => {
    const c = await check();
    expect(c.taxYear).toBe(2026);
    expect(c.items.map((i) => [i.key, i.label, i.link])).toEqual([
      ["reviewed", "All transactions reviewed", "/transactions?review=unreviewed&from=2026-01-01&to=2026-12-31"],
      ["uncategorized", "No uncategorized balance", "/transactions?method=uncategorized&from=2026-01-01&to=2026-12-31"],
      ["clearing", "Transfers clear to zero", "/cleanup-tasks"],
      ["contractors", "1099 contractors complete", "/taxes/contractors?year=2026"],
      ["business", "Business details complete", "/settings"],
      ["closed", "Books closed through Dec 31", "/settings"],
      // No tax classification yet: the item fails with the reason and points at Settings (no 409 for the list).
      ["mapped", "Every account with activity has a tax line", "/settings"],
    ]);
    expect(item(c, "mapped")).toMatchObject({ ok: false, count: null });
    expect(item(c, "mapped").detail).toBe("Choose the tax classification in Settings → Business details first");
    expect(c.ready).toBe(false);
  });

  it("unreviewed rows fail item 1 with the count; reviewing them passes it", async () => {
    const a = await bank("2026-03-02", "Northwind Cloud", -12_000n, "54020");
    const b = await bank("2026-12-31", "Sales deposit", 50_000n, "41000");
    await bank("2025-12-31", "Last year", -1_000n, "54020");
    await bank("2027-01-01", "Next year", -1_000n, "54020");
    expect(item(await check(), "reviewed")).toMatchObject({
      ok: false,
      count: 2,
      detail: "2 transactions dated in 2026 still to review",
    });
    await setReviewStatus(db, companyId, [a, b], "reviewed", "test");
    expect(item(await check(), "reviewed")).toMatchObject({
      ok: true,
      count: 0,
      detail: "Every bank transaction dated in 2026 is reviewed",
    });
  });

  it("closing through Dec 31 passes item 6; an earlier close does not", async () => {
    expect(item(await check(), "closed")).toMatchObject({ ok: false, detail: "The books aren't closed yet" });
    await setCloseDate(db, companyId, "2026-06-30", "test");
    expect(item(await check(), "closed")).toMatchObject({ ok: false, detail: "Closed through Jun 30, 2026" });
    await setCloseDate(db, companyId, "2026-12-31", "test");
    expect(item(await check(), "closed")).toMatchObject({ ok: true, detail: "Closed through Dec 31, 2026" });
  });

  it("a schedule_c profile without an EIN passes item 5; an s_corp_1120s one fails it, naming only the field", async () => {
    await updateBusinessProfile(db, companyId, { ...COMPLETE, taxClassification: "schedule_c", ein: null }, "test");
    expect(item(await check(), "business")).toMatchObject({ ok: true });
    await updateBusinessProfile(db, companyId, { taxClassification: "s_corp_1120s" }, "test");
    expect(item(await check(), "business")).toMatchObject({ ok: false, detail: "Missing: EIN" });
    await updateBusinessProfile(db, companyId, { ...COMPLETE, addressZip: null, legalName: null }, "test");
    const business = item(await check(), "business");
    expect(business.detail).toBe("Missing: legal name, address");
    expect(JSON.stringify(business)).not.toContain("0000123");
  });

  it("uncategorized activity fails item 2 and shows as an account with no tax line in item 7", async () => {
    await updateBusinessProfile(db, companyId, COMPLETE, "test");
    await post("2026-06-07", "59900", "10000", 5_000n);
    // A refund back to the same ledger nets: the year's activity is what counts (as in the tax summary).
    await post("2026-07-01", "10000", "59900", 1_000n);
    const c = await check();
    expect(item(c, "uncategorized")).toMatchObject({
      ok: false,
      count: 1,
      amountCents: 4_000n,
      detail: "$40.00 on 1 uncategorized account in 2026",
    });
    expect(item(c, "mapped")).toMatchObject({
      ok: false,
      count: 1,
      detail: "1 account with activity in 2026 has no tax line: 59900 Uncategorized Cash Outflow",
      link: "/taxes/mapping?year=2026",
    });
  });

  it("a transfer clearing balance at Dec 31 fails item 3", async () => {
    await post("2026-04-01", "19000", "10000", 25_000n);
    expect(item(await check(), "clearing")).toMatchObject({
      ok: false,
      count: 1,
      amountCents: 25_000n,
      detail: "$250.00 left in 1 clearing account on Dec 31, 2026",
    });
    await post("2026-04-02", "10000", "19000", 25_000n);
    expect(item(await check(), "clearing")).toMatchObject({ ok: true, count: 0, amountCents: 0n });
  });

  it("a contractor who needs a 1099 but misses details blocks item 4; an unchecked payee is named but never blocks", async () => {
    await bank("2026-02-09", "Ada Contracting ACH", -300_000n, "53180");
    await bank("2026-03-09", "Bob Builder ACH", -250_000n, "53180");
    let contractors = item(await check(), "contractors");
    expect(contractors).toMatchObject({ ok: true, count: 0 });
    expect(contractors.detail).toBe(
      "Every contractor who needs a 1099 has its details. 2 payees paid $2,000.00 or more not checked yet",
    );
    await savePayee(db, companyId, { name: "Ada Contracting", is1099: true, aliasKeys: ["ADA CONTRACTING"] }, "test");
    contractors = item(await check(), "contractors");
    expect(contractors).toMatchObject({ ok: false, count: 1 });
    expect(contractors.detail).toBe(
      "1 contractor who needs a 1099 is missing details: Ada Contracting. 1 payee paid $2,000.00 or more not checked yet",
    );
  });

  it("is ready when every item passes", async () => {
    await updateBusinessProfile(db, companyId, COMPLETE, "test");
    const id = await bank("2026-02-03", "Sales deposit", 1_000_000n, "41000");
    await post("2026-03-04", "54020", "10000", 30_000n);
    await setReviewStatus(db, companyId, [id], "reviewed", "test");
    await setCloseDate(db, companyId, "2026-12-31", "test");
    const c = await check();
    expect(c.items.filter((i) => !i.ok).map((i) => i.key)).toEqual([]);
    expect(c.ready).toBe(true);
  });

  it("reads only: works on the mirror and writes nothing", async () => {
    const { id: mirror } = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    const before = await db.execute<{ n: string }>(sql`select count(*) as n from audit_log`);
    const c = await yearEndChecklist(db, mirror, { taxYear: 2026 });
    expect(c.items).toHaveLength(7);
    const after = await db.execute<{ n: string }>(sql`select count(*) as n from audit_log`);
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
  });
});
