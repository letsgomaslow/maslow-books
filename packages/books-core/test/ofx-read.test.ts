import { describe, expect, it } from "vitest";
import * as words from "../src/import/ofx/messages.ts";
import { type OfxBlock, type OfxFile, readOfx } from "../src/import/ofx/read.ts";
import { type OfxBodySpec, ofxFile, type StmtSpec, sgml1x, type TxnSpec, utf8Bytes } from "./ofx-fixtures.ts";

function blocksOf(file: OfxFile): OfxBlock[] {
  if (file.kind !== "ok") throw new Error(`expected ok, got ${file.kind}: ${file.reason}`);
  return file.blocks;
}

/** The only block of a one-statement file. */
function one(spec: StmtSpec, body: Partial<OfxBodySpec> = {}): OfxBlock {
  const blocks = blocksOf(readOfx(ofxFile({ statements: [spec], ...body })));
  expect(blocks).toHaveLength(1);
  const [block] = blocks;
  if (!block) throw new Error("no block");
  return block;
}

const THREE: TxnSpec[] = [
  { posted: "20260105", amount: "-42.17", name: "Old Mill Hardware", fitid: "A1" },
  { posted: "20260110", amount: "1500.00", name: "Client deposit", fitid: "A2" },
  { posted: "20260120", amount: "-12.50", name: "Coffee", fitid: "A3" },
];
const FITTING = { amount: "2445.33", asOf: "20260120" };

describe("readOfx: basic files", () => {
  for (const style of ["sgml", "xml"] as const) {
    it(`reads a ${style} bank file into one block`, () => {
      const block = one({ txns: THREE, ledgerBal: FITTING }, { style });
      expect(block.kind).toBe("bank");
      expect(block.acctId).toBe("000012345678");
      expect(block.last4).toBe("5678");
      expect(block.acctType).toBe("CHECKING");
      expect(block.institution).toBe("999999999");
      expect(block.error).toBeNull();
      expect(block.currency).toBe("USD");
      expect(block.rows).toEqual([
        {
          index: 0,
          date: "2026-01-05",
          description: "Old Mill Hardware",
          amountCents: -4217n,
          runningBalanceCents: null,
          bankRef: "ofx:A1",
          page: null,
        },
        {
          index: 1,
          date: "2026-01-10",
          description: "Client deposit",
          amountCents: 150000n,
          runningBalanceCents: null,
          bankRef: "ofx:A2",
          page: null,
        },
        {
          index: 2,
          date: "2026-01-20",
          description: "Coffee",
          amountCents: -1250n,
          runningBalanceCents: null,
          bankRef: "ofx:A3",
          page: null,
        },
      ]);
      expect(block.balances).toEqual({
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
        beginningCents: null,
        endingCents: 244533n,
        source: "file",
      });
      expect(block.warnings).toEqual([]);
      expect(block.mustAcknowledge).toEqual([]);
      expect(block.ledgerBalAsOf).toBe("2026-01-20");
    });
  }
});

describe("readOfx: descriptions (R11)", () => {
  const described = (t: Omit<TxnSpec, "posted" | "amount">): string | undefined =>
    one({ txns: [{ posted: "20260105", amount: "-1.00", ...t }] }).rows[0]?.description;

  it("joins NAME and MEMO, dropping a MEMO the NAME already says", () => {
    expect(described({ name: "PURCHASE", memo: "Old Mill Hardware" })).toBe("PURCHASE · Old Mill Hardware");
    expect(described({ name: "Old Mill  Hardware", memo: "old mill hardware" })).toBe("Old Mill  Hardware");
    expect(described({ name: "OLD MILL HARDWARE #12", memo: "Old Mill Hardware" })).toBe("OLD MILL HARDWARE #12");
  });

  it("prefers EXTDNAME to a cut-off NAME, and reads PAYEE/NAME", () => {
    const name = "THE RIVERBEND FEED AND SUPPLY CO".slice(0, 32);
    expect(described({ name, extdName: "The Riverbend Feed and Supply Company" })).toBe(
      "The Riverbend Feed and Supply Company",
    );
    expect(described({ payeeName: "Lakeside Utilities" })).toBe("Lakeside Utilities");
  });

  it("puts the check number first", () => {
    expect(described({ checkNum: "1042" })).toBe("Check 1042");
    expect(described({ checkNum: "1042", name: "RENT" })).toBe("Check 1042 · RENT");
  });

  it("says the type in words when there is nothing else", () => {
    expect(described({ type: "FEE" })).toBe("Bank fee");
    expect(described({ type: "INT" })).toBe("Interest");
    expect(described({ type: "POS" })).toBe("Bank transaction");
  });
});

describe("readOfx: rows left out (R13)", () => {
  it("ignores pending transactions", () => {
    const block = one({ txns: THREE, pending: [{ posted: "20260125", amount: "-9.99", name: "Pending" }] });
    expect(block.rows.map((r) => r.description)).toEqual(["Old Mill Hardware", "Client deposit", "Coffee"]);
    expect(block.warnings).toEqual([]);
  });

  it("skips zero and null amounts and names them", () => {
    const block = one({
      txns: [
        ...THREE,
        { posted: "20260111", amount: "0.00", name: "Zero" },
        { posted: "20260112", amount: "null", name: "Nothing" },
      ],
    });
    expect(block.rows).toHaveLength(3);
    expect(block.warnings).toEqual([words.noAmountSkipped("2026-01-11"), words.noAmountSkipped("2026-01-12")]);
    expect(block.warnings[0]).toContain("Jan 11, 2026");
  });

  for (const style of ["sgml", "xml"] as const) {
    it(`skips a blank amount like a missing one (${style})`, () => {
      const block = one({ txns: [...THREE, { posted: "20260113", amount: "  ", name: "Blank" }] }, { style });
      expect(block.rows).toHaveLength(3);
      expect(block.warnings).toEqual([words.noAmountSkipped("2026-01-13")]);
    });
  }

  it("holds a correction whose amount can't be read, instead of refusing the file", () => {
    const correction: TxnSpec = {
      posted: "20260115",
      amount: "1,234.56",
      name: "Fix",
      extra: "<CORRECTFITID>A1\n<CORRECTACTION>REPLACE",
    };
    const block = one({ txns: [...THREE, correction] });
    expect(block.rows).toHaveLength(3);
    expect(block.mustAcknowledge).toEqual([words.correctionHeld("REPLACE", "2026-01-15", null)]);
  });

  it("holds a correction for the owner", () => {
    const correction: TxnSpec = {
      posted: "20260115",
      amount: "-20.00",
      name: "Fix",
      extra: "<CORRECTFITID>A1\n<CORRECTACTION>DELETE",
    };
    const block = one({ txns: [...THREE, correction] });
    expect(block.rows).toHaveLength(3);
    expect(block.mustAcknowledge).toEqual([words.correctionHeld("DELETE", "2026-01-15", -2000n)]);
    expect(block.mustAcknowledge[0]).toBe(
      "The bank's file corrects an earlier transaction (DELETE, Jan 15, 2026, -$20.00). Check it by hand.",
    );
  });
});

describe("readOfx: transaction ids (R8)", () => {
  it("drops every id in a block that repeats one", () => {
    const txns = THREE.map((t) => ({ ...t, fitid: "SAME" }));
    const block = one({ txns });
    expect(block.rows.map((r) => r.bankRef)).toEqual([null, null, null]);
    expect(block.warnings).toEqual([words.REUSED_IDS]);
  });

  it("checks for repeats per block, not per file", () => {
    const numbered = THREE.map((t, i) => ({ ...t, fitid: String(i + 1) }));
    const blocks = blocksOf(
      readOfx(
        ofxFile({
          statements: [{ txns: numbered }, { acctId: "000098769012", acctType: "SAVINGS", txns: numbered }],
        }),
      ),
    );
    for (const b of blocks) expect(b.rows.map((r) => r.bankRef)).toEqual(["ofx:1", "ofx:2", "ofx:3"]);
    expect(blocks.flatMap((b) => b.warnings)).toEqual([]);
  });

  it("gives a missing or blank FITID no id, and keeps the others", () => {
    const [a, b, c] = THREE;
    if (!a || !b || !c) throw new Error("fixture");
    const block = one({ txns: [{ ...a, fitid: null }, { ...b, fitid: "  " }, c] });
    expect(block.rows.map((r) => r.bankRef)).toEqual([null, null, "ofx:A3"]);
    expect(block.warnings).toEqual([]);
  });
});

describe("readOfx: other currencies (R13, R15)", () => {
  it("holds a row in another currency and reads the rest", () => {
    const euro: TxnSpec = {
      posted: "20260112",
      amount: "-40.00",
      name: "Hotel",
      extra: "<CURRENCY><CURRATE>1.08<CURSYM>EUR</CURRENCY>",
    };
    const block = one({ txns: [...THREE, euro] });
    expect(block.rows).toHaveLength(3);
    expect(block.mustAcknowledge).toEqual([words.otherCurrencyHeld("2026-01-12", "EUR")]);
  });

  it("reads a row with ORIGCURRENCY as written", () => {
    const orig: TxnSpec = {
      posted: "20260112",
      amount: "-43.20",
      name: "Hotel",
      extra: "<ORIGCURRENCY><CURRATE>1.08<CURSYM>EUR</ORIGCURRENCY>",
    };
    const block = one({ txns: [orig] });
    expect(block.rows.map((r) => r.amountCents)).toEqual([-4320n]);
    expect(block.mustAcknowledge).toEqual([]);
  });

  it("reads a row whose CURRENCY is the statement's own currency as a normal row", () => {
    const usd = (cursym: string): TxnSpec => ({
      posted: "20260112",
      amount: "-40.00",
      name: "Hotel",
      extra: `<CURRENCY><CURRATE>1.0<CURSYM>${cursym}</CURRENCY>`,
    });
    const block = one({ txns: [usd(" usd ")] });
    expect(block.rows.map((r) => r.amountCents)).toEqual([-4000n]);
    expect(block.mustAcknowledge).toEqual([]);
    const euros = one({ txns: [usd("EUR"), usd("USD")], curdef: "EUR" });
    expect(euros.rows).toHaveLength(1);
    expect(euros.mustAcknowledge).toEqual([words.otherCurrencyHeld("2026-01-12", "USD")]);
  });

  it("never puts a long or odd currency code from the file in a sentence", () => {
    const odd: TxnSpec = {
      posted: "20260112",
      amount: "-40.00",
      extra: `<CURRENCY><CURRATE>1.0<CURSYM>${"X".repeat(4096)}</CURRENCY>`,
    };
    const [held] = one({ txns: [odd] }).mustAcknowledge;
    expect(held).toBe(words.otherCurrencyHeld("2026-01-12", "?"));
    expect(held).toContain("in another currency. Add it by hand in dollars.");
    expect(held).not.toContain("XXXX");
    expect(words.notDollars("Z".repeat(4096))).toBe(
      "This statement is in another currency, not US dollars. Only dollar statements can be brought in.",
    );
  });

  it("reads CURDEF, defaulting to USD", () => {
    expect(one({ txns: THREE, curdef: " eur " }).currency).toBe("EUR");
    expect(one({ txns: THREE, curdef: null }).currency).toBe("USD");
  });
});

describe("readOfx: card files (R10)", () => {
  const card = (txns: TxnSpec[], ledgerBal: StmtSpec["ledgerBal"] = null): OfxBlock =>
    one({ kind: "card", acctId: "XXXXXXXXXXXX4321", txns, ledgerBal }, { intuBid: "12345" });

  it("keeps card rows as written, with no sign warning", () => {
    const block = card([
      { posted: "20260105", amount: "-25.00", name: "Bookshop", type: "DEBIT" },
      { posted: "20260110", amount: "100.00", name: "Payment thank you", type: "PAYMENT" },
    ]);
    expect(block.kind).toBe("card");
    expect(block.last4).toBe("4321");
    expect(block.acctType).toBeNull();
    expect(block.institution).toBe("12345");
    expect(block.rows.map((r) => r.amountCents)).toEqual([-2500n, 10000n]);
    expect(block.warnings).toEqual([]);
  });

  it("never warns on a correct card file of mostly payments", () => {
    const pay = (d: string): TxnSpec => ({ posted: d, amount: "100.00", name: "Payment", type: "PAYMENT" });
    const block = card([
      pay("20260102"),
      pay("20260109"),
      pay("20260116"),
      pay("20260123"),
      { posted: "20260105", amount: "-25.00", name: "Bookshop", type: "DEBIT" },
    ]);
    expect(block.warnings).toEqual([]);
  });

  it("never warns on refunds and charges", () => {
    const block = card([
      { posted: "20260105", amount: "-25.00", name: "Bookshop", type: "DEBIT" },
      { posted: "20260106", amount: "-30.00", name: "Grocer", type: "DEBIT" },
      { posted: "20260107", amount: "-12.00", name: "Cafe", type: "DEBIT" },
      { posted: "20260108", amount: "25.00", name: "Bookshop refund", type: "CREDIT" },
    ]);
    expect(block.warnings).toEqual([]);
  });

  it("turns a negative balance into the amount owed", () => {
    const block = card([{ posted: "20260105", amount: "-25.00", name: "Bookshop" }], {
      amount: "-512.34",
      asOf: "20260131",
    });
    expect(block.balances.endingCents).toBe(51234n);
    expect(block.warnings).toEqual([]);
  });

  it("warns, never flips, when charges show as money in", () => {
    const block = card([
      { posted: "20260105", amount: "25.00", name: "Bookshop", type: "POS" },
      { posted: "20260106", amount: "30.00", name: "Grocer", type: "POS" },
      { posted: "20260107", amount: "12.00", name: "Cafe", type: "POS" },
      { posted: "20260110", amount: "-100.00", name: "Online payment", type: "CREDIT" },
    ]);
    expect(block.rows.map((r) => r.amountCents)).toEqual([2500n, 3000n, 1200n, -10000n]);
    expect(block.warnings).toEqual([words.CARD_SIGNS_REVERSED]);
  });

  it("gives a reversed card file with DEBIT charges the card's warning only", () => {
    const block = card([
      { posted: "20260105", amount: "25.00", name: "Bookshop", type: "DEBIT" },
      { posted: "20260106", amount: "30.00", name: "Grocer", type: "DEBIT" },
      { posted: "20260107", amount: "12.00", name: "Cafe", type: "DEBIT" },
      { posted: "20260110", amount: "-100.00", name: "Payment thank you", type: "PAYMENT" },
    ]);
    expect(block.rows.map((r) => r.amountCents)).toEqual([2500n, 3000n, 1200n, -10000n]);
    expect(block.warnings).toEqual([words.CARD_SIGNS_REVERSED]);
  });

  it("keeps a positive card balance, with a warning, either way", () => {
    const rows: TxnSpec[] = [{ posted: "20260105", amount: "-25.00", name: "Bookshop" }];
    const owed = card(rows, { amount: "512.34", asOf: "20260131" });
    expect(owed.balances.endingCents).toBe(51234n);
    expect(owed.warnings).toEqual([words.CARD_BALANCE_POSITIVE]);
    const inCredit = card(rows, { amount: "+50.00", asOf: "20260131" });
    expect(inCredit.balances.endingCents).toBe(5000n);
    expect(inCredit.warnings).toEqual([words.CARD_BALANCE_POSITIVE]);
  });
});

describe("readOfx: unsigned bank files (R10)", () => {
  const unsigned = (n: number): TxnSpec[] => [
    ...Array.from({ length: n }, (_, i) => ({
      posted: `2026010${i + 2}`,
      amount: `${10 + i}.00`,
      name: `Shop ${i}`,
      type: "DEBIT",
    })),
    { posted: "20260115", amount: "500.00", name: "Deposit", type: "DEP" },
  ];

  it("warns when most money-out rows are positive", () => {
    const block = one({ txns: unsigned(3) });
    expect(block.rows.every((r) => r.amountCents > 0n)).toBe(true);
    expect(block.warnings).toEqual([words.SIGNS_LOOK_WRONG]);
  });

  it("needs at least 3 typed rows", () => {
    expect(one({ txns: unsigned(2) }).warnings).toEqual([]);
  });

  it("'most' is strictly more than half: 2 positive of 4 money-out rows don't warn", () => {
    const half = [
      ...unsigned(2),
      { posted: "20260116", amount: "-20.00", name: "Shop 8", type: "DEBIT" },
      { posted: "20260117", amount: "-21.00", name: "Shop 9", type: "DEBIT" },
    ];
    expect(one({ txns: half }).warnings).toEqual([]);
  });
});

describe("readOfx: balances (R3, R4)", () => {
  it("drops a balance dated after the statement ends", () => {
    const block = one({ txns: THREE, ledgerBal: { amount: "100.00", asOf: "20260313" } });
    expect(block.balances.endingCents).toBeNull();
    expect(block.balances.source).toBeNull();
    expect(block.warnings).toEqual([words.balanceAfterStatement("2026-03-13")]);
  });

  it("drops a balance dated before the last transaction", () => {
    const block = one({ txns: THREE, ledgerBal: { amount: "100.00", asOf: "20260119" } });
    expect(block.balances.endingCents).toBeNull();
    expect(block.warnings).toEqual([words.balanceBeforeLastRow("2026-01-19")]);
  });

  it("says why when the balance date can't be read", () => {
    const block = one({ txns: THREE, ledgerBal: { amount: "100.00", asOf: "garbage" } });
    expect(block.balances.endingCents).toBeNull();
    expect(block.warnings).toEqual([words.UNREADABLE_BALANCE_DATE]);
  });

  it("reads the balance of a statement with no rows", () => {
    const block = one({ txns: [], ledgerBal: { amount: "100.00", asOf: "20260131" } });
    expect(block.rows).toEqual([]);
    expect(block.balances).toMatchObject({ periodStart: "2026-01-01", periodEnd: "2026-01-31", endingCents: 10000n });
  });

  it("leaves the balances to the owner on a mid-day start", () => {
    const block = one({ dtStart: "20260115103000", txns: THREE.slice(2), ledgerBal: FITTING });
    expect(block.startsMidDay).toBe(true);
    expect(block.balances.endingCents).toBeNull();
    expect(block.warnings).toEqual([words.startsPartWay("2026-01-15")]);
  });

  it("reads a file that stamps every date at noon GMT", () => {
    const noon = (d: string): string => `${d}120000[0:GMT]`;
    const block = one({
      dtStart: noon("20260101"),
      dtEnd: noon("20260131"),
      txns: THREE.map((t) => ({ ...t, posted: noon(t.posted) })),
      ledgerBal: { amount: FITTING.amount, asOf: noon("20260120") },
    });
    expect(block.startsMidDay).toBe(false);
    expect(block.balances.endingCents).toBe(244533n);
    expect(block.warnings).toEqual([]);
  });

  it("drops a balance taken later on an exclusive DTEND's day", () => {
    const block = one({ txns: THREE, ledgerBal: { amount: "100.00", asOf: "20260201083000" } });
    expect(block.balances.endingCents).toBeNull();
    expect(block.warnings).toEqual([words.balanceAfterStatement("2026-02-01")]);
  });

  it("reads a date-only DTEND as exclusive (R18, pinned)", () => {
    const block = one({ dtEnd: "20260131", txns: THREE, ledgerBal: { amount: "100.00", asOf: "20260131" } });
    expect(block.balances.endingCents).toBe(10000n);
    expect(block.balances.periodEnd).toBe("2026-01-30");
  });

  it("treats local midnight written in GMT as a mid-day start (R20, pinned)", () => {
    const block = one({
      dtStart: "20260101050000[0:GMT]",
      dtEnd: "20260201050000[0:GMT]",
      txns: THREE.map((t) => ({ ...t, posted: `${t.posted}000000` })),
      ledgerBal: { amount: "100.00", asOf: "20260201050000[0:GMT]" },
    });
    expect(block.startsMidDay).toBe(true);
    expect(block.warnings).toEqual([words.startsPartWay("2026-01-01")]);
    expect(block.balances.periodEnd).toBe("2026-02-01");
    expect(block.balances.endingCents).toBeNull();
  });

  it("treats bounds stamped with the download time as a mid-day start (R20)", () => {
    const block = one({
      dtStart: "20260101143212",
      dtEnd: "20260131143212",
      txns: THREE.map((t) => ({ ...t, posted: `${t.posted}120000` })),
      ledgerBal: FITTING,
    });
    expect(block.startsMidDay).toBe(true);
    expect(block.warnings).toEqual([words.startsPartWay("2026-01-01")]);
  });

  it("takes the period from the rows when the list has no dates (R3)", () => {
    const block = one({ dtStart: null, dtEnd: null, txns: THREE });
    expect(block.balances).toMatchObject({ periodStart: "2026-01-05", periodEnd: "2026-01-20" });
  });

  it("has no period and no balances with no rows and no dates", () => {
    const block = one({ dtStart: null, dtEnd: null, txns: [], ledgerBal: FITTING });
    expect(block.balances).toEqual({
      periodStart: null,
      periodEnd: null,
      beginningCents: null,
      endingCents: null,
      source: null,
    });
  });
});

describe("readOfx: several blocks", () => {
  it("reads a two-account bank file in file order", () => {
    const blocks = blocksOf(
      readOfx(
        ofxFile({
          statements: [{ txns: THREE }, { acctId: "000098769012", acctType: "SAVINGS", txns: THREE.slice(0, 1) }],
        }),
      ),
    );
    expect(blocks.map((b) => [b.kind, b.last4, b.acctType, b.rows.length])).toEqual([
      ["bank", "5678", "CHECKING", 3],
      ["bank", "9012", "SAVINGS", 1],
    ]);
  });

  it("reads a bank and a card statement from one file", () => {
    const blocks = blocksOf(
      readOfx(ofxFile({ statements: [{ txns: THREE }, { kind: "card", acctId: "000044443333", txns: THREE }] })),
    );
    expect(blocks.map((b) => b.kind)).toEqual(["bank", "card"]);
  });

  it("reads a credit line held in BANKACCTFROM as a bank block (R15)", () => {
    expect(one({ acctType: "CREDITLINE", txns: THREE }).kind).toBe("bank");
  });
});

describe("readOfx: STATUS (R14)", () => {
  it("gives an error block its kind from its message set", () => {
    const blocks = blocksOf(
      readOfx(
        ofxFile({
          statements: [
            { txns: THREE },
            { noStmt: true, status: { code: "2000", severity: "ERROR", message: "General error" } },
          ],
        }),
      ),
    );
    expect(blocks).toHaveLength(2);
    const [good, bad] = blocks;
    expect(good?.error).toBeNull();
    expect(bad).toMatchObject({ kind: "bank", acctId: null, last4: null, rows: [] });
    expect(bad?.error).toBe(words.bankSays("General error"));
    const cardError = blocksOf(
      readOfx(ofxFile({ statements: [{ kind: "card", noStmt: true, status: { code: "2000", severity: "ERROR" } }] })),
    );
    expect(cardError.map((b) => [b.kind, b.error])).toEqual([["card", words.bankError("2000")]]);
  });

  it("cuts a long message from the bank short", () => {
    const message = "M".repeat(4096);
    const file = readOfx(ofxFile({ signOn: { code: "15500", severity: "ERROR", message }, statements: [] }));
    if (file.kind === "ok") throw new Error("expected a refusal");
    expect(file.reason.length).toBeLessThan(240);
    expect(file.reason).toBe(`Your bank's file says: ${"M".repeat(199)}…`);
  });

  it("cuts a long account type short, so a list of accounts stays short", () => {
    expect(one({ txns: THREE, acctType: "a".repeat(4096) }).acctType).toBe("A".repeat(12));
  });

  it("refuses a file whose sign-on failed, with the bank's words", () => {
    const file = readOfx(
      ofxFile({
        signOn: { code: "15500", severity: "ERROR", message: "Signon invalid" },
        statements: [{ txns: THREE }],
      }),
    );
    expect(file).toEqual({ kind: "unreadable", reason: "Your bank's file says: Signon invalid" });
  });

  it("reads a sign-on with an informational code", () => {
    for (const code of ["1", "15000"]) {
      const file = readOfx(ofxFile({ signOn: { code, severity: "INFO" }, statements: [{ txns: THREE }] }));
      expect(file.kind).toBe("ok");
    }
  });

  it("doesn't throw on a code that isn't a number", () => {
    expect(() =>
      readOfx(ofxFile({ signOn: { code: "OK", severity: "INFO" }, statements: [{ txns: THREE }] })),
    ).not.toThrow();
    const noSeverity = readOfx(ofxFile({ signOn: { code: "abc" }, statements: [{ txns: THREE }] }));
    expect(noSeverity).toEqual({ kind: "unreadable", reason: words.bankError("abc") });
  });
});

describe("readOfx: files it can't read", () => {
  it("refuses an investment statement (R15)", () => {
    const invest = "<INVSTMTMSGSRSV1><INVSTMTTRNRS><TRNUID>1<INVSTMTRS></INVSTMTRS></INVSTMTTRNRS></INVSTMTMSGSRSV1>";
    expect(readOfx(ofxFile({ statements: [], extraSets: invest }))).toEqual({
      kind: "unrecognized",
      reason: words.INVESTMENT_FILE,
    });
  });

  it("reads an empty transaction list", () => {
    const block = one({ txns: [] });
    expect(block.rows).toEqual([]);
  });

  it("reads a statement with no transaction list at all", () => {
    for (const ledgerBal of [FITTING, null]) {
      const block = one({ noTranList: true, ledgerBal });
      expect(block.rows).toEqual([]);
      expect(block.balances).toEqual({
        periodStart: null,
        periodEnd: null,
        beginningCents: null,
        endingCents: null,
        source: null,
      });
    }
  });

  it("refuses a bad date, naming the transaction", () => {
    const [a, b] = THREE;
    if (!a || !b) throw new Error("fixture");
    const file = readOfx(ofxFile({ statements: [{ txns: [a, { ...b, posted: "00000000" }] }] }));
    expect(file).toEqual({ kind: "unreadable", reason: words.unreadableDate(2) });
  });

  it("refuses an amount it can't read, naming the transaction", () => {
    const file = readOfx(ofxFile({ statements: [{ txns: [{ posted: "20260105", amount: "1,234.56" }] }] }));
    expect(file.kind).toBe("unreadable");
    if (file.kind !== "ok") expect(file.reason).toMatch(/^Transaction 1: /);
  });

  it("refuses garbage after a valid header", () => {
    const file = readOfx(utf8Bytes(sgml1x({ body: "this is not a statement at all" })));
    expect(file.kind).toBe("unreadable");
  });

  it("refuses an OFX body with no statement in it", () => {
    expect(readOfx(ofxFile({ statements: [] }))).toEqual({ kind: "unreadable", reason: words.NO_STATEMENTS });
  });
});

describe("readOfx: extras", () => {
  it("takes a card's institution from INTU.BID", () => {
    const block = one({ kind: "card", txns: THREE }, { intuBid: "12345", fi: { org: "Made Up Bank", fid: "777" } });
    expect(block.institution).toBe("12345");
  });

  it("falls back to FI/FID, then FI/ORG", () => {
    expect(one({ kind: "card", txns: THREE }, { fi: { org: "Made Up Bank", fid: "777" } }).institution).toBe("777");
    expect(one({ kind: "card", txns: THREE }, { fi: { org: "Made Up Bank" } }).institution).toBe("Made Up Bank");
    expect(one({ kind: "card", txns: THREE }).institution).toBe("");
  });

  it("reads the last 4 of a masked account id", () => {
    expect(one({ acctId: "XXXXXX1234", txns: THREE }).last4).toBe("1234");
  });
});
