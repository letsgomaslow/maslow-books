import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { ledgers, payeeAliases, payees } from "../src/db/schema.ts";
import {
  type ContractorRow,
  contractorSummary,
  createCompany,
  createDemoBusiness,
  createFileStore,
  createSourceAccount,
  listPayeeCandidates,
  listPayees,
  necDueDate,
  necThresholdCents,
  type PayeeInput,
  postEntry,
  resetDemo,
  savePayee,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

let db: BooksDb;
let companyId: string;
let byCode: Map<string, string>;
let checking: { id: string; ledgerId: string };
let card: { id: string; ledgerId: string };

function ledger(code: string): string {
  const id = byCode.get(code);
  if (!id) throw new Error(`No ledger ${code}`);
  return id;
}

interface PayOptions {
  account?: { id: string; ledgerId: string };
  code?: string;
  methodKind?: string;
  mercuryKind?: string;
}

/** A posted bank-feed entry for `text`: `cents` negative is money out of the account, positive is money in. */
async function bank(
  date: string,
  text: string,
  cents: bigint,
  opts: PayOptions = {},
): Promise<{ btId: string; entryId: string }> {
  const account = opts.account ?? checking;
  const btId = crypto.randomUUID();
  await db.execute(sql`insert into bank_transactions (id, company_id, source_account_id, amount_cents, description, method_kind)
    values (${btId}, ${companyId}, ${account.id}, ${cents}, ${text}, ${opts.methodKind ?? null})`);
  if (opts.mercuryKind) {
    await db.execute(sql`insert into mercury_transactions (company_id, mercury_id, mercury_account_id, kind, amount_cents, content_hash, state, bank_transaction_id)
      values (${companyId}, ${btId}, 'acct', ${opts.mercuryKind}, ${cents}, 'h', 'posted', ${btId})`);
  }
  const { id: entryId } = await postEntry(
    db,
    companyId,
    {
      date,
      description: text,
      creationSource: "transaction",
      lines: [
        { ledgerId: account.ledgerId, amountCents: cents, bankTransactionId: btId },
        { ledgerId: ledger(opts.code ?? "53180"), amountCents: -cents },
      ],
    },
    "test",
  );
  return { btId, entryId };
}

/**
 * A reversing entry of a checking payment to 53180 (every line negated), correcting `entryId`: with `btId` its bank
 * line links the same bank transaction (as a Mercury export may), without it there is no bank link (as
 * `applyMercuryChange` posts one).
 */
async function reversal(date: string, cents: bigint, entryId: string, btId?: string): Promise<void> {
  await postEntry(
    db,
    companyId,
    {
      date,
      description: "Reversal: Ada Contracting",
      creationSource: "correction",
      correctsEntryId: entryId,
      lines: [
        { ledgerId: checking.ledgerId, amountCents: -cents, ...(btId ? { bankTransactionId: btId } : {}) },
        { ledgerId: ledger("53180"), amountCents: cents },
      ],
    },
    "test",
  );
}

const ADA: PayeeInput = { name: "Ada Contracting", is1099: true, aliasKeys: ["ADA CONTRACTING", "PAYPAL ADA"] };

async function rowFor(year: number, name = "Ada Contracting"): Promise<ContractorRow> {
  const row = (await contractorSummary(db, companyId, { taxYear: year })).rows.find((r) => r.name === name);
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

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
  const add = async (name: string, kind: "checking" | "creditCard") => {
    const a = await createSourceAccount(db, companyId, { name, kind }, "test");
    if (!a.ledgerId) throw new Error("no ledger");
    return { id: a.id, ledgerId: a.ledgerId };
  };
  checking = await add("Checking", "checking");
  card = await add("Card", "creditCard");
});

afterEach(async () => {
  await closeDatabase(db);
});

describe("thresholds and due dates", () => {
  it("$600 through 2025, $2,000 for 2026, $2,000 with an inflation note from 2027; each with its source", () => {
    expect(necThresholdCents(2025)).toMatchObject({ cents: 60_000n, note: null });
    expect(necThresholdCents(2019).cents).toBe(60_000n);
    expect(necThresholdCents(2026)).toMatchObject({ cents: 200_000n, note: null });
    expect(necThresholdCents(2027)).toMatchObject({
      cents: 200_000n,
      note: "May be adjusted for inflation from 2027; check the IRS instructions for 2027",
    });
    for (const y of [2025, 2026, 2027]) expect(necThresholdCents(y).source).toMatch(/^https:\/\/www\.irs\.gov\//);
  });

  it("file and furnish by Jan 31 of the next year; a weekend moves it to the next business day", () => {
    expect(necDueDate(2026)).toMatchObject({ date: "2027-01-31" });
    expect(necDueDate(2026).note).toBe(
      "Jan 31, 2027 is a Sunday: the IRS accepts it on the next business day, Feb 1, 2027.",
    );
    expect(necDueDate(2027)).toMatchObject({ date: "2028-01-31", note: null });
    expect(necDueDate(2026).source).toMatch(/^https:\/\/www\.irs\.gov\//);
  });
});

describe("contractorSummary", () => {
  it("threshold follows the payment year", async () => {
    await savePayee(db, companyId, ADA, "u");
    await bank("2025-06-01", "Ada Contracting", -150_000n);
    await bank("2026-06-01", "Ada Contracting", -150_000n);
    const y2025 = await contractorSummary(db, companyId, { taxYear: 2025 });
    expect(y2025).toMatchObject({ taxYear: 2025, thresholdCents: 60_000n, dueDate: "2026-01-31" });
    expect(await rowFor(2025)).toMatchObject({ reportableCents: 150_000n, needs1099: true });
    expect(await rowFor(2026)).toMatchObject({ reportableCents: 150_000n, needs1099: false });
    await bank("2026-07-01", "Ada Contracting", -50_000n);
    expect(await rowFor(2026)).toMatchObject({ reportableCents: 200_000n, needs1099: true });
  });

  it("card payments are excluded with a reason", async () => {
    await savePayee(db, companyId, ADA, "u");
    await bank("2026-03-01", "Ada Contracting", -250_000n);
    await bank("2026-03-02", "Ada Contracting", -80_000n, { account: card });
    expect(await rowFor(2026)).toMatchObject({
      reportableCents: 250_000n,
      excludedCents: 80_000n,
      exclusions: [{ reason: "cardPayment", amountCents: 80_000n }],
      needs1099: true,
    });
    await bank("2026-04-01", "PAYPAL *ADA CONTRACTING", -30_000n);
    expect((await rowFor(2026)).exclusions).toEqual([
      { reason: "cardPayment", amountCents: 80_000n },
      { reason: "paymentApp", amountCents: 30_000n },
    ]);
  });

  it("a debit card on checking (export method or Mercury's kind) is a card payment; transfers and refunds are named", async () => {
    await savePayee(db, companyId, { ...ADA, aliasKeys: ["ADA CONTRACTING", "SUMMIT REWARDS"] }, "u");
    await bank("2026-03-01", "Ada Contracting", -300_000n);
    await bank("2026-03-02", "Ada Contracting", -10_000n, { methodKind: "debitCardTransaction" });
    await bank("2026-03-03", "Ada Contracting", -20_000n, { mercuryKind: "creditCardTransaction" });
    // A payment to the card is a transfer, whatever it is categorized to (rulings F11).
    await bank("2026-03-04", "Summit Rewards payment", -40_000n, { code: "19300" });
    await bank("2026-03-05", "Ada Contracting", -5_000n, { methodKind: "creditCardPayment" });
    // Money back from the payee nets against the reportable total.
    await bank("2026-03-06", "Ada Contracting refund", 25_000n);
    expect(await rowFor(2026)).toMatchObject({
      reportableCents: 275_000n,
      exclusions: [
        { reason: "cardPayment", amountCents: 30_000n },
        { reason: "transfer", amountCents: 45_000n },
        { reason: "refund", amountCents: 25_000n },
      ],
      excludedCents: 100_000n,
    });
  });

  it("a card row a Mercury export stored charge-positive counts by its ledger line (Task 7b)", async () => {
    /** What the export stores for a card row: Mercury Books' amount, the opposite sign of its card line. */
    const exported = async (row: { btId: string }) =>
      db.execute(sql`update bank_transactions set amount_cents = -amount_cents where id = ${row.btId}`);
    await exported(await bank("2026-03-02", "Ada Contracting", -80_000n, { account: card }));
    expect(await listPayeeCandidates(db, companyId, { taxYear: 2026 })).toMatchObject([
      { aliasKey: "ADA CONTRACTING", payments: 1, totalCents: 80_000n },
    ]);
    await savePayee(db, companyId, { ...ADA, aliasKeys: ["ADA CONTRACTING", "SUMMIT REWARDS"] }, "u");
    await bank("2026-03-01", "Ada Contracting", -300_000n);
    await bank("2026-03-04", "Summit Rewards payment", -40_000n, { code: "19300" });
    // The card's own "payment received" row: money into the card, never a second transfer out.
    await exported(await bank("2026-03-05", "Summit Rewards payment", 40_000n, { account: card, code: "19300" }));
    expect(await rowFor(2026)).toMatchObject({
      reportableCents: 300_000n,
      exclusions: [
        { reason: "cardPayment", amountCents: 80_000n },
        { reason: "transfer", amountCents: 40_000n },
      ],
    });
  });

  it("a payment Mercury cancelled counts nowhere, even when its reversal lands in the next year", async () => {
    await savePayee(db, companyId, ADA, "u");
    await bank("2026-03-01", "Ada Contracting", -250_000n, { mercuryKind: "externalTransfer" });
    const cancelled = await bank("2026-12-30", "Ada Contracting", -240_000n, { mercuryKind: "externalTransfer" });
    // What applyMercuryChange does for "failed" / "cancelled": the row is marked cancelled, and an unlinked reversal
    // is posted, here on the first open day of 2027 (2026 closed).
    await db.execute(
      sql`update mercury_transactions set state = 'cancelled' where bank_transaction_id = ${cancelled.btId}`,
    );
    await reversal("2027-01-01", -240_000n, cancelled.entryId);
    expect(await rowFor(2026)).toMatchObject({ reportableCents: 250_000n, exclusions: [], excludedCents: 0n });
    expect(await rowFor(2027)).toMatchObject({ reportableCents: 0n, exclusions: [] });
    await db.execute(sql`delete from payee_aliases where company_id = ${companyId}`);
    const candidate = (await listPayeeCandidates(db, companyId, { taxYear: 2026 }))[0];
    expect(candidate).toMatchObject({ aliasKey: "ADA CONTRACTING", payments: 1, totalCents: 250_000n });
  });

  it("a bank row linked by its payment and by a reversal nets to nothing, shown as Reversed, not a refund", async () => {
    await savePayee(db, companyId, ADA, "u");
    await bank("2026-03-01", "Ada Contracting", -250_000n);
    const undone = await bank("2026-04-01", "Ada Contracting", -240_000n);
    await reversal("2026-04-03", -240_000n, undone.entryId, undone.btId);
    expect(await rowFor(2026)).toMatchObject({
      reportableCents: 250_000n,
      exclusions: [{ reason: "reversed", amountCents: 240_000n }],
      excludedCents: 240_000n,
      needs1099: true,
    });
    await db.execute(sql`delete from payee_aliases where company_id = ${companyId}`);
    expect((await listPayeeCandidates(db, companyId, { taxYear: 2026 }))[0]).toMatchObject({
      aliasKey: "ADA CONTRACTING",
      payments: 1,
      totalCents: 250_000n,
    });
  });

  it("a payee unchecked as a contractor leaves the list, keeps its keys, and comes back with its totals", async () => {
    const p = await savePayee(db, companyId, ADA, "u");
    await bank("2026-03-01", "Ada Contracting", -250_000n);
    await savePayee(db, companyId, { ...ADA, id: p.id, is1099: false }, "u");
    expect((await contractorSummary(db, companyId, { taxYear: 2026 })).rows).toEqual([]);
    expect(await listPayees(db, companyId)).toMatchObject([{ id: p.id, is1099: false, aliasKeys: ADA.aliasKeys }]);
    // Its keys stay claimed: a payee marked "not a contractor" doesn't come back as a candidate.
    expect(await listPayeeCandidates(db, companyId, { taxYear: 2026 })).toEqual([]);
    await savePayee(db, companyId, { ...ADA, id: p.id, is1099: true }, "u");
    expect(await rowFor(2026)).toMatchObject({ payeeId: p.id, reportableCents: 250_000n, needs1099: true });
  });

  it("corporations are exempt unless legal services", async () => {
    const p = await savePayee(db, companyId, { ...ADA, entityType: "corporation" }, "u");
    await bank("2026-03-01", "Ada Contracting", -500_000n);
    expect(await rowFor(2026)).toMatchObject({
      exemptReason: "corporation",
      needs1099: false,
      reportableCents: 500_000n,
    });
    await savePayee(db, companyId, { ...ADA, id: p.id, entityType: "sCorporation" }, "u");
    expect(await rowFor(2026)).toMatchObject({ exemptReason: "corporation", needs1099: false });
    await savePayee(db, companyId, { ...ADA, id: p.id, legalServices: true }, "u");
    expect(await rowFor(2026)).toMatchObject({ exemptReason: null, needs1099: true });
  });

  it("missing items are listed", async () => {
    const p = await savePayee(db, companyId, { ...ADA, entityType: "individual" }, "u");
    await savePayee(
      db,
      companyId,
      {
        ...ADA,
        id: p.id,
        addressStreet: "1 Test Way",
        addressCity: "Sampletown",
        addressState: "OR",
        addressZip: "97000",
      },
      "u",
    );
    expect(await rowFor(2026)).toMatchObject({ missing: ["tin", "w9"], tinMasked: null, w9ReceivedOn: null });
    await savePayee(
      db,
      companyId,
      { ...ADA, id: p.id, tinType: "ssn", tin: "000-00-1234", w9ReceivedOn: "2026-02-01" },
      "u",
    );
    expect(await rowFor(2026)).toMatchObject({ missing: [], tinMasked: "•••-••-1234", w9ReceivedOn: "2026-02-01" });
    const bare = await savePayee(db, companyId, { name: "Bare", is1099: true, aliasKeys: [] }, "u");
    expect((await rowFor(2026, bare.name)).missing).toEqual(["tin", "w9", "address", "entityType"]);
  });

  it("lists 1099 payees only, by name, with the year's threshold, due date and sources", async () => {
    await savePayee(db, companyId, { name: "Zed", is1099: true, aliasKeys: [] }, "u");
    await savePayee(db, companyId, { name: "Not a contractor", is1099: false, aliasKeys: [] }, "u");
    await savePayee(db, companyId, { name: "Gone", is1099: true, archived: true, aliasKeys: [] }, "u");
    await savePayee(db, companyId, ADA, "u");
    const s = await contractorSummary(db, companyId, { taxYear: 2026 });
    expect(s.rows.map((r) => r.name)).toEqual(["Ada Contracting", "Zed"]);
    expect(s).toMatchObject({
      taxYear: 2026,
      thresholdCents: 200_000n,
      thresholdNote: null,
      dueDate: "2027-01-31",
    });
    expect(s.thresholdSource).toContain("irs.gov");
    expect(s.dueSource).toContain("irs.gov");
    expect(JSON.stringify(s, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v))).not.toMatch(/"tin":/);
  });
});

describe("the demo's contractor (ruling F12)", () => {
  it("Ada Contracting is a candidate; once marked, each month's ACH is reportable and the card charge is excluded; reset clears payees", async () => {
    const dir = await mkdtemp(join(tmpdir(), "books-contractors-demo-"));
    const demoDb = await newTestDb();
    try {
      const { companyId: demo } = await createDemoBusiness(
        demoDb,
        createFileStore(dir, demoDb),
        { today: "2027-01-15" },
        "demo-test",
      );
      const candidates = await listPayeeCandidates(demoDb, demo, { taxYear: 2026 });
      const ada = candidates.find((c) => c.aliasKey === "ADA CONTRACTING");
      expect(ada).toMatchObject({ payments: 5 });
      await savePayee(demoDb, demo, { name: "Ada Contracting", is1099: true, aliasKeys: ["ADA CONTRACTING"] }, "u");
      const s = await contractorSummary(demoDb, demo, { taxYear: 2026 });
      const row = s.rows[0];
      expect(row?.reportableCents).toBeGreaterThanOrEqual(4n * 200_000n);
      expect(row?.exclusions.map((e) => e.reason)).toEqual(["cardPayment"]);
      expect(row?.needs1099).toBe(true);
      // G-1 / F13: the payee and its alias go with the demo; another business's stay.
      const other = await createCompany(demoDb, { name: "Other", booksStartDate: "2026-01-01" }, "u");
      await savePayee(demoDb, other.id, { name: "Kept", is1099: true, aliasKeys: ["KEPT CO"] }, "u");
      await resetDemo(demoDb, demo);
      expect(await demoDb.$count(payees)).toBe(1);
      expect(await demoDb.$count(payeeAliases)).toBe(1);
      expect(await demoDb.$count(payees, eq(payees.companyId, other.id))).toBe(1);
    } finally {
      await closeDatabase(demoDb);
      await rm(dir, { recursive: true, force: true });
    }
  }, 240_000);
});
