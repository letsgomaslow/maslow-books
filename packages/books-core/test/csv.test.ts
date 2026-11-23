import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, bankTransactions, importBatches } from "../src/db/schema.ts";
import {
  applyMapping,
  type CsvMapping,
  csvExtractor,
  decodeText,
  findHeaderRow,
  findProfile,
  getBatchReview,
  guessMapping,
  hasExplicitSign,
  headerSignature,
  inferDateFormat,
  parseAmount,
  parseCsv,
  parseDateAs,
  parseRecords,
  postBatch,
  saveProfile,
  sniffDelimiter,
  stageStatement,
} from "../src/index.ts";
import { renderCsv } from "../src/synth/csv.ts";
import { CARD_PAYMENT_IN, generateActivity, generateStatement, type SynthStatement } from "../src/synth/ledger.ts";
import { createRng } from "../src/synth/rng.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, starterBooks } from "./import-helpers.ts";

const text = (bytes: Uint8Array) => decodeText(bytes).text;
const records = (bytes: Uint8Array) => {
  const t = text(bytes);
  return parseRecords(t, sniffDelimiter(t));
};
const rowsOf = (s: SynthStatement) => s.rows.map((r) => ({ ...r }));
const truthOf = (rows: readonly { date: string; description: string; amountCents: bigint }[]) =>
  rows.map((r) => ({ date: r.date, description: r.description, amountCents: r.amountCents }));

const ledger = generateActivity({
  seed: 21,
  start: "2026-01-01",
  months: 2,
  accounts: [
    { key: "checking", kind: "checking", openingCents: 2_500_000n },
    { key: "card", kind: "creditCard", openingCents: 64_000n },
  ],
});
const statement = (key: string, n = 0): SynthStatement => {
  const s = ledger.accounts.find((a) => a.key === key)?.statements[n];
  if (!s) throw new Error(`no statement ${key} ${n}`);
  return s;
};
/** A bank statement whose every day is 12 or less: day/month and month/day both read. */
const earlyDays = (seed: number): SynthStatement =>
  generateStatement(createRng(seed), {
    kind: "bank",
    periodStart: "2026-03-01",
    periodEnd: "2026-03-12",
    beginningCents: 410_000n,
    rowCount: 9,
  });

describe("decoding and records", () => {
  it("decodes BOM, UTF-16LE and Windows-1252", () => {
    const line = "Date,Description\n01/05/2026,Café Rouge\n";
    const utf16le = new Uint8Array([0xff, 0xfe, ...new Uint8Array(Buffer.from(line, "utf16le"))]);
    const utf16be = new Uint8Array(Buffer.from(line, "utf16le")).map((_, i, a) => a[i ^ 1] ?? 0);
    const cases: [Uint8Array, string][] = [
      [new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(line)]), "utf-8"],
      [new TextEncoder().encode(line), "utf-8"],
      [utf16le, "utf-16le"],
      [new Uint8Array([0xfe, 0xff, ...utf16be]), "utf-16be"],
      [Uint8Array.from(line, (ch) => ch.charCodeAt(0)), "windows-1252"],
    ];
    for (const [bytes, encoding] of cases) {
      expect(decodeText(bytes)).toEqual({ text: line, encoding });
      expect(text(bytes)).toContain("Café Rouge");
    }
  });

  it("parses RFC 4180 records: quotes, doubled quotes, CRLF and newlines inside quotes", () => {
    const csv = 'a,b,c\r\n"x, y","say ""hi""","two\nlines"\r\n\r\n1,2,3';
    expect(parseRecords(csv, ",")).toEqual([
      ["a", "b", "c"],
      ["x, y", 'say "hi"', "two\nlines"],
      ["1", "2", "3"],
    ]);
  });

  it("sniffs the delimiter by the most consistent field count", () => {
    expect(sniffDelimiter("Date;Description;Amount\n01/02/2026;Coffee, large;-4,50\n")).toBe(";");
    expect(sniffDelimiter("Date\tDescription\tAmount\n01/02/2026\tCoffee\t-4.50\n")).toBe("\t");
    expect(sniffDelimiter("Date|Amount\n2026-01-02|4.50\n")).toBe("|");
    expect(sniffDelimiter("Date,Description,Amount\n01/02/2026,Coffee,-4.50\n")).toBe(",");
  });

  it("skips junk preamble rows", () => {
    const bytes = renderCsv(statement("checking"), "preamble");
    const recs = records(bytes);
    expect(findHeaderRow(recs)).toBe(4);
    expect(recs[4]).toEqual(["Date", "Description", "Amount", "Running Balance"]);
    const guess = guessMapping(recs, "bank");
    expect(guess.confidence).toBe("high");
    expect(guess.mapping).toMatchObject({ headerRow: 4, dateFormat: "M/D/YY", balance: 3 });
  });
});

describe("amounts and dates", () => {
  it("amounts", () => {
    expect(parseAmount("(1,234.56)", ".")).toBe(-123456n);
    expect(parseAmount("1234.56-", ".")).toBe(-123456n);
    expect(parseAmount("$1,234.56 CR", ".")).toBe(123456n);
    expect(parseAmount("$1,234.56 DR", ".")).toBe(-123456n);
    expect(parseAmount("1.234,56", ",")).toBe(123456n);
    expect(parseAmount("-1.234,56", ",")).toBe(-123456n);
    expect(parseAmount("USD 12.5", ".")).toBe(1250n);
    expect(parseAmount("-$5.00", ".")).toBe(-500n);
    expect(parseAmount(" 42 ", ".")).toBe(4200n);
    expect(parseAmount("abc", ".")).toBeNull();
    expect(parseAmount("", ".")).toBeNull();
    expect(parseAmount("1.234", ".")).toBeNull();
    expect(parseAmount("-(5.00)", ".")).toBeNull();
  });

  it("dates", () => {
    expect(inferDateFormat(["13/02/2026", "01/03/2026"])).toEqual({ candidates: ["DD/MM/YYYY"], ambiguous: false });
    expect(inferDateFormat(["01/02/2026", "03/04/2026"])).toEqual({
      candidates: ["MM/DD/YYYY", "DD/MM/YYYY"],
      ambiguous: true,
    });
    expect(inferDateFormat(["02/13/2026", "1/5/2026"]).candidates).toEqual(["MM/DD/YYYY"]);
    expect(inferDateFormat(["2026-02-13"]).candidates).toEqual(["YYYY-MM-DD"]);
    expect(inferDateFormat(["13-Feb-2026"]).candidates).toEqual(["DD-Mon-YYYY"]);
    expect(inferDateFormat(["Feb 13, 2026"]).candidates).toEqual(["Mon DD, YYYY"]);
    expect(inferDateFormat(["2/30/2026"]).candidates).toEqual([]);
  });
});

describe("hostile cells stay cheap (no regex backtracking)", () => {
  /** Runs `fn` and checks it took under 50 ms (each call alone: a quadratic regex takes seconds here). */
  const quick = <T>(fn: () => T): T => {
    const started = performance.now();
    const out = fn();
    expect(performance.now() - started).toBeLessThan(50);
    return out;
  };

  it("a 50,000-space date or amount cell returns quickly and reads as nothing", () => {
    const hostile = `${" ".repeat(50_000)}x`;
    const digits = `1${" ".repeat(50_000)}1:00x`;
    for (const format of ["MM/DD/YYYY", "Mon DD, YYYY", "YYYY-MM-DD"] as const) {
      expect(quick(() => parseDateAs(hostile, format))).toBeNull();
      expect(quick(() => parseDateAs(digits, format))).toBeNull();
    }
    expect(quick(() => inferDateFormat([hostile])).candidates).toEqual([]);
    expect(quick(() => parseAmount(hostile, "."))).toBeNull();
    expect(quick(() => parseAmount(`${" ".repeat(50_000)}CRx`, ","))).toBeNull();
    expect(quick(() => hasExplicitSign(`-${" ".repeat(50_000)}x`))).toBe(false);
    const recs = [
      ["Date", "Description", "Amount"],
      [hostile, hostile, `1.00${" ".repeat(50_000)}x`],
    ];
    expect(quick(() => guessMapping(recs, "bank")).confidence).toBe("low");
  });

  it("a trailing time is dropped from a date", () => {
    expect(parseDateAs("01/15/2026 10:30", "MM/DD/YYYY")).toBe("2026-01-15");
    expect(parseDateAs("01/15/2026 10:30:15 PM", "MM/DD/YYYY")).toBe("2026-01-15");
    expect(parseDateAs("Jan 15, 2026 9:05AM", "Mon DD, YYYY")).toBe("2026-01-15");
    expect(parseDateAs("x".repeat(65), "MM/DD/YYYY")).toBeNull();
  });
});

describe("mapping guesses", () => {
  it("card files with positive charges come out negative", () => {
    const card: SynthStatement = {
      kind: "card",
      periodStart: "2026-02-01",
      periodEnd: "2026-02-28",
      beginningCents: 10_000n,
      endingCents: 10_000n + 4500n + 1299n - 20_000n,
      rows: [
        { date: "2026-02-03", description: "Bluebird Office Supply", amountCents: -4500n },
        { date: "2026-02-09", description: CARD_PAYMENT_IN, amountCents: 20_000n },
        { date: "2026-02-14", description: "Northwind Cloud", amountCents: -1299n },
      ],
    };
    const recs = records(renderCsv(card, "card-positive"));
    const guess = guessMapping(recs, "card");
    expect(guess).toMatchObject({ confidence: "high", mapping: { signConvention: "moneyOutPositive", date: 0 } });
    const result = parseCsv(renderCsv(card, "card-positive"), guess.mapping, "card");
    if (result.kind !== "rows") throw new Error(result.kind);
    expect(truthOf(result.rows)).toEqual(truthOf(card.rows));
    expect(result.rows[0]?.amountCents).toBe(-4500n);
  });

  it("a card file with nothing to show the sign needs the user (C1-3)", () => {
    const card: SynthStatement = {
      ...statement("card"),
      rows: statement("card").rows.filter((r) => r.amountCents < 0n),
    };
    // Without the Type column ("Sale" says money out) nothing tells which way the charges print.
    const untyped = records(renderCsv(card, "card-positive")).map((r) => r.filter((_, i) => i !== 4));
    const guess = guessMapping(untyped, "card");
    expect(guess.confidence).toBe("low");
    expect(guess.reasons.join(" ")).toMatch(/card file/);
  });

  it("sign is inferred from the running balance", () => {
    const s = statement("checking");
    for (const opts of [{ negateAmounts: true }, { negateAmounts: true, newestFirst: true }, { newestFirst: true }]) {
      const bytes = renderCsv(s, "chase-like", opts);
      const guess = guessMapping(records(bytes), "bank");
      expect(guess.confidence, JSON.stringify(opts)).toBe("high");
      expect(guess.mapping.signConvention).toBe(opts.negateAmounts ? "moneyOutPositive" : "moneyInPositive");
      const result = parseCsv(bytes, guess.mapping, "bank");
      if (result.kind !== "rows") throw new Error(result.kind);
      const rows = opts.newestFirst ? [...result.rows].reverse() : result.rows;
      expect(truthOf(rows)).toEqual(truthOf(rowsOf(s)));
      expect(result.balances).toMatchObject({ beginningCents: s.beginningCents, endingCents: s.endingCents });
    }
  });

  it("payment rows that break the sign pattern need the user", () => {
    const card = statement("card");
    const bytes = renderCsv(card, "chase-like", { negateAmounts: true });
    const recs = records(bytes).map((r, i) =>
      i > 0 && r[2] === CARD_PAYMENT_IN ? [...r.slice(0, 3), String(-Number(r[3])), ...r.slice(4)] : r,
    );
    expect(guessMapping(recs, "card").confidence).toBe("low");
  });

  it("debit and credit columns, and a type column for unsigned amounts", () => {
    const s = statement("checking");
    const guess = guessMapping(records(renderCsv(s, "debit-credit")), "bank");
    expect(guess.mapping.amount).toEqual({ mode: "debitCredit", debit: 2, credit: 3 });
    const typed = [
      ["Date", "Description", "Amount", "Type"],
      ["01/15/2026", "Coffee", "4.50", "Debit"],
      ["01/16/2026", "Deposit", "100.00", "Credit"],
    ];
    const t = guessMapping(typed, "bank");
    expect(t.mapping.amount).toEqual({ mode: "amountWithType", column: 2, typeColumn: 3, debitWords: ["debit"] });
    expect(t.confidence).toBe("high");
    const odd = [...typed, ["01/17/2026", "Thing", "9.00", "Misc"]];
    expect(guessMapping(odd, "bank").confidence).toBe("low");
  });

  it("a file with no header is mapped by content", () => {
    const recs = [
      ["01/05/2026", "Bluebird Office Supply", "-45.00", "955.00"],
      ["01/13/2026", "Deposit Larkspur Studio", "500.00", "1455.00"],
      ["01/20/2026", "Northwind Cloud", "-12.99", "1442.01"],
    ];
    const guess = guessMapping(recs, "bank");
    expect(guess.mapping).toMatchObject({ headerRow: -1, date: 0, description: [1], balance: 3 });
    expect(guess.mapping.amount).toEqual({ mode: "signed", column: 2 });
    expect(guess.confidence).toBe("high");
  });

  it("skipped rows are warnings with their line numbers", () => {
    const csv = "Date,Description,Amount\n01/05/2026,Coffee,-4.50\nTotal,,-4.50\n01/06/2026,Lunch,-12.00\n";
    const bytes = new TextEncoder().encode(csv);
    const guess = guessMapping(records(bytes), "bank");
    const result = parseCsv(bytes, guess.mapping, "bank");
    if (result.kind !== "rows") throw new Error(result.kind);
    expect(result.rows.map((r) => r.index)).toEqual([0, 1]);
    expect(result.warnings).toEqual(['Line 3 skipped: unreadable date "Total"']);
  });
});

describe("staging with profiles", () => {
  let db: BooksDb;
  let books: Books;
  let checking: { id: string; ledgerId: string };

  beforeEach(async () => {
    db = await newTestDb();
    books = await starterBooks(db);
    checking = await books.account("Checking", "checking");
  });
  afterEach(async () => {
    await books.close();
  });

  const upload = (bytes: Uint8Array, fileName = "activity.csv") =>
    stageStatement(
      db,
      books.store,
      books.companyId,
      { sourceAccountId: checking.id, statementKind: "bank", fileName, mediaType: "text/csv", bytes },
      csvExtractor(db, books.companyId, checking.id),
      "test",
    );
  const ddmm = (mapping: CsvMapping): CsvMapping => ({ ...mapping, dateFormat: "DD/MM/YYYY" });

  it("ambiguous dates need mapping", async () => {
    const { batchId } = await upload(renderCsv(earlyDays(3), "ambiguous-ddmm"));
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.parse).toMatchObject({ ok: false, reason: "needsMapping" });
    expect(review.csv).toMatchObject({ dateAmbiguous: true, confidence: "low", profileId: null });
    expect(review.csv?.headers).toEqual(["Date", "Description", "Amount", "Balance"]);
    expect(review.csv?.sample).toHaveLength(8);
    expect(review.rows).toHaveLength(0);
  });

  it("second upload needs no mapping", async () => {
    const first = earlyDays(3);
    const { batchId } = await upload(renderCsv(first, "ambiguous-ddmm"));
    const guess = (await getBatchReview(db, books.companyId, batchId)).csv?.mapping;
    if (!guess) throw new Error("no preview");
    const applied = await applyMapping(
      db,
      books.store,
      books.companyId,
      batchId,
      ddmm(guess),
      { saveProfile: true },
      "test",
    );
    expect(applied).toMatchObject({ batchId, rows: first.rows.length });
    expect(applied.profileId).not.toBeNull();
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.parse).toEqual({ ok: true });
    expect(truthOf(review.rows)).toEqual(truthOf(first.rows));
    expect(review.tieOut.status).toBe("tiesOut");
    expect(await books.auditCount("import.applyMapping")).toBe(1);
    expect(await books.auditCount("importProfile.save")).toBe(1);

    const second = earlyDays(4);
    const again = await upload(renderCsv(second, "ambiguous-ddmm"), "next.csv");
    const next = await getBatchReview(db, books.companyId, again.batchId);
    expect(next.parse).toEqual({ ok: true });
    expect(truthOf(next.rows)).toEqual(truthOf(second.rows));
    expect(next.tieOut.status).toBe("tiesOut");
  });

  it("apply mapping replaces the rows and re-analyzes them", async () => {
    const s = statement("checking");
    const { batchId } = await upload(renderCsv(s, "chase-like"));
    expect((await getBatchReview(db, books.companyId, batchId)).rows).toHaveLength(s.rows.length);
    const recs = records(renderCsv(s, "chase-like"));
    const wrong = { ...guessMapping(recs, "bank").mapping, signConvention: "moneyOutPositive" as const };
    await applyMapping(db, books.store, books.companyId, batchId, wrong, { saveProfile: false }, "test");
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.rows.map((r) => r.amountCents)).toEqual(s.rows.map((r) => -r.amountCents));
    expect(review.tieOut.status).toBe("difference");
    const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, batchId));
    expect(batch?.csvMapping).toEqual({ mapping: wrong });
  });

  it("apply mapping refuses a batch that is not a staged CSV, and a mapping that reads nothing", async () => {
    const { batchId } = await upload(renderCsv(statement("checking"), "chase-like"));
    const recs = records(renderCsv(statement("checking"), "chase-like"));
    const nothing = { ...guessMapping(recs, "bank").mapping, date: 2 };
    await expect(
      applyMapping(db, books.store, books.companyId, batchId, nothing, { saveProfile: true }, "test"),
    ).rejects.toMatchObject({ code: "MAPPING_READS_NOTHING" });
    expect(await books.auditCount("importProfile.save")).toBe(0);
    const synced = await books.stage(checking.id, [], { format: "mercuryApi" });
    await expect(
      applyMapping(db, books.store, books.companyId, synced, nothing, { saveProfile: false }, "test"),
    ).rejects.toMatchObject({ code: "NOT_A_CSV_BATCH" });
  });

  it("a CSV check number stays a row reference and never becomes a banking id (P11)", async () => {
    const csv =
      "Date,Description,Amount,Check Number,Balance\n01/14/2026,Check 1042 Old Mill Hardware,-120.00,1042,880.00\n01/20/2026,Mobile Deposit,500.00,,1380.00\n";
    const { batchId } = await upload(new TextEncoder().encode(csv));
    const review = await getBatchReview(db, books.companyId, batchId);
    expect(review.tieOut.status).toBe("tiesOut");
    await postBatch(db, books.companyId, batchId, "test");
    const posted = await db.select().from(bankTransactions).where(eq(bankTransactions.sourceAccountId, checking.id));
    expect(posted).toHaveLength(2);
    expect(posted.map((t) => t.extBankId)).toEqual([null, null]);
  });

  it("profiles need the same headers; the account's own profile wins", async () => {
    const other = await books.account("Savings", "savings");
    const signature = headerSignature([" Date", "DESCRIPTION ", "Amount"]);
    expect(signature).toBe(headerSignature(["date", "description", "amount"]));
    const mapping = guessMapping(
      [
        ["Date", "Description", "Amount"],
        ["01/05/2026", "Coffee", "-4.50"],
      ],
      "bank",
    ).mapping;
    const theirs = await saveProfile(
      db,
      books.companyId,
      { sourceAccountId: other.id, headerSignature: signature, mapping },
      "test",
    );
    expect(
      await findProfile(db, books.companyId, { sourceAccountId: checking.id, headerSignature: signature }),
    ).toMatchObject({ id: theirs.id });
    const ours = await saveProfile(
      db,
      books.companyId,
      { sourceAccountId: checking.id, headerSignature: signature, mapping },
      "test",
    );
    expect(
      await findProfile(db, books.companyId, { sourceAccountId: checking.id, headerSignature: signature }),
    ).toMatchObject({ id: ours.id });
    expect(
      await findProfile(db, books.companyId, { sourceAccountId: checking.id, headerSignature: headerSignature(["x"]) }),
    ).toBeNull();
    const again = await saveProfile(
      db,
      books.companyId,
      { sourceAccountId: checking.id, headerSignature: signature, mapping: { ...mapping, decimal: "," } },
      "test",
    );
    expect(again.id).toBe(ours.id);
    const audits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, books.companyId), eq(auditLog.action, "importProfile.save")));
    expect(audits).toHaveLength(3);
  });
});
