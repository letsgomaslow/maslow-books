import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { buildPeriods, createCompany, importMercuryExport } from "../src/index.ts";
import { compareWithMercury, reportOptionsFor } from "../src/parity/compare.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));

async function mirrorCompany(db: BooksDb): Promise<string> {
  const { id } = await createCompany(db, { name: "Mini mirror", booksStartDate: "2025-01-01", kind: "mirror" });
  await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode: "mirror", actor: "test" });
  return id;
}

interface JsonRow {
  name: string;
  amounts: number[];
  children?: JsonRow[];
}

function findJsonRow(rows: JsonRow[], name: string): JsonRow | undefined {
  for (const row of rows) {
    if (row.name === name) return row;
    const hit = findJsonRow(row.children ?? [], name);
    if (hit) return hit;
  }
  return undefined;
}

/** Remove the row called `name` (wherever it sits) from a report's row tree; returns whether it was found. */
function dropJsonRow(rows: JsonRow[], name: string): boolean {
  const i = rows.findIndex((r) => r.name === name);
  if (i >= 0) {
    rows.splice(i, 1);
    return true;
  }
  return rows.some((r) => dropJsonRow(r.children ?? [], name));
}

/** A copy of the fixture with `edit` applied to one of its report files; removed by `rm` after use. */
async function editedCopy<T>(report: string, edit: (data: T) => void): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "parity-"));
  await cp(FIXTURE, dir, { recursive: true });
  const file = join(dir, "reports", report);
  const data = JSON.parse(await readFile(file, "utf8")) as T;
  edit(data);
  await writeFile(file, JSON.stringify(data));
  return dir;
}

const editedPnlCopy = (edit: (report: { rows: JsonRow[] }) => void) => editedCopy("profit-and-loss_2026.json", edit);

interface JsonCashRow {
  ledgerId: string;
  name: string;
  totalNetCashFlows?: number[];
  children?: JsonCashRow[];
}
interface JsonCashFlow {
  ledgers: JsonCashRow[];
  endingBalances: JsonCashRow[];
}
const editedCashFlowCopy = (edit: (report: JsonCashFlow) => void) => editedCopy("cash-flow_2026.json", edit);

describe("compareWithMercury (mini fixture)", () => {
  let db: BooksDb;
  let companyId: string;
  let tamperedDir: string;
  beforeAll(async () => {
    db = await newTestDb();
    companyId = await mirrorCompany(db);
    tamperedDir = await editedPnlCopy((report) => {
      const row = findJsonRow(report.rows, "Uncategorized Cash Outflow");
      if (!row || row.amounts[1] !== 7.5) throw new Error("fixture changed: expected 7.5 in 2026-02");
      row.amounts[1] = 7.51;
    });
  });
  afterAll(async () => {
    await db.$client.close();
    await rm(tamperedDir, { recursive: true, force: true });
  });

  it("matches the mirror-imported mini export to the cent", async () => {
    const result = await compareWithMercury(db, companyId, FIXTURE);
    expect(result.mismatches).toEqual([]);
    expect(result.checked).toBeGreaterThan(50);
    for (const kind of ["balanceSheet", "profitAndLoss", "cashFlow"] as const) {
      expect(result.byReport[kind].checked).toBeGreaterThan(0);
      expect(result.byReport[kind].mismatched).toBe(0);
    }
    const { balanceSheet, profitAndLoss, cashFlow } = result.byReport;
    expect(balanceSheet.checked + profitAndLoss.checked + cashFlow.checked).toBe(result.checked);
  });

  it("reports a one-cent change as exactly one mismatch naming the row and column", async () => {
    const result = await compareWithMercury(db, companyId, tamperedDir);
    expect(result.mismatches).toEqual([
      {
        report: "profitAndLoss",
        column: "2026-02",
        row: "Other Expenses / Uncategorized Cash Outflow",
        ledgerExtId: "7624bf6e-95ca-433d-a8ee-148674b76575",
        field: "amounts",
        mercury: 751n,
        ours: 750n,
      },
    ]);
    expect(result.byReport.profitAndLoss.mismatched).toBe(1);
  });
});

describe("rows present on one side only", () => {
  let db: BooksDb;
  let companyId: string;
  const dirs: string[] = [];
  beforeAll(async () => {
    db = await newTestDb();
    companyId = await mirrorCompany(db);
  });
  afterAll(async () => {
    await db.$client.close();
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });
  const without = async (name: string) => {
    const dir = await editedPnlCopy((report) => {
      if (!dropJsonRow(report.rows, name)) throw new Error(`fixture changed: no row ${name}`);
    });
    dirs.push(dir);
    return compareWithMercury(db, companyId, dir);
  };

  it("accepts Mercury omitting a row that is zero in every column", async () => {
    expect((await without("Meals")).mismatches).toEqual([]);
  });

  it("flags a non-zero row of ours that Mercury lacks, cell by cell", async () => {
    const result = await without("Uncategorized Cash Outflow");
    const cell = (field: "amounts" | "totalAmounts") => ({
      report: "profitAndLoss",
      column: "2026-02",
      row: "Other Expenses / Uncategorized Cash Outflow",
      ledgerExtId: "7624bf6e-95ca-433d-a8ee-148674b76575",
      field,
      mercury: 0n,
      ours: 750n,
    });
    expect(result.mismatches).toEqual([cell("amounts"), cell("totalAmounts")]);
  });
});

describe("cash-flow totals and nesting", () => {
  let db: BooksDb;
  let companyId: string;
  const dirs: string[] = [];
  beforeAll(async () => {
    db = await newTestDb();
    companyId = await mirrorCompany(db);
  });
  afterAll(async () => {
    await db.$client.close();
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });
  const compareEdited = async (edit: (report: JsonCashFlow) => void) => {
    const dir = await editedCashFlowCopy(edit);
    dirs.push(dir);
    return compareWithMercury(db, companyId, dir);
  };

  it("compares rolled-up totals: a one-cent change to totalNetCashFlows is one mismatch on the (total) row", async () => {
    const result = await compareEdited((report) => {
      const row = report.ledgers.find((r) => r.name === "Owner Contributions");
      if (!row?.totalNetCashFlows || row.totalNetCashFlows[2] !== 250) throw new Error("fixture changed");
      row.totalNetCashFlows[2] = 250.01;
    });
    expect(result.mismatches).toEqual([
      {
        report: "cashFlow",
        column: "2026-03",
        row: "ledgers / Owner Contributions (total)",
        ledgerExtId: "9d7cf1cd-0987-45a2-a50a-282244ecbf32",
        field: "netCashFlows",
        mercury: 25001n,
        ours: 25000n,
      },
    ]);
  });

  it("compares nesting: a cash ledger moved to another parent is a mismatch on both placements", async () => {
    const result = await compareEdited((report) => {
      const parent = report.endingBalances.find((r) => r.name === "Cash and Cash Equivalents");
      const child = parent?.children?.find((r) => r.name === "Checking");
      if (!parent || !child) throw new Error("fixture changed");
      parent.children = [];
      report.endingBalances.push(child);
    });
    const rows = new Set(result.mismatches.map((m) => m.row));
    expect(rows).toEqual(
      new Set([
        "endingBalances / Checking",
        "endingBalances / Checking (total)",
        "endingBalances / Cash and Cash Equivalents / Checking",
        "endingBalances / Cash and Cash Equivalents / Checking (total)",
      ]),
    );
    expect(result.mismatches.every((m) => m.ledgerExtId === "428e360b-85a4-48a3-aef5-625ca99cac7c")).toBe(true);
  });
});

describe("reportOptionsFor", () => {
  const months = (labels: string[]) =>
    labels.map((label) => {
      const [y, m] = label.split("-").map(Number) as [number, number];
      const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      return { label, startDate: `${label}-01`, endDate: end, isPartial: false };
    });

  it("partial column ends at export end date", () => {
    const columns = [
      ...months(["2026-09", "2026-10"]),
      { label: "2026-11", startDate: "2026-11-01", endDate: "2026-11-21", isPartial: true },
    ];
    const opts = reportOptionsFor(columns);
    const ours = buildPeriods(opts.startDate, opts.endDate, opts.period, opts.asOf);
    expect(ours.map((c) => [c.label, c.startDate, c.endDate])).toEqual([
      ["2026-09", "2026-09-01", "2026-09-30"],
      ["2026-10", "2026-10-01", "2026-10-31"],
      ["2026-11", "2026-11-01", "2026-11-21"],
    ]);
    expect(ours.at(-1)?.isPartial).toBe(true);
  });

  it("starts mid-year when Mercury's first column does (books opened in November)", () => {
    const opts = reportOptionsFor(months(["2022-11", "2022-12"]));
    expect(opts).toMatchObject({ startDate: "2022-11-01", endDate: "2022-12-31", period: "monthly" });
    expect(buildPeriods(opts.startDate, opts.endDate, opts.period, opts.asOf)).toHaveLength(2);
  });
});
