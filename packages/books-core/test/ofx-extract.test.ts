// Task 7a: the bank-file (OFX) extractor picks the block for the chosen account, refuses the wrong ones, and
// remembers the account when the batch is staged (rulings R5, R6, R7, R14, R15).
import { and, eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, importBatches, importProfiles, importRows } from "../src/db/schema.ts";
import { ofxAcctKey } from "../src/import/ofx/accounts.ts";
import * as words from "../src/import/ofx/messages.ts";
import { MAX_BLOCKS } from "../src/import/ofx/read.ts";
import {
  acknowledgeSkipped,
  createCompany,
  discardBatch,
  type Extract as ExtractFn,
  type ExtractResult,
  findProfile,
  getBatchReview,
  guessMapping,
  headerSignature,
  ofxExtractor,
  postBatch,
  type StatementKind,
  saveProfile,
  setBalances,
  stageRows,
  stageStatement,
  undoBatch,
  updateSourceAccount,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";
import { type OfxBodySpec, ofxFile, type StmtSpec, type TxnSpec } from "./ofx-fixtures.ts";

let db: BooksDb;
let books: Books;

beforeEach(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
});
afterEach(async () => {
  await books.close();
});

const A_ID = "000012345678";
const B_ID = "000098769012";

const JAN: TxnSpec[] = [
  { posted: "20260105", amount: "-42.17", name: "Old Mill Hardware", fitid: "J1" },
  { posted: "20260110", amount: "1500.00", name: "Client deposit", fitid: "J2" },
];
const FEB: TxnSpec[] = [{ posted: "20260205", amount: "-18.00", name: "Corner Bistro", fitid: "F1" }];
const MAR: TxnSpec[] = [{ posted: "20260309", amount: "-61.40", name: "Paper Goods", fitid: "M1" }];

const jan = (more: StmtSpec = {}): StmtSpec => ({ acctId: A_ID, txns: JAN, ledgerBal: null, ...more });
const feb = (more: StmtSpec = {}): StmtSpec => ({
  acctId: A_ID,
  txns: FEB,
  dtStart: "20260201",
  dtEnd: "20260301",
  ledgerBal: null,
  ...more,
});
const file = (statements: StmtSpec[], body: Partial<OfxBodySpec> = {}): Uint8Array => ofxFile({ statements, ...body });

/** A two-account bank file: ••5678 checking, then ••9012 savings. */
const twoAccounts = (): Uint8Array =>
  file([jan(), { acctId: B_ID, acctType: "SAVINGS", txns: MAR, dtStart: "20260301", dtEnd: "20260401" }]);

function ctxOf(accountId: string, kind: StatementKind) {
  return {
    companyId: books.companyId,
    sourceAccountId: accountId,
    statementKind: kind,
    fileName: "statement.qbo",
    mediaType: "application/x-ofx",
  };
}

async function extract(accountId: string, bytes: Uint8Array, kind: StatementKind = "bank"): Promise<ExtractResult> {
  return ofxExtractor(db, books.companyId, accountId)(bytes, ctxOf(accountId, kind));
}

function rowsOf(result: ExtractResult): Extract<ExtractResult, { kind: "rows" }> {
  if (result.kind !== "rows") throw new Error(`expected rows, got ${result.kind}: ${JSON.stringify(result)}`);
  return result;
}

function refusalOf(result: ExtractResult, kind: "unrecognized" | "unreadable" = "unrecognized"): string {
  if (result.kind !== kind) throw new Error(`expected ${kind}, got ${result.kind}`);
  return result.reason;
}

async function upload(accountId: string, bytes: Uint8Array, kind: StatementKind = "bank", extract?: ExtractFn) {
  const input = {
    sourceAccountId: accountId,
    statementKind: kind,
    fileName: "statement.qbo",
    mediaType: "application/x-ofx",
    bytes,
  };
  const reader = extract ?? ofxExtractor(db, books.companyId, accountId);
  return stageStatement(db, books.store, books.companyId, input, reader, "test");
}

async function batchOf(batchId: string) {
  const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, batchId));
  if (!batch) throw new Error("no batch");
  return batch;
}

/** Types balances that tie out, acknowledges the file's lines, and adds the batch to the books. */
async function post(batchId: string): Promise<void> {
  const batch = await batchOf(batchId);
  const rows = await db.select().from(importRows).where(eq(importRows.batchId, batchId));
  const sum = rows.reduce((a, r) => a + r.amountCents, 0n);
  const endingCents = batch.statementKind === "bank" ? sum : -sum;
  await setBalances(db, books.companyId, batchId, { beginningCents: 0n, endingCents }, "test");
  if ((batch.mustAcknowledge ?? []).length > 0) await acknowledgeSkipped(db, books.companyId, batchId, "test");
  await postBatch(db, books.companyId, batchId, "test");
}

async function uploadAndPost(accountId: string, bytes: Uint8Array, kind: StatementKind = "bank"): Promise<string> {
  const { batchId } = await upload(accountId, bytes, kind);
  await post(batchId);
  return batchId;
}

const profileCount = (): Promise<number> => db.$count(importProfiles);
const ofxAuditCount = (): Promise<number> => db.$count(auditLog, eq(auditLog.action, "importProfile.ofxAccount"));

describe("ofxExtractor: one block", () => {
  it("reads a block whose last 4 match the account, asks to check it, and remembers it when staged", async () => {
    const checking = await books.account("Checking", "checking", { last4: "5678" });
    const read = rowsOf(await extract(checking.id, file([jan()])));
    expect(read.extractor).toBe("ofx");
    expect(read.rows.map((r) => r.amountCents)).toEqual([-4217n, 150000n]);
    expect(read.ofxAccount).toEqual({ key: ofxAcctKey("bank", A_ID), last4: "5678", acctType: "CHECKING" });
    expect(read.mustAcknowledge).toEqual([words.checkAccount("5678", "Checking")]);
    expect(read.balances.beginningCents).toBeNull();
    expect(await profileCount()).toBe(0);

    const { batchId } = await upload(checking.id, file([jan()]));
    const batch = await batchOf(batchId);
    expect(batch.format).toBe("ofx");
    expect(batch.profileId).not.toBeNull();
    const [profile] = await db
      .select()
      .from(importProfiles)
      .where(eq(importProfiles.id, batch.profileId ?? ""));
    expect(profile?.headerSignature).toBe(`ofx:${ofxAcctKey("bank", A_ID)}`);
    expect(profile?.sourceAccountId).toBe(checking.id);
    expect(profile?.mapping).toEqual({ kind: "ofx", last4: "5678", acctType: "CHECKING" });
    expect(await ofxAuditCount()).toBe(1);
  });

  it("reads the only block when the account has no last 4", async () => {
    const checking = await books.account("Checking", "checking");
    const read = rowsOf(await extract(checking.id, file([jan()])));
    expect(read.ofxAccount?.key).toBe(ofxAcctKey("bank", A_ID));
    expect(read.mustAcknowledge).toEqual([words.checkAccount("5678", "Checking")]);
  });

  it("keys the account by kind and number, not the bank: the same card from two banks' files (R7)", async () => {
    const card = await books.account("Card", "creditCard");
    const other = await books.account("Other card", "creditCard");
    const viaQbo = file([jan({ kind: "card" })], { intuBid: "3101" });
    const viaOfx = file([feb({ kind: "card" })], { fi: { org: "Made Up Card Co" } });
    expect(rowsOf(await extract(card.id, viaQbo, "card")).ofxAccount?.key).toBe(
      rowsOf(await extract(card.id, viaOfx, "card")).ofxAccount?.key,
    );
    await uploadAndPost(card.id, viaQbo, "card");
    expect(rowsOf(await extract(card.id, viaOfx, "card")).mustAcknowledge).toEqual([]);
    expect(refusalOf(await extract(other.id, viaOfx, "card"))).toBe(words.fileIsFor("Card", "5678"));
  });
});

describe("ofxExtractor: confirmed accounts (R5)", () => {
  it("asks nothing once confirmed, refuses another account, and frees the file on undo", async () => {
    const checking = await books.account("Checking", "checking");
    const other = await books.account("Second checking", "checking");
    const posted = await uploadAndPost(checking.id, file([jan()]));

    expect(rowsOf(await extract(checking.id, file([feb()]))).mustAcknowledge).toEqual([]);
    const refused = refusalOf(await extract(other.id, file([feb()])));
    expect(refused).toBe(words.fileIsFor("Checking", "5678"));
    expect(refused).toContain("Discard this try");

    await undoBatch(db, books.companyId, posted, "test");
    const freed = rowsOf(await extract(other.id, file([feb()])));
    expect(freed.mustAcknowledge).toEqual([words.checkAccount("5678", "Second checking")]);
  });

  it("does not count a staged (unposted) batch as a confirmation", async () => {
    const checking = await books.account("Checking", "checking");
    const other = await books.account("Second checking", "checking");
    await upload(checking.id, file([jan()]));
    expect(rowsOf(await extract(other.id, file([feb()]))).mustAcknowledge).toHaveLength(1);
  });
});

describe("ofxExtractor: a file with two accounts", () => {
  it("reads only the chosen account's block, by its last 4", async () => {
    const a = await books.account("Checking A", "checking", { last4: "5678" });
    const b = await books.account("Savings B", "savings", { last4: "9012" });
    const { batchId: forA } = await upload(a.id, twoAccounts());
    const { batchId: forB } = await upload(b.id, twoAccounts());
    const [batchA, batchB] = [await batchOf(forA), await batchOf(forB)];
    expect(batchA.fileId).not.toBeNull();
    expect(batchA.fileId).toBe(batchB.fileId);
    expect(batchA.parseReason).toBeNull();
    expect(batchB.parseReason).toBeNull();
    const rowsA = rowsOf(await extract(a.id, twoAccounts())).rows;
    const rowsB = rowsOf(await extract(b.id, twoAccounts())).rows;
    expect(rowsA.map((r) => r.description)).toEqual(["Old Mill Hardware", "Client deposit"]);
    expect(rowsB.map((r) => r.description)).toEqual(["Paper Goods"]);
  });

  it("refuses when neither account's last 4 is set, listing both", async () => {
    const a = await books.account("Checking A", "checking");
    const reason = refusalOf(await extract(a.id, twoAccounts()));
    expect(reason).toBe(words.holdsAccounts(["••5678 (checking)", "••9012 (savings)"]));
    expect(reason).toContain("This file holds 2 accounts: ••5678 (checking), ••9012 (savings).");
    expect(reason).toContain("Discard this try");
  });

  it("gives B the second block once A has added the first", async () => {
    const a = await books.account("Checking A", "checking", { last4: "5678" });
    const b = await books.account("Savings B", "savings", { last4: "9012" });
    await uploadAndPost(a.id, twoAccounts());
    const read = rowsOf(await extract(b.id, twoAccounts()));
    expect(read.ofxAccount?.key).toBe(ofxAcctKey("bank", B_ID));
    expect(read.mustAcknowledge).toEqual([words.checkAccount("9012", "Savings B")]);
  });

  it("refuses a third account once both blocks are confirmed elsewhere", async () => {
    const a = await books.account("Checking A", "checking", { last4: "5678" });
    const b = await books.account("Savings B", "savings", { last4: "9012" });
    const c = await books.account("Checking C", "checking");
    await uploadAndPost(a.id, twoAccounts());
    await uploadAndPost(b.id, twoAccounts());
    expect(refusalOf(await extract(c.id, twoAccounts()))).toBe(words.fileIsFor("Checking A", "5678"));
  });

  it("refuses the same account twice, never listing its last 4 twice", async () => {
    const a = await books.account("Checking A", "checking");
    const reason = refusalOf(await extract(a.id, file([jan(), feb()])));
    expect(reason).toBe(words.sameAccountTwice("5678"));
    expect(reason).toContain("holds the account ending 5678 twice");
    expect(reason).not.toContain("••5678, ••5678");
  });

  it("drops a block that is only a bank error, and reads the good one (R5, R14)", async () => {
    const a = await books.account("Checking A", "checking");
    const error = { noStmt: true, status: { code: "2000", severity: "ERROR", message: "Account unavailable" } };
    const read = rowsOf(await extract(a.id, file([jan(), error])));
    expect(read.ofxAccount?.key).toBe(ofxAcctKey("bank", A_ID));
    expect(rowsOf(await extract(a.id, file([error, jan()]))).rows).toHaveLength(2);
  });

  it("picks the block confirmed for this account over another block ending in its last 4 (R5 step 4)", async () => {
    const a = await books.account("Checking A", "checking");
    await uploadAndPost(a.id, file([jan()]));
    await updateSourceAccount(db, books.companyId, a.id, { last4: "9012" }, "test");
    const read = rowsOf(await extract(a.id, twoAccounts()));
    expect(read.ofxAccount?.key).toBe(ofxAcctKey("bank", A_ID));
    expect(read.mustAcknowledge).toEqual([]);
  });

  it("refuses two blocks that both end in the account's last 4, listing both (R5 step 5)", async () => {
    const a = await books.account("Checking A", "checking", { last4: "5678" });
    const bytes = file([jan({ acctId: "000011115678" }), jan({ acctId: "000022225678", acctType: "SAVINGS" })]);
    expect(refusalOf(await extract(a.id, bytes))).toBe(words.holdsAccounts(["••5678 (checking)", "••5678 (savings)"]));
  });

  it("says a statement of the chosen kind has no account number, never that it is the other kind", async () => {
    const a = await books.account("Checking A", "checking");
    expect(refusalOf(await extract(a.id, file([jan({ acctId: null })])))).toBe(words.NO_ACCOUNT_NUMBER);
    const withCard = file([jan({ acctId: null }), jan({ kind: "card", acctId: "XXXXXXXXXXXX4321" })]);
    expect(refusalOf(await extract(a.id, withCard))).toBe(words.NO_ACCOUNT_NUMBER);
  });

  it("refuses a file with more statements than any bank file holds, before looking any up", async () => {
    const a = await books.account("Checking A", "checking");
    const many = Array.from({ length: MAX_BLOCKS + 1 }, (_, i) => jan({ acctId: `0000${String(i).padStart(8, "0")}` }));
    expect(refusalOf(await extract(a.id, file(many)), "unreadable")).toBe(words.TOO_MANY_ACCOUNTS);
    const most = many.slice(0, MAX_BLOCKS);
    expect(refusalOf(await extract(a.id, file(most)))).toContain(`This file holds ${MAX_BLOCKS} accounts`);
  });

  it("gives the bank's message when the only bank block is an error (R14)", async () => {
    const a = await books.account("Checking A", "checking");
    const error = { noStmt: true, status: { code: "2000", severity: "ERROR", message: "Account unavailable" } };
    expect(refusalOf(await extract(a.id, file([error])), "unreadable")).toBe(words.bankSays("Account unavailable"));
  });
});

describe("ofxExtractor: bringing a refused file in again", () => {
  it("returns the refused try until it is discarded, then reads the right block", async () => {
    const a = await books.account("Checking A", "checking");
    const first = await upload(a.id, twoAccounts());
    const refused = await batchOf(first.batchId);
    expect(refused.parseReason).toBe("unrecognized");
    expect(refused.parseMessage).toContain("Discard this try");
    expect(refused.profileId).toBeNull();

    await updateSourceAccount(db, books.companyId, a.id, { last4: "5678" }, "test");
    expect(await upload(a.id, twoAccounts())).toEqual({ batchId: first.batchId, sameFile: "waiting" });

    await discardBatch(db, books.companyId, first.batchId, "test");
    const again = await upload(a.id, twoAccounts());
    expect(again.batchId).not.toBe(first.batchId);
    const batch = await batchOf(again.batchId);
    expect(batch.parseReason).toBeNull();
    expect(batch.mustAcknowledge).toEqual([words.checkAccount("5678", "Checking A")]);
  });
});

describe("ofxExtractor: the wrong kind or currency", () => {
  it("refuses a card file under a bank account, and a bank file under a card", async () => {
    const checking = await books.account("Checking", "checking");
    const card = await books.account("Card", "creditCard");
    expect(refusalOf(await extract(checking.id, file([jan({ kind: "card" })])))).toBe(words.CARD_FILE);
    expect(refusalOf(await extract(card.id, file([jan()]), "card"))).toBe(words.BANK_FILE);
    expect(words.CARD_FILE).toContain("credit card file");
  });

  it("refuses a statement in another currency and remembers nothing (R15)", async () => {
    const checking = await books.account("Checking", "checking");
    const euros = file([jan({ curdef: "eur" })]);
    expect(refusalOf(await extract(checking.id, euros))).toBe(words.notDollars("EUR"));
    expect(words.notDollars("EUR")).toContain("not US dollars");
    const { batchId } = await upload(checking.id, euros);
    expect((await batchOf(batchId)).parseReason).toBe("unrecognized");
    expect(await profileCount()).toBe(0);
  });
});

describe("the CSV path never finds a bank file's account memory (R6)", () => {
  it("findProfile returns only CSV layouts", async () => {
    const checking = await books.account("Checking", "checking");
    await uploadAndPost(checking.id, file([jan()]));
    const csvSignature = headerSignature(["Date", "Description", "Amount"]);
    const { mapping } = guessMapping(
      [
        ["Date", "Description", "Amount"],
        ["01/05/2026", "Coffee", "-4.50"],
      ],
      "bank",
    );
    const saved = await saveProfile(
      db,
      books.companyId,
      { sourceAccountId: checking.id, headerSignature: csvSignature, mapping },
      "test",
    );
    const ofxRows = await db.select().from(importProfiles).where(like(importProfiles.headerSignature, "ofx:%"));
    expect(ofxRows).toHaveLength(1);
    const found = await findProfile(db, books.companyId, {
      sourceAccountId: checking.id,
      headerSignature: csvSignature,
    });
    expect(found?.id).toBe(saved.id);
    // A CSV signature is bare hex, so even one equal to the key's hex never meets the "ofx:" row.
    const bare = ofxAcctKey("bank", A_ID);
    expect(await findProfile(db, books.companyId, { sourceAccountId: checking.id, headerSignature: bare })).toBeNull();
  });
});

describe("ofxExtractor: failures leave no account memory", () => {
  it("gives the bank's sign-on message and writes nothing", async () => {
    const checking = await books.account("Checking", "checking");
    const failed = file([jan()], { signOn: { code: "15500", severity: "ERROR", message: "Sign-on failed" } });
    expect(refusalOf(await extract(checking.id, failed), "unreadable")).toBe(words.bankSays("Sign-on failed"));
    await upload(checking.id, failed);
    expect(await profileCount()).toBe(0);
    expect(await ofxAuditCount()).toBe(0);
  });

  it("rolls the account memory back when staging fails", async () => {
    const checking = await books.account("Checking", "checking");
    const badDate: ExtractFn = async () => ({
      kind: "rows",
      extractor: "ofx",
      rows: [row("2026-02-30", "Not a day", -100n)],
      balances: { periodStart: null, periodEnd: null, beginningCents: null, endingCents: null, source: null },
      warnings: [],
      ofxAccount: { key: ofxAcctKey("bank", A_ID), last4: "5678", acctType: "CHECKING" },
    });
    await expect(upload(checking.id, file([jan()]), "bank", badDate)).rejects.toThrow();
    expect(await profileCount()).toBe(0);
    expect(await ofxAuditCount()).toBe(0);
  });

  it("refuses a read-only company before remembering anything", async () => {
    const { id: mirror } = await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" });
    const input = {
      sourceAccountId: "no-such-account",
      statementKind: "bank" as const,
      format: "ofx" as const,
      extractor: "ofx" as const,
      rows: [],
      balances: { periodStart: null, periodEnd: null, beginningCents: null, endingCents: null, source: null },
      ofxAccount: { key: ofxAcctKey("bank", A_ID), last4: "5678", acctType: "CHECKING" },
    };
    await expect(stageRows(db, mirror, input, "test")).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    expect(await db.$count(importProfiles, and(eq(importProfiles.companyId, mirror)))).toBe(0);
    expect(await ofxAuditCount()).toBe(0);
  });
});

// Task 7b: the beginning balance comes from the books the day before the statement starts, never from the ending and
// the rows, so a file missing a row comes out "Off by" (ruling R4; Review Focus 4). Card signs per R10.
describe("beginning balance", () => {
  /** Puts `cents` (statement terms: money in for a bank, the amount owed for a card) in the books on 2025-12-15. */
  async function booksAt(accountId: string, cents: bigint, kind: StatementKind = "bank"): Promise<void> {
    const amount = kind === "bank" ? cents : -cents;
    const batchId = await books.stage(accountId, [row("2025-12-15", "Earlier activity", amount)], { kind });
    await postBatch(db, books.companyId, batchId, "test");
  }

  async function reviewOf(accountId: string, bytes: Uint8Array, kind: StatementKind = "bank") {
    const { batchId } = await upload(accountId, bytes, kind);
    return { batchId, review: await getBatchReview(db, books.companyId, batchId) };
  }

  const ROWS: TxnSpec[] = [
    { posted: "20260105", amount: "-42.17", name: "Old Mill Hardware", fitid: "B1" },
    { posted: "20260110", amount: "300.00", name: "Client deposit", fitid: "B2" },
    { posted: "20260120", amount: "-48.08", name: "Corner Bistro", fitid: "B3" },
  ];
  const ENDING = { amount: "1209.75", asOf: "20260131" };
  const fromBooks = words.beginningFromBooks("2025-12-31");

  it("takes the beginning from the books and ties out a complete file", async () => {
    const checking = await books.account("Checking", "checking");
    await booksAt(checking.id, 100000n);
    const bytes = file([jan({ txns: ROWS, ledgerBal: ENDING })]);
    const read = rowsOf(await extract(checking.id, bytes));
    expect(read.balances).toMatchObject({ beginningCents: 100000n, endingCents: 120975n, source: "file" });
    expect(read.warnings).toContain(fromBooks);
    const { review } = await reviewOf(checking.id, bytes);
    expect(review.tieOut.status).toBe("tiesOut");
    expect(review.warnings).toContain(fromBooks);
  });

  it("comes out Off by when the file is missing a row, never tied out by construction", async () => {
    const checking = await books.account("Checking", "checking");
    await booksAt(checking.id, 100000n);
    const missing = file([jan({ txns: ROWS.slice(0, 2), ledgerBal: ENDING })]);
    expect(rowsOf(await extract(checking.id, missing)).balances.beginningCents).toBe(100000n);
    const { review } = await reviewOf(checking.id, missing);
    expect(review.tieOut.status).toBe("difference");
    expect(review.blockers).toContain("NOT_TIED_OUT");
  });

  const CHARGES: TxnSpec[] = [
    { posted: "20260105", amount: "-150.00", name: "Paper Goods", fitid: "C1" },
    { posted: "20260112", amount: "-59.75", name: "Corner Bistro", fitid: "C2" },
  ];
  const card = (amount: string, txns: TxnSpec[] = CHARGES): Uint8Array =>
    file([jan({ kind: "card", txns, ledgerBal: { amount, asOf: "20260131" } })]);

  it("takes a card's beginning as the amount owed and ties out", async () => {
    const account = await books.account("Card", "creditCard");
    await booksAt(account.id, 100000n, "card");
    const read = rowsOf(await extract(account.id, card("-1209.75"), "card"));
    expect(read.balances).toMatchObject({ beginningCents: 100000n, endingCents: 120975n });
    expect(read.warnings).not.toContain(words.CARD_BALANCE_POSITIVE);
    expect((await reviewOf(account.id, card("-1209.75"), "card")).review.tieOut.status).toBe("tiesOut");
  });

  it("ties out a card balance written as a positive amount owed, with the warning (R10)", async () => {
    const account = await books.account("Card", "creditCard");
    await booksAt(account.id, 100000n, "card");
    const { review } = await reviewOf(account.id, card("1209.75"), "card");
    expect(review.tieOut.status).toBe("tiesOut");
    expect(review.warnings).toContain(words.CARD_BALANCE_POSITIVE);
  });

  it("shows a card in credit as Off by, with the same warning (R10)", async () => {
    const account = await books.account("Card", "creditCard");
    await booksAt(account.id, -5000n, "card");
    const read = rowsOf(await extract(account.id, card("50.00", []), "card"));
    expect(read.balances).toMatchObject({ beginningCents: -5000n, endingCents: 5000n });
    const { review } = await reviewOf(account.id, card("50.00", []), "card");
    expect(review.tieOut.status).toBe("difference");
    expect(review.warnings).toContain(words.CARD_BALANCE_POSITIVE);
  });

  it("uses the books for a file that stamps every date at noon GMT (R3)", async () => {
    const checking = await books.account("Checking", "checking");
    await booksAt(checking.id, 100000n);
    const noon = (d: string): string => `${d}120000[0:GMT]`;
    const bytes = file([
      jan({
        dtStart: noon("20260101"),
        dtEnd: noon("20260131"),
        txns: ROWS.map((t) => ({ ...t, posted: noon(t.posted) })),
        ledgerBal: { amount: ENDING.amount, asOf: noon("20260125") },
      }),
    ]);
    const read = rowsOf(await extract(checking.id, bytes));
    expect(read.balances).toMatchObject({ beginningCents: 100000n, endingCents: 120975n });
    expect(read.warnings).toContain(fromBooks);
    expect(read.warnings).not.toContain(words.startsPartWay("2026-01-01"));
    expect((await reviewOf(checking.id, bytes)).review.tieOut.status).toBe("tiesOut");
  });

  it("leaves both balances to the owner when the bank's balance can't be used", async () => {
    const checking = await books.account("Checking", "checking");
    await booksAt(checking.id, 100000n);
    const late = file([jan({ txns: ROWS, ledgerBal: { amount: ENDING.amount, asOf: "20260301" } })]);
    const read = rowsOf(await extract(checking.id, late));
    expect(read.balances).toMatchObject({ beginningCents: null, endingCents: null });
    expect(read.warnings).not.toContain(fromBooks);
    expect((await reviewOf(checking.id, late)).review.blockers).toContain("NEEDS_BALANCES");
  });

  it("never uses the books for a statement that starts part-way through a day (R4)", async () => {
    const checking = await books.account("Checking", "checking");
    await booksAt(checking.id, 100000n);
    const morning = await books.stage(checking.id, [row("2026-01-15", "Morning coffee", -450n)]);
    await postBatch(db, books.companyId, morning, "test");
    const bytes = file([
      jan({
        dtStart: "20260115103000",
        txns: [{ posted: "20260120", amount: "-48.08", name: "Corner Bistro", fitid: "P1" }],
        ledgerBal: { amount: "947.47", asOf: "20260131" },
      }),
    ]);
    const read = rowsOf(await extract(checking.id, bytes));
    expect(read.balances).toMatchObject({ beginningCents: null, endingCents: null });
    expect(read.warnings).toContain(words.startsPartWay("2026-01-15"));
    expect(read.warnings).not.toContain(words.beginningFromBooks("2026-01-14"));
    const { review } = await reviewOf(checking.id, bytes);
    expect(review.tieOut.status).toBe("needsBalances");
    expect(review.blockers).toContain("NEEDS_BALANCES");
  });

  it("leaves both balances to the owner for local midnight written in GMT (R20)", async () => {
    const checking = await books.account("Checking", "checking");
    await booksAt(checking.id, 100000n);
    const bytes = file([
      jan({
        dtStart: "20260101050000[0:GMT]",
        dtEnd: "20260201050000[0:GMT]",
        txns: ROWS.map((t) => ({ ...t, posted: `${t.posted}000000` })),
        ledgerBal: { amount: ENDING.amount, asOf: "20260201050000[0:GMT]" },
      }),
    ]);
    const read = rowsOf(await extract(checking.id, bytes));
    expect(read.balances).toMatchObject({ beginningCents: null, endingCents: null });
    expect((await reviewOf(checking.id, bytes)).review.blockers).toContain("NEEDS_BALANCES");
  });

  it("ties out and adds a file with no activity whose balance matches the books", async () => {
    const checking = await books.account("Checking", "checking");
    await booksAt(checking.id, 100000n);
    const quiet = file([jan({ txns: [], ledgerBal: { amount: "1000.00", asOf: "20260131" } })]);
    const read = rowsOf(await extract(checking.id, quiet));
    expect(read.balances).toMatchObject({ beginningCents: 100000n, endingCents: 100000n });
    const { batchId, review } = await reviewOf(checking.id, quiet);
    expect(review.tieOut.status).toBe("tiesOut");
    await acknowledgeSkipped(db, books.companyId, batchId, "test");
    await postBatch(db, books.companyId, batchId, "test");
    expect((await batchOf(batchId)).status).toBe("posted");
  });

  it("needs balances for a file with no activity and no dates, or with no transaction list", async () => {
    const checking = await books.account("Checking", "checking");
    await booksAt(checking.id, 100000n);
    const variants = [
      file([jan({ txns: [], dtStart: null, dtEnd: null, ledgerBal: { amount: "1000.00", asOf: "20260131" } })]),
      file([jan({ noTranList: true, ledgerBal: { amount: "1000.00", asOf: "20260131" } })]),
      file([jan({ noTranList: true, ledgerBal: null })]),
    ];
    for (const bytes of variants) {
      const read = rowsOf(await extract(checking.id, bytes));
      expect(read.balances).toMatchObject({ beginningCents: null, endingCents: null });
      const { batchId, review } = await reviewOf(checking.id, bytes);
      expect(review.blockers).toContain("NEEDS_BALANCES");
      await discardBatch(db, books.companyId, batchId, "test");
    }
  });
});
