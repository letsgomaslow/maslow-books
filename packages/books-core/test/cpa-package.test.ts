import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findRetiredWords } from "../../books-ui/src/help/retired.ts";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, entryAttachments, ledgers } from "../src/db/schema.ts";
import { loadQuickBooksEntries } from "../src/export/quickbooks/entries.ts";
import {
  buildCpaPackage,
  centsToDecimal,
  createCompany,
  createDemoBusiness,
  createFileStore,
  createLedger,
  createSourceAccount,
  type FileStore,
  incomeStatement,
  postEntry,
  savePayee,
  setTypedStatementBalance,
  TAX_DISCLAIMER,
  updateBusinessProfile,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const TODAY = "2027-01-15";
const YEAR = 2026;
const RECEIPTS_NOT_MASKED = "Receipt files are copied as uploaded and are not masked";

let db: BooksDb;
let dir: string;
let store: FileStore;
let demo: string;

/** Every file of the package, as text (receipts too: a scan for tax IDs must see every byte). */
async function unzipped(includeReceipts = true, companyId = demo): Promise<Map<string, string>> {
  const { bytes } = await buildCpaPackage(db, store, companyId, { taxYear: YEAR, includeReceipts, today: TODAY }, "t");
  const files = unzipSync(bytes);
  const decode = (path: string, data: Uint8Array) =>
    new TextDecoder(/\.(txt|csv)$/.test(path) ? "utf-8" : "latin1").decode(data);
  return new Map(Object.entries(files).map(([path, data]) => [path, decode(path, data)]));
}

/** One CSV line's fields (RFC 4180 quoting; empty fields kept). */
function fields(line: string): string[] {
  const out: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted && c === '"' && line[i + 1] === '"') {
      field += '"';
      i++;
    } else if (c === '"') quoted = !quoted;
    else if (c === "," && !quoted) {
      out.push(field);
      field = "";
    } else field += c;
  }
  return [...out, field];
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-cpa-package-"));
  db = await newTestDb();
  store = createFileStore(dir, db);
  ({ companyId: demo } = await createDemoBusiness(db, store, { today: TODAY }, "demo-test"));
}, 300_000);

afterAll(async () => {
  await closeDatabase(db);
  await rm(dir, { recursive: true, force: true });
});

describe("the CPA package", () => {
  it("package contains the promised files", async () => {
    const { fileName } = await buildCpaPackage(
      db,
      store,
      demo,
      { taxYear: YEAR, includeReceipts: true, today: TODAY },
      "t",
    );
    expect(fileName).toBe("riverbend-studio-2026-cpa-package.zip");
    const files = await unzipped();
    const paths = [...files.keys()];
    const entries = await loadQuickBooksEntries(db, demo, { from: "2026-01-01", to: "2026-12-31" });
    const months = [...new Set(entries.map((e) => e.date.slice(0, 7)))];
    expect(months.length).toBeGreaterThan(0);
    expect(paths.filter((p) => !/^receipts\/.+\.(png|pdf)$/.test(p))).toEqual([
      "README.txt",
      "business-details.txt",
      "reports/profit-and-loss-2026.csv",
      "reports/balance-sheet-2026-12-31.csv",
      "reports/trial-balance-2026-12-31.csv",
      "tax/tax-summary-s_corp_1120s-2026.csv",
      "ledger/general-ledger-2026.csv",
      "1099/contractors-2026.csv",
      "corrections/prior-period-corrections.csv",
      "quickbooks/README.txt",
      "quickbooks/desktop/riverbend-studio-2026-01-01-to-2026-12-31.iif",
      "quickbooks/online/chart-of-accounts.csv",
      ...months.map((m) => `quickbooks/online/journal-entries-${m}.csv`),
      "quickbooks/entry-numbers.csv",
      "receipts/index.csv",
    ]);
    // The folder's README carries the package's own day, so the bytes never depend on the wall clock.
    expect(files.get("quickbooks/README.txt")).toContain("Jan 15, 2027");
    expect(files.get("README.txt")).toContain("quickbooks/README.txt: ");
    // The package's own audit row covers the folder: no second row is written for it (R13).
    const qbAudits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, demo), eq(auditLog.action, "quickbooks_files.download")));
    expect(qbAudits).toEqual([]);
    const receipts = paths.filter((p) => /^receipts\/.+\.(png|pdf)$/.test(p));
    expect(receipts).toHaveLength(4);
    for (const r of receipts) expect(r).toMatch(/^receipts\/2026-\d\d-\d\d_[a-z0-9-]+_\d+\.\d\d\.(png|pdf)$/);

    const readme = files.get("README.txt") ?? "";
    expect(readme).toContain(TAX_DISCLAIMER);
    expect(readme).toContain("Form: Form 1120-S");
    expect(readme).toContain("Based on the 2025 form; confirm against the final");
    expect(readme).toContain("Generated: Jan 15, 2027");
    expect(readme).toContain("Amounts are cash basis, in US dollars.");
    expect(readme).toContain("Tax ID numbers are masked");
    expect(readme).toMatch(/Year-end checklist: (ready|not ready)/);
    expect(readme).toMatch(/(✓ Done|✗ To do) {2}All transactions reviewed: /);
    expect(readme).toContain("1099/contractors-2026.csv: ");
    // The README is the CPA's file: its checklist keeps the accounting words the owner's screens retired.
    expect(readme).toContain("Books closed through Dec 31: ");
    expect(readme).toContain("Every account with activity has a tax line: ");
    expect(readme).toContain("Transfers clear to zero: Transfer clearing accounts are at zero on Dec 31, 2026");
    expect(readme).not.toMatch(/Books locked|tax category/);

    // The tax summary CSV opens with the disclaimer and the fallback caveat (T1-m1).
    const tax = (files.get("tax/tax-summary-s_corp_1120s-2026.csv") ?? "").split("\r\n");
    expect(tax.slice(0, 2)).toEqual([`"${TAX_DISCLAIMER}"`, "Based on the 2025 form; confirm against the final"]);

    // The P&L's net income is the report's.
    const pl = await incomeStatement(db, demo, { startDate: "2026-01-01", endDate: "2026-12-31", period: "total" });
    const net = pl.rows.find((r) => r.name === "Net Profit")?.totalAmounts[0] ?? 0n;
    const plLines = (files.get("reports/profit-and-loss-2026.csv") ?? "").split("\r\n");
    expect(plLines[0]).toBe(
      "Account,Jan 2026,Feb 2026,Mar 2026,Apr 2026,May 2026,Jun 2026,Jul 2026,Aug 2026,Sep 2026,Oct 2026,Nov 2026,Dec 2026,Total",
    );
    const netRow = plLines.find((l) => l.startsWith("Net Profit,"))?.split(",") ?? [];
    expect(netRow.at(-1)).toBe(centsToDecimal(net));
  }, 120_000);

  it("receipts are included on request, named by date, merchant and amount; excluded when off", async () => {
    const files = await unzipped(true);
    const index = (files.get("receipts/index.csv") ?? "").split("\r\n").filter((l) => l !== "");
    expect(index[0]).toBe("File,Entry date,Description,Amount,Account,Note");
    expect(index).toHaveLength(5);
    for (const line of index.slice(1)) {
      const [file, date, , amount] = fields(line);
      expect(file?.startsWith(`${date}_`)).toBe(true);
      expect(file).toContain(`_${amount}.`);
    }
    // Masking covers the files Maslow Books writes; a receipt is the owner's upload, copied as it is.
    expect(files.get("README.txt")).toContain(RECEIPTS_NOT_MASKED);
    const without = await unzipped(false);
    expect([...without.keys()].some((p) => p.startsWith("receipts/"))).toBe(false);
    expect(without.get("README.txt")).not.toContain("receipts/");
    expect(without.get("README.txt")).not.toContain(RECEIPTS_NOT_MASKED);
  }, 120_000);

  it("package bytes are stable for the same data and day", async () => {
    const opts = { taxYear: YEAR, includeReceipts: true, today: TODAY };
    const a = await buildCpaPackage(db, store, demo, opts, "t");
    const b = await buildCpaPackage(db, store, demo, opts, "t");
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    const later = await buildCpaPackage(db, store, demo, { ...opts, today: "2027-01-16" }, "t");
    expect(Buffer.from(later.bytes).equals(Buffer.from(a.bytes))).toBe(false);
  }, 120_000);

  it("an entry too long for a QuickBooks file leaves the folder out with a note; the package still builds", async () => {
    const opts = { taxYear: YEAR, includeReceipts: false, today: TODAY, quickBooksMaxRows: 1 };
    const files = unzipSync((await buildCpaPackage(db, store, demo, opts, "t")).bytes);
    const paths = Object.keys(files);
    expect(paths.filter((p) => p.startsWith("quickbooks/"))).toEqual(["quickbooks/README.txt"]);
    for (const p of ["reports/profit-and-loss-2026.csv", "ledger/general-ledger-2026.csv", "README.txt"]) {
      expect(paths).toContain(p);
    }
    const note = new TextDecoder().decode(files["quickbooks/README.txt"]);
    expect(note).toMatch(
      /^The files for QuickBooks are not in this package\. The transaction on .+ has more than 1 lines/,
    );
    expect(note.endsWith(" The other files are complete.\n")).toBe(true);
    // The entry's own description ("Opening balance…") is the books' data; only our words are checked.
    expect(findRetiredWords(note.replace(/\(.*\)/, ""))).toEqual([]);
    const readme = new TextDecoder().decode(files["README.txt"]);
    expect(readme).toContain("quickbooks/README.txt: Why the files for QuickBooks are not included");
  }, 120_000);

  it("tax ids are always masked: in every file, and the audit row holds no value", async () => {
    await updateBusinessProfile(db, demo, { ein: "00-0000123" }, "t");
    const payee = { name: "Ada Contracting", is1099: true, aliasKeys: ["ADA CONTRACTING"] };
    await savePayee(db, demo, { ...payee, tinType: "ssn", tin: "000-00-1234", entityType: "individual" }, "t");
    const files = await unzipped();
    for (const [path, content] of files) {
      expect(content, path).not.toContain("000-00-1234");
      expect(content, path).not.toContain("00-0000123");
      expect(content, path).not.toContain("000001234");
    }
    expect(files.get("business-details.txt")).toContain("EIN (masked): ••-•••0123");
    expect(files.get("1099/contractors-2026.csv")).toContain("•••-••-1234");
    const audits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, demo), eq(auditLog.action, "cpa_package.download")));
    expect(audits.length).toBeGreaterThan(0);
    expect(audits.at(-1)?.after).toEqual({ taxYear: 2026, includeReceipts: true, fileCount: files.size });
    expect(JSON.stringify(audits.map((a) => [a.before, a.after]))).not.toMatch(/0000123|00-1234/);
  }, 120_000);

  it("business-details.txt lists the D-U-N-S Number in full, after the EIN", async () => {
    await updateBusinessProfile(db, demo, { duns: "04-123-4567" }, "t");
    const text = (await unzipped()).get("business-details.txt") ?? "";
    expect(text).toContain("D-U-N-S Number: 041234567");
    expect(text.indexOf("D-U-N-S Number")).toBeGreaterThan(text.indexOf("EIN (masked)"));
    await updateBusinessProfile(db, demo, { duns: null }, "t");
    expect((await unzipped()).get("business-details.txt")).toContain("D-U-N-S Number: Not on file");
  }, 120_000);

  it("a business with no tax classification still gets its package, and the README says why there's no tax summary", async () => {
    const { id } = await createCompany(db, { name: "Plain Co", booksStartDate: "2026-01-01", chart: "starter" }, "t");
    const files = await unzipped(false, id);
    expect([...files.keys()].some((p) => p.startsWith("tax/"))).toBe(false);
    expect(files.get("README.txt")).toContain(
      "No tax summary: Choose the business's tax classification in Settings first",
    );
    expect(files.get("business-details.txt")).toContain("EIN (masked): Not on file");
    expect(files.get("README.txt")).not.toContain("Year-end facts");
  }, 120_000);

  it("an S corporation's README owner-pay lines keep the pre-Wave-2 wording, with uncounted accounts", async () => {
    const { id } = await createCompany(db, { name: "Pay Co", booksStartDate: "2026-01-01", chart: "starter" }, "t");
    await updateBusinessProfile(db, id, { legalName: "Pay Co", taxClassification: "s_corp_1120s" }, "t");
    const cash = await createSourceAccount(db, id, { name: "Checking", kind: "checking" }, "t");
    if (!cash.ledgerId) throw new Error("fixture ledger missing");
    for (const [code, name] of [
      ["58800", "Owner Pay"],
      ["58900", "Owner Perks"],
    ] as const) {
      const made = await createLedger(db, id, { sortCode: code, name, type: "expense", normalSide: "debit" }, "t");
      const lines = [
        { ledgerId: made.id, amountCents: 10_000n },
        { ledgerId: cash.ledgerId, amountCents: -10_000n },
      ];
      await postEntry(db, id, { date: "2026-03-05", description: name, creationSource: "manual", lines }, "t");
    }
    const readme = (await unzipped(false, id)).get("README.txt") ?? "";
    // Worded as `git show 7834f6a:.../tax/year-end.ts` had it.
    expect(readme).toContain(
      "2 accounts with activity in 2026 have no tax line, so they aren't counted: Owner Pay, Owner Perks.",
    );
    expect(readme).not.toContain("categories with activity");
  }, 120_000);

  it('the README prints the failing bank item and "not ready"', async () => {
    const { id } = await createCompany(db, { name: "Bank Co", booksStartDate: "2026-01-01", chart: "starter" }, "t");
    const account = await createSourceAccount(db, id, { name: "Checking", kind: "checking" }, "t");
    const [income] = await db
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, id), eq(ledgers.sortCode, "41000")));
    if (!account.ledgerId || !income) throw new Error("fixture ledgers missing");
    const lines = [
      { ledgerId: account.ledgerId, amountCents: 100_000n },
      { ledgerId: income.id, amountCents: -100_000n },
    ];
    await postEntry(db, id, { date: "2026-03-05", description: "Deposit", creationSource: "manual", lines }, "t");
    await setTypedStatementBalance(
      db,
      id,
      { sourceAccountId: account.id, endDate: "2026-03-31", endingCents: 95_000n },
      "t",
    );
    const readme = (await unzipped(false, id)).get("README.txt") ?? "";
    expect(readme).toContain(
      "✗ To do  Bank accounts match statements through Dec 31: Doesn't match your bank: Checking (Mar 2026)",
    );
    expect(readme).toContain("Year-end checklist: not ready");
  }, 120_000);

  it("package README carries the facts (an S corporation); the file list is unchanged", async () => {
    const files = await unzipped();
    const readme = files.get("README.txt") ?? "";
    expect(readme).toContain("Year-end facts\nYear-end questions for your tax professional\n");
    expect(readme).toContain("From your books, Jan 1 – Dec 31, 2026.");
    expect(readme).toMatch(/\nSalary and distributions in 2026: \$[\d,]+\.\d\d \/ \$[\d,]+\.\d\d\.\n/);
    expect(readme).toContain("- Is there anything you need from me about salary and distributions for 2026?");
    expect(readme).toContain("- What retirement contributions make sense for 2026?");
    const books = [...files.keys()].filter((p) => !p.startsWith("receipts/") && !p.startsWith("quickbooks/"));
    expect(books).toHaveLength(9);
    expect(files.has("quickbooks/README.txt")).toBe(true);
  }, 120_000);

  it("a receipt whose stored file is missing is skipped and marked; the package still builds", async () => {
    const [first] = await db
      .select({ fileId: entryAttachments.fileId })
      .from(entryAttachments)
      .where(eq(entryAttachments.companyId, demo))
      .orderBy(entryAttachments.createdAt);
    if (!first) throw new Error("no attached receipt");
    const stored = await store.pathFor(demo, first.fileId);
    const original = await readFile(stored);
    await rm(stored);
    try {
      const files = await unzipped(true);
      expect([...files.keys()].filter((p) => /^receipts\/.+\.(png|pdf)$/.test(p))).toHaveLength(3);
      const index = (files.get("receipts/index.csv") ?? "").split("\r\n").filter((l) => l !== "");
      expect(index).toHaveLength(5);
      const missing = index
        .slice(1)
        .map(fields)
        .filter((f) => f[5] === "file not found");
      expect(missing).toHaveLength(1);
      expect(missing[0]?.[0]).toBe("");
      const readme = files.get("README.txt") ?? "";
      expect(readme).toContain("receipts/: 3 receipt files, listed in receipts/index.csv");
      expect(readme).toContain(
        'receipts/: 1 receipt file could not be found in the file store, so it is not in this package; receipts/index.csv marks it "file not found"',
      );
      // Any other read failure still fails the package (here the path is a directory: EISDIR).
      await mkdir(stored);
      await expect(unzipped(true)).rejects.toMatchObject({ code: "EISDIR" });
      await rm(stored, { recursive: true });
    } finally {
      await writeFile(stored, original);
    }
    expect([...(await unzipped(true)).keys()].filter((p) => /\.(png|pdf)$/.test(p))).toHaveLength(4);
  }, 120_000);
});
