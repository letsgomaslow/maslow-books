import { useId, useState } from "react";
import { useInvoice, useInvoices, useLedgers, useMatchInvoicePayment } from "../../api/hooks";
import type { DepositCandidate, InvoiceDetail, LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { type SplitLine, splitFor } from "./paymentSplit";

export interface MatchDialogProps {
  /** The deposit to match; null keeps the dialog closed. */
  deposit: DepositCandidate | null;
  /** The invoice it pays (the open panel's, or the deposit's best invoice). */
  invoiceId: string;
  /** Offer a choice among open invoices (the Unmatched deposits tab); the panel's invoice is fixed. */
  pickInvoice?: boolean;
  onClose: () => void;
  /** After a match (the dialog has closed): where focus goes, since the Match button may be gone. */
  onMatched?: () => void;
}

/** Only revenue ledgers (and their children) can take an invoice line that has none. */
const revenueOnly = (nodes: LedgerNode[]): LedgerNode[] => nodes.filter((n) => n.type === "revenue");

const who = (d: DepositCandidate): string => d.counterparty ?? d.description;

/**
 * Matching a deposit to an invoice payment: shows how the deposit will be booked over the invoice lines (a partial
 * payment pro rata), asks for a revenue ledger only when a line has none, and posts the match.
 */
export function MatchDialog(props: MatchDialogProps) {
  const { deposit, invoiceId, pickInvoice = false, onClose } = props;
  const [chosen, setChosen] = useState(invoiceId);
  const [ledgerId, setLedgerId] = useState<string | null>(null);
  const invoice = useInvoice(deposit ? chosen : null);
  const detail = invoice.data;
  const match = useMatchInvoicePayment();
  const toast = useToast();
  const cents = deposit ? toBigCents(deposit.amountCents) : 0n;
  const split = detail && detail.invoice.id === chosen ? splitFor(detail, cents) : undefined;
  const needsLedger = split?.some((l) => l.ledgerId === null) ?? false;
  const number = detail?.invoice.number ?? "the invoice";
  const submit = () => {
    if (!deposit) return;
    const vars = { invoiceId: chosen, bankTransactionId: deposit.bankTransactionId };
    match.mutate(needsLedger && ledgerId ? { ...vars, ledgerForUnmapped: ledgerId } : vars, {
      onSuccess: () => {
        toast.show(`Payment matched to ${number}.`, { tone: "success" });
        onClose();
        props.onMatched?.();
      },
    });
  };
  const ready = split !== undefined && split !== null && (!needsLedger || ledgerId !== null) && !match.isPending;
  return (
    <Dialog
      open={deposit !== null}
      onClose={onClose}
      size="lg"
      title={pickInvoice ? "Match deposit to an invoice" : `Match deposit to ${number}`}
      description={deposit ? depositLine(deposit) : undefined}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={submit}>
            {match.isPending ? "Matching…" : "Match payment"}
          </Button>
        </>
      }
    >
      {pickInvoice && deposit ? (
        <InvoiceChoice value={chosen} depositCents={cents} onChange={(id) => setChosen(id)} />
      ) : null}
      <ErrorAlert message={invoice.error ? `Could not load the invoice: ${invoice.error.message}` : null} />
      {detail && split !== undefined ? (
        <SplitPreview detail={detail} depositCents={cents} split={split} ledger={{ ledgerId, setLedgerId }} />
      ) : null}
      <ErrorAlert message={match.error?.message} />
    </Dialog>
  );
}

const depositLine = (d: DepositCandidate): string =>
  `${formatCents(d.amountCents)} from ${who(d)} on ${formatDate(d.date, "long")}, into ${d.accountName}.`;

/** Open invoices that still owe at least the deposit (a match can't take more than is owed). */
function InvoiceChoice(props: { value: string; depositCents: bigint; onChange: (id: string) => void }) {
  const id = useId();
  const open = useInvoices({ open: true });
  const fits = (open.data ?? []).filter((i) => toBigCents(i.balanceCents) >= props.depositCents);
  if (open.error) return <ErrorAlert message={`Could not load the open invoices: ${open.error.message}`} />;
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        Invoice
      </label>
      <select id={id} className="mb-select" value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {fits.map((i) => (
          <option key={i.id} value={i.id}>
            {`${i.number ?? "No number"} · ${i.customerName ?? "No customer"} · ${formatCents(i.balanceCents)} outstanding`}
          </option>
        ))}
      </select>
    </div>
  );
}

interface LedgerChoice {
  ledgerId: string | null;
  setLedgerId: (id: string) => void;
}

function SplitPreview(props: {
  detail: InvoiceDetail;
  depositCents: bigint;
  split: SplitLine[] | null;
  ledger: LedgerChoice;
}) {
  const { detail, depositCents, split, ledger } = props;
  const ledgerList = useLedgers();
  const ledgers = ledgerList.data ?? [];
  const owed = toBigCents(detail.invoice.balanceCents);
  if (split === null) {
    return (
      <p className="mb-report__note">
        This invoice has a zero or credit line, so only a payment of its full amount can be matched to it.
      </p>
    );
  }
  const pickedName = ledger.ledgerId ? nameOf(ledgers, ledger.ledgerId) : null;
  return (
    <>
      <dl className="mb-facts">
        <div className="mb-facts__row">
          <dt>Outstanding now</dt>
          <dd>{formatCents(owed)}</dd>
        </div>
        <div className="mb-facts__row">
          <dt>Outstanding after this payment</dt>
          <dd>{formatCents(owed - depositCents)}</dd>
        </div>
      </dl>
      <SplitTable split={split} pickedName={pickedName} />
      {split.some((l) => l.ledgerId === null) && ledgerList.error ? (
        <ErrorAlert message={`Could not load the ledgers: ${ledgerList.error.message}`} />
      ) : null}
      {split.some((l) => l.ledgerId === null) && !ledgerList.error ? (
        <LedgerPicker
          label="Revenue ledger for lines without one"
          ledgers={revenueOnly(ledgers)}
          value={ledger.ledgerId}
          onChange={ledger.setLedgerId}
        />
      ) : null}
    </>
  );
}

function nameOf(nodes: LedgerNode[], id: string): string | null {
  for (const n of nodes) {
    if (n.id === id) return n.name;
    const inner = nameOf(n.children, id);
    if (inner) return inner;
  }
  return null;
}

function SplitTable({ split, pickedName }: { split: SplitLine[]; pickedName: string | null }) {
  return (
    <table className="mb-mini-table">
      <caption className="mb-mini-table__caption">How the deposit is booked</caption>
      <thead>
        <tr>
          <th scope="col">Invoice line</th>
          <th scope="col">Ledger account</th>
          <th scope="col" className="mb-num">
            Amount
          </th>
        </tr>
      </thead>
      <tbody>
        {split.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: invoice lines and Mercury payments have no id; the list is read-only.
          <tr key={`${i}-${l.description ?? ""}`}>
            <td>{l.description ?? "Invoice amount"}</td>
            <td>{l.ledgerName ?? pickedName ?? "Pick a revenue ledger below"}</td>
            <td className="mb-num">{formatCents(l.cents)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
