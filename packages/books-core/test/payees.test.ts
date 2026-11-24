import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, companies, ledgers } from "../src/db/schema.ts";
import {
  createCompany,
  createSourceAccount,
  listPayeeCandidates,
  listPayees,
  maskTin,
  PayeeFieldError,
  postEntry,
  revealTin,
  savePayee,
} from "../src/index.ts";
import { rethrowWithoutParams } from "../src/ledger/scrub.ts";
import { newTestDb } from "./helpers.ts";

const SSN = "000-00-1234";
const EIN = "00-0001234";

let db: BooksDb;
let companyId: string;
let byCode: Map<string, string>;
let checking: { id: string; ledgerId: string };

function ledger(code: string): string {
  const id = byCode.get(code);
  if (!id) throw new Error(`No ledger ${code}`);
  return id;
}

/** A posted bank-feed entry: money out of checking (negative `cents`) or in, categorized to `code`. */
async function bankEntry(date: string, text: string, cents: bigint, code: string): Promise<void> {
  const btId = crypto.randomUUID();
  await db.execute(sql`insert into bank_transactions (id, company_id, source_account_id, amount_cents, description)
    values (${btId}, ${companyId}, ${checking.id}, ${cents}, ${text})`);
  await postEntry(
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
}

async function auditDump(): Promise<string> {
  const rows = await db.select().from(auditLog).where(eq(auditLog.companyId, companyId));
  return JSON.stringify(rows, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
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
  const account = await createSourceAccount(db, companyId, { name: "Checking", kind: "checking" }, "test");
  if (!account.ledgerId) throw new Error("no ledger");
  checking = { id: account.id, ledgerId: account.ledgerId };
});

afterEach(async () => {
  await closeDatabase(db);
});

describe("maskTin", () => {
  it("masks like the EIN: SSN •••-••-1234, EIN ••-•••1234", () => {
    expect(maskTin(SSN, "ssn")).toBe("•••-••-1234");
    expect(maskTin(EIN, "ein")).toBe("••-•••1234");
    expect(maskTin(null, null)).toBeNull();
  });
});

describe("savePayee", () => {
  it("creates with defaults (ruling F16): entity type and TIN type null, legal services false", async () => {
    const p = await savePayee(
      db,
      companyId,
      { name: "Ada Contracting", is1099: true, aliasKeys: ["ada contracting"] },
      "u",
    );
    expect(p).toMatchObject({
      name: "Ada Contracting",
      is1099: true,
      entityType: null,
      legalServices: false,
      tinType: null,
      tinMasked: null,
      w9ReceivedOn: null,
      archived: false,
      aliasKeys: ["ADA CONTRACTING"],
    });
    expect(await listPayees(db, companyId)).toEqual([p]);
  });

  it("tins never leak: masked in the view, the audit row and a dump of audit_log; revealed only on request", async () => {
    const p = await savePayee(
      db,
      companyId,
      { name: "Ada", is1099: true, tinType: "ssn", tin: "000001234", aliasKeys: [] },
      "u",
    );
    expect(p.tinMasked).toBe("•••-••-1234");
    expect(Object.keys(p)).not.toContain("tin");
    expect(JSON.stringify(await listPayees(db, companyId))).not.toContain("0000");
    const [save] = await db.select().from(auditLog).where(eq(auditLog.action, "payee.save"));
    expect(save?.after).toMatchObject({ tinMasked: "•••-••-1234" });
    expect(await revealTin(db, companyId, p.id, "u")).toEqual({ tin: SSN });
    const [reveal] = await db.select().from(auditLog).where(eq(auditLog.action, "payee.reveal_tin"));
    expect(reveal).toMatchObject({ actor: "u", entityType: "payee", entityId: p.id });
    const dump = await auditDump();
    expect(dump).not.toContain(SSN);
    expect(dump).not.toContain("000001234");
    expect(dump).not.toContain("00-00-1234");
  });

  it("INVALID_TIN names the format and never echoes the input", async () => {
    const bad = "000-00-12345";
    const err = await savePayee(
      db,
      companyId,
      { name: "Ada", is1099: true, tinType: "ssn", tin: bad, aliasKeys: [] },
      "u",
    )
      .then(() => null)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PayeeFieldError);
    expect(err).toMatchObject({ code: "INVALID_TIN", field: "tin" });
    expect((err as Error).message).toContain("NNN-NN-NNNN");
    expect((err as Error).message).not.toContain("12345");
    // An EIN shape for an SSN type, and a TIN with no type, are refused too.
    await expect(
      savePayee(db, companyId, { name: "Ada", is1099: true, tinType: "ssn", tin: EIN, aliasKeys: [] }, "u"),
    ).rejects.toMatchObject({ code: "INVALID_TIN" });
    await expect(
      savePayee(db, companyId, { name: "Ada", is1099: true, tin: SSN, aliasKeys: [] }, "u"),
    ).rejects.toMatchObject({
      code: "INVALID_TIN",
    });
    expect(await listPayees(db, companyId)).toEqual([]);
  });

  it("tin undefined keeps it, null clears it; a new TIN type must fit the stored TIN", async () => {
    const p = await savePayee(
      db,
      companyId,
      { name: "Ada", is1099: true, tinType: "ein", tin: EIN, aliasKeys: [] },
      "u",
    );
    const kept = await savePayee(db, companyId, { id: p.id, name: "Ada LLC", is1099: true, aliasKeys: [] }, "u");
    expect(kept).toMatchObject({ name: "Ada LLC", tinType: "ein", tinMasked: "••-•••1234" });
    await expect(
      savePayee(db, companyId, { id: p.id, name: "Ada LLC", is1099: true, tinType: "ssn", aliasKeys: [] }, "u"),
    ).rejects.toMatchObject({ code: "INVALID_TIN" });
    const cleared = await savePayee(
      db,
      companyId,
      { id: p.id, name: "Ada LLC", is1099: true, tin: null, tinType: null, aliasKeys: [] },
      "u",
    );
    expect(cleared).toMatchObject({ tinType: null, tinMasked: null });
    await expect(revealTin(db, companyId, p.id, "u")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("validates the other fields by name", async () => {
    const base = { name: "Ada", is1099: true, aliasKeys: [] };
    await expect(savePayee(db, companyId, { ...base, name: "  " }, "u")).rejects.toMatchObject({ field: "name" });
    await expect(savePayee(db, companyId, { ...base, w9ReceivedOn: "2026-02-30" }, "u")).rejects.toMatchObject({
      field: "w9ReceivedOn",
    });
    await expect(savePayee(db, companyId, { ...base, addressState: "ZZ" }, "u")).rejects.toMatchObject({
      field: "addressState",
    });
    await expect(savePayee(db, companyId, { ...base, addressZip: "9700" }, "u")).rejects.toMatchObject({
      field: "addressZip",
    });
  });

  it("an alias belongs to one payee; saving replaces the payee's aliases", async () => {
    const ada = await savePayee(db, companyId, { name: "Ada", is1099: true, aliasKeys: ["ADA CONTRACTING"] }, "u");
    await expect(
      savePayee(db, companyId, { name: "Other", is1099: true, aliasKeys: ["Ada Contracting Inc"] }, "u"),
    ).rejects.toMatchObject({ code: "ALIAS_TAKEN", field: "aliasKeys" });
    const moved = await savePayee(
      db,
      companyId,
      { id: ada.id, name: "Ada", is1099: true, aliasKeys: ["PAYPAL ADA", "paypal *ada"] },
      "u",
    );
    expect(moved.aliasKeys).toEqual(["PAYPAL ADA"]);
  });

  it("the mirror is read-only; payee settings stay editable in a closed year, audited", async () => {
    await db.update(companies).set({ closeDate: "2026-12-31" }).where(eq(companies.id, companyId));
    const p = await savePayee(db, companyId, { name: "Ada", is1099: true, aliasKeys: [] }, "u");
    await savePayee(
      db,
      companyId,
      { id: p.id, name: "Ada", is1099: true, w9ReceivedOn: "2026-03-01", aliasKeys: [] },
      "u",
    );
    expect(await db.$count(auditLog, eq(auditLog.action, "payee.save"))).toBe(2);
    await db.update(companies).set({ kind: "mirror" }).where(eq(companies.id, companyId));
    await expect(savePayee(db, companyId, { name: "B", is1099: true, aliasKeys: [] }, "u")).rejects.toMatchObject({
      code: "READ_ONLY_COMPANY",
    });
  });

  it("a failed write is rethrown without its parameters (no full TIN in the error)", async () => {
    await db.execute(sql`alter table payees add constraint test_refuse check (name <> 'Refused')`);
    const err = await savePayee(
      db,
      companyId,
      { name: "Refused", is1099: true, tinType: "ssn", tin: SSN, aliasKeys: [] },
      "u",
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const text = `${(err as Error).message} ${String((err as Error).cause ?? "")} ${(err as Error).stack ?? ""}`;
    expect(text).toContain("Could not save the payee");
    expect(text).not.toContain("1234");
  });
});

describe("rethrowWithoutParams", () => {
  it("keeps only Postgres's error code", () => {
    const e = new Error("Failed query: insert … params: 000-00-1234", { cause: { code: "23514" } });
    expect(() => rethrowWithoutParams(e, "the payee")).toThrow(/^Could not save the payee \(database error 23514\)$/);
  });
});

describe("listPayeeCandidates", () => {
  it("candidates group by payee key and drop aliased ones", async () => {
    await bankEntry("2026-02-01", "Ada Contracting Invoice 17", -150_000n, "53180");
    await bankEntry("2026-03-01", "ACH Ada Contracting Invoice 18", -90_000n, "53180");
    await bankEntry("2026-03-02", "Corner Bistro", -4_000n, "55500");
    await bankEntry("2026-03-03", "Northwind Cloud", -900_000n, "41000"); // money out to income: not an expense line
    await bankEntry("2026-04-01", "Client Payment", 500_000n, "41000"); // money in
    await bankEntry("2025-12-31", "Corner Bistro", -1_000n, "55500"); // another year
    const all = await listPayeeCandidates(db, companyId, { taxYear: 2026 });
    expect(all).toEqual([
      {
        aliasKey: "ADA CONTRACTING",
        sampleDescription: "Ada Contracting Invoice 17",
        payments: 2,
        totalCents: 240_000n,
      },
      { aliasKey: "CORNER BISTRO", sampleDescription: "Corner Bistro", payments: 1, totalCents: 4_000n },
    ]);
    await savePayee(db, companyId, { name: "Ada", is1099: true, aliasKeys: ["ADA CONTRACTING"] }, "u");
    expect((await listPayeeCandidates(db, companyId, { taxYear: 2026 })).map((c) => c.aliasKey)).toEqual([
      "CORNER BISTRO",
    ]);
  });
});
