// The CPA package's own CSVs: the general ledger, the 1099 contractors and the receipts index. The contractor status
// and entity-type words repeat books-ui's (`screens/taxes/payeeDraft.ts`), which books-core can't import (ruling
// F17); `apps/books-local` tests that the two agree.
import { sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import type { Cents } from "../money.ts";
import type { ContractorRow, MissingItem } from "./contractors.ts";
import { centsToDecimal, csvLine } from "./csv.ts";
import type { PayeeView } from "./payees.ts";
import type { EntityType } from "./tin.ts";

/** The W-9's names for each entity type (books-ui's `ENTITY_TYPE_LABELS`). */
export const ENTITY_TYPE_TEXT: Record<EntityType, string> = {
  individual: "Individual",
  soleProprietor: "Sole proprietor",
  partnership: "Partnership",
  llc: "LLC",
  corporation: "C corporation",
  sCorporation: "S corporation",
  other: "Other",
};

const MISSING_TEXT: Record<MissingItem, string> = {
  tin: "TIN",
  w9: "W-9",
  address: "address",
  entityType: "entity type",
};

/** A contractor's status as books-ui words it, in the ruled order (F20). */
export function contractorStatusText(row: ContractorRow): string {
  if (row.exemptReason === "corporation") return "Exempt: corporation";
  if (!row.needs1099) return "Below threshold";
  if (row.missing.length > 0) return `Missing: ${row.missing.map((m) => MISSING_TEXT[m]).join(", ")}`;
  return "Needs a 1099";
}

/** `1 Test Way, Sampletown, OR 97000`, from the parts on file. */
function addressOf(p: PayeeView | undefined): string {
  if (!p) return "";
  const cityLine = [p.addressCity, [p.addressState, p.addressZip].filter((v) => v !== null).join(" ")]
    .filter((v) => v !== null && v !== "")
    .join(", ");
  return [p.addressStreet, cityLine].filter((v) => v !== null && v !== "").join(", ");
}

/** The year's 1099 contractors: TINs as the summary carries them (masked), with each payee's address. */
export function contractorsCsv(rows: ContractorRow[], payees: PayeeView[]): string {
  const byId = new Map(payees.map((p) => [p.id, p]));
  const header = ["Name", "Entity type", "TIN", "W-9 received", "Address", "Reportable", "Excluded", "Status"];
  const lines = rows.map((r) => [
    r.name,
    r.entityType === null ? "" : ENTITY_TYPE_TEXT[r.entityType],
    r.tinMasked ?? "",
    r.w9ReceivedOn ?? "",
    addressOf(byId.get(r.payeeId)),
    centsToDecimal(r.reportableCents),
    centsToDecimal(r.excludedCents),
    contractorStatusText(r),
  ]);
  return [header, ...lines].map(csvLine).join("");
}

type LedgerLine = {
  date: string;
  entry_id: string;
  description: string | null;
  code: string;
  account: string;
  cents: string;
  memo: string | null;
  counterparty: string | null;
};

/** Every journal line dated in the window, by date, entry and line order, with its bank row's counterparty. */
async function ledgerLines(db: BooksDb, companyId: string, from: string, to: string): Promise<LedgerLine[]> {
  const res = await db.execute<LedgerLine>(sql`
    select e.entry_date::text as date, e.id as entry_id, e.description, lg.sort_code as code, lg.name as account,
      l.amount_cents::text as cents, l.memo,
      (select bt.counterparty from journal_lines bl join bank_transactions bt on bt.id = bl.bank_transaction_id
        where bl.journal_entry_id = e.id and bt.counterparty is not null order by bl.sort_order, bl.id limit 1)
        as counterparty
    from journal_lines l
    join journal_entries e on e.id = l.journal_entry_id
    join ledgers lg on lg.id = l.ledger_id
    where l.company_id = ${companyId} and e.company_id = ${companyId}
      and e.entry_date >= ${from}::date and e.entry_date <= ${to}::date
    order by e.entry_date, e.id, l.sort_order, l.id`);
  return res.rows;
}

/** The general ledger for the window: one row per line, its amount in the Debit or the Credit column. */
export async function generalLedgerCsv(db: BooksDb, companyId: string, from: string, to: string): Promise<string> {
  const header = [
    "Date",
    "Entry ID",
    "Description",
    "Account code",
    "Account",
    "Debit",
    "Credit",
    "Memo",
    "Counterparty",
  ];
  const rows = (await ledgerLines(db, companyId, from, to)).map((l) => {
    const cents: Cents = BigInt(l.cents);
    return [
      l.date,
      l.entry_id,
      l.description ?? "",
      l.code,
      l.account,
      cents > 0n ? centsToDecimal(cents) : "",
      cents < 0n ? centsToDecimal(-cents) : "",
      l.memo ?? "",
      l.counterparty ?? "",
    ];
  });
  return [header, ...rows].map(csvLine).join("");
}

/** A receipt file in the package and the entry it is attached to. */
export interface PackagedReceipt {
  /** The path inside the zip, `receipts/<date>_<merchant>_<amount>.<ext>`; null when the stored file is missing. */
  path: string | null;
  entryDate: string;
  description: string;
  amountCents: Cents;
  account: string;
}

/**
 * `receipts/index.csv`: each receipt file and its entry's date, description, amount and account. A receipt whose
 * stored file is missing has no file and the note "file not found".
 */
export function receiptsIndexCsv(list: PackagedReceipt[]): string {
  const header = ["File", "Entry date", "Description", "Amount", "Account", "Note"];
  const rows = list.map((r) => [
    r.path === null ? "" : r.path.replace(/^receipts\//, ""),
    r.entryDate,
    r.description,
    centsToDecimal(r.amountCents),
    r.account,
    r.path === null ? "file not found" : "",
  ]);
  return [header, ...rows].map(csvLine).join("");
}
