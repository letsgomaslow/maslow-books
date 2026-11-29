import { useEffect, useRef, useState } from "react";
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
  const box = useRef<HTMLDivElement>(null);
  // The matched row leaves the list, its Match button with it (the list may empty): focus the tab it sits under,
  // once the dialog has closed (after its own focus return, which would land on a row the refetch then removes).
  const [matched, setMatched] = useState(0);
  useEffect(() => {
    if (matched > 0) tabOf(box.current)?.focus();
  }, [matched]);
  const focusTab = () => setMatched((n) => n + 1);
  return (
    <div ref={box}>
      <DepositList deposits={deposits} onMatch={setMatching} />
      {matching?.bestInvoice ? (
        <MatchDialog
          key={matching.bankTransactionId}
          deposit={matching}
          invoiceId={matching.bestInvoice.invoiceId}
          pickInvoice
          onClose={() => setMatching(null)}
          onMatched={focusTab}
        />
      ) : null}
    </div>
  );
}

/** The tab labelling the tab panel `el` sits in. */
function tabOf(el: HTMLElement | null): HTMLElement | null {
  const id = el?.closest('[role="tabpanel"]')?.getAttribute("aria-labelledby");
  return id ? document.getElementById(id) : null;
}

function DepositList(props: {
  deposits: ReturnType<typeof useUnmatchedDeposits>;
  onMatch: (d: UnmatchedDeposit) => void;
}) {
  const { error, data } = props.deposits;
  if (error) return <ErrorAlert message={`Could not load the unmatched deposits: ${error.message}`} />;
  if (!data) return <p className="mb-report__loading">Loading deposits…</p>;
  const fitting = data.filter((d) => d.bestInvoice !== null);
  if (fitting.length === 0) return <p className="mb-muted">No deposit in an unlocked month fits an open invoice.</p>;
  return <DepositTable deposits={fitting} onMatch={props.onMatch} />;
}

function DepositTable(props: { deposits: UnmatchedDeposit[]; onMatch: (d: UnmatchedDeposit) => void }) {
  return (
    <table className="mb-journal mb-stack" aria-label="Unmatched deposits">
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
            <td className="mb-stack__lead">{who(d)}</td>
            <td className="mb-num mb-stack__end">{formatCents(d.amountCents)}</td>
            <td data-label="Best invoice">{d.bestInvoice?.number ?? "No number"}</td>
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
