import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findRetiredWords } from "../../books-ui/src/help/retired.ts";
import { STARTER_CHART } from "../src/chart/starter.ts";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { createDemoBusiness } from "../src/demo/seed.ts";
import { accountTotals, loadQuickBooksEntries } from "../src/export/quickbooks/entries.ts";
import { quickBooksAccounts } from "../src/export/quickbooks/names.ts";
import { onlineChartCsv, onlineJournalFiles } from "../src/export/quickbooks/qbo-csv.ts";
import { type QbAccount, type QbEntry, QuickBooksExportError } from "../src/export/quickbooks/types.ts";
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
function smallChart(extra: LedgerRecord[] = []): LedgerRecord[] {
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
  return [...starter, bank, ...extra];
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

const HEADER = "Journal No.,Journal Date,Account Name,Debits,Credits,Description,Name";

const GOLDEN = [
  HEADER,
  "MB2601-0001,01/05/2026,Meals,4.50,,Coffee,",
  "MB2601-0001,01/05/2026,Cash and Cash Equivalents:Everyday Checking,,4.50,Tab here 'quoted',",
  "MB2601-0002,01/09/2026,Services Revenue - Refunds,30.00,,Cafe - 'Main',",
  "MB2601-0002,01/09/2026,Cash and Cash Equivalents:Everyday Checking,,25.00,'=HYPERLINK('x'),",
  "MB2601-0002,01/09/2026,Meals,,5.00,Refund,",
].join("\r\n");

/** A two-line entry: Dr Meals, Cr the bank. */
function pair(n: number, date: string, cents: Cents = 100n): QbEntry {
  const no = `MB${date.slice(2, 4)}${date.slice(5, 7)}-${String(n).padStart(4, "0")}`;
  return {
    entryId: `p${date}-${n}`,
    date,
    description: `Pair ${n}`,
    journalNo: no,
    reviewed: true,
    lines: [line("L55500", cents), line("L1101", -cents)],
  };
}

/** `1234.50` → `123450n`. */
function centsOf(text: string): Cents {
  const m = /^(\d+)\.(\d{2})$/.exec(text);
  if (!m) throw new Error(`no amount in "${text}"`);
  return BigInt(`${m[1] ?? ""}${m[2] ?? ""}`);
}

/** RFC 4180 rows (CRLF lines, `""` inside quoted fields); the trailing empty line is dropped. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else field += ch;
  }
  if (field !== "" || row.length > 0) throw new Error("the last line has no CRLF");
  return rows;
}

function expectNoFormulaCell(text: string): void {
  for (const row of parseCsv(text)) {
    for (const cell of row) expect(cell, row.join("|")).not.toMatch(/^[=+\-@]/);
  }
}

function expectAscii(text: string): void {
  for (const ch of text) expect(ch.charCodeAt(0)).toBeLessThan(0x80);
}

let db: BooksDb;
let dir: string;
let demoAccounts: QbAccount[];
let demoEntries: QbEntry[];
let demoFiles: { path: string; text: string; rows: number }[];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-qb-online-"));
  db = await newTestDb();
  const store = createFileStore(dir, db);
  const { companyId } = await createDemoBusiness(db, store, { today: "2027-01-15" }, "t");
  demoEntries = await loadQuickBooksEntries(db, companyId, { from: "2026-01-01", to: "2026-12-31" });
  const used = new Set(demoEntries.flatMap((e) => e.lines.map((l) => l.ledgerId)));
  demoAccounts = quickBooksAccounts(await loadLedgers(db, companyId), used);
  demoFiles = onlineJournalFiles(demoAccounts, demoEntries);
}, 300_000);

afterAll(async () => {
  await closeDatabase(db);
  await rm(dir, { recursive: true, force: true });
});

describe("QuickBooks Online files (journal-entry CSVs and the chart of accounts)", () => {
  it("writes Intuit's US columns, one row per line", () => {
    const files = onlineJournalFiles(smallAccounts(), SMALL_ENTRIES);
    expect(files).toEqual([{ path: "online/journal-entries-2026-01.csv", text: `${GOLDEN}\r\n`, rows: 5 }]);
  });

  it("one file per month", () => {
    const files = onlineJournalFiles(smallAccounts(), [pair(1, "2026-01-10"), pair(1, "2026-03-02")]);
    expect(files.map((f) => f.path)).toEqual([
      "online/journal-entries-2026-01.csv",
      "online/journal-entries-2026-03.csv",
    ]);
    expect(files.map((f) => f.rows)).toEqual([2, 2]);
  });

  it("splits a month at entry boundaries under maxRows", () => {
    const entries = [1, 2, 3, 4].map((n) => pair(n, "2026-01-10"));
    const files = onlineJournalFiles(smallAccounts(), entries, { maxRows: 5 });
    expect(files.map((f) => [f.path, f.rows])).toEqual([
      ["online/journal-entries-2026-01-part-1.csv", 4],
      ["online/journal-entries-2026-01-part-2.csv", 4],
    ]);
    const numbersIn = (text: string) =>
      new Set(
        parseCsv(text)
          .slice(1)
          .map((r) => r[0]),
      );
    const [first, second] = files.map((f) => numbersIn(f.text));
    expect([...(first ?? [])]).toEqual(["MB2601-0001", "MB2601-0002"]);
    expect([...(second ?? [])]).toEqual(["MB2601-0003", "MB2601-0004"]);
    for (const f of files) expect(f.text.startsWith(`${HEADER}\r\n`)).toBe(true);
  });

  it("refuses an entry longer than maxRows, in plain words", () => {
    const long: QbEntry = {
      entryId: "long",
      date: "2026-01-05",
      description: "Payroll run",
      journalNo: "MB2601-0001",
      reviewed: true,
      lines: [
        line("L55500", 100n),
        line("L55500", 100n),
        line("L55500", 100n),
        line("L55500", 100n),
        line("L55500", 100n),
        line("L1101", -500n),
      ],
    };
    let err: unknown;
    try {
      onlineJournalFiles(smallAccounts(), [long], { maxRows: 5 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(QuickBooksExportError);
    if (!(err instanceof QuickBooksExportError)) return;
    expect(err.code).toBe("ENTRY_TOO_LONG");
    expect(err.message).toBe(
      "The transaction on Jan 5, 2026 (Payroll run) has more than 5 lines, too many for one QuickBooks file.",
    );
    expect(findRetiredWords(err.message)).toEqual([]);
  });

  it("the default stays under 1,000 rows", () => {
    const entries = Array.from({ length: 1200 }, (_, i) => pair(i + 1, "2026-05-14"));
    const files = onlineJournalFiles(smallAccounts(), entries);
    expect(files.length).toBeGreaterThan(1);
    for (const f of files) {
      expect(f.rows).toBeLessThanOrEqual(998);
      expect(parseCsv(f.text).length - 1).toBe(f.rows);
      expect(f.text.split("\r\n").filter((l) => l !== "").length).toBeLessThan(1000);
    }
    expect(files.reduce((n, f) => n + f.rows, 0)).toBe(2400);
  });

  it("a month of exactly maxRows lines stays in one file", () => {
    const files = onlineJournalFiles(smallAccounts(), [pair(1, "2026-01-10"), pair(2, "2026-01-11")], { maxRows: 4 });
    expect(files.map((f) => [f.path, f.rows])).toEqual([["online/journal-entries-2026-01.csv", 4]]);
    const full = Array.from({ length: 499 }, (_, i) => pair(i + 1, "2026-02-10"));
    expect(onlineJournalFiles(smallAccounts(), full).map((f) => [f.path, f.rows])).toEqual([
      ["online/journal-entries-2026-02.csv", 998],
    ]);
  });

  it("accepts one entry of exactly maxRows lines", () => {
    const entry: QbEntry = {
      entryId: "four",
      date: "2026-01-05",
      description: "Split",
      journalNo: "MB2601-0001",
      reviewed: true,
      lines: [line("L55500", 100n), line("L55500", 100n), line("L55500", 100n), line("L1101", -300n)],
    };
    const files = onlineJournalFiles(smallAccounts(), [entry], { maxRows: 4 });
    expect(files.map((f) => [f.path, f.rows])).toEqual([["online/journal-entries-2026-01.csv", 4]]);
  });

  it("no cell starts like a formula", () => {
    const misc = ledger({ sortCode: "55510", name: "- Misc", type: "expense", subType: "operatingExpenses" });
    const accounts = quickBooksAccounts(smallChart([misc]), new Set(["L1101", "L55510"]));
    const entry: QbEntry = {
      entryId: "f",
      date: "2026-02-03",
      description: "=SUM(A1)",
      journalNo: "MB2602-0001",
      reviewed: true,
      lines: [line("L55510", 100n), line("L1101", -100n)],
    };
    const [file] = onlineJournalFiles(accounts, [entry]);
    const rows = parseCsv(file?.text ?? "").slice(1);
    expect(rows.map((r) => r[2])).toEqual(["Misc", "Cash and Cash Equivalents:Everyday Checking"]);
    expect(rows.map((r) => r[5])).toEqual(["'=SUM(A1)", "'=SUM(A1)"]);
    const chart = onlineChartCsv(accounts);
    expect(parseCsv(chart).map((r) => r[0])).toContain("Misc");
    expectNoFormulaCell(file?.text ?? "");
    expectNoFormulaCell(chart);
    expectNoFormulaCell(onlineJournalFiles(smallAccounts(), SMALL_ENTRIES)[0]?.text ?? "");
    for (const f of demoFiles) expectNoFormulaCell(f.text);
    expectNoFormulaCell(onlineChartCsv(demoAccounts));
  });

  it("non-ASCII text is cleaned", () => {
    const [file] = onlineJournalFiles(smallAccounts(), SMALL_ENTRIES);
    expect(parseCsv(file?.text ?? "")[3]?.[5]).toBe("Cafe - 'Main'");
    for (const f of [file, ...demoFiles]) expectAscii(f?.text ?? "");
    expectAscii(onlineChartCsv(smallAccounts()));
    expectAscii(onlineChartCsv(demoAccounts));
  });

  it("debits equal credits per journal number, and the demo ties out", () => {
    expect(demoFiles.length).toBeGreaterThan(0);
    const idByName = new Map(demoAccounts.map((a) => [a.fullName, a.ledgerId]));
    expect(idByName.size).toBe(demoAccounts.length);
    expect(new Set(idByName.values()).size).toBe(demoAccounts.length);
    const perJournal = new Map<string, Cents>();
    const perAccount = new Map<string, Cents>();
    const fileOf = new Map<string, string>();
    for (const f of demoFiles) {
      const [header, ...rows] = parseCsv(f.text);
      expect(header?.join(",")).toBe(HEADER);
      expect(rows).toHaveLength(f.rows);
      for (const r of rows) {
        const [no = "", , name = "", debit = "", credit = "", , payee = ""] = r;
        expect(payee).toBe("");
        expect((debit === "") !== (credit === ""), r.join("|")).toBe(true);
        const signed = debit !== "" ? centsOf(debit) : -centsOf(credit);
        perJournal.set(no, (perJournal.get(no) ?? 0n) + signed);
        const id = idByName.get(name);
        if (id === undefined) throw new Error(`no account named ${name}`);
        perAccount.set(id, (perAccount.get(id) ?? 0n) + signed);
        expect(fileOf.get(no) ?? f.path, `${no} split across files`).toBe(f.path);
        fileOf.set(no, f.path);
      }
    }
    expect(perJournal.size).toBe(demoEntries.length);
    for (const [no, sum] of perJournal) expect(sum, no).toBe(0n);
    expect(perAccount).toEqual(accountTotals(demoEntries));
  });

  it("the chart lists parents first, with Type and Detail Type from the table", () => {
    expect(onlineChartCsv(smallAccounts())).toBe(
      [
        "Account Name,Type,Detail Type",
        "Cash and Cash Equivalents,Bank,Checking",
        "Cash and Cash Equivalents:Everyday Checking,Bank,Checking",
        "Services Revenue - Refunds,Income,Service/Fee Income",
        "Meals,Expenses,Other Business Expenses",
        "",
      ].join("\r\n"),
    );
    const rows = parseCsv(onlineChartCsv(demoAccounts));
    expect(rows[0]).toEqual(["Account Name", "Type", "Detail Type"]);
    expect(rows.slice(1)).toEqual(demoAccounts.map((a) => [a.fullName, a.onlineType, a.onlineDetail]));
    const seen = new Set<string>();
    for (const [name = ""] of rows.slice(1)) {
      const parent = name.includes(":") ? name.slice(0, name.lastIndexOf(":")) : null;
      if (parent !== null) expect(seen.has(parent), name).toBe(true);
      seen.add(name);
    }
  });
});
