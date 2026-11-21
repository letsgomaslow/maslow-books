import type { BooksDb } from "../db/client.ts";
import type { Cents } from "../money.ts";
import { ledgerActivity, loadLedgers } from "./activity.ts";
import { assertIsoDate } from "./periods.ts";

export interface TrialBalanceRow {
  ledgerId: string;
  sortCode: string;
  name: string;
  debitCents: Cents;
  creditCents: Cents;
}

/** Stored-line balance of every ledger with a non-zero balance as of `asOf`, split into debit / credit. */
export async function trialBalance(
  db: BooksDb,
  companyId: string,
  opts: { asOf: string },
): Promise<{ rows: TrialBalanceRow[]; totalDebits: Cents; totalCredits: Cents }> {
  assertIsoDate(opts.asOf);
  const [all, raw] = await Promise.all([
    loadLedgers(db, companyId),
    ledgerActivity(db, companyId, [{ startDate: opts.asOf, endDate: opts.asOf }], "balance"),
  ]);
  const rows = all.flatMap((l): TrialBalanceRow[] => {
    const balance = raw.get(l.id)?.[0] ?? 0n;
    if (balance === 0n) return [];
    const debitCents = balance > 0n ? balance : 0n;
    return [{ ledgerId: l.id, sortCode: l.sortCode, name: l.name, debitCents, creditCents: debitCents - balance }];
  });
  const total = (pick: (r: TrialBalanceRow) => Cents) => rows.reduce((acc, r) => acc + pick(r), 0n);
  return { rows, totalDebits: total((r) => r.debitCents), totalCredits: total((r) => r.creditCents) };
}
