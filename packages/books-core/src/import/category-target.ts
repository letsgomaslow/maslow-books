// Where a statement row, a payee group or a rule may book (final review A I3, B m9): never back onto the account the
// money moved through, or the transaction nets to zero there and disappears from it.
import { and, eq, isNotNull } from "drizzle-orm";
import { sourceAccounts } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { CategoryFieldError } from "./errors.ts";

/** A row or group of the batch's account: refuses that account's own ledger (another account's is a deliberate choice). */
export async function assertRowCategory(
  tx: DbOrTx,
  companyId: string,
  sourceAccountId: string,
  ledgerId: string,
): Promise<void> {
  const [own] = await tx
    .select({ name: sourceAccounts.name })
    .from(sourceAccounts)
    .where(
      and(
        eq(sourceAccounts.companyId, companyId),
        eq(sourceAccounts.id, sourceAccountId),
        eq(sourceAccounts.ledgerId, ledgerId),
      ),
    );
  if (own) {
    throw new CategoryFieldError(
      `Choose a category other than ${own.name} itself: this transaction is in that account`,
    );
  }
}

/** A rule applies to every account's statements, so it may not book to any account's ledger. */
export async function assertRuleCategory(tx: DbOrTx, companyId: string, ledgerId: string): Promise<void> {
  const [account] = await tx
    .select({ name: sourceAccounts.name })
    .from(sourceAccounts)
    .where(
      and(
        eq(sourceAccounts.companyId, companyId),
        isNotNull(sourceAccounts.ledgerId),
        eq(sourceAccounts.ledgerId, ledgerId),
      ),
    );
  if (account) {
    throw new CategoryFieldError(
      `A rule can't book to ${account.name}, an account: choose an expense or income category`,
    );
  }
}
