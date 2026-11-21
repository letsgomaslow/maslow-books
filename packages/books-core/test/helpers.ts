import { type BooksDb, openDatabase } from "../src/db/client.ts";
import { createCompany } from "../src/ledger/company.ts";
import { upsertLedgers } from "../src/ledger/chart.ts";

export async function newTestDb(): Promise<BooksDb> {
  return openDatabase();
}

/** A company with Cash (10000), Revenue (40000) and Office Expense (54000); returns ids by sort code. */
export async function seedBasicCompany(db: BooksDb, opts: { name?: string; booksStartDate?: string } = {}) {
  const { id: companyId } = await createCompany(db, {
    name: opts.name ?? "Acme",
    booksStartDate: opts.booksStartDate ?? "2025-01-01",
  });
  const ids = await upsertLedgers(db, companyId, [
    { sortCode: "10000", name: "Cash", type: "asset", subType: "cash", normalSide: "debit" },
    { sortCode: "40000", name: "Revenue", type: "revenue", subType: "sales", normalSide: "credit" },
    { sortCode: "54000", name: "Office Expense", type: "expense", subType: "operating", normalSide: "debit" },
  ]);
  const ledger = (code: string) => ids.get(code)!;
  return { companyId, cash: ledger("10000"), revenue: ledger("40000"), expense: ledger("54000"), ids };
}
