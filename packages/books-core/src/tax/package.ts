import { eq, sql } from "drizzle-orm";
import { zipSync } from "fflate";
import { formatLongDate, localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { companies } from "../db/schema.ts";
import type { FileStore } from "../files/store.ts";
import { writeAudit } from "../ledger/audit.ts";
import { loadCompany } from "../ledger/company-state.ts";
import { type Cents, formatCents } from "../money.ts";
import { getBusinessProfile } from "../profile/business-profile.ts";
import { type BusinessProfile, maskEin } from "../profile/fields.ts";
import { balanceSheet, incomeStatement, trialBalance } from "../reports/index.ts";
import { TAX_DISCLAIMER } from "./catalog/index.ts";
import { contractorSummary } from "./contractors.ts";
import { listPriorPeriodCorrections, priorPeriodCorrectionsCsv } from "./corrections-report.ts";
import { balanceSheetCsv, centsToDecimal, profitAndLossCsv, taxSummaryCsv, trialBalanceCsv } from "./csv.ts";
import { TaxError } from "./errors.ts";
import { contractorsCsv, generalLedgerCsv, type PackagedReceipt, receiptsIndexCsv } from "./package-csv.ts";
import { listPayees } from "./payees.ts";
import { type TaxSummary, taxSummary } from "./summary.ts";
import { type OwnerPayFacts, type YearEndChecklist, yearEndChecklist } from "./year-end.ts";

export interface CpaPackageOptions {
  taxYear: number;
  includeReceipts: boolean;
  /** The day the package says it was made (default `localToday()`); a test seam, so the bytes can be compared. */
  today?: string;
}

/** One file of the package: its path in the zip, what it is (for the README) and its bytes. */
interface PackageFile {
  path: string;
  about: string;
  bytes: Uint8Array;
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s);

/** `Riverbend Studio, Inc.` → `riverbend-studio-inc`; never empty. */
export function slugOf(name: string, fallback = "business"): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug === "" ? fallback : slug;
}

interface Business {
  name: string;
  booksStartDate: string;
  accountingBasis: string;
  closeDate: string | null;
  taxesFiledThrough: string | null;
  profile: BusinessProfile;
}

async function loadBusiness(db: BooksDb, companyId: string): Promise<Business> {
  await loadCompany(db, companyId);
  const [row] = await db.select().from(companies).where(eq(companies.id, companyId));
  if (!row) throw new Error(`Unknown company ${companyId}`);
  const profile = await getBusinessProfile(db, companyId);
  const name = profile.tradeName ?? profile.legalName ?? row.name;
  const { booksStartDate, accountingBasis, closeDate, taxesFiledThrough } = row;
  return { name, booksStartDate, accountingBasis, closeDate, taxesFiledThrough, profile };
}

/**
 * `business-details.txt`: the profile as the tax professional reads it; the EIN is always masked (decision O2).
 * The D-U-N-S Number is not a tax ID, so it is shown in full.
 */
function businessDetails(b: Business): string {
  const p = b.profile;
  const address = [p.addressStreet, p.addressCity, [p.addressState, p.addressZip].filter(Boolean).join(" ")]
    .filter((v) => v !== null && v !== "")
    .join(", ");
  const rows: [string, string | null][] = [
    ["Legal name", p.legalName],
    ["Trade name", p.tradeName],
    ["Legal structure", p.legalStructure],
    ["Tax classification", p.taxClassification],
    ["EIN (masked)", maskEin(p.ein)],
    ["D-U-N-S Number", p.duns],
    ["Formation state", p.formationState],
    ["Date formed", p.dateFormed],
    ["Registered states", p.registeredStates.join(", ") || null],
    ["NAICS code", p.naicsCode],
    ["Address", address || null],
    ["Books start", b.booksStartDate],
    ["Accounting basis", b.accountingBasis],
    ["Books closed through", b.closeDate],
    ["Taxes filed through", b.taxesFiledThrough],
  ];
  return `${rows.map(([k, v]) => `${k}: ${v ?? "Not on file"}`).join("\n")}\n`;
}

/** The tax summary on the profile's form, or why there is none (no classification, or no catalog for the year). */
async function summaryOrReason(db: BooksDb, companyId: string, y: number): Promise<TaxSummary | string> {
  try {
    return await taxSummary(db, companyId, { taxYear: y });
  } catch (e) {
    if (e instanceof TaxError && e.code !== "UNKNOWN_TAX_LINE") return e.message;
    throw e;
  }
}

/** The reports, the tax summary (when there is a form), the ledger, the contractors and the corrections. */
async function bookFiles(db: BooksDb, companyId: string, y: number, summary: TaxSummary | string) {
  const year = { startDate: `${y}-01-01`, endDate: `${y}-12-31` };
  const files: PackageFile[] = [
    {
      path: `reports/profit-and-loss-${y}.csv`,
      about: `Profit & loss for ${y}, by month, with a Total column`,
      bytes: text(profitAndLossCsv(await incomeStatement(db, companyId, { ...year, period: "monthly" }))),
    },
    {
      path: `reports/balance-sheet-${y}-12-31.csv`,
      about: `Balance sheet at ${formatLongDate(year.endDate)}`,
      bytes: text(balanceSheetCsv(await balanceSheet(db, companyId, { ...year, period: "yearly" }))),
    },
    {
      path: `reports/trial-balance-${y}-12-31.csv`,
      about: `Trial balance at ${formatLongDate(year.endDate)}`,
      bytes: text(trialBalanceCsv(await trialBalance(db, companyId, { asOf: year.endDate }))),
    },
  ];
  if (typeof summary !== "string") {
    files.push({
      path: `tax/tax-summary-${summary.form}-${y}.csv`,
      about: `The books by ${summary.formName} line (suggested mapping, not tax advice)`,
      bytes: text(taxSummaryCsv(summary)),
    });
  }
  return files;
}

/** The general ledger, the 1099 contractors and the prior-period corrections (dated from Jan 1 of the year on). */
async function detailFiles(db: BooksDb, companyId: string, y: number): Promise<PackageFile[]> {
  const contractors = await contractorSummary(db, companyId, { taxYear: y });
  const corrections = await listPriorPeriodCorrections(db, companyId, { from: `${y}-01-01` });
  return [
    {
      path: `ledger/general-ledger-${y}.csv`,
      about: `Every journal line dated in ${y}`,
      bytes: text(await generalLedgerCsv(db, companyId, `${y}-01-01`, `${y}-12-31`)),
    },
    {
      path: `1099/contractors-${y}.csv`,
      about: `1099 contractors paid in ${y} (TINs masked)`,
      bytes: text(contractorsCsv(contractors.rows, await listPayees(db, companyId))),
    },
    {
      path: "corrections/prior-period-corrections.csv",
      about: `Prior-period corrections dated ${formatLongDate(`${y}-01-01`)} or later`,
      bytes: text(priorPeriodCorrectionsCsv(corrections)),
    },
  ];
}

type AttachedRow = {
  file_id: string;
  date: string;
  description: string | null;
  file_name: string;
  media_type: string;
  merchant: string | null;
  counterparty: string | null;
  amount: string | null;
  accounts: string | null;
};

/** Every file attached to an entry dated in the year, with what names it: merchant, amount and accounts. */
async function attachedFiles(db: BooksDb, companyId: string, y: number): Promise<AttachedRow[]> {
  const res = await db.execute<AttachedRow>(sql`
    select a.file_id, e.entry_date::text as date, e.description, f.file_name, f.media_type, rc.merchant,
      (select bt.counterparty from journal_lines bl join bank_transactions bt on bt.id = bl.bank_transaction_id
        where bl.journal_entry_id = e.id and bt.counterparty is not null limit 1) as counterparty,
      (select sum(l.amount_cents) from journal_lines l
        where l.journal_entry_id = e.id and l.amount_cents > 0)::text as amount,
      (select string_agg(lg.sort_code || ' ' || lg.name, '; ' order by l.sort_order, l.id)
        from journal_lines l join ledgers lg on lg.id = l.ledger_id
        where l.journal_entry_id = e.id and l.bank_transaction_id is null) as accounts
    from entry_attachments a
    join journal_entries e on e.id = a.entry_id and e.company_id = a.company_id
    join files f on f.id = a.file_id and f.company_id = a.company_id
    left join receipts rc on rc.id = a.receipt_id
    where a.company_id = ${companyId} and e.entry_date >= ${`${y}-01-01`}::date and e.entry_date <= ${`${y}-12-31`}::date
    order by e.entry_date, e.id, a.file_id`);
  return res.rows;
}

const MEDIA_EXT: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };

function extensionOf(fileName: string, mediaType: string): string {
  const fromName = /\.([a-z0-9]{1,8})$/i.exec(fileName)?.[1]?.toLowerCase();
  return fromName ?? MEDIA_EXT[mediaType] ?? "bin";
}

/** `receipts/<date>_<merchant>_<amount>.<ext>`; a name already taken gets `-2`, `-3`… before the extension. */
function receiptPath(r: AttachedRow, amount: Cents, taken: Set<string>): string {
  const merchant = slugOf(r.merchant ?? r.counterparty ?? r.description ?? "", "receipt");
  const base = `receipts/${r.date}_${merchant}_${centsToDecimal(amount)}`;
  const ext = extensionOf(r.file_name, r.media_type);
  let path = `${base}.${ext}`;
  for (let n = 2; taken.has(path); n++) path = `${base}-${n}.${ext}`;
  taken.add(path);
  return path;
}

/** A stored file that is gone from disk (moved or deleted outside the app): `readFile`'s ENOENT. */
const isMissingFile = (e: unknown): boolean => e instanceof Error && "code" in e && e.code === "ENOENT";

/** The stored file's bytes, or null when its file is missing from the store; any other failure is thrown. */
async function readStored(files: FileStore, companyId: string, fileId: string): Promise<Uint8Array | null> {
  try {
    return (await files.read(companyId, fileId)).bytes;
  } catch (e) {
    if (isMissingFile(e)) return null;
    throw e;
  }
}

/** The receipts part of the package: the files, `receipts/index.csv`, and how many were packed or missing. */
interface ReceiptFiles {
  files: PackageFile[];
  found: number;
  missing: number;
}

/**
 * The year's receipt files and `receipts/index.csv`. A receipt whose stored file is missing doesn't fail the package:
 * it is left out, and its index row has no file and the note "file not found".
 */
async function receiptFiles(db: BooksDb, files: FileStore, companyId: string, y: number): Promise<ReceiptFiles> {
  const taken = new Set<string>();
  const out: PackageFile[] = [];
  const index: PackagedReceipt[] = [];
  for (const r of await attachedFiles(db, companyId, y)) {
    const amountCents = BigInt(r.amount ?? "0");
    const bytes = await readStored(files, companyId, r.file_id);
    const path = bytes === null ? null : receiptPath(r, amountCents, taken);
    if (path !== null && bytes !== null) out.push({ path, about: "", bytes });
    index.push({ path, entryDate: r.date, description: r.description ?? "", amountCents, account: r.accounts ?? "" });
  }
  const about = `Receipts attached to entries dated in ${y}: each file and its entry`;
  const indexFile = { path: "receipts/index.csv", about, bytes: text(receiptsIndexCsv(index)) };
  return { files: [indexFile, ...out], found: out.length, missing: index.length - out.length };
}

interface ReadmeInput {
  business: Business;
  taxYear: number;
  today: string;
  summary: TaxSummary | string;
  checklist: YearEndChecklist;
  files: PackageFile[];
  /** Null when receipts weren't asked for. */
  receipts: { found: number; missing: number } | null;
}

/** The form line of the README: the form's name, or why there is no tax summary. */
function formLines(summary: TaxSummary | string): string[] {
  if (typeof summary === "string") return ["Form: none in this package", `No tax summary: ${summary}`];
  return [`Form: ${summary.formName}`, ...(summary.caveat === null ? [] : [summary.caveat])];
}

/** The checklist, one line per check with its status as a word. */
function checklistLines(c: YearEndChecklist): string[] {
  return [
    `Year-end checklist: ${c.ready ? "ready" : "not ready"}`,
    ...c.items.map((i) => `${i.ok ? "✓ Done" : "✗ To do"}  ${i.label}: ${i.detail}`),
  ];
}

/** The owner-pay facts as the Year end screen shows them: the title, the lines, each account, the questions. */
function ownerPayLines(f: OwnerPayFacts): string[] {
  const kind = { salary: "salary", distribution: "distributions" } as const;
  return [
    "Year-end facts",
    f.title,
    ...f.lines,
    ...f.ledgers.map((l) => `  ${l.name} (${kind[l.kind]}): $${formatCents(l.amountCents)}`),
    "Questions:",
    ...f.questions.map((q) => `- ${q}`),
  ];
}

/** The README's receipts lines: how many files, and how many couldn't be found (marked in the index). */
function receiptLines(r: ReadmeInput["receipts"]): string[] {
  if (r === null) return [];
  const files = (n: number) => `${n} receipt ${n === 1 ? "file" : "files"}`;
  const lines = [`receipts/: ${files(r.found)}, listed in receipts/index.csv`];
  if (r.missing > 0) {
    lines.push(
      `receipts/: ${files(r.missing)} could not be found in the file store, so ${r.missing === 1 ? "it is" : "they are"} not in this package; receipts/index.csv marks ${r.missing === 1 ? "it" : "them"} "file not found"`,
    );
  }
  return lines;
}

/** Masking covers what Maslow Books writes; a receipt is the owner's own upload, copied byte for byte. */
const RECEIPTS_NOT_MASKED =
  "Receipt files are copied as uploaded and are not masked: a W-9 or a payment confirmation may show a full TIN or " +
  "EIN. Check the receipts before you share this package, or download it without receipts.";

/** `README.txt`: who, which form and year, the disclaimer, the checklist and what each file is. */
function readme(r: ReadmeInput): string {
  const fileLines = [
    "README.txt: this file",
    "business-details.txt: the business profile (EIN masked)",
    ...r.files.filter((f) => f.about !== "").map((f) => `${f.path}: ${f.about}`),
    ...receiptLines(r.receipts),
  ];
  const sections = [
    [`${r.business.name}: CPA package`, ...formLines(r.summary), `Tax year: ${r.taxYear}`],
    [`Generated: ${formatLongDate(r.today)}`],
    [TAX_DISCLAIMER, "Amounts are cash basis, in US dollars."],
    [
      "Tax ID numbers are masked in the files Maslow Books writes: the EIN and contractor TINs show only their last 4 digits.",
      ...(r.receipts === null ? [] : [RECEIPTS_NOT_MASKED]),
      "Your tax professional will ask you for the full numbers directly.",
    ],
    checklistLines(r.checklist),
    ...(r.checklist.ownerPay === null ? [] : [ownerPayLines(r.checklist.ownerPay)]),
    ["Files", ...fileLines],
  ];
  return `${sections.map((s) => s.join("\n")).join("\n\n")}\n`;
}

/** The zip, with every file's time set to noon of `today` (local fields, as zip stores them): same input, same bytes. */
function zip(files: PackageFile[], today: string): Uint8Array {
  const [y, m, d] = today.split("-").map(Number);
  const mtime = new Date(y ?? 1980, (m ?? 1) - 1, d ?? 1, 12);
  return zipSync(Object.fromEntries(files.map((f) => [f.path, [f.bytes, { mtime }]])));
}

/**
 * The one download for the tax professional: a zip of the README (disclaimer, checklist, what each file is), the
 * business details, the year's P&L, balance sheet and trial balance, the tax summary (when the profile names a form),
 * the general ledger, the 1099 contractors, the prior-period corrections and, on request, the receipts. Tax IDs are
 * always masked (owner decision O2). Reads the books only, so it works on the mirror; audited `cpa_package.download`.
 */
export async function buildCpaPackage(
  db: BooksDb,
  files: FileStore,
  companyId: string,
  opts: CpaPackageOptions,
  actor: string,
): Promise<{ fileName: string; bytes: Uint8Array }> {
  const { taxYear, includeReceipts } = opts;
  const today = opts.today ?? localToday();
  const business = await loadBusiness(db, companyId);
  const summary = await summaryOrReason(db, companyId, taxYear);
  const checklist = await yearEndChecklist(db, companyId, { taxYear, today, cpaWords: true });
  const receipts = includeReceipts ? await receiptFiles(db, files, companyId, taxYear) : null;
  const contents = [
    ...(await bookFiles(db, companyId, taxYear, summary)),
    ...(await detailFiles(db, companyId, taxYear)),
    ...(receipts?.files ?? []),
  ];
  const receiptCounts = receipts === null ? null : { found: receipts.found, missing: receipts.missing };
  const head: PackageFile[] = [
    {
      path: "README.txt",
      about: "",
      bytes: text(readme({ business, taxYear, today, summary, checklist, files: contents, receipts: receiptCounts })),
    },
    { path: "business-details.txt", about: "", bytes: text(businessDetails(business)) },
  ];
  const all = [...head, ...contents];
  await db.transaction(async (tx) => {
    const after = { taxYear, includeReceipts, fileCount: all.length };
    await writeAudit(tx, companyId, {
      actor,
      action: "cpa_package.download",
      entityType: "company",
      entityId: companyId,
      after,
    });
  });
  return { fileName: `${slugOf(business.name)}-${taxYear}-cpa-package.zip`, bytes: zip(all, today) };
}
