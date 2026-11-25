import { useState } from "react";
import { useUnmatchedDeposits } from "../../api/hooks";
import type { UnmatchedDeposit } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { reasonsText } from "./invoiceText";
import { MatchDialog } from "./MatchDialog";

const who = (d: UnmatchedDeposit): string => d.counterparty ?? d.description;

/**
 * Open-period deposits nothing is applied to that fit an open invoice, each with the invoice it fits best and why.
 * A deposit that fits no open invoice is left out (on books with no open invoices the list is empty). "Match" opens
 * the Match dialog on the best invoice, with the open invoices to choose from.
 */
export function UnmatchedDeposits() {
  const deposits = useUnmatchedDeposits();
  const [matching, setMatching] = useState<UnmatchedDeposit | null>(null);
  if (deposits.error) {
    return <ErrorAlert message={`Could not load the unmatched deposits: ${deposits.error.message}`} />;
  }
  if (!deposits.data) return <p className="mb-report__loading">Loading deposits…</p>;
  const fitting = deposits.data.filter((d) => d.bestInvoice !== null);
  if (fitting.length === 0) return <p className="mb-muted">No deposit in an open period fits an open invoice.</p>;
  return (
    <>
      <DepositTable deposits={fitting} onMatch={setMatching} />
      {matching?.bestInvoice ? (
        <MatchDialog
          key={matching.bankTransactionId}
          deposit={matching}
          invoiceId={matching.bestInvoice.invoiceId}
          pickInvoice
          onClose={() => setMatching(null)}
        />
      ) : null}
    </>
  );
}

function DepositTable(props: { deposits: UnmatchedDeposit[]; onMatch: (d: UnmatchedDeposit) => void }) {
  return (
    <table className="mb-journal" aria-label="Unmatched deposits">
      <thead>
        <tr>
          <th scope="col" className="mb-journal__date">
            Date
          </th>
          <th scope="col">Account</th>
          <th scope="col">From</th>
          <th scope="col" className="mb-num">
            Amount
          </th>
          <th scope="col">Best invoice</th>
          <th scope="col">Why</th>
          <th scope="col">Match</th>
        </tr>
      </thead>
      <tbody>
        {props.deposits.map((d) => (
          <tr key={d.bankTransactionId}>
            <td className="mb-journal__date">{formatDate(d.date, "grid")}</td>
            <td>{d.accountName}</td>
            <td>{who(d)}</td>
            <td className="mb-num">{formatCents(d.amountCents)}</td>
            <td>{d.bestInvoice?.number ?? "No number"}</td>
            <td>{reasonsText(d.reasons)}</td>
            <td>
              <Button
                size="sm"
                aria-label={`Match ${formatCents(d.amountCents)} from ${who(d)} on ${formatDate(d.date, "long")}`}
                onClick={() => props.onMatch(d)}
              >
                Match
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
