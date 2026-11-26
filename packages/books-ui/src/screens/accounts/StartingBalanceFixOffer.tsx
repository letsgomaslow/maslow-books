import { useState } from "react";
import { useUpdateSourceAccount } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { StartingBalanceFix } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";

/** The fix's starting balance as the design writes money: `1,000.00`, and a card's amount adds " owed". */
const amountText = (fix: StartingBalanceFix): string =>
  `${formatCents(fix.amountCents)}${fix.accountClass === "bank" ? "" : " owed"}`;

const longDate = (iso: string): string => formatDate(iso, "long");

/** `Start Checking at 1,000.00 on Feb 28, 2026`, or `Change Checking's starting balance to 1,000.00`. */
export function fixButtonText(fix: StartingBalanceFix): string {
  return fix.currentCents === null
    ? `Start ${fix.accountName} at ${amountText(fix)} on ${longDate(fix.date)}`
    : `Change ${fix.accountName}'s starting balance to ${amountText(fix)}`;
}

/** What the offer says instead of a button when its date is inside locked months. */
export function fixLockedText(fix: StartingBalanceFix): string {
  const date = longDate(fix.date);
  const through = longDate(fix.lockedThrough ?? fix.date);
  return `${fix.accountName}'s starting balance would be dated ${date}, inside months locked through ${through}. Unlock the books from ${date} to change it.`;
}

function explainText(fix: StartingBalanceFix): string {
  const difference = toBigCents(fix.differenceCents);
  const amount = formatCents(difference < 0n ? -difference : difference);
  return `Every statement for ${fix.accountName} is off by the same ${amount}. That usually means its starting balance is missing or wrong.`;
}

export interface StartingBalanceFixOfferProps {
  fix: StartingBalanceFix;
  /** Adds the "Every statement … is off by the same …" line (Reconciliation and the close dialog). */
  explain: boolean;
}

/**
 * The engine's starting-balance offer: one press sets the account's starting balance (the existing
 * `PUT /source-accounts/:id`), or, when its date is locked, how to unlock instead. Nothing on the read-only mirror.
 */
export function StartingBalanceFixOffer({ fix, explain }: StartingBalanceFixOfferProps) {
  const { readOnly } = useCompany();
  const update = useUpdateSourceAccount();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  if (readOnly) return null;
  const apply = async () => {
    if (update.isPending) return;
    setError(null);
    const openingBalance = { date: fix.date, amountCents: fix.amountCents };
    // Awaited, not `mutate` callbacks: the refreshed offer may unmount this before the write settles.
    const saved = await update
      .mutateAsync({ id: fix.sourceAccountId, input: { openingBalance } })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    if (!saved) return;
    toast.show(`${fix.accountName} now starts at ${amountText(fix)} on ${longDate(fix.date)}.`, { tone: "success" });
  };
  return (
    <div>
      {explain ? <p className="mb-report__note">{explainText(fix)}</p> : null}
      {fix.lockedThrough ? (
        <p className="mb-report__note">{fixLockedText(fix)}</p>
      ) : (
        <div className="mb-recon__actions">
          <Button variant="primary" aria-disabled={update.isPending || undefined} onClick={() => void apply()}>
            {fixButtonText(fix)}
          </Button>
        </div>
      )}
      <ErrorAlert message={error} />
    </div>
  );
}
