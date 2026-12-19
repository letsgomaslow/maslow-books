import { describe, expect, it } from "vitest";
import { STARTER_CHART } from "../src/chart/starter.ts";
import { cleanSegment, cleanText, qbTypeOf, quickBooksAccounts } from "../src/export/quickbooks/names.ts";
import { type QbAccount, QuickBooksExportError } from "../src/export/quickbooks/types.ts";
import type { LedgerRecord } from "../src/reports/activity.ts";

const QB_TYPES = [
  ...["BANK", "CCARD", "OCASSET", "FIXASSET", "OASSET", "OCLIAB", "LTLIAB"],
  ...["EQUITY", "INC", "EXINC", "COGS", "EXP", "EXEXP"],
];
const AR_AP = ["Accounts receivable (A/R)", "Accounts payable (A/P)"];

/** A full ledger row with every field defaulted; the id is `L{sortCode}` unless given. */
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

const starter = (): LedgerRecord[] =>
  STARTER_CHART.map((s) =>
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

/** Shaped like `LEDGER_PLACEMENT` in `accounts/source-accounts.ts`. */
const bank = (sortCode: string, name: string) =>
  ledger({ sortCode, name, financialAccountType: "bankAccount", parentId: "L10000", reportCashFlow: true });
const card = (sortCode: string, name: string) =>
  ledger({
    sortCode,
    name,
    type: "liability",
    subType: "currentLiabilities",
    normalSide: "credit",
    financialAccountType: "creditCard",
    parentId: "L21000",
  });

const all = (extra: LedgerRecord[] = []) => [
  ...starter(),
  bank("1101", "Everyday Checking"),
  bank("1102", "Savings"),
  card("2101", "Business Card"),
  ...extra,
];
const everyId = (ls: LedgerRecord[]) => new Set(ls.map((l) => l.id));
const byCode = (accounts: QbAccount[], code: string): QbAccount => {
  const found = accounts.find((a) => a.sortCode === code);
  if (!found) throw new Error(`no account ${code}`);
  return found;
};

describe("QuickBooks names", () => {
  it("a colon in a name is not a parent", () => {
    expect(cleanSegment("Services Revenue: Refunds", "41250")).toBe("Services Revenue - Refunds");
    const ls = all();
    const refunds = byCode(quickBooksAccounts(ls, everyId(ls)), "41250");
    expect(refunds.fullName).toBe("Services Revenue - Refunds");
    expect(refunds.fullName).not.toContain(":");
    expect(refunds.segments).toEqual(["Services Revenue - Refunds"]);
  });

  it("cleans text QuickBooks can't take", () => {
    expect(cleanSegment("Café — “Main” \tSt…", "55500")).toBe("Cafe - 'Main' St...");
    expect(cleanSegment('Say "hi"\r\nnow', "55500")).toBe("Say 'hi' now");
    expect(cleanSegment("Tea 茶 Shop", "55500")).toBe("Tea Shop");
    expect(cleanSegment("   ", "55500")).toBe("Account 55500");
    expect(cleanText(null)).toBe("");
    expect(cleanText("a: b")).toBe("a: b");
    expect(cleanText("  Café — “Main”\t…  ")).toBe("Cafe - 'Main' ...");
    expect(cleanText("- refund")).toBe("- refund");
  });

  it("a name can't start like a formula", () => {
    expect(cleanSegment("- Misc", "55500")).toBe("Misc");
    expect(cleanSegment("=SUM(A1) Fees", "55500")).toBe("SUM(A1) Fees");
    expect(cleanSegment("@home", "55500")).toBe("home");
    expect(cleanSegment("+ - x", "55500")).toBe("x");
    expect(cleanSegment("=", "55500")).toBe("Account 55500");
  });

  it("every IIF segment is at most 31 characters and every full name is unique", () => {
    const ls = all();
    const accounts = quickBooksAccounts(ls, everyId(ls));
    for (const a of accounts) {
      for (const s of a.segments) expect(s.length).toBeLessThanOrEqual(31);
      expect(a.fullName).toBe(a.segments.join(":"));
      expect(a.fullName).toMatch(/^[\x20-\x7E]+$/);
    }
    const owner = byCode(accounts, "32200");
    expect(owner.fullName).toBe("Owner, Partner, or Member Contr");
    expect(owner.shortenedFrom).toBe("Owner, Partner, or Member Contributions");
    expect(byCode(accounts, "80100").fullName.length).toBeLessThanOrEqual(31);
    expect(byCode(accounts, "55500").shortenedFrom).toBeNull();
    expect(new Set(accounts.map((a) => a.fullName.toLowerCase())).size).toBe(accounts.length);
  });

  it("two names that collide after cutting get (2)", () => {
    const ls = all([
      ledger({ sortCode: "55700", name: "Professional Development Courses Online", type: "expense" }),
      ledger({ sortCode: "55710", name: "Professional Development Courses In Person", type: "expense" }),
    ]);
    const accounts = quickBooksAccounts(ls, everyId(ls));
    expect(byCode(accounts, "55700").fullName).toBe("Professional Development Course");
    const second = byCode(accounts, "55710");
    expect(second.fullName).toBe("Professional Development Co (2)");
    expect(second.fullName.length).toBeLessThanOrEqual(31);
    expect(second.shortenedFrom).toBe("Professional Development Courses In Person");
  });

  it("identical names and names that differ only in case get (2)", () => {
    const ls = all([
      ledger({ sortCode: "55510", name: "Meals", type: "expense", subType: "operatingExpenses" }),
      ledger({ sortCode: "54021", name: "Software", type: "expense", subType: "operatingExpenses" }),
      ledger({ sortCode: "54022", name: "SOFTWARE", type: "expense", subType: "operatingExpenses" }),
      ledger({ sortCode: "55520", name: "Meals (2)", type: "expense", subType: "operatingExpenses" }),
    ]);
    const accounts = quickBooksAccounts(ls, everyId(ls));
    expect(byCode(accounts, "55500").fullName).toBe("Meals");
    expect(byCode(accounts, "55510").fullName).toBe("Meals (2)");
    expect(byCode(accounts, "55520").fullName).toBe("Meals (2) (2)");
    expect(byCode(accounts, "54021").fullName).toBe("Software");
    expect(byCode(accounts, "54022").fullName).toBe("SOFTWARE (2)");
    expect(new Set(accounts.map((a) => a.fullName.toLowerCase())).size).toBe(accounts.length);
  });

  it("a flattened child that matches a root name gets (2)", () => {
    const odd = ledger({ sortCode: "15100", name: "Other Current Assets", parentId: "L10000" });
    const ls = all([odd]);
    const accounts = quickBooksAccounts(ls, everyId(ls));
    expect(byCode(accounts, "15000").fullName).toBe("Other Current Assets");
    const child = byCode(accounts, "15100");
    expect(child.flat).toBe(true);
    expect(child.fullName).toBe("Other Current Assets (2)");
  });

  it("banks sit under a Bank parent, cards under a Credit Card parent", () => {
    const ls = all();
    const used = everyId(ls);
    used.delete("L10000");
    used.delete("L21000");
    const accounts = quickBooksAccounts(ls, used);
    expect(byCode(accounts, "10000").qbType).toBe("BANK");
    expect(byCode(accounts, "10000").onlineType).toBe("Bank");
    const checking = byCode(accounts, "1101");
    expect(checking.qbType).toBe("BANK");
    expect(checking.fullName).toBe("Cash and Cash Equivalents:Everyday Checking");
    expect(checking.segments).toEqual(["Cash and Cash Equivalents", "Everyday Checking"]);
    expect(checking.flat).toBe(false);
    expect(byCode(accounts, "21000").qbType).toBe("CCARD");
    expect(byCode(accounts, "21000").onlineDetail).toBe("Credit Card");
    expect(byCode(accounts, "2101").qbType).toBe("CCARD");
    expect(byCode(accounts, "2101").fullName).toBe("Credit Cards Payable:Business Card");
  });

  it("children of mixed types are exported flat", () => {
    const other = ledger({ sortCode: "15100", name: "Petty Float", parentId: "L10000" });
    const ls = all([other]);
    const used = new Set(["L1101", "L15100"]);
    const accounts = quickBooksAccounts(ls, used);
    const checking = byCode(accounts, "1101");
    const petty = byCode(accounts, "15100");
    expect([checking.flat, petty.flat]).toEqual([true, true]);
    expect(checking.fullName).toBe("Everyday Checking");
    expect(checking.qbType).toBe("BANK");
    expect(petty.fullName).toBe("Petty Float");
    expect(petty.qbType).toBe("OCASSET");
    // R17: the parent had no lines and nothing resolves through it any more, so it is not listed.
    expect(accounts.map((a) => a.sortCode)).toEqual(["1101", "15100"]);
  });

  it("a parent with its own lines keeps its type, and children of another type go flat", () => {
    const ls = all();
    const accounts = quickBooksAccounts(ls, new Set(["L10000", "L1101"]));
    expect(byCode(accounts, "10000").qbType).toBe("OCASSET");
    expect(byCode(accounts, "1101").flat).toBe(true);
    expect(byCode(accounts, "1101").fullName).toBe("Everyday Checking");
  });

  it("maps every starter sub-type, and never writes A/R or A/P", () => {
    const ls = starter();
    const accounts = quickBooksAccounts(ls, everyId(ls));
    expect(accounts).toHaveLength(STARTER_CHART.length);
    for (const a of accounts) {
      expect(QB_TYPES).toContain(a.qbType);
      expect(AR_AP).not.toContain(a.onlineType);
      expect(a.onlineType).not.toBe("");
      expect(a.onlineDetail).not.toBe("");
    }
    expect(byCode(accounts, "16900").qbType).toBe("OASSET");
    expect(byCode(accounts, "16630").qbType).toBe("FIXASSET");
    expect(byCode(accounts, "80200").onlineDetail).toBe("Retained Earnings");
    expect(byCode(accounts, "80100").onlineDetail).toBe("Owner's Equity");
    expect(byCode(accounts, "16645").onlineDetail).toBe("Accumulated Depreciation");
    expect(byCode(accounts, "19300").qbType).toBe("OCASSET");
    expect(byCode(accounts, "27050").qbType).toBe("LTLIAB");
    expect(byCode(accounts, "43520").qbType).toBe("EXINC");
    expect(byCode(accounts, "51400").qbType).toBe("COGS");
    expect(byCode(accounts, "55500")).toMatchObject({ qbType: "EXP", onlineType: "Expenses" });
    expect(byCode(accounts, "59000").qbType).toBe("EXEXP");
  });

  it("mirror-shaped ledgers fall back safely", () => {
    expect(qbTypeOf(ledger({ sortCode: "1201", name: "Treasury", financialAccountType: "treasury" }))).toBe("BANK");
    expect(qbTypeOf(ledger({ sortCode: "2701", name: "Loan", type: "liability", financialAccountType: "loan" }))).toBe(
      "LTLIAB",
    );
    const fallback = { asset: "OCASSET", liability: "OCLIAB", equity: "EQUITY", revenue: "INC", expense: "EXP" };
    for (const [type, qb] of Object.entries(fallback)) {
      const l = ledger({
        sortCode: "90000",
        name: "New",
        type: type as LedgerRecord["type"],
        subType: "somethingNew",
        financialAccountType: "brokerage",
      });
      expect(qbTypeOf(l)).toBe(qb);
      const [account] = quickBooksAccounts([l], new Set([l.id]));
      expect(AR_AP).not.toContain(account?.onlineType);
    }
    expect(qbTypeOf(ledger({ sortCode: "90001", name: "No sub", type: "expense", subType: null }))).toBe("EXP");
  });

  it("lists only used ledgers and their parents", () => {
    const ls = all();
    const accounts = quickBooksAccounts(ls, new Set(["L1102"]));
    expect(accounts.map((a) => a.sortCode)).toEqual(["10000", "1102"]);
    expect(byCode(accounts, "1102").fullName).toBe("Cash and Cash Equivalents:Savings");
  });

  it("orders parents before children, then by sort code", () => {
    const ls = all();
    const used = new Set(["L2101", "L1102", "L55500", "L1101", "L41250"]);
    const codes = quickBooksAccounts(ls, used).map((a) => a.sortCode);
    expect(codes).toEqual(["10000", "1101", "1102", "21000", "2101", "41250", "55500"]);
  });

  it("says the export errors in plain words", () => {
    const long = QuickBooksExportError.entryTooLong("2026-03-05", "Payroll run", 999);
    expect(long.code).toBe("ENTRY_TOO_LONG");
    expect(long).toBeInstanceOf(Error);
    expect(long.message).toBe(
      "The transaction on Mar 5, 2026 (Payroll run) has more than 999 lines, too many for one QuickBooks file.",
    );
    const range = QuickBooksExportError.badRange("2026-12-31", "2026-01-01");
    expect(range.code).toBe("BAD_RANGE");
    expect(range.message).toBe("The start date 2026-12-31 is after the end date 2026-01-01.");
    for (const m of [long.message, range.message]) expect(m).not.toMatch(/journal|ledger|debit|credit/i);
  });
});
