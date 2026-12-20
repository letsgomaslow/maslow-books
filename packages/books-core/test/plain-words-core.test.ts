// The plain-words guard for text core writes and the owner reads on screen (spec §5.12): cleanup task titles, Needs
// you items, checklist labels and import messages. Words come from the same list as the UI guard.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, isNotNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findRetiredWords } from "../../books-ui/src/help/retired.ts";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import {
  journalLines,
  ledgers,
  mercuryAccounts,
  mercuryConnections,
  mercuryStatements,
  mercurySyncRuns,
  mercuryTransactions,
} from "../src/db/schema.ts";
import { NO_STATEMENT_MESSAGE } from "../src/import/ofx/decode.ts";
import * as ofxWords from "../src/import/ofx/messages.ts";
import { MAX_BLOCKS, readOfx } from "../src/import/ofx/read.ts";
import {
  CloseBlockedError,
  closeChecklist,
  createCompany,
  createSourceAccount,
  detectCleanupTasks,
  importMercuryExport,
  needsYou,
  newlyHeldWarnings,
  postBatch,
  stageRows,
  yearEndChecklist,
} from "../src/index.ts";
import { newTestDb, withFixtureCopy } from "./helpers.ts";
import { ofxFile, sgml1x, type TxnSpec, utf8Bytes } from "./ofx-fixtures.ts";

type Source = "tasks" | "needsYou" | "yearEnd" | "close" | "importGate" | "ofx";

/**
 * Retired words each source still writes today. Empty since Task 14 (ruling R8: it only ever shrank, and no task added
 * a word or a source). A new retired word in core text is fixed in the words, never listed here.
 */
const CORE_STILL_TO_FIX: Partial<Record<Source, string[]>> = {};

/** Fails on a retired word `texts` show beyond the source's allowlist, and on an allowlisted word they no longer show. */
function expectPlain(source: Source, texts: string[]): void {
  expect(texts.length).toBeGreaterThan(0);
  const found = new Set(texts.flatMap(findRetiredWords));
  const allowed = CORE_STILL_TO_FIX[source] ?? [];
  const retired = [...found].filter((w) => !allowed.includes(w)).sort();
  const fixed = allowed.filter((w) => !found.has(w));
  expect({ source, retired, fixed }).toEqual({ source, retired: [], fixed: [] });
}

/**
 * "OFX" on its own is jargon the retired-word list can't catch (it is no glossary word). It may stand only in brackets
 * after the plain words, as the file extensions do: "(.qbo, .qfx, .ofx)".
 */
const bareOfx = (texts: string[]): string[] => texts.filter((t) => /\bOFX\b/i.test(t.replace(/\([^)]*\)/g, "")));

/**
 * Every sentence `messages.ts` exports, built with sample arguments. Typed by the module's own keys, so a new builder
 * fails the typecheck until it is listed here.
 */
const OFX_BUILDERS: Record<keyof typeof ofxWords, string[]> = {
  bankSays: [ofxWords.bankSays("General error")],
  bankError: [ofxWords.bankError("2000")],
  NO_STATEMENT_IN_FILE: [ofxWords.NO_STATEMENT_IN_FILE],
  NESTED_TOO_DEEPLY: [ofxWords.NESTED_TOO_DEEPLY],
  TOO_LARGE: [ofxWords.TOO_LARGE],
  CANT_BE_READ: [ofxWords.CANT_BE_READ],
  TOO_MANY_ACCOUNTS: [ofxWords.TOO_MANY_ACCOUNTS],
  NO_ACCOUNT_NUMBER: [ofxWords.NO_ACCOUNT_NUMBER],
  INVESTMENT_FILE: [ofxWords.INVESTMENT_FILE],
  NO_STATEMENTS: [ofxWords.NO_STATEMENTS],
  unreadableDate: [ofxWords.unreadableDate(2)],
  unreadableAmount: [ofxWords.unreadableAmount(1, "the amount can't be read")],
  noAmountSkipped: [ofxWords.noAmountSkipped("2026-01-11")],
  correctionHeld: [
    ofxWords.correctionHeld("REPLACE", "2026-01-15", null),
    ofxWords.correctionHeld("DELETE", "2026-01-15", -2000n),
  ],
  otherCurrencyHeld: [ofxWords.otherCurrencyHeld("2026-01-12", "EUR")],
  sameIdOtherAmount: [ofxWords.sameIdOtherAmount("2026-01-12")],
  REUSED_IDS: [ofxWords.REUSED_IDS],
  balanceAfterStatement: [ofxWords.balanceAfterStatement("2026-03-13")],
  balanceBeforeLastRow: [ofxWords.balanceBeforeLastRow("2026-01-19")],
  UNREADABLE_BALANCE_DATE: [ofxWords.UNREADABLE_BALANCE_DATE],
  beginningFromBooks: [ofxWords.beginningFromBooks("2025-12-31")],
  startsPartWay: [ofxWords.startsPartWay("2026-01-15")],
  SIGNS_LOOK_WRONG: [ofxWords.SIGNS_LOOK_WRONG],
  CARD_SIGNS_REVERSED: [ofxWords.CARD_SIGNS_REVERSED],
  CARD_BALANCE_POSITIVE: [ofxWords.CARD_BALANCE_POSITIVE],
  TYPE_WORDS: Object.values(ofxWords.TYPE_WORDS),
  ANY_TRANSACTION: [ofxWords.ANY_TRANSACTION],
  checkNumbered: [ofxWords.checkNumbered("1042", ""), ofxWords.checkNumbered("1042", "RENT")],
  checkAccount: [ofxWords.checkAccount("5678", "Operating")],
  fileIsFor: [ofxWords.fileIsFor("Operating", "5678")],
  holdsAccounts: [ofxWords.holdsAccounts(["••5678 (checking)", "••9012 (savings)"])],
  sameAccountTwice: [ofxWords.sameAccountTwice("5678")],
  CARD_FILE: [ofxWords.CARD_FILE],
  BANK_FILE: [ofxWords.BANK_FILE],
  notDollars: [ofxWords.notDollars("EUR")],
};

const QUIRK_ROWS: TxnSpec[] = [
  { posted: "20260105", amount: "-42.17", name: "Old Mill Hardware", fitid: "A1" },
  { posted: "20260110", amount: "1500.00", name: "Client deposit", fitid: "A2" },
  { posted: "20260120", amount: "-12.50", name: "Coffee", fitid: "A3" },
];

/** Charges written as money in: an unsigned bank file, or a reversed card file (R10). */
const positiveCharges = (type: string): TxnSpec[] => [
  { posted: "20260105", amount: "25.00", name: "Bookshop", type },
  { posted: "20260106", amount: "30.00", name: "Grocer", type },
  { posted: "20260107", amount: "12.00", name: "Cafe", type },
  { posted: "20260110", amount: "-100.00", name: "Online payment", type: "CREDIT" },
];

/** Made-up bank files with every quirk the reader words: refusals, warnings and rows held for the owner. */
function ofxQuirkFiles(): Uint8Array[] {
  const card = { kind: "card" as const, acctId: "XXXXXXXXXXXX4321" };
  const invest = "<INVSTMTMSGSRSV1><INVSTMTTRNRS><TRNUID>1<INVSTMTRS></INVSTMTRS></INVSTMTTRNRS></INVSTMTMSGSRSV1>";
  const heldRows: TxnSpec[] = [
    ...QUIRK_ROWS,
    { posted: "20260111", amount: "0.00", name: "Zero" },
    { posted: "20260115", amount: "-20.00", name: "Fix", extra: "<CORRECTFITID>A1\n<CORRECTACTION>DELETE" },
    { posted: "20260116", amount: "1,234.56", name: "Fix", extra: "<CORRECTFITID>A2\n<CORRECTACTION>REPLACE" },
    { posted: "20260112", amount: "-40.00", name: "Hotel", extra: "<CURRENCY><CURRATE>1.08<CURSYM>EUR</CURRENCY>" },
  ];
  return [
    ofxFile({ statements: [{ txns: heldRows }] }),
    ofxFile({ statements: [{ txns: QUIRK_ROWS.map((t) => ({ ...t, fitid: "SAME" })) }] }),
    ofxFile({ statements: [{ txns: QUIRK_ROWS, ledgerBal: { amount: "100.00", asOf: "20260313" } }] }),
    ofxFile({ statements: [{ txns: QUIRK_ROWS, ledgerBal: { amount: "100.00", asOf: "20260119" } }] }),
    ofxFile({ statements: [{ txns: QUIRK_ROWS, ledgerBal: { amount: "100.00", asOf: "garbage" } }] }),
    ofxFile({ statements: [{ dtStart: "20260115103000", txns: QUIRK_ROWS.slice(2) }] }),
    ofxFile({
      statements: [{ txns: [...positiveCharges("DEBIT"), { posted: "20260111", amount: "9.00", type: "FEE" }] }],
    }),
    ofxFile({ statements: [{ ...card, txns: positiveCharges("POS") }] }),
    ofxFile({ statements: [{ ...card, txns: QUIRK_ROWS, ledgerBal: { amount: "512.34", asOf: "20260131" } }] }),
    ofxFile({
      statements: [{ txns: QUIRK_ROWS }, { noStmt: true, status: { code: "2000", severity: "ERROR", message: "Bad" } }],
    }),
    ofxFile({
      signOn: { code: "15500", severity: "ERROR", message: "Signon invalid" },
      statements: [{ txns: QUIRK_ROWS }],
    }),
    ofxFile({ signOn: { code: "abc" }, statements: [{ txns: QUIRK_ROWS }] }),
    ofxFile({ statements: [], extraSets: invest }),
    ofxFile({
      statements: [
        {
          txns: [
            { posted: "20260105", amount: "-1.00" },
            { posted: "00000000", amount: "1.00" },
          ],
        },
      ],
    }),
    ofxFile({ statements: [{ txns: [{ posted: "20260105", amount: "1,234.56" }] }] }),
    ofxFile({ statements: [] }),
    ofxFile({ statements: Array.from({ length: MAX_BLOCKS + 1 }, () => ({ txns: QUIRK_ROWS })) }),
    utf8Bytes(sgml1x({ body: "this is not a statement at all" })),
  ];
}

/** What `readOfx` says about the quirk files, by kind: refusals, warnings, held rows and the bank's own errors. */
function ofxReaderTexts(): Record<"reasons" | "warnings" | "mustAcknowledge" | "errors", string[]> {
  const out = {
    reasons: [] as string[],
    warnings: [] as string[],
    mustAcknowledge: [] as string[],
    errors: [] as string[],
  };
  for (const file of ofxQuirkFiles().map(readOfx)) {
    if (file.kind !== "ok") {
      out.reasons.push(file.reason);
      continue;
    }
    for (const block of file.blocks) {
      out.warnings.push(...block.warnings);
      out.mustAcknowledge.push(...block.mustAcknowledge);
      if (block.error !== null) out.errors.push(block.error);
    }
  }
  return out;
}

const AS_OF = "2026-03-31";

let db: BooksDb;
let companyId: string;

/** A line on a bank transaction, and the Checking ledger, from the mini export. */
async function exportFacts(): Promise<{ bankTransactionId: string; checking: string }> {
  const [line] = await db
    .select({ bankTransactionId: journalLines.bankTransactionId })
    .from(journalLines)
    .where(isNotNull(journalLines.bankTransactionId))
    .limit(1);
  const [checking] = await db
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, "1101")));
  if (!line?.bankTransactionId || !checking) throw new Error("mini export changed");
  return { bankTransactionId: line.bankTransactionId, checking: checking.id };
}

/**
 * The Mercury side of the books: a connection, a synced transaction Mercury changed after it was booked, and a
 * statement the books disagree with (the two Mercury cleanup detectors).
 */
async function seedMercury(): Promise<void> {
  const { bankTransactionId, checking } = await exportFacts();
  await db
    .insert(mercuryConnections)
    .values({ companyId, tokenLast4: "1234", status: "connected", syncStart: "2026-01-01" });
  await db.insert(mercuryTransactions).values({
    companyId,
    mercuryId: "mx-changed",
    mercuryAccountId: "m-chk",
    amountCents: -1000n,
    contentHash: "h",
    state: "reviewNeeded",
    bankTransactionId,
    review: { summary: "the amount changed", changes: [] },
  });
  await db.insert(mercuryStatements).values({
    companyId,
    mercuryAccountId: "m-chk",
    endDate: "2026-02-28",
    ledgerId: checking,
    endingCents: 1n,
    expectedCents: 1n,
  });
}

/** Mercury accounts with each account problem Needs you words: refused statements, refused sign, paused, ended. */
async function seedSyncProblems(): Promise<void> {
  const account = async (name: string, kind: "checking" | "creditCard" | "savings") =>
    (await createSourceAccount(db, companyId, { name, kind }, "test")).id;
  const base = { companyId, mapping: "user" as const, status: "active" };
  await db.insert(mercuryAccounts).values([
    {
      ...base,
      mercuryAccountId: "m-ops",
      source: "accounts",
      name: "Ops Checking",
      sourceAccountId: await account("Ops Checking", "checking"),
      cardSign: "asIs",
      cardSignEvidence: [],
    },
    {
      ...base,
      mercuryAccountId: "m-card",
      source: "credit",
      name: "Team Card",
      sourceAccountId: await account("Team Card", "creditCard"),
    },
    {
      ...base,
      mercuryAccountId: "m-paused",
      source: "credit",
      name: "Travel Card",
      sourceAccountId: await account("Travel Card", "creditCard"),
      cardSignEvidence: [],
    },
    {
      ...base,
      mercuryAccountId: "m-ended",
      source: "accounts",
      name: "Old Savings",
      status: "closed",
      sourceAccountId: await account("Old Savings", "savings"),
    },
  ]);
  const unanswered = [
    { mercuryAccountId: "m-ops", step: "statements", code: "BAD_REQUEST" },
    { mercuryAccountId: "m-card", step: "sign", code: "NOT_FOUND" },
  ];
  await db.insert(mercurySyncRuns).values({
    companyId,
    startedAt: new Date("2026-03-30T10:00:00Z"),
    finishedAt: new Date("2026-03-30T10:01:00Z"),
    ok: true,
    counts: { accounts: [], unanswered },
  });
}

/**
 * Names are data, not app words (ruling R11): the mini export's card is "Mercury Credit", and task titles quote entry
 * descriptions. The guard imports a copy with a neutral name, so its allowlist holds only words core writes.
 */
async function neutralNames(dir: string): Promise<void> {
  const files = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const f of files.filter((e) => e.isFile())) {
    const path = join(f.parentPath, f.name);
    await writeFile(path, (await readFile(path, "utf8")).replaceAll("Mercury Credit", "Summit card"));
  }
}

beforeAll(async () => {
  db = await newTestDb();
  ({ id: companyId } = await createCompany(db, { name: "Mini working", booksStartDate: "2025-01-01" }));
  await withFixtureCopy(neutralNames, (exportDir) =>
    importMercuryExport(db, { exportDir, companyId, mode: "working", actor: "test" }).then(() => undefined),
  );
  await seedMercury();
  await seedSyncProblems();
});
afterAll(async () => {
  await closeDatabase(db);
});

describe("words core writes for the owner", () => {
  it("has nothing left to fix: every source is plain", () => {
    expect(CORE_STILL_TO_FIX).toEqual({});
  });

  it("cleanup task titles (tasks)", async () => {
    const { open } = await detectCleanupTasks(db, companyId, { asOf: AS_OF });
    // Every detector raised its task, so every title template is checked.
    expect(new Set(open.map((t) => t.kind)).size).toBe(6);
    expectPlain(
      "tasks",
      open.map((t) => t.title),
    );
  });

  it("Needs you items (needsYou)", async () => {
    const { items } = await needsYou(db, companyId, AS_OF);
    const texts = items.flatMap((i) => {
      if (i.kind === "syncProblem") return [i.message];
      if (i.kind === "toFix") return [i.title];
      return [];
    });
    expect(items.filter((i) => i.kind === "syncProblem")).toHaveLength(4);
    expectPlain("needsYou", texts);
  });

  it("year-end checklist labels and details (yearEnd)", async () => {
    const { items } = await yearEndChecklist(db, companyId, { taxYear: 2026, today: AS_OF });
    expectPlain(
      "yearEnd",
      items.flatMap((i) => [i.label, i.detail]),
    );
  });

  it("close checklist labels, and why a close is blocked (close)", async () => {
    const { items } = await closeChecklist(db, companyId, "2026-02-28", { today: AS_OF });
    expectPlain("close", [...items.map((i) => i.label), new CloseBlockedError(items).message]);
  });

  it("import messages: rows a lock catches, and a statement that can't be added yet (importGate)", async () => {
    const sourceAccountId = (await createSourceAccount(db, companyId, { name: "Spare", kind: "checking" }, "test")).id;
    const { batchId } = await stageRows(
      db,
      companyId,
      {
        sourceAccountId,
        statementKind: "bank",
        format: "csv",
        extractor: "csv",
        rows: [
          {
            index: 0,
            date: "2026-03-02",
            description: "COFFEE",
            amountCents: -500n,
            runningBalanceCents: null,
            bankRef: null,
            page: null,
          },
        ],
        balances: {
          periodStart: "2026-03-01",
          periodEnd: "2026-03-31",
          beginningCents: 0n,
          endingCents: 999n,
          source: "file",
        },
      },
      "test",
    );
    const blocked = await postBatch(db, companyId, batchId, "test").then(
      () => "",
      (e: Error) => e.message,
    );
    expect(blocked).not.toBe("");
    expectPlain("importGate", [...newlyHeldWarnings(1), ...newlyHeldWarnings(2), blocked]);
  });

  it("the bank-file reader's words are plain (ofx)", () => {
    expect(Object.keys(OFX_BUILDERS).sort()).toEqual(Object.keys(ofxWords).sort());
    const read = ofxReaderTexts();
    // Each quirk file reaches the path it was written for, so the guard below scans the reader's real output.
    expect(read.warnings).toEqual(
      expect.arrayContaining([
        ofxWords.noAmountSkipped("2026-01-11"),
        ofxWords.REUSED_IDS,
        ofxWords.balanceAfterStatement("2026-03-13"),
        ofxWords.balanceBeforeLastRow("2026-01-19"),
        ofxWords.UNREADABLE_BALANCE_DATE,
        ofxWords.startsPartWay("2026-01-15"),
        ofxWords.SIGNS_LOOK_WRONG,
        ofxWords.CARD_SIGNS_REVERSED,
        ofxWords.CARD_BALANCE_POSITIVE,
      ]),
    );
    expect(read.mustAcknowledge).toEqual([
      ofxWords.correctionHeld("DELETE", "2026-01-15", -2000n),
      ofxWords.correctionHeld("REPLACE", "2026-01-16", null),
      ofxWords.otherCurrencyHeld("2026-01-12", "EUR"),
    ]);
    expect(read.errors).toEqual([ofxWords.bankSays("Bad")]);
    expect(read.reasons).toEqual(
      expect.arrayContaining([
        ofxWords.bankSays("Signon invalid"),
        ofxWords.bankError("abc"),
        ofxWords.INVESTMENT_FILE,
        ofxWords.unreadableDate(2),
        ofxWords.NO_STATEMENTS,
        ofxWords.TOO_MANY_ACCOUNTS,
      ]),
    );
    expect(read.reasons.some((r) => r.startsWith("Transaction 1: "))).toBe(true);
    const texts = [...Object.values(OFX_BUILDERS).flat(), NO_STATEMENT_MESSAGE, ...Object.values(read).flat()];
    expectPlain("ofx", texts);
    expect(bareOfx(["Your OFX file", "your bank's file (.qbo, .ofx)"])).toEqual(["Your OFX file"]);
    expect(bareOfx(texts)).toEqual([]);
  });
});
