import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/**
 * Zod schemas and a reader for Mercury's own report files (`reports/<kind>_<year>.json`, layout in
 * `.sdd/mercury-report-shape.md`). Amounts stay dollars here; the comparison converts with `toCents`.
 */

const amount = z.union([z.number(), z.string()]);
const amounts = z.array(amount);

const columnSchema = z.object({
  label: z.string(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isPartial: z.boolean().nullish(),
});

export interface MercuryRow {
  name: string;
  type?: string | null | undefined;
  ledgerId?: string | null | undefined;
  rowKind: "summary" | "ledger" | "computed";
  amounts: (number | string)[];
  totalAmounts: (number | string)[];
  children?: MercuryRow[] | null | undefined;
}
const rowSchema: z.ZodType<MercuryRow> = z.lazy(() =>
  z.object({
    name: z.string(),
    type: z.string().nullish(),
    ledgerId: z.string().nullish(),
    rowKind: z.enum(["summary", "ledger", "computed"]),
    amounts,
    totalAmounts: amounts,
    children: z.array(rowSchema).nullish(),
  }),
);

export interface MercuryCashBalanceRow {
  ledgerId: string;
  name: string;
  balances: (number | string)[];
  totalBalances: (number | string)[];
  children?: MercuryCashBalanceRow[] | null | undefined;
}
const cashBalanceSchema: z.ZodType<MercuryCashBalanceRow> = z.lazy(() =>
  z.object({
    ledgerId: z.string(),
    name: z.string(),
    balances: amounts,
    totalBalances: amounts,
    children: z.array(cashBalanceSchema).nullish(),
  }),
);

export interface MercuryCashFlowLedgerRow {
  ledgerId: string;
  name: string;
  netCashFlows: (number | string)[];
  totalNetCashFlows: (number | string)[];
  children?: MercuryCashFlowLedgerRow[] | null | undefined;
}
const cashFlowLedgerSchema: z.ZodType<MercuryCashFlowLedgerRow> = z.lazy(() =>
  z.object({
    ledgerId: z.string(),
    name: z.string(),
    netCashFlows: amounts,
    totalNetCashFlows: amounts,
    children: z.array(cashFlowLedgerSchema).nullish(),
  }),
);

const profitAndLossSchema = z.object({ columns: z.array(columnSchema), rows: z.array(rowSchema) });
const balanceSheetSchema = profitAndLossSchema.extend({
  retainedEarnings: z.object({ calculatedRetainedEarnings: amounts, calculatedCurrentYearEarnings: amounts }),
});
const cashFlowSchema = z.object({
  columns: z.array(columnSchema),
  ledgers: z.array(cashFlowLedgerSchema),
  startingBalances: z.array(cashBalanceSchema),
  endingBalances: z.array(cashBalanceSchema),
});

export type MercuryColumn = z.infer<typeof columnSchema>;
export type MercuryReport =
  | { kind: "balanceSheet"; file: string; data: z.infer<typeof balanceSheetSchema> }
  | { kind: "profitAndLoss"; file: string; data: z.infer<typeof profitAndLossSchema> }
  | { kind: "cashFlow"; file: string; data: z.infer<typeof cashFlowSchema> };

const FILE = /^(balance-sheet|profit-and-loss|cash-flow)_(\d{4})\.json$/;

async function readJson(path: string, file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    throw new Error(`Mercury report ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown, file: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`Mercury report ${file}: ${z.prettifyError(result.error)}`);
  return result.data;
}

async function readReport(dir: string, file: string, prefix: string): Promise<MercuryReport> {
  const value = await readJson(join(dir, "reports", file), file);
  if (prefix === "balance-sheet") return { kind: "balanceSheet", file, data: parse(balanceSheetSchema, value, file) };
  if (prefix === "profit-and-loss")
    return { kind: "profitAndLoss", file, data: parse(profitAndLossSchema, value, file) };
  return { kind: "cashFlow", file, data: parse(cashFlowSchema, value, file) };
}

/** Every `reports/{balance-sheet,profit-and-loss,cash-flow}_YYYY.json` in an export folder, sorted by file name. */
export async function readMercuryReports(exportDir: string): Promise<MercuryReport[]> {
  const names = (await readdir(join(exportDir, "reports"))).filter((n) => FILE.test(n)).sort();
  return Promise.all(names.map((file) => readReport(exportDir, file, FILE.exec(file)?.[1] ?? "")));
}
