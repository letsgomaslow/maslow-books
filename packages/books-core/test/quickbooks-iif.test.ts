import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STARTER_CHART } from "../src/chart/starter.ts";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { createDemoBusiness } from "../src/demo/seed.ts";
import { accountTotals, loadQuickBooksEntries } from "../src/export/quickbooks/entries.ts";
import { iifField, iifFile } from "../src/export/quickbooks/iif.ts";
import { quickBooksAccounts } from "../src/export/quickbooks/names.ts";
import { type QbAccount, type QbEntry, usDate } from "../src/export/quickbooks/types.ts";
import { createFileStore } from "../src/files/store.ts";
import type { Cents } from "../src/money.ts";
import { type LedgerRecord, loadLedgers } from "../src/reports/activity.ts";
import { newTestDb } from "./helpers.ts";

/** A full ledger row with every field defaulted; the id is `L{sortCode}`. */
function ledger(over: Partial<LedgerRecord> & Pick<LedgerRecord, "sortCode" | "name">): LedgerRecord {
  return {
    id: `L${over.sortCode}`,
    companyId: "c1",
    type: "asset",
    subType: "currentAssets",
    normalSide: "debit",
    parentId: null,
    requiredPurpose: null,
    financialAccountType: null,
    isRequired: false,
    reportCashFlow: false,
    archived: false,
    extBooksId: null,
    openingBalanceCents: 0n,
    taxCategory: null,
    ...over,
  };
}

/** The starter chart plus one bank under `10000`, shaped like `LEDGER_PLACEMENT`. */
function smallChart(): LedgerRecord[] {
  const starter = STARTER_CHART.map((s) =>
    ledger({
      sortCode: s.sortCode,
      name: s.name,
      type: s.type,
      subType: s.subType,
      normalSide: s.normalSide,
      requiredPurpose: s.requiredPurpose ?? null,
      taxCategory: s.taxCategory,
    }),
  );
  const bank = ledger({
    sortCode: "1101",
    name: "Everyday Checking",
    financialAccountType: "bankAccount",
    parentId: "L10000",
    reportCashFlow: true,
  });
  return [...starter, bank];
}

const line = (ledgerId: string, amountCents: Cents, memo: string | null = null) => ({ ledgerId, amountCents, memo });

const SMALL_ENTRIES: QbEntry[] = [
  {
    entryId: "e1",
    date: "2026-01-05",
    description: "Coffee",
    journalNo: "MB2601-0001",
    reviewed: true,
    lines: [line("L55500", 450n), line("L1101", -450n, 'Tab\there "quoted"')],
  },
  {
    entryId: "e2",
    date: "2026-01-09",
    description: "Refund",
    journalNo: "MB2601-0002",
    reviewed: false,
    lines: [line("L41250", 3000n, "Café — “Main”"), line("L1101", -2500n, '=HYPERLINK("x")'), line("L55500", -500n)],
  },
];

const smallAccounts = (): QbAccount[] => quickBooksAccounts(smallChart(), new Set(["L1101", "L55500", "L41250"]));

const GOLDEN = [
  "!ACCNT\tNAME\tACCNTTYPE\tDESC\tACCNUM",
  "ACCNT\tCash and Cash Equivalents\tBANK\t\t10000",
  "ACCNT\tCash and Cash Equivalents:Everyday Checking\tBANK\t\t1101",
  "ACCNT\tServices Revenue - Refunds\tINC\t\t41250",
  "ACCNT\tMeals\tEXP\t\t55500",
  "!TRNS\tTRNSID\tTRNSTYPE\tDATE\tACCNT\tNAME\tAMOUNT\tDOCNUM\tMEMO",
  "!SPL\tSPLID\tTRNSTYPE\tDATE\tACCNT\tNAME\tAMOUNT\tDOCNUM\tMEMO",
  "!ENDTRNS",
  "TRNS\t\tGENERAL JOURNAL\t01/05/2026\tMeals\t\t4.50\tMB2601-0001\tCoffee",
  "SPL\t\tGENERAL JOURNAL\t01/05/2026\tCash and Cash Equivalents:Everyday Checking\t\t-4.50\tMB2601-0001\tTab here 'quoted'",
  "ENDTRNS",
  "TRNS\t\tGENERAL JOURNAL\t01/09/2026\tServices Revenue - Refunds\t\t30.00\tMB2601-0002\tCafe - 'Main'",
  "SPL\t\tGENERAL JOURNAL\t01/09/2026\tCash and Cash Equivalents:Everyday Checking\t\t-25.00\tMB2601-0002\t'=HYPERLINK('x')",
  "SPL\t\tGENERAL JOURNAL\t01/09/2026\tMeals\t\t-5.00\tMB2601-0002\tRefund",
  "ENDTRNS",
].join("\r\n");

/** `-1234.50` → `-123450n`, the same rule as `centsOf` in the e2e taxes spec. */
function centsOf(text: string): Cents {
  const m = /^(-?)(\d+)\.(\d{2})$/.exec(text);
  if (!m) throw new Error(`no amount in "${text}"`);
  const cents = BigInt(`${m[2] ?? ""}${m[3] ?? ""}`);
  return m[1] === "-" ? -cents : cents;
}

const rowsOf = (iif: string): string[][] =>
  iif
    .split("\r\n")
    .filter((l) => l !== "")
    .map((l) => l.split("\t"));

/** Each TRNS…ENDTRNS block as its rows (`TRNS` first, then `SPL`s). */
function blocksOf(iif: string): string[][][] {
  const blocks: string[][][] = [];
  let current: string[][] = [];
  for (const row of rowsOf(iif)) {
    if (row[0] === "TRNS") current = [row];
    else if (row[0] === "SPL") current.push(row);
    else if (row[0] === "ENDTRNS") blocks.push(current);
  }
  return blocks;
}

const AMOUNT = 6;
const ACCNT = 4;

function expectNoFormulaStart(iif: string): void {
  for (const row of rowsOf(iif)) {
    row.forEach((field, i) => {
      const amount = (row[0] === "TRNS" || row[0] === "SPL") && i === AMOUNT && /^-\d+\.\d{2}$/.test(field);
      if (!amount) expect(field, `${row.join("|")} field ${i}`).not.toMatch(/^[=+\-@]/);
    });
  }
}

let db: BooksDb;
let dir: string;
let demoAccounts: QbAccount[];
let demoEntries: QbEntry[];
let demoIif: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-qb-iif-"));
  db = await newTestDb();
  const store = createFileStore(dir, db);
  const { companyId } = await createDemoBusiness(db, store, { today: "2027-01-15" }, "t");
  demoEntries = await loadQuickBooksEntries(db, companyId, { from: "2026-01-01", to: "2026-12-31" });
  const used = new Set(demoEntries.flatMap((e) => e.lines.map((l) => l.ledgerId)));
  demoAccounts = quickBooksAccounts(await loadLedgers(db, companyId), used);
  demoIif = iifFile(demoAccounts, demoEntries);
}, 300_000);

afterAll(async () => {
  await closeDatabase(db);
  await rm(dir, { recursive: true, force: true });
});

describe("QuickBooks Desktop file (IIF)", () => {
  it("writes US dates", () => {
    expect(usDate("2026-01-05")).toBe("01/05/2026");
    expect(usDate("2026-12-31")).toBe("12/31/2026");
  });

  it("guards each field against tabs, line breaks and quotes", () => {
    expect(iifField('a\tb\r\nc "d"')).toBe("a b  c 'd'");
  });

  it("writes the exact bytes for a small company", () => {
    expect(iifFile(smallAccounts(), SMALL_ENTRIES)).toBe(`${GOLDEN}\r\n`);
  });

  it("every TRNS block sums to zero", () => {
    for (const iif of [iifFile(smallAccounts(), SMALL_ENTRIES), demoIif]) {
      const blocks = blocksOf(iif);
      expect(blocks.length).toBeGreaterThan(0);
      for (const block of blocks) {
        expect(block[0]?.[0]).toBe("TRNS");
        expect(block.length).toBeGreaterThanOrEqual(2);
        expect(block.reduce((acc, row) => acc + centsOf(row[AMOUNT] ?? ""), 0n)).toBe(0n);
      }
    }
    expect(blocksOf(demoIif)).toHaveLength(demoEntries.length);
  });

  it("is ASCII with no stray tabs inside fields", () => {
    for (const iif of [iifFile(smallAccounts(), SMALL_ENTRIES), demoIif]) {
      for (const ch of iif) expect(ch.charCodeAt(0)).toBeLessThan(0x80);
      const widths = new Map<string, number>();
      for (const row of rowsOf(iif)) {
        const kind = row[0] ?? "";
        if (kind.startsWith("!")) widths.set(kind.slice(1), row.length);
        else expect(row.length, row.join("|")).toBe(widths.get(kind));
      }
      expect([...widths.keys()]).toEqual(["ACCNT", "TRNS", "SPL", "ENDTRNS"]);
    }
  });

  it("no field starts like a formula", () => {
    expectNoFormulaStart(iifFile(smallAccounts(), SMALL_ENTRIES));
    expectNoFormulaStart(demoIif);
  });

  it("the demo's year ties out in the file", () => {
    const idByName = new Map(demoAccounts.map((a) => [a.fullName, a.ledgerId]));
    expect(idByName.size).toBe(demoAccounts.length);
    expect(new Set(idByName.values()).size).toBe(demoAccounts.length);
    const listed = new Set(
      rowsOf(demoIif)
        .filter((r) => r[0] === "ACCNT")
        .map((r) => r[1]),
    );
    const sums = new Map<string, Cents>();
    for (const row of rowsOf(demoIif)) {
      if (row[0] !== "TRNS" && row[0] !== "SPL") continue;
      const name = row[ACCNT] ?? "";
      expect(listed.has(name), name).toBe(true);
      const id = idByName.get(name);
      if (id === undefined) throw new Error(`no account named ${name}`);
      sums.set(id, (sums.get(id) ?? 0n) + centsOf(row[AMOUNT] ?? ""));
    }
    expect(sums).toEqual(accountTotals(demoEntries));
  });
});
