import { useId, useState } from "react";
import { useAttachReceipt, useTransactions } from "../../api/hooks";
import type { Receipt, TransactionFilter } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useToast } from "../../components/Toast";
import { addDays, isIsoDate } from "../../format/date";
import { formatCents, parseDecimalCents } from "../../format/money";
import { matchLabel } from "./text";

/** The search: a dollar under to 25% over the amount (a tip), money out only, between the two dates. */
function searchFilter(amount: string, from: string, to: string): TransactionFilter | null {
  const cents = parseDecimalCents(amount);
  if (amount.trim() !== "" && (cents === null || cents <= 0n)) return null;
  if ((from !== "" && !isIsoDate(from)) || (to !== "" && !isIsoDate(to))) return null;
  const filter: TransactionFilter = { limit: 20, sort: "dateAsc" };
  if (cents !== null) {
    filter.minCents = (cents > 100n ? cents - 100n : 1n).toString();
    filter.maxCents = ((cents * 125n) / 100n).toString();
  }
  if (from !== "") filter.from = from;
  if (to !== "") filter.to = to;
  return filter;
}

function DateAndAmount(props: {
  amount: string;
  from: string;
  to: string;
  onChange: (patch: Partial<{ amount: string; from: string; to: string }>) => void;
}) {
  const id = useId();
  const field = (key: "amount" | "from" | "to", label: string, hint: string) => (
    <div className="mb-field">
      <label htmlFor={`${id}-${key}`} className="mb-field__label">
        {label}
      </label>
      <input
        id={`${id}-${key}`}
        className="mb-input"
        value={props[key]}
        placeholder={hint}
        onChange={(e) => props.onChange({ [key]: e.target.value })}
      />
    </div>
  );
  return (
    <div className="mb-receipt__search">
      {field("amount", "Amount", "0.00")}
      {field("from", "From", "YYYY-MM-DD")}
      {field("to", "To", "YYYY-MM-DD")}
    </div>
  );
}

/** "Find a transaction": search money-out transactions by amount and date, and attach the receipt to one. */
export function MatchPicker({ receipt, onClose }: { receipt: Receipt; onClose: () => void }) {
  const toast = useToast();
  const attach = useAttachReceipt();
  const [q, setQ] = useState({
    amount: receipt.totalCents === null ? "" : formatCents(receipt.totalCents),
    from: receipt.date ?? "",
    to: receipt.date ? addDays(receipt.date, 5) : "",
  });
  const filter = searchFilter(q.amount, q.from, q.to);
  const found = useTransactions(filter ?? { limit: 1 });
  const rows = filter ? (found.data?.rows ?? []).filter((r) => r.amountCents.startsWith("-")) : [];
  // The attached receipt leaves the list with the button that opened this dialog: focus goes to the heading.
  const closeAttached = () => {
    onClose();
    setTimeout(() => {
      if (document.activeElement === null || document.activeElement === document.body) {
        document.querySelector<HTMLElement>("h1")?.focus();
      }
    }, 0);
  };
  const choose = (entryId: string) =>
    attach.mutateAsync({ receiptId: receipt.id, entryId }).then(closeAttached, (e: Error) => {
      toast.show(`Could not attach: ${e.message}`, { tone: "error" });
    });
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title="Find a transaction"
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <DateAndAmount {...q} onChange={(patch) => setQ((prev) => ({ ...prev, ...patch }))} />
      {filter ? null : <p className="mb-field__problem">Enter an amount above zero and dates as YYYY-MM-DD.</p>}
      <ErrorAlert message={found.error?.message} />
      <ul className="mb-receipt__candidates" aria-label="Transactions found" aria-live="polite">
        {rows.length === 0 && !found.isPending ? <li className="mb-muted">No money-out transactions found.</li> : null}
        {rows.map((r) => (
          <li key={r.bankTransactionId}>
            <span>{matchLabel(r)}</span>
            <span className="mb-muted">{` ${r.sourceAccountName}`}</span>
            <Button size="sm" aria-label={`Attach to ${matchLabel(r)}`} onClick={() => void choose(r.entryId)}>
              Attach
            </Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
