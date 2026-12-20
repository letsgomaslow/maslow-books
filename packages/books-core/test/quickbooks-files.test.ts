import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog } from "../src/db/schema.ts";
import { createDemoBusiness } from "../src/demo/seed.ts";
import { loadQuickBooksEntries } from "../src/export/quickbooks/entries.ts";
import { journalNumberLines } from "../src/export/quickbooks/files.ts";
import { buildQuickBooksZip, quickBooksFiles } from "../src/export/quickbooks/index.ts";
import type { QbEntry } from "../src/export/quickbooks/types.ts";
import { createFileStore } from "../src/files/store.ts";
import { upsertLedgers } from "../src/ledger/chart.ts";
import { createLedger } from "../src/ledger/chart-edit.ts";
import { createCompany } from "../src/ledger/company.ts";
import { postEntry } from "../src/ledger/post.ts";
import { updateBusinessProfile } from "../src/profile/business-profile.ts";
import { loadLedgers } from "../src/reports/activity.ts";
import type { PackageFile } from "../src/tax/package-files.ts";
import { savePayee } from "../src/tax/payees.ts";
import { newTestDb } from "./helpers.ts";

const TODAY = "2027-01-15";
const YEAR = { from: "2026-01-01", to: "2026-12-31" };

let db: BooksDb;
let dir: string;
let demo: string;

const decode = (f: PackageFile): string => new TextDecoder().decode(f.bytes);
const byPath = (files: PackageFile[]): Map<string, string> => new Map(files.map((f) => [f.path, decode(f)]));

async function ledgerIdOf(companyId: string, sortCode: string): Promise<string> {
  const found = (await loadLedgers(db, companyId)).find((l) => l.sortCode === sortCode);
  if (!found) throw new Error(`no ledger ${sortCode}`);
  return found.id;
}

/** One CSV line's fields (RFC 4180 quoting; empty fields kept). */
function csvFields(line: string): string[] {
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

const dataLines = (s: string): string[] => s.split("\r\n").filter((l) => l !== "");

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-qb-files-"));
  db = await newTestDb();
  const store = createFileStore(dir, db);
  ({ companyId: demo } = await createDemoBusiness(db, store, { today: TODAY }, "t"));
}, 300_000);

afterAll(async () => {
  await closeDatabase(db);
  await rm(dir, { recursive: true, force: true });
});

describe("the files for QuickBooks", () => {
  it("the folder holds the README, the IIF, the chart and one CSV per month", async () => {
    const entries = await loadQuickBooksEntries(db, demo, YEAR);
    const months = [...new Set(entries.map((e) => e.date.slice(0, 7)))];
    expect(months.length).toBeGreaterThan(0);
    const files = await quickBooksFiles(db, demo, YEAR, { today: TODAY });
    expect(files.map((f) => f.path)).toEqual([
      "README.txt",
      "desktop/riverbend-studio-2026-01-01-to-2026-12-31.iif",
      "online/chart-of-accounts.csv",
      ...months.map((m) => `online/journal-entries-${m}.csv`),
      "entry-numbers.csv",
    ]);
    for (const f of files) expect(f.about, f.path).not.toBe("");
  }, 120_000);

  it("the README gives the import order, the counts and the notes", async () => {
    const entries = await loadQuickBooksEntries(db, demo, YEAR);
    const unreviewed = entries.filter((e) => !e.reviewed).length;
    expect(unreviewed).toBeGreaterThan(1);
    const lines = entries.reduce((n, e) => n + e.lines.length, 0);
    const readme = byPath(await quickBooksFiles(db, demo, YEAR, { today: TODAY })).get("README.txt") ?? "";
    expect(readme).toContain("Riverbend Studio: files for QuickBooks");
    expect(readme).toContain(`${entries.length} entries, ${lines} lines`);
    expect(readme).toContain(`${unreviewed} entries are not reviewed yet in Maslow Books`);
    expect(readme).toContain("Turn off account numbers");
    expect(readme).toContain("chart-of-accounts.csv");
    expect(readme).toContain("MM/DD/YYYY");
    expect(readme).toContain("File > Utilities > Import > IIF Files");
    expect(readme).toContain("desktop/riverbend-studio-2026-01-01-to-2026-12-31.iif");
    expect(readme).toContain("Warn if duplicate journal number is used");
    expect(readme).toContain(
      "These files hold the entries dated Jan 1, 2026 to Dec 31, 2026. Balances from before Jan 1, 2026 are not included: import the earlier years first, or enter opening balances in QuickBooks.",
    );
    expect(readme).toContain("Made by Maslow Books on Jan 15, 2027.");
    expect(readme).toContain("they are not matched to QuickBooks bank feeds");
  }, 120_000);

  it("the README lists shortened names", async () => {
    const { id } = await createCompany(db, { name: "Names Co", booksStartDate: "2026-01-01", chart: "starter" }, "t");
    const [bank, contrib] = await Promise.all(["10000", "32200"].map((c) => ledgerIdOf(id, c)));
    const lines = [
      { ledgerId: bank ?? "", amountCents: 5_000n },
      { ledgerId: contrib ?? "", amountCents: -5_000n },
    ];
    await postEntry(
      db,
      id,
      { date: "2026-02-01", description: "Owner money in", creationSource: "manual", lines },
      "t",
    );
    const readme = byPath(await quickBooksFiles(db, id, YEAR, { today: TODAY })).get("README.txt") ?? "";
    expect(readme).toContain("Names that differ from the books");
    expect(readme).toMatch(/Owner, Partner, or Member Cont.*32200 Owner, Partner, or Member Contributions/);
  }, 120_000);

  it("the README lists opening balances left out and accounts listed without their parent", async () => {
    const { id } = await createCompany(db, { name: "Flat Co", booksStartDate: "2026-01-01", chart: "starter" }, "t");
    const ids = await upsertLedgers(
      db,
      id,
      [
        { sortCode: "17000", name: "Holding Accounts", type: "asset", normalSide: "debit" },
        {
          sortCode: "17010",
          name: "Spare Checking",
          type: "asset",
          normalSide: "debit",
          financialAccountType: "bankAccount",
          parentKey: "17000",
          openingBalanceCents: 12_345n,
        },
        {
          sortCode: "17020",
          name: "Deposit Float",
          type: "asset",
          subType: "currentAssets",
          normalSide: "debit",
          parentKey: "17000",
        },
      ],
      "t",
    );
    const lines = [
      { ledgerId: ids.get("17010") ?? "", amountCents: 5_000n },
      { ledgerId: ids.get("17020") ?? "", amountCents: -5_000n },
    ];
    await postEntry(db, id, { date: "2026-03-01", description: "Move float", creationSource: "manual", lines }, "t");
    const readme = byPath(await quickBooksFiles(db, id, YEAR, { today: TODAY })).get("README.txt") ?? "";
    expect(readme).toContain(
      "These accounts also carry an opening balance in Maslow Books that is not an entry, so it is not in these files:\n  17010 Spare Checking\n",
    );
    expect(readme).toContain(
      "Accounts listed without their parent\nQuickBooks needs a sub-account to have its parent's type, so these are listed at the top level.\n  Spare Checking (17010; parent in the books: Holding Accounts)\n  Deposit Float (17020; parent in the books: Holding Accounts)",
    );
    expect(readme).not.toContain("parent in the books: none");
  }, 120_000);

  it("an account keeps its name and type from one year's files to the next", async () => {
    const co = { name: "Stable Co", booksStartDate: "2025-01-01", chart: "starter" } as const;
    const { id } = await createCompany(db, co, "t");
    const expense = { type: "expense", subType: "operatingExpenses", normalSide: "debit" } as const;
    const ids = await upsertLedgers(
      db,
      id,
      [
        { sortCode: "54021", name: "Software", ...expense },
        { sortCode: "54022", name: "Software", ...expense },
        {
          sortCode: "18000",
          name: "Card Group",
          type: "liability",
          subType: "currentLiabilities",
          normalSide: "credit",
        },
        {
          sortCode: "18010",
          name: "Card One",
          type: "liability",
          subType: "currentLiabilities",
          normalSide: "credit",
          financialAccountType: "creditCard",
          parentKey: "18000",
        },
      ],
      "t",
    );
    const bank = await ledgerIdOf(id, "10000");
    const post = (date: string, code: string, cents: bigint) =>
      postEntry(
        db,
        id,
        {
          date,
          description: `${code} on ${date}`,
          creationSource: "manual",
          lines: [
            { ledgerId: ids.get(code) ?? "", amountCents: cents },
            { ledgerId: bank, amountCents: -cents },
          ],
        },
        "t",
      );
    // 2025: only the second "Software" has lines, and the card's parent has a line of its own.
    await post("2025-03-01", "54022", 100n);
    await post("2025-03-02", "18000", -50n);
    await post("2025-03-03", "18010", -20n);
    // 2026: both "Software" accounts have lines, and only the card itself does.
    await post("2026-03-01", "54021", 100n);
    await post("2026-03-02", "54022", 100n);
    await post("2026-03-03", "18010", -20n);
    /** Sort code -> `name|IIF type|Online type|Online detail`, from the IIF account list and the Online chart. */
    const chartOf = async (year: string) => {
      const files = byPath(await quickBooksFiles(db, id, { from: `${year}-01-01`, to: `${year}-12-31` }));
      const online = new Map(
        dataLines(files.get("online/chart-of-accounts.csv") ?? "")
          .slice(1)
          .map((r) => csvFields(r))
          .map(([name = "", type = "", detail = ""]) => [name, `${type}|${detail}`]),
      );
      const iif = [...files].find(([p]) => p.endsWith(".iif"))?.[1] ?? "";
      const accounts = dataLines(iif)
        .map((l) => l.split("\t"))
        .filter(([kind]) => kind === "ACCNT");
      expect(accounts).toHaveLength(online.size);
      return new Map(
        accounts.map(([, name = "", type = "", , code = ""]) => [code, `${name}|${type}|${online.get(name)}`]),
      );
    };
    const [y2025, y2026] = await Promise.all([chartOf("2025"), chartOf("2026")]);
    expect(y2025.get("54022")).toBe("Software (2)|EXP|Expenses|Other Business Expenses");
    expect(y2025.has("54021")).toBe(false);
    expect(y2026.get("54021")).toBe("Software|EXP|Expenses|Other Business Expenses");
    expect(y2025.get("18010")).toBe("Card One|CCARD|Credit Card|Credit Card");
    expect(y2025.get("18000")).toBe("Card Group|OCLIAB|Other Current Liabilities|Other Current Liabilities");
    expect(y2026.has("18000")).toBe(false);
    const shared = [...y2025.keys()].filter((code) => y2026.has(code));
    expect(shared).toEqual(expect.arrayContaining(["10000", "54022", "18010"]));
    for (const code of shared) expect([code, y2026.get(code)]).toEqual([code, y2025.get(code)]);
  }, 120_000);

  it("the README notes a 5-digit sequence only when a month needs one", () => {
    const entry = (journalNo: string): QbEntry => ({
      entryId: "e",
      date: "2026-01-02",
      description: "",
      journalNo,
      reviewed: true,
      lines: [],
    });
    const note = "A month has more than 9,999 entries, so its journal numbers use a 5-digit sequence.";
    expect(journalNumberLines([entry("MB2601-9999")])).not.toContain(note);
    expect(journalNumberLines([entry("MB2601-9999"), entry("MB2601-10000")])).toContain(note);
  });

  it("entry-numbers.csv maps every journal number to its entry", async () => {
    const entries = await loadQuickBooksEntries(db, demo, YEAR);
    const csv = byPath(await quickBooksFiles(db, demo, YEAR, { today: TODAY })).get("entry-numbers.csv") ?? "";
    const rows = dataLines(csv);
    expect(rows[0]).toBe("Journal No.,Date,Description,Entry ID");
    expect(rows).toHaveLength(entries.length + 1);
    entries.forEach((e, i) => {
      const f = csvFields(rows[i + 1] ?? "");
      expect(f[0]).toBe(e.journalNo);
      expect(f[1]).toBe(`${e.date.slice(5, 7)}/${e.date.slice(8, 10)}/${e.date.slice(0, 4)}`);
      expect(f[3]).toBe(e.entryId);
    });
  }, 120_000);

  it("no tax ID in any file", async () => {
    const { id } = await createCompany(db, { name: "Tax Id Co", booksStartDate: "2026-01-01", chart: "starter" }, "t");
    await updateBusinessProfile(db, id, { legalName: "Tax Id Co", ein: "00-0001234" }, "t");
    const payee = { name: "Ada Contracting", is1099: true, aliasKeys: ["ADA CONTRACTING"] };
    await savePayee(db, id, { ...payee, tinType: "ssn", tin: "000-00-4321", entityType: "individual" }, "t");
    const [bank, fees] = await Promise.all(["10000", "41200"].map((c) => ledgerIdOf(id, c)));
    const lines = [
      { ledgerId: bank ?? "", amountCents: 1_000n },
      { ledgerId: fees ?? "", amountCents: -1_000n },
    ];
    await postEntry(
      db,
      id,
      { date: "2026-04-01", description: "Ada Contracting", creationSource: "manual", lines },
      "t",
    );
    await updateBusinessProfile(db, demo, { ein: "00-0001234" }, "t");
    await savePayee(db, demo, { ...payee, tinType: "ssn", tin: "000-00-4321", entityType: "individual" }, "t");
    for (const companyId of [id, demo]) {
      for (const f of await quickBooksFiles(db, companyId, YEAR, { today: TODAY })) {
        const content = decode(f);
        for (const tin of ["00-0001234", "000001234", "000-00-4321", "000004321"]) {
          expect(content, f.path).not.toContain(tin);
        }
      }
    }
  }, 120_000);

  it("the zip is audited without values", async () => {
    const { fileName, bytes } = await buildQuickBooksZip(db, demo, YEAR, "t", { today: TODAY });
    expect(fileName).toBe("riverbend-studio-2026-01-01-to-2026-12-31-quickbooks.zip");
    const paths = Object.keys(unzipSync(bytes));
    for (const p of paths) expect(p.startsWith("quickbooks/")).toBe(true);
    expect(paths).toContain("quickbooks/README.txt");
    const audits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, demo), eq(auditLog.action, "quickbooks_files.download")));
    expect(audits).toHaveLength(1);
    const entryCount = (await loadQuickBooksEntries(db, demo, YEAR)).length;
    expect(audits[0]?.after).toEqual({ ...YEAR, entryCount, fileCount: paths.length });
    expect(audits[0]?.before ?? null).toBeNull();
  }, 120_000);

  it("the same books give the same zip bytes", async () => {
    const a = await buildQuickBooksZip(db, demo, YEAR, "t", { today: TODAY });
    const b = await buildQuickBooksZip(db, demo, YEAR, "t", { today: TODAY });
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
  }, 120_000);

  it("no field in any file starts like a formula", async () => {
    const { id } = await createCompany(db, { name: "Formula Co", booksStartDate: "2026-01-01", chart: "starter" }, "t");
    const made = await createLedger(
      db,
      id,
      { sortCode: "41950", name: "=Fees", type: "revenue", normalSide: "credit" },
      "t",
    );
    const bank = await ledgerIdOf(id, "10000");
    const lines = [
      { ledgerId: bank, amountCents: -2_500n, memo: "+1 refund" },
      { ledgerId: made.id, amountCents: 2_500n },
    ];
    await postEntry(db, id, { date: "2026-05-02", description: "@Vendor", creationSource: "manual", lines }, "t");
    const files = byPath(await quickBooksFiles(db, id, YEAR, { today: TODAY }));
    const iif = [...files].find(([p]) => p.endsWith(".iif"))?.[1] ?? "";
    for (const line of dataLines(iif)) {
      const f = line.split("\t");
      f.forEach((field, i) => {
        const negativeAmount = i === 6 && /^-\d+\.\d\d$/.test(field);
        if (!negativeAmount) expect(field, line).not.toMatch(/^[=+\-@]/);
      });
    }
    expect(iif).toContain("Fees");
    for (const [path, content] of files) {
      if (!path.endsWith(".csv")) continue;
      for (const line of dataLines(content)) {
        for (const field of csvFields(line)) expect(field, `${path}: ${line}`).not.toMatch(/^[=+\-@]/);
      }
    }
    expect(files.get("entry-numbers.csv")).toContain("'@Vendor");
  }, 120_000);

  it("works on an empty range", async () => {
    const files = await quickBooksFiles(db, demo, { from: "2030-01-01", to: "2030-12-31" }, { today: TODAY });
    expect(files.map((f) => f.path)).toEqual([
      "README.txt",
      "desktop/riverbend-studio-2030-01-01-to-2030-12-31.iif",
      "online/chart-of-accounts.csv",
      "entry-numbers.csv",
    ]);
    const text = byPath(files);
    expect(text.get("README.txt")).toContain("No entries in this range");
    const iif = dataLines(text.get("desktop/riverbend-studio-2030-01-01-to-2030-12-31.iif") ?? "");
    expect(iif.every((l) => l.startsWith("!"))).toBe(true);
    expect(dataLines(text.get("online/chart-of-accounts.csv") ?? "")).toEqual(["Account Name,Type,Detail Type"]);
    expect(dataLines(text.get("entry-numbers.csv") ?? "")).toEqual(["Journal No.,Date,Description,Entry ID"]);
  }, 120_000);
});
