import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findRetiredWords } from "../../books-ui/src/help/retired.ts";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { createDemoBusiness } from "../src/demo/seed.ts";
import { accountTotals, loadQuickBooksEntries } from "../src/export/quickbooks/entries.ts";
import { type QbEntry, QuickBooksExportError } from "../src/export/quickbooks/types.ts";
import { createFileStore } from "../src/files/store.ts";
import { createCompany } from "../src/ledger/company.ts";
import { postEntry } from "../src/ledger/post.ts";
import type { Cents } from "../src/money.ts";
import { ledgerActivity, loadLedgers } from "../src/reports/activity.ts";
import { addDays } from "../src/reports/periods.ts";
import { trialBalance } from "../src/reports/trial-balance.ts";
import { newTestDb } from "./helpers.ts";

const YEAR = { from: "2026-01-01", to: "2026-12-31" };

let db: BooksDb;
let dir: string;
let demo: string;
let demoEntries: QbEntry[];

/** ledgerId -> debit-positive balance from inception, as of `asOf`; zero rows are absent (as in `trialBalance`). */
async function tbMap(companyId: string, asOf: string): Promise<Map<string, Cents>> {
  const { rows } = await trialBalance(db, companyId, { asOf });
  return new Map(rows.map((r) => [r.ledgerId, r.debitCents - r.creditCents]));
}

/** ledgerId -> the range's activity, zeros included. */
async function activityMap(companyId: string, from: string, to: string): Promise<Map<string, Cents>> {
  const raw = await ledgerActivity(db, companyId, [{ startDate: from, endDate: to }], "activity");
  return new Map([...raw].map(([id, cols]) => [id, cols[0] ?? 0n]));
}

async function ledgerIdOf(companyId: string, sortCode: string): Promise<string> {
  const found = (await loadLedgers(db, companyId)).find((l) => l.sortCode === sortCode);
  if (!found) throw new Error(`no ledger ${sortCode}`);
  return found.id;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-qb-entries-"));
  db = await newTestDb();
  const store = createFileStore(dir, db);
  ({ companyId: demo } = await createDemoBusiness(db, store, { today: "2027-01-15" }, "t"));
  demoEntries = await loadQuickBooksEntries(db, demo, YEAR);
}, 300_000);

afterAll(async () => {
  await closeDatabase(db);
  await rm(dir, { recursive: true, force: true });
});

describe("QuickBooks entries", () => {
  it("every demo entry balances", () => {
    expect(demoEntries.length).toBeGreaterThan(0);
    for (const e of demoEntries) {
      expect(e.lines.length).toBeGreaterThanOrEqual(2);
      expect(e.lines.reduce((acc, l) => acc + l.amountCents, 0n)).toBe(0n);
    }
  });

  it("totals per account equal the year's activity and the trial balance", async () => {
    const totals = accountTotals(demoEntries);
    expect(totals).toEqual(await activityMap(demo, YEAR.from, YEAR.to));
    const tb = await tbMap(demo, YEAR.to);
    for (const [id, total] of totals) expect(tb.get(id) ?? 0n).toBe(total);
    for (const id of tb.keys()) expect(totals.has(id)).toBe(true);
    // 19300 Credit Card Payments in Transit: matched card payments meet there and clear to zero by year end, so the
    // trial balance drops it while the export keeps its lines (R3, R10).
    const inTransit = await ledgerIdOf(demo, "19300");
    expect(totals.get(inTransit)).toBe(0n);
    expect(tb.has(inTransit)).toBe(false);
  });

  it("a range that starts mid-books ties to activity, not to the balance from inception", async () => {
    const firstMonth = demoEntries[0]?.date.slice(0, 7) ?? "";
    const [y, m] = firstMonth.split("-").map(Number);
    const from = `${m === 12 ? (y ?? 0) + 1 : y}-${String(m === 12 ? 1 : (m ?? 0) + 1).padStart(2, "0")}-01`;
    const totals = accountTotals(await loadQuickBooksEntries(db, demo, { from, to: YEAR.to }));
    expect(totals).toEqual(await activityMap(demo, from, YEAR.to));
    const [atEnd, beforeStart] = await Promise.all([tbMap(demo, YEAR.to), tbMap(demo, addDays(from, -1))]);
    for (const id of new Set([...atEnd.keys(), ...beforeStart.keys(), ...totals.keys()])) {
      expect(totals.get(id) ?? 0n).toBe((atEnd.get(id) ?? 0n) - (beforeStart.get(id) ?? 0n));
    }
    const differs = [...atEnd].some(([id, bal]) => (totals.get(id) ?? 0n) !== bal);
    expect(differs).toBe(true);
  });

  it("journal numbers are MBYYMM-NNNN, unique and in order", () => {
    const numbers = demoEntries.map((e) => e.journalNo);
    for (const n of numbers) expect(n).toMatch(/^MB\d{4}-\d{4}$/);
    expect(new Set(numbers).size).toBe(numbers.length);
    let month = "";
    let seq = 0;
    for (const e of demoEntries) {
      const ym = e.date.slice(0, 7);
      seq = ym === month ? seq + 1 : 1;
      month = ym;
      expect(e.journalNo).toBe(`MB${ym.slice(2, 4)}${ym.slice(5, 7)}-${String(seq).padStart(4, "0")}`);
    }
    const dates = demoEntries.map((e) => e.date);
    expect(dates).toEqual([...dates].sort());
  });

  it("the same books give the same order whatever the insertion order", async () => {
    const posts = (bank: string, income: string, prepaid: string) => [
      {
        description: "Client B",
        lines: [
          { ledgerId: bank, amountCents: 500n },
          { ledgerId: income, amountCents: -500n },
        ],
      },
      {
        description: "Client A",
        lines: [
          { ledgerId: bank, amountCents: 900n },
          { ledgerId: income, amountCents: -900n },
        ],
      },
      {
        description: "Client A",
        lines: [
          { ledgerId: prepaid, amountCents: 900n },
          { ledgerId: bank, amountCents: -900n },
        ],
      },
    ];
    const comparable = async (reverse: boolean) => {
      const { id } = await createCompany(db, { name: "Order test", booksStartDate: "2026-01-01", chart: "starter" });
      const codes = new Map((await loadLedgers(db, id)).map((l) => [l.id, l.sortCode]));
      const [bank, income, prepaid] = await Promise.all(["10000", "41200", "13000"].map((c) => ledgerIdOf(id, c)));
      const list = posts(bank ?? "", income ?? "", prepaid ?? "");
      for (const p of reverse ? list.reverse() : list) {
        await postEntry(db, id, { date: "2026-03-05", creationSource: "manual", ...p }, "t");
      }
      const entries = await loadQuickBooksEntries(db, id, YEAR);
      return entries.map(({ entryId: _id, lines, ...rest }) => ({
        ...rest,
        lines: lines.map((l) => ({ ...l, ledgerId: codes.get(l.ledgerId) })),
      }));
    };
    const a = await comparable(false);
    const b = await comparable(true);
    expect(a).toHaveLength(3);
    expect(a).toEqual(b);
    expect(a.map((e) => e.journalNo)).toEqual(["MB2603-0001", "MB2603-0002", "MB2603-0003"]);
    expect(a.map((e) => e.description)).toEqual(["Client A", "Client A", "Client B"]);
    // The two "Client A" entries tie on date, time and description: the canonical line text decides (R4 step 4).
    expect(a.map((e) => e.lines.map((l) => l.ledgerId))).toEqual([
      ["10000", "41200"],
      ["13000", "10000"],
      ["10000", "41200"],
    ]);
  });

  it("orders by time before description, and an entry with no time comes last on its day", async () => {
    const { id } = await createCompany(db, { name: "Time test", booksStartDate: "2026-01-01", chart: "starter" });
    const [bank, income] = await Promise.all(["10000", "41200"].map((c) => ledgerIdOf(id, c)));
    const lines = [
      { ledgerId: bank ?? "", amountCents: 100n },
      { ledgerId: income ?? "", amountCents: -100n },
    ];
    const base = { date: "2026-04-02", creationSource: "manual", lines };
    await postEntry(db, id, { ...base, description: "A no time" }, "t");
    await postEntry(db, id, { ...base, description: "B later", at: "2026-04-02T15:00:00Z" }, "t");
    await postEntry(db, id, { ...base, description: "C earlier", at: "2026-04-02T09:00:00Z" }, "t");
    const entries = await loadQuickBooksEntries(db, id, YEAR);
    expect(entries.map((e) => [e.journalNo, e.description])).toEqual([
      ["MB2604-0001", "C earlier"],
      ["MB2604-0002", "B later"],
      ["MB2604-0003", "A no time"],
    ]);
  });

  it("unreviewed and opening entries are included", async () => {
    const { id } = await createCompany(db, { name: "Kinds test", booksStartDate: "2026-01-01", chart: "starter" });
    const [bank, income] = await Promise.all(["10000", "41200"].map((c) => ledgerIdOf(id, c)));
    const lines = [
      { ledgerId: bank ?? "", amountCents: 100n },
      { ledgerId: income ?? "", amountCents: -100n },
    ];
    const base = { date: "2026-02-01", creationSource: "manual", lines };
    await postEntry(db, id, { ...base, description: "Not reviewed", reviewStatus: "unreviewed" }, "t");
    await postEntry(db, id, { ...base, description: "Opening", isOpeningBalance: true, reviewStatus: "reviewed" }, "t");
    const entries = await loadQuickBooksEntries(db, id, YEAR);
    expect(entries.map((e) => [e.description, e.reviewed])).toEqual([
      ["Not reviewed", false],
      ["Opening", true],
    ]);
  });

  it("refuses from after to, in plain words", async () => {
    const err = await loadQuickBooksEntries(db, demo, { from: "2026-12-31", to: "2026-01-01" }).catch(
      (e: unknown) => e,
    );
    if (!(err instanceof QuickBooksExportError)) throw new Error(`expected a QuickBooksExportError, got ${err}`);
    expect(err.code).toBe("BAD_RANGE");
    expect(err.message).toBe("The start date 2026-12-31 is after the end date 2026-01-01.");
    expect(findRetiredWords(err.message)).toEqual([]);
  });
});
