/**
 * Ruling F17: books-core repeats books-ui's CSV quoting, decimals and report exports (it can't import books-ui), so
 * the two must agree byte for byte. Checked under the client tsconfig (Bundler resolution), which reads books-ui's
 * sources as they are.
 */
import {
  type BooksDb,
  balanceSheet,
  balanceSheetCsv,
  type ContractorRow,
  closeDatabase,
  contractorStatusText,
  centsToDecimal as coreDecimal,
  csvField as coreField,
  trialBalanceCsv as coreTrialBalanceCsv,
  createCompany,
  ENTITY_TYPE_TEXT,
  incomeStatement,
  openDatabase,
  postEntry,
  profitAndLossCsv,
  schema,
  trialBalance,
} from "@maslow/books-core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  BalanceSheet,
  ProfitAndLoss,
  TrialBalance,
  ContractorRow as UiContractorRow,
} from "../../../packages/books-ui/src/api/types.ts";
import {
  reportCsv,
  centsToDecimal as uiDecimal,
  csvField as uiField,
  trialBalanceCsv as uiTrialBalanceCsv,
} from "../../../packages/books-ui/src/screens/reports/csv.ts";
import { balanceSheetModel, profitAndLossModel } from "../../../packages/books-ui/src/screens/reports/model.ts";
import { contractorStatus, ENTITY_TYPE_LABELS } from "../../../packages/books-ui/src/screens/taxes/payeeDraft.ts";
import { bigintToString } from "../server/json.ts";

const FIELDS = [
  "",
  "plain",
  "Suggested mapping, not tax advice. Review it with your tax professional.",
  'Say "hi"',
  "two\nlines",
  "carriage\rreturn",
  "crlf\r\nend",
  " leading and trailing ",
  "semi;colon",
  "Other deductions — meals",
  "https://www.irs.gov/pub/irs-pdf/i1120s.pdf",
];

const CENTS = [0n, 1n, -1n, 5n, 99n, 100n, -100n, 123_450n, -123_450n, 100_000_000n, -987_654_321_012n];

/** What the server sends: bigint cents as integer strings. */
const served = <T>(value: unknown): T => JSON.parse(JSON.stringify(value, bigintToString)) as T;

describe("CSV parity: books-core and books-ui", () => {
  it("quote fields the same", () => {
    expect(FIELDS.map(coreField)).toEqual(FIELDS.map(uiField));
  });

  it("write cents as the same decimals", () => {
    expect(CENTS.map(coreDecimal)).toEqual(CENTS.map((c) => uiDecimal(c.toString())));
    expect(coreDecimal(-123_450n)).toBe("-1234.50");
  });

  it("word a contractor's status and entity type the same", () => {
    const base: ContractorRow = {
      payeeId: "p",
      name: "Ada",
      entityType: "individual",
      tinMasked: null,
      w9ReceivedOn: null,
      reportableCents: 0n,
      excludedCents: 0n,
      exclusions: [],
      needs1099: true,
      missing: [],
      exemptReason: null,
    };
    const rows: ContractorRow[] = [
      base,
      { ...base, missing: ["tin", "w9", "address", "entityType"] },
      { ...base, needs1099: false },
      { ...base, exemptReason: "corporation", needs1099: false },
    ];
    expect(rows.map(contractorStatusText)).toEqual(rows.map((r) => contractorStatus(served<UiContractorRow>(r))));
    expect(ENTITY_TYPE_TEXT).toEqual(ENTITY_TYPE_LABELS);
  });
});

describe("report CSV parity on real books (the CPA package's P&L, balance sheet and trial balance)", () => {
  let db: BooksDb;
  let companyId: string;
  beforeAll(async () => {
    db = await openDatabase();
    ({ id: companyId } = await createCompany(db, { name: "Parity", booksStartDate: "2026-01-01", chart: "starter" }));
    const rows = await db
      .select({ id: schema.ledgers.id, code: schema.ledgers.sortCode })
      .from(schema.ledgers)
      .where(eq(schema.ledgers.companyId, companyId));
    const id = (code: string) => rows.find((r) => r.code === code)?.id ?? "";
    const post = (date: string, debit: string, credit: string, cents: bigint, description = `${debit} ${credit}`) =>
      postEntry(
        db,
        companyId,
        {
          date,
          description,
          creationSource: "manual",
          lines: [
            { ledgerId: id(debit), amountCents: cents },
            { ledgerId: id(credit), amountCents: -cents },
          ],
        },
        "test",
      );
    await post("2026-01-05", "10000", "41000", 1_234_567n, 'Sale, "big"');
    await post("2026-02-10", "55500", "10000", 40_001n);
    await post("2026-03-15", "53100", "10000", 500_000n);
    await post("2026-07-01", "37000", "10000", 100_000n);
    await post("2026-11-30", "10000", "32200", 250_000n);
  });
  afterAll(async () => {
    await closeDatabase(db);
  });
  const year = { startDate: "2026-01-01", endDate: "2026-12-31" };

  it("the monthly P&L with its Total column", async () => {
    const pl = await incomeStatement(db, companyId, { ...year, period: "monthly" });
    expect(profitAndLossCsv(pl)).toBe(reportCsv(profitAndLossModel(served<ProfitAndLoss>(pl), { withTotal: true })));
  });

  it("the balance sheet at Dec 31, with its check row", async () => {
    const bs = await balanceSheet(db, companyId, { ...year, period: "yearly" });
    const ui = reportCsv(balanceSheetModel(served<BalanceSheet>(bs), new Map()));
    expect(balanceSheetCsv(bs)).toBe(ui);
    expect(ui).toContain("Check: Assets − (Liabilities + Equity),0.00\r\n");
  });

  it("the trial balance at Dec 31", async () => {
    const tb = await trialBalance(db, companyId, { asOf: year.endDate });
    expect(coreTrialBalanceCsv(tb)).toBe(uiTrialBalanceCsv(served<TrialBalance>(tb)));
  });
});
