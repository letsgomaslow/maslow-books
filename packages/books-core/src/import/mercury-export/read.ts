import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { journalEntries, ledgers, sourceAccounts } from "../../db/schema.ts";

/**
 * Zod schemas for a Mercury Books export folder (layout in `.sdd/mercury-export-shape.md`).
 * Unknown fields are allowed (and stripped); missing required fields throw naming the file.
 * Amounts stay JSON numbers (dollars) here and become cents in the loader via `toCents`.
 */

const amount = z.union([z.number(), z.string()]);
const debitCredit = z.enum(["debit", "credit"]);
const optText = z.string().nullish();

const ledgerSchema = z.object({
  id: z.string(),
  name: z.string(),
  sortCode: z.string(),
  type: z.enum(ledgers.type.enumValues),
  subType: z.string(),
  debitCredit,
  parentId: optText,
  isRequired: z.boolean().nullish(),
  requiredLedgerPurpose: optText,
  financialAccountType: optText,
  /** Informational only; opening balances already exist as journal entries. */
  openingBalance: amount.nullish(),
});

const sourceAccountSchema = z.object({
  id: z.string(),
  name: z.string(),
  ledgerId: optText,
  debitCredit: debitCredit.nullish(),
  businessPersonal: optText,
  origin: z.enum(sourceAccounts.origin.enumValues),
});

const tagGroupSchema = z.object({ id: z.string(), name: z.string() });
const tagSchema = z.object({ id: z.string(), name: z.string(), tagGroupId: optText, enabled: z.boolean().nullish() });

/** The bank-feed transaction embedded on a journal line (only the fields the loader uses). */
const lineTransactionSchema = z.object({
  id: z.string(),
  externalMetadataId: optText,
  customCategoryName: optText,
});

/** Line tag references are undocumented: accept a bare id or an object with an id. */
const tagRef = z.union([z.string(), z.object({ id: z.string() })]).transform((t) => (typeof t === "string" ? t : t.id));

/**
 * A line's payment application. The real export names its id `paymentApplicationId`; `id` is also accepted.
 * Resolved to `id` (undefined when neither is present).
 */
const lineApplicationSchema = z
  .object({ id: optText, paymentApplicationId: optText })
  .transform((a) => ({ id: a.id ?? a.paymentApplicationId ?? undefined }));

const lineEntrySchema = z.object({
  id: z.string(),
  amount,
  debitCredit,
  description: optText,
  ledgerId: z.string(),
  transactionId: optText,
  transaction: lineTransactionSchema.nullish(),
  tags: z.array(tagRef).nullish(),
  sortOrder: z.number().nullish(),
  paymentApplications: z.array(lineApplicationSchema).nullish(),
});

const autocatSchema = z.object({
  id: optText,
  ledgerId: optText,
  method: optText,
  confidence: z.number().nullish(),
  createdAt: optText,
});

const journalEntrySchema = z.object({
  id: z.string(),
  description: optText,
  datetime: z.iso.datetime({ offset: true }),
  creationSource: z.enum(journalEntries.creationSource.enumValues),
  isOpeningBalance: z.boolean().nullish(),
  reviewStatus: z.enum(["reviewed", "unreviewed"]).nullish(),
  autocatResult: autocatSchema.nullish(),
  lineEntries: z.array(lineEntrySchema),
});

const booksTransactionSchema = z.object({
  id: z.string(),
  sourceAccountId: z.string(),
  amount,
  datetime: z.iso.datetime({ offset: true }),
  description: optText,
  postedStatus: optText,
  personal: z.boolean().nullish(),
  counterpartyName: optText,
  merchantType: optText,
  teamMemberName: optText,
  transactionMethodKind: optText,
  cardLastFourDigits: optText,
  categorizationMethod: optText,
  note: optText,
});

/** Invoice shapes are not documented beyond their top-level fields, so sub-objects stay lenient. */
const invoiceSchema = z.object({
  id: z.string(),
  referenceNumber: optText,
  customer: z.object({ id: optText, name: optText, email: optText }).nullish(),
  effectiveDate: optText,
  dueDate: optText,
  status: optText,
  grossAmount: amount.nullish(),
  amountRemaining: amount.nullish(),
  lines: z.array(z.object({ description: optText, ledgerId: optText, amount: amount.nullish() })).nullish(),
  paymentApplications: z
    // The real export's invoice applications carry only `amount` and `lineEntryId` (no id).
    .array(z.object({ id: optText, lineEntryId: optText, amount: amount.nullish(), status: optText }))
    .nullish(),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const manifestSchema = z.object({ range: z.object({ start: isoDate, end: isoDate }) });

export interface CashBalanceNode {
  ledgerId: string;
  children?: CashBalanceNode[] | null | undefined;
}
const cashBalanceNode: z.ZodType<CashBalanceNode> = z.lazy(() =>
  z.object({ ledgerId: z.string(), children: z.array(cashBalanceNode).nullish() }),
);
const cashFlowReportSchema = z.object({ startingBalances: z.array(cashBalanceNode) });

export type MercuryLedger = z.infer<typeof ledgerSchema>;
export type MercurySourceAccount = z.infer<typeof sourceAccountSchema>;
export type MercuryTagGroup = z.infer<typeof tagGroupSchema>;
export type MercuryTag = z.infer<typeof tagSchema>;
export type MercuryLineEntry = z.infer<typeof lineEntrySchema>;
export type MercuryJournalEntry = z.infer<typeof journalEntrySchema>;
/** A BooksTransaction plus the untouched JSON record. */
export type MercuryBooksTransaction = z.infer<typeof booksTransactionSchema> & { raw: unknown };
export type MercuryInvoice = z.infer<typeof invoiceSchema>;

export interface MercuryExport {
  dir: string;
  manifest: z.infer<typeof manifestSchema>;
  ledgers: MercuryLedger[];
  sourceAccounts: MercurySourceAccount[];
  tagGroups: MercuryTagGroup[];
  tags: MercuryTag[];
  /** Sorted by `datetime`, then id. */
  journalEntries: MercuryJournalEntry[];
  transactions: MercuryBooksTransaction[];
  invoices: MercuryInvoice[];
  /** `reports/cash-flow_*.json`, reduced to the cash-ledger tree. */
  cashFlowReports: { file: string; startingBalances: CashBalanceNode[] }[];
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const isMissing = (e: unknown): boolean => e instanceof Error && "code" in e && e.code === "ENOENT";

function parseWith<T>(schema: z.ZodType<T>, value: unknown, where: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`Mercury export ${where}: ${z.prettifyError(result.error)}`);
  return result.data;
}

async function readText(dir: string, rel: string, optional: boolean): Promise<string | undefined> {
  try {
    return await readFile(join(dir, rel), "utf8");
  } catch (e) {
    if (optional && isMissing(e)) return undefined;
    throw new Error(`Mercury export ${rel}: ${message(e)}`);
  }
}

function parseJson(text: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`Mercury export ${where}: invalid JSON (${message(e)})`);
  }
}

async function readJsonFile<T>(dir: string, rel: string, schema: z.ZodType<T>): Promise<T> {
  const text = (await readText(dir, rel, false)) ?? "";
  return parseWith(schema, parseJson(text, rel), rel);
}

/** A JSON array file; a missing optional file reads as empty. */
async function readList<T>(dir: string, rel: string, schema: z.ZodType<T>, optional = false): Promise<T[]> {
  const text = await readText(dir, rel, optional);
  return text === undefined ? [] : parseWith(z.array(schema), parseJson(text, rel), rel);
}

/** One record per non-blank line; errors name `file:line`. */
async function readJsonl<T>(dir: string, rel: string, schema: z.ZodType<T>): Promise<{ value: T; raw: unknown }[]> {
  const text = (await readText(dir, rel, false)) ?? "";
  const records: { value: T; raw: unknown }[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    const where = `${rel}:${i + 1}`;
    const raw = parseJson(line, where);
    records.push({ value: parseWith(schema, raw, where), raw });
  });
  return records;
}

/** Sorted relative paths of files (or directories) directly under `rel` matching `pattern`; none if absent. */
async function list(dir: string, rel: string, pattern: RegExp, dirs = false): Promise<string[]> {
  try {
    const items = await readdir(join(dir, rel), { withFileTypes: true });
    return items
      .filter((d) => (dirs ? d.isDirectory() : d.isFile()) && pattern.test(d.name))
      .map((d) => join(rel, d.name))
      .sort();
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
}

async function readEntries(dir: string): Promise<MercuryJournalEntry[]> {
  const files = await list(dir, "journal-entries", /\.jsonl$/);
  const entries = (await Promise.all(files.map((f) => readJsonl(dir, f, journalEntrySchema)))).flat();
  return entries
    .map((r) => r.value)
    .sort((a, b) => Date.parse(a.datetime) - Date.parse(b.datetime) || a.id.localeCompare(b.id));
}

async function readTransactions(dir: string): Promise<MercuryBooksTransaction[]> {
  const accounts = await list(dir, "transactions", /.*/, true);
  const files = (await Promise.all(accounts.map((a) => list(dir, a, /\.jsonl$/)))).flat();
  const records = (await Promise.all(files.map((f) => readJsonl(dir, f, booksTransactionSchema)))).flat();
  return records.map((r) => ({ ...r.value, raw: r.raw }));
}

async function readCashFlowReports(dir: string): Promise<MercuryExport["cashFlowReports"]> {
  const files = await list(dir, "reports", /^cash-flow_.*\.json$/);
  return Promise.all(
    files.map(async (file) => ({ file, ...(await readJsonFile(dir, file, cashFlowReportSchema)) })),
  );
}

/** Read and validate a Mercury Books export folder. */
export async function readMercuryExport(dir: string): Promise<MercuryExport> {
  const [manifest, ledgerList, accounts, tagGroups, tags, invoices] = await Promise.all([
    readJsonFile(dir, "manifest.json", manifestSchema),
    readList(dir, "ledgers.json", ledgerSchema),
    readList(dir, "source-accounts.json", sourceAccountSchema),
    readList(dir, "tag-groups.json", tagGroupSchema, true),
    readList(dir, "tags.json", tagSchema, true),
    readList(dir, "invoices.json", invoiceSchema, true),
  ]);
  const [entries, transactions, cashFlowReports] = await Promise.all([
    readEntries(dir),
    readTransactions(dir),
    readCashFlowReports(dir),
  ]);
  return {
    dir,
    manifest,
    ledgers: ledgerList,
    sourceAccounts: accounts,
    tagGroups,
    tags,
    journalEntries: entries,
    transactions,
    invoices,
    cashFlowReports,
  };
}
